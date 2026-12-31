import type { WorldOption } from '../components/WorldSelector';
import { TIER_LEVEL_RANGE } from './derivedStats';
import { lenientJsonParse } from './stateParser';
import { TIER_CNS, WORLD_PICK_COUNT } from './worldLib';
import { upperTier } from './upperWorlds';
import type { WorldDraw } from './worldShuffle';

type Row = Record<string, unknown>;
type SelectionMode = { tier: string; leisure: boolean; home: string; fixedEntries?: ReadonlyMap<string, string>;
  draws?: ReadonlyMap<string, WorldDraw> };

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

const entryKeys = ['entryPoint', '切入点', 'entry_point'];

// 旧接口可省略切入栏，保留残卡供补齐。显式返回空白、占位符或照抄格式说明时，不能直接拿来入场。
function placeholderEntry(entry: string) {
  const text = entry.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '');
  return !text || /^(?:无|暂无|待定|待补充|待生成|待填写|未填写|略|未提供|占位符?|切入点|entryPoint|TBD|TODO|NA|null|undefined)$/i.test(text)
    || /锚定「\s*」|具名冲突抉择|主线对应时点|某个真名角色|正文[／/]书页为准|你在属于这个世界的空气里站定/.test(entry)
    || /^(?:当地人物地点当前事件与介入时机|单一时点具体落点眼前事件和可介入的机会)(?:约?\d+(?:至\d+)?字)?$/.test(text);
}

// 只认阶位字段开头标明的任务阶位。括号里的顶点、敌人或背景说明可以超阶。
function taskTier(value: string) {
  const raw = value.normalize('NFKC').replace(/[\s*【】]/g, '').replace(/^(?:(?:目标|任务)?阶位|tier):?/i, '');
  const upper = raw.match(/^(巅峰绝强|绝强巅峰|绝强|巅峰至强|至强巅峰|至强|无上之境)/);
  if (upper) return upperTier(upper[1]) ?? upper[1];
  const match = raw.match(/^第?([一二三四五六七八九1-9])(?:阶|$)/);
  if (!match) return '';
  const rank = match[1];
  return (/\d/.test(rank) ? TIER_CNS[Number(rank) - 1] : rank) + '阶';
}

function difficultyConflict(tier: string, danger: string) {
  if (!tier) return '';
  // 难度栏经常另写「避免接触 LV.60 的守卫」。只读显式任务标签或开头的评级，不扫描整段的所有 LV。
  const text = danger.normalize('NFKC').replace(/[\s*【】]/g, '');
  const explicit = text.match(/(?:主线(?:任务)?|任务)(?:难度|等级|评级)?[:(·]?(LV.*)/i)?.[1];
  const rating = explicit ?? text.replace(/^(?:难度(?:预估)?|危险度|第?[一二三四五六七八九1-9]阶|(?:巅峰)?(?:绝强|至强)(?:巅峰)?阶?)[:(·]?/, '');
  const level = rating.match(/^LV[.:]?(\d+)(?:[-~—–至](?:LV[.:]?)?(\d+))?/i);
  if (!level) return '';
  if (!explicit && /^(?:的)?(?:敌人|敌方|敌军|强敌|守卫|首领|Boss)/i.test(rating.slice(level[0].length))) return '';
  const [min, max] = TIER_LEVEL_RANGE[tier];
  const outside = (n: number) => n < min || n > max;
  if (!outside(Number(level[1])) && (!level[2] || !outside(Number(level[2])))) return '';
  return tier + '任务难度超出 LV.' + min + (Number.isFinite(max) ? '–' + max : '+');
}

export function readWorldCards(raw: string, names: string[], mode: SelectionMode,
  onRejected?: (name: string, reason: string) => void): WorldOption[] {
  const cards = new Map<string, WorldOption>();
  const rejected = new Map<string, string>();
  const target = taskTier(mode.leisure ? '一' : mode.tier);
  for (const row of cardRows(raw)) {
    const name = requestedName(field(row, 'name', 'worldName', '世界名称', '世界名', 'title'), names);
    if (!name) continue;
    const tier = field(row, 'tier', '阶位', '目标阶位');
    const declared = taskTier(tier);
    const dangerLevel = field(row, 'dangerLevel', '难度预估', '难度', 'difficulty');
    // 使用这批请求选定的文本。补卡、漏填或模型改写均不会改变预写现场。
    const fixed = mode.fixedEntries?.get(name);
    const entryPoint = fixed ?? field(row, ...entryKeys);
    const reason = target && declared && target !== declared ? '目标' + target + '，返回' + declared
      : entryKeys.some(k => Object.hasOwn(row, k)) && placeholderEntry(entryPoint) ? '切入点仍是占位内容'
      : /(?:切入点|开局|方案|选项|路线)[一1A][：:][\s\S]*(?:切入点|开局|方案|选项|路线)[二2B][：:]/.test(entryPoint) ? '只能保留一个开场'
      : mode.leisure && /必须在[^。\n]{0,18}(?:逃生|活下去|逃离封锁)|(?:死亡|处刑|自爆)倒计时(?:已|正|还剩|启动)|否则(?:就会|将被|必)死/.test(entryPoint)
        ? '休闲世界须从无生存压力的日常切入'
      : difficultyConflict(target || declared, dangerLevel);
    if (reason) {
      rejected.set(name, reason);
      continue;
    }
    const card: WorldOption = {
      name,
      desc: field(row, 'desc', 'shortIntro', '世界简介', 'description', 'intro', '简介'),
      tier: target || (mode.tier ? mode.tier + '阶' : tier),
      worldType: mode.leisure ? '休闲世界' : field(row, 'type', 'worldType', '类型', '世界类型'),
      ...mode.draws?.get(name),
      dangerLevel,
      entryPoint,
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
    if (!card.desc && !card.mainMission && (fixed || !card.entryPoint)) continue;
    keepBestCard(cards, card);
  }
  for (const [name, reason] of rejected) if (!cards.has(name)) onRejected?.(name, reason);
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
