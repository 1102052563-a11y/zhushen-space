import type { WorldOption } from '../components/WorldSelector';
import { lenientJsonParse } from './stateParser';
import { WORLD_PICK_COUNT } from './worldLib';

type Row = Record<string, unknown>;
type SelectionMode = { tier: string; leisure: boolean; home: string };

function valueText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join('；');
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => {
      const text = valueText(v);
      return text ? [k + ' ' + text] : [];
    }).join('；');
  }
  return '';
}

function field(row: Row, ...keys: string[]) {
  for (const key of keys) {
    const text = valueText(row[key]);
    if (text && !/^(?:null|undefined|待补充|待生成|待定|[.…—-]+)$/i.test(text)) return text;
  }
  return '';
}

// 兼容旧包装、单卡、分段数组及截断的最后一张。只解析已闭合的完整对象，保留其中的所有字段。
// 用引号状态跳过正文里的括号和转义符，避免把主线中的 {地点} 或 [条件] 当成 JSON 边界。
function cardRows(raw: string): Row[] {
  const body = raw.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?(?:<\/think(?:ing)?\s*>|$)/gi, '');
  const rows: Row[] = [];
  const starts: number[] = [];
  let quote = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (starts.length && (c === '"' || c === "'")) {
      quote = c;
    } else if (c === '{') {
      starts.push(i);
    } else if (c === '}' && starts.length) {
      const start = starts.pop()!;
      const row = lenientJsonParse(body.slice(start, i + 1));
      if (row && typeof row === 'object') rows.push(row);
    }
  }
  return rows;
}

const fields = ['tier', 'worldType', 'desc', 'peakPower', 'contractorDist', 'entryPoint', 'identity', 'mainMission',
  'sideMission', 'warning', 'region', 'dangerLevel', 'reward'] as const;
const gaps = (card: WorldOption) => fields.filter(key => !card[key]);

export function keepBestCard(cards: Map<string, WorldOption>, card: WorldOption) {
  const old = cards.get(card.name);
  if (!old || gaps(card).length < gaps(old).length) cards.set(card.name, card);
}

function requestedName(input: string, names: string[]) {
  if (names.includes(input)) return input;
  const bare = input.replace(/^【(?:衍生世界|原生世界|世界争夺战|休闲世界)[：:]\s*(.+)】$/, '$1')
    .replace(/^《(.+)》$/, '$1').trim();
  if (names.includes(bare)) return bare;
  // 只容忍大小写与空白差异，绝不用顺序或子串把同系列的不同卡片硬配到一起。
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const matches = names.filter(name => normalize(name) === normalize(bare));
  return matches.length === 1 ? matches[0] : undefined;
}

export function readWorldCards(raw: string, names: string[], mode: SelectionMode): WorldOption[] {
  const cards = new Map<string, WorldOption>();
  for (const row of cardRows(raw)) {
    const name = requestedName(field(row, 'name', 'worldName', '世界名称', '世界名', 'title'), names);
    if (!name) continue;
    const card: WorldOption = {
      name,
      desc: field(row, 'desc', 'shortIntro', '世界简介', 'description', 'intro', '简介'),
      tier: mode.leisure ? '一阶' : mode.tier ? mode.tier + '阶' : field(row, 'tier', '阶位', '目标阶位'),
      worldType: mode.leisure ? '休闲世界' : field(row, 'type', 'worldType', '类型', '世界类型'),
      dangerLevel: field(row, 'dangerLevel', '难度预估', '难度', 'difficulty'),
      entryPoint: field(row, 'entryPoint', '切入点', 'entry_point'),
      mainMission: field(row, 'mainMission', '主线任务', '主线'),
      sideMission: field(row, 'sideMission', '支线任务', '支线'),
      warning: field(row, 'warning', '警告与提示', '警告', '提示'),
      reward: field(row, 'reward', 'rewardPreview', '奖励预览', '奖励'),
      peakPower: field(row, 'peakPower', '世界巅峰战力', '巅峰战力'),
      contractorDist: mode.leisure ? `仅主角 1 人（${mode.home}）` : field(row, 'contractorDist', '契约者分布', 'contractor'),
      region: field(row, 'region', '主要任务限定区域', '限定区域', '任务区域'),
      identity: field(row, 'identity', '身份', '主角身份', '主角初始身份'),
      entryComment: '', entryContent: '', entryKeys: [],
    };
    if (!card.desc && !card.mainMission && !card.entryPoint) continue;
    keepBestCard(cards, card);
  }
  return names.flatMap(n => cards.get(n) ?? []);
}

export function selectionBatchSize(maxTokens?: number) {
  // 预留字段名、中文说明和收尾的空间，尊重接口的输出上限。
  return maxTokens && maxTokens > 0
    ? Math.max(1, Math.min(WORLD_PICK_COUNT, Math.floor(maxTokens / 700)))
    : WORLD_PICK_COUNT;
}

export function selectionStatus(names: string[], cards: WorldOption[]) {
  const byName = new Map(cards.map(c => [c.name, c]));
  const missing = names.filter(n => !byName.has(n));
  const incomplete = names.filter(n => byName.has(n) && gaps(byName.get(n)!).length);
  const needed = new Set([...missing, ...incomplete]);
  const pending = names.filter(n => needed.has(n));
  return { missing, incomplete, pending };
}

interface BatchOptions {
  names: string[];
  maxTokens?: number;
  live: () => boolean;
  request: (batch: string[], repair: boolean) => Promise<WorldOption[]>;
  retry?: boolean;
}

/** 每批最多补一次，只补没有返回或缺栏的卡。网络失败保留前面的结果，取消后不再开启下一批。 */
export async function generateSelection({ names, maxTokens, live, request, retry }: BatchOptions) {
  const cards = new Map<string, WorldOption>();
  const size = selectionBatchSize(maxTokens);
  let error = '';
  try {
    for (let i = 0; i < names.length && live(); i += size) {
      let batch = names.slice(i, i + size);
      for (let pass = retry ? 1 : 0; pass <= 1 && batch.length && live(); pass++) {
        const result = await request(batch, pass === 1);
        if (!live()) return;
        for (const card of result) {
          if (batch.includes(card.name)) keepBestCard(cards, card);
        }
        batch = selectionStatus(batch, result).pending;
      }
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (!live()) return;
  const ordered = names.flatMap(n => cards.get(n) ?? []);
  return { cards: ordered, error, ...selectionStatus(names, ordered) };
}
