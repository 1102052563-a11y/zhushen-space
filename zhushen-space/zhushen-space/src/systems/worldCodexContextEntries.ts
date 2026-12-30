import { parseWorldDetailCodex } from './worldDetailCodex';
import { parseWorldDoc } from './worldDetailInject';

export type CodexVisibility = 'full' | 'current' | 'light' | 'manual';
export interface CodexEntry {
  id: string;
  key: string;
  title: string;
  body: string;
  source: string;
  aliases?: string[];
  category?: string;
  stage?: string;
  phase?: number;
  /** 仅原著路线有与进度对应的阶段。资料库的同序号阶段不能据此解锁。 */
  reached?: boolean;
  sensitive?: boolean;
  tags?: string[];
  faction?: string;
  condition?: string;
  comparison?: string;
  change?: '原著一致' | '已改变' | '条件变化' | '尚未发生' | '无法判断';
  turn?: number;
  messageId?: number;
  target?: {
    panel: 'npc' | 'faction' | 'misc' | 'backpack' | 'worldRecord' | 'canonRoute' | 'worldLib';
    id: string;
    label: string;
  };
}

export function visibleCodexEntries(entries: CodexEntry[], mode: CodexVisibility, through?: string): CodexEntry[] {
  if (mode === 'full') return entries;
  const end = mode === 'current' && through ? entries.findIndex(e => e.key === 'key_plot_points' && e.id === through) : -1;
  const mark = entries[end];
  // 先过滤，再做全文、别名、索引及关联搜索。不能只折叠正文，标题本身也可能是结局。
  return entries.filter((e, index) => {
    // 分卷细目与主剧情经常使用相同阶段号。阅读进度只在同一来源、同一组内向前解锁。
    if (mark && e.key === mark.key && e.source === mark.source && e.category === mark.category) return index <= end;
    if (e.sensitive || e.reached === false || e.key === 'hidden_arc') return false;
    if (e.key === 'key_plot_points') return mode !== 'light' && e.reached === true;
    return true;
  });
}

export function codexNorm(text?: string) {
  return (text ?? '').normalize('NFKC').toLowerCase().replace(/[\s·•・\-—_,，。、|｜（）()【】\[\]《》:：]/gu, '');
}

/** 只有完全相同或唯一的标点差异可复用。子串候选只供玩家手选。 */
export function matchCodexWork(names: string[], work: string) {
  const n = codexNorm(work);
  if (!n) return { name: '', suggestions: [] };
  if (names.includes(work)) return { name: work, suggestions: [] };
  const exact: string[] = [], maybe: string[] = [];
  for (const name of names) {
    const key = codexNorm(name);
    if (key === n) exact.push(name);
    else if (key.length >= 2 && n.length >= 2 && (key.includes(n) || n.includes(key))) maybe.push(name);
  }
  if (exact.length === 1) return { name: exact[0], suggestions: [] };
  return { name: '', suggestions: [...exact, ...maybe.sort((a, b) =>
    Math.abs(codexNorm(a).length - n.length) - Math.abs(codexNorm(b).length - n.length))].slice(0, 8) };
}

const plain = (s: string) => s.replace(/\*\*/g, '').trim();
const conditionOf = (s: string) => plain(s).match(/(?:前置条件|前提条件|触发条件|获取条件|取得条件|获得方式|前提|条件|前置)[：:]\s*([^。；;\n｜|]{1,160})/)?.[1]?.trim();

export function personTags(body: string) {
  const tags = [];
  // 只根据明确的身份词归类；「敌对主角团」「击杀首领」并非角色身份。
  if (/(?:^|[：:；·（(｜|、，,\s])(?:主角团(?:成员|核心|一员)?|主角队|主角一行|主角阵营|[男女]?主(?:角|人公))(?:[。；，·)）｜|、,\s]|$)/.test(body)) tags.push('主角团');
  if (/(?:^|[：:；（(｜|、，,\s])(?:(?:大|最终|主要|终极)?反派|敌方首脑|最终\s*BOSS)/i.test(body)) tags.push('反派');
  const roles = body.replace(/(?:击杀|刺杀|杀死|目标|讨伐|暗杀|挑战|追随|打倒)[^，。；\n｜|]{1,20}/g, '');
  if (/首领|首脑|领袖|头目|大当家|掌门|船长|团长|首长|首席|BOSS/i.test(roles)) tags.push('首领');
  if (/(?:隐藏身份|幕后黑手|真实身份|隐藏角色|隐藏人物|暗中操纵)/.test(body)) tags.push('隐藏');
  return tags;
}

export function itemCategory(body: string) {
  const kind = body.match(/(?:类型|种类|类别)[：:]\s*([^。；;\n｜|，]{1,16})/)?.[1];
  if (kind) return kind;
  if (/武器|刀剑|兵器|名刀|长剑|火枪/.test(body)) return '武器';
  if (/法宝|防具|铠甲|装备/.test(body)) return '装备';
  if (/药品|消耗品|药剂|丹药/.test(body)) return '消耗品';
  if (/凭证|通行证|信物|钥匙/.test(body)) return '凭证';
  return '物品';
}

/** 仅取玩家可查的作品章节。跳过工坊的提示词、执行规则和契约者预埋。 */
function sectionKey(title: string) {
  if (/雷区|执行|备忘|写作|可介入|契约者|工坊|叙事|作者指令|切入点/.test(title)) return '';
  if (/隐藏|伏笔|暗线/.test(title)) return 'hidden_arc';
  if (/世界剧情线|剧情脉络|故事主线|大事记|时间线|分卷细目|名场面/.test(title)) return 'key_plot_points';
  if (/人物|角色/.test(title)) return 'canon_characters_bio';
  if (/物品|宝物|至宝|道具/.test(title)) return 'unique_assets';
  if (/势力|阵营|组织/.test(title)) return 'factions';
  if (/力量|能力体系|修炼|境界|战力/.test(title)) return 'power_system';
  if (/世界定位|作品来源|地理|舞台|世界观|简介|概况|背景|设定/.test(title)) return 'world_summary';
  return '';
}

function stageTitle(text: string) {
  const first = plain(text).replace(/^[①-⑳]\s*/, '').split(/[\n。]/)[0];
  const head = first.split(/[：:]/)[0].trim();
  return head.length <= 32 ? head : head.slice(0, 30) + '…';
}

/** 结构化内容只作索引，始终保留无法解析的作品原文；不读取入场提示和后台世界观。 */
export function codexLibraryEntries(plot: string, name: string, source = '世界资料库'): CodexEntry[] {
  if (!plot?.trim()) return [];
  const rows: CodexEntry[] = [];
  const counts = new Map<string, number>();
  const target = { panel: 'worldLib' as const, id: name, label: '世界资料库' };
  function add(key: string, title: string, body: string, extra: Partial<CodexEntry> = {}) {
    if (!body.trim()) return;
    const base = 'lib/' + name + '/' + key + '/' + title;
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    rows.push({ id: base + '/' + count, key, title, body: body.trim(),
      source, target, sensitive: true, ...extra });
  }
  const heads = [...plot.matchAll(/^[ \t]*(?:\*\*)?【([^】\n]{1,45})】(?:\*\*)?/gm)];
  if (!heads.length) {
    add('world_summary', name + ' · 资料原文', plot, { category: '未分节' });
    return rows;
  }
  const entities = parseWorldDetailCodex(plot, name);
  const groups = { 主要人物: entities.filter(e => e.kind === 'wchar'), 贵重物品: entities.filter(e => e.kind === 'witem') };
  const used = new Set<string>();
  for (const [i, h] of heads.entries()) {
    const section = h[1].trim(), key = sectionKey(section);
    if (!key) continue;
    const raw = plot.slice(h.index! + h[0].length, heads[i + 1]?.index ?? plot.length).trim();
    if (!raw || used.has(section + '\n' + raw)) continue;
    used.add(section + '\n' + raw);
    if (section === '主要人物' || section === '贵重物品') {
      const group = groups[section];
      if (group.length && !group.some(e => e.name.length > 48 || !e.lines.length)) {
        for (const item of group) {
          const body = item.lines.join('\n');
          const aliases = [...new Set(item.aliases.filter(a => a.length < 34))];
          const stage = body.match(/(?:首次登场|首次出现|可用时期|出现篇章|登场阶段|阶段)[：:]\s*([^。\n；;，,、｜|]{1,32})/)?.[1]?.trim();
          if (item.kind === 'wchar') {
            // 人名缩写仅用于搜索，不用于判断人物身份。
            const short = item.name.match(/[·・]([^·・]{2,8})$/)?.[1];
            if (short && !aliases.includes(short)) aliases.push(short);
            const faction = body.match(/(?:所属势力|所属阵营|所属组织|阵营|隶属|势力)[：:]\s*([^\n，；;。]{1,32})/)?.[1];
            add(key, item.name, body, { category: '人物', aliases, faction, stage, tags: personTags([...aliases, body].join('\n')) });
          } else {
            add(key, item.name, body, { category: itemCategory(item.name + '\n' + body), aliases, stage, condition: conditionOf(body) });
          }
        }
        continue;
      }
    }
    if (key === 'key_plot_points' && /世界剧情线|故事主线|分卷细目/.test(section)) {
      const stages = parseWorldDoc('**【' + section + '】**\n' + raw + '\n**【结束】**').stages;
      if (stages.length) {
        for (const s of stages) {
          add(key, stageTitle(s.text) || s.label, plain(s.text), { phase: s.idx, category: section,
            stage: '资料库 · 第' + s.idx + '阶段', condition: conditionOf(s.text), change: '无法判断' });
        }
        continue;
      }
    }
    if (key === 'factions') {
      const blocks = raw.split(/\n(?=[ \t]*[-*]\s+)/);
      if (blocks.length > 1 || /^[-*]\s+/.test(raw)) {
        for (const block of blocks) {
          const text = plain(block).replace(/^[-*]\s+/, '');
          const m = text.match(/^([^：:｜|\n]{1,40})[：:｜|]([\s\S]+)/);
          add(key, m?.[1].trim() || section, m?.[2] || text, { category: '势力' });
        }
        continue;
      }
    }
    add(key, section, raw, { category: key === 'key_plot_points' ? '未标阶段' : section,
      ...(key === 'hidden_arc' ? { tags: ['隐藏'] } : {}) });
  }
  if (!rows.length && !heads.some(h => /雷区|执行|备忘|写作|可介入|契约者|工坊|叙事|指令/.test(h[1]))) {
    add('world_summary', name + ' · 资料原文', plot, { category: '未分节' });
  }
  return rows;
}
