import type { ChatMessage } from '../chatMessage';
import { modules, type Group, type MvuIssue } from './settlementGroups';

// 错误可能带有旧回复、私密字段值或接口异常。只发送受控的定位信息和纠错要求。
const advice: [RegExp, string][] = [
  [/_EP上限/, '误填只读字段 _EP上限。上限由本地计算，不得写下划线字段。新 NPC 满能量省略 EP，非满只填当前 EP。'],
  [/_HP上限/, '误填只读字段 _HP上限。上限由本地计算，不得写下划线字段。新 NPC 满血省略 HP，非满只填当前 HP。'],
  [/超出所选范围/, '重算超出所选范围。逐条核对原操作数量、对象、路径和顺序，不得改变范围。'],
  [/已装备|已锁定.*槽位/, '物品误填已装备或锁定标记。只用与物品类型匹配的槽位表示穿戴，未穿戴时省略槽位。'],
  [/性格详情.*冲突|新人物.*性格详情/, '性格详情出现冲突。将有依据的描述合成一段，只写在附加信息的性格详情中，不在顶层重复。'],
  [/缺初始天赋|缺少初始天赋/, '首轮主角档案缺少初始天赋。按开局设定和正文补齐天赋。'],
  [/缺背景/, '首轮主角档案缺少背景。依正文补全入园来历，保留玩家原有设定。'],
  [/重复字段|字段重复/, '同一对象内出现重复字段。逐项核对，每个键只写一次。'],
  [/insert.*覆盖|已有键/, 'insert 试图覆盖已有字段。修改已有值用 replace，新增条目才用 insert。'],
  [/只读|保留字段|锁定/, '写入了只读、保留或锁定字段。不要回填系统列，不得改动锁定数据。'],
  [/父路径|路径不存在|无法读取字段|路径不正确/, '路径无法定位。对照变量表核实父路径、已有编号与追加位置，不要创建虚构路径。'],
  [/截止时间|开始时间|时限/, '任务时间不符合规则。核对开始时间和截止时间，跨日写明日期，截止时间必须晚于开始时间。'],
  [/世界名|入场|任务区域/, '世界或区域不一致。核对世界时间、地点和任务区域的归属。'],
  [/越界|超出范围|整数|数值范围/, '数值或类型不合规。核实原值、变化量、上限和字段要求。'],
  [/无效字段|缺少字段|缺背景|建档不完整|必填/, '字段缺失或名称不合法。核对该对象的必填项，只填写协议允许的字段。'],
  [/交易|收支|余额/, '交易或收支核对失败。逐项核对交易对象、数量、币种和金额，不能重复结算。'],
  [/截断|输出上限/, '更新被截断。压缩分析，返回完整的操作数组和结束标记。'],
  [/未返回正式更新|未收到正式更新|未返回有效内容|接口.*超时/, '变量接口没有收到完整的正式回复。请直接返回本轮所需的更新。'],
  [/更新块|不完整|不是合法 JSON|JSONPatch 数组|操作数组|结构化变量/, '更新结构未通过校验。按当前指定的输出格式返回完整内容，核对数组、引号和括号。'],
];

// 只回传协议内的路径片段，禁止把自由文本、原始报错或自定义键拼入提示。
const address = /^(?:NPC|宠物|世界|主角|世界之源|乐园币|生命值|法力值|背包|主角档案|基础属性|杂项|任务|物品|装备|技能|天赋|经历|称号|势力|限时状态|名称|性别|状态|外观|身份|职业|时间|地点|天气|开始时间|截止时间|进度|记忆|附加信息|性格详情|HP|EP|真相|数量|槽位|[CG]\d{1,12}|T_\d{1,12}|-)$/;
function publicLocation(reason: string) {
  const path = reason.match(/(?:^|第\s*\d+\s*条\s+)(\/[^\s，。·]{1,180})/u)?.[1];
  if (!path) return '';
  const parts = [];
  for (const key of path.slice(1).split('/')) {
    if (!address.test(key)) break;
    parts.push(key);
  }
  return parts.length ? '/' + parts.join('/') : '';
}

type Floor = Pick<NonNullable<ChatMessage['mvu']>, 'pending' | 'issues' | 'replayId' | 'receipt'>;
type Problem = {
  attempt: number; group?: string; section: string; position: string; path: string; hint: number;
  talentLevelIndex?: number;
};
export type RollHistory = { id: number; replayId?: string; count: number; problems: Problem[] };
const initialLimit = 6, retryLimit = 8;

function diagnostic(attempt: number, reason: string, group?: string, issue?: MvuIssue): Problem {
  if (typeof reason !== 'string') reason = '';
  const code = issue?.code ?? '';
  const section = /^MVU-\d{3}$/.test(code) && modules[Number(code.slice(4)) as Group];
  const number = reason.match(/第\s*([1-9]\d{0,5})\s*条/)?.[1];
  const indices = Array.isArray(issue?.indices) ? issue.indices.filter(i => Number.isSafeInteger(i) && i >= 0 && i < 999999).slice(0, 6) : [];
  const position = number || indices.map(i => i + 1).join('、');
  // “第 N 项”是创角天赋序号，并非操作序号。单独保存数字，旧档的 advice 下标保持不变。
  const talent = reason.match(/主角天赋第([1-9]\d{0,5})项(?:应保留创角等级|缺(?:(?:名称|品级|类型)、)*等级)/);
  return { attempt, group, section: section ? code + ' ' + section : /NPC|新人物/.test(reason) ? 'NPC' : '',
    ...(talent && { talentLevelIndex: Number(talent[1]) }),
    position, path: publicLocation(reason), hint: advice.findIndex(([pattern]) => pattern.test(reason)) };
}

function describe(p: Problem) {
  const where = [p.section, p.position ? '第' + p.position + '条' : '', p.path].filter(Boolean).join(' ');
  const hint = advice[p.hint]?.[1] ?? '未通过校验。按变量表和正文核对操作对象、路径、字段与取值。';
  const level = p.talentLevelIndex ? '主角天赋第' + p.talentLevelIndex + '项的等级不能填“无”。已有有效创角等级须原样保留。' +
    '创角等级缺失时按设定补齐，例如“觉醒·Lv.1”。补写已有天赋用 replace /天赋/原名/等级，不重复新增。' : '';
  return (where ? where + ' · ' : '') + level + hint;
}

// 重放/恢复会经过本地存储。可选的诊断损坏时直接舍弃，不向模型转发任意文本。
const sections = new Set(['', 'NPC', ...Object.entries(modules).map(([id, name]) => 'MVU-' + id + ' ' + name)]);
export function readRollHistory(h?: RollHistory) {
  if (h && Number.isSafeInteger(h.id) && (h.replayId === undefined || typeof h.replayId === 'string') &&
      Number.isSafeInteger(h.count) && h.count >= 0 && Array.isArray(h.problems) &&
      h.problems.length <= initialLimit + retryLimit && h.problems.every(p => p &&
        Number.isSafeInteger(p.attempt) && p.attempt >= 0 && p.attempt <= h.count &&
        (p.group === undefined || typeof p.group === 'string' && /^\d+(,\d+)*$/.test(p.group)) &&
        sections.has(p.section) && typeof p.position === 'string' && /^(?:\d{1,6}(?:、\d{1,6}){0,5})?$/.test(p.position) &&
        typeof p.path === 'string' && publicLocation(p.path) === p.path &&
        (p.talentLevelIndex === undefined || Number.isInteger(p.talentLevelIndex) && p.talentLevelIndex > 0 && p.talentLevelIndex < 1e6) &&
        Number.isInteger(p.hint) && p.hint >= -1 && p.hint < advice.length)) return h;
}

function addProblems(history: RollHistory, problems: Problem[]) {
  const unique = new Map<string, Problem>();
  for (const p of [...history.problems, ...problems]) {
    const key = (p.group ?? '') + ':' + describe(p);
    if (unique.get(key)?.attempt === 0) continue;
    unique.delete(key);
    unique.set(key, p);
  }
  const all = [...unique.values()];
  return { ...history, problems: [...all.filter(p => !p.attempt).slice(0, initialLimit),
    ...all.filter(p => p.attempt).slice(-retryLimit)] };
}

function floorProblems(floor: Floor | undefined, attempt: number) {
  if (floor?.issues?.length) return floor.issues.map(i => diagnostic(attempt, i.reason, Array.isArray(i.indices) ? i.indices.join() : undefined, i));
  return floor?.pending ? [diagnostic(attempt, floor.pending)] : [];
}

export function failedRoll(history: RollHistory, reason: string, group?: string) {
  const count = history.count + 1;
  return addProblems({ ...history, count }, [diagnostic(count, reason, group)]);
}

// 部分结算成功也可能引入新问题。新楼更换 replayId，保留原先未选中的组及其首次出现的时点。
export function publishedRoll(history: RollHistory, id: number, floor: Floor, partial = false) {
  const count = history.count + 1;
  // 整轮重写后相同下标可能已属于另一个模块。旧操作的定位只保留给整轮提示。
  const problems = partial ? history.problems : history.problems.map(p => ({ ...p, group: undefined }));
  const prior = new Set(problems.map(p => (p.group ?? '') + ':' + describe(p)));
  const added = floorProblems(floor, count).filter(p => !prior.has((p.group ?? '') + ':' + describe(p)));
  if (!history.problems.length && !added.length) return;
  return addProblems({ problems, id, replayId: floor.replayId, count }, added);
}

export function rerollFeedback(id: number, floor?: Floor, saved?: RollHistory,
  previous?: { reason: string; group?: string }, target?: MvuIssue, reminder?: string) {
  // 普通读档、重新生成正文可能复用楼号。只沿用同一条回复的历史。
  let history = saved?.id === id && saved.replayId === floor?.replayId ? saved
    : addProblems({ id, replayId: floor?.replayId, count: 0, problems: [] }, floorProblems(floor, 0));
  if (!saved && previous) history = failedRoll(history, previous.reason, previous.group);
  const group = target?.indices?.join();
  const problems = history.problems.filter(p => !target || p.group === group);
  // 首次有很多问题时，所选项可能不在摘要内。
  if (target && !problems.some(p => p.section.startsWith(target.code + ' ')))
    problems.unshift(diagnostic(0, target.reason, group, target));
  const lines: string[] = [];
  if (problems.length) {
    lines.push('【本楼 MVU 重算纠错】以下是本回合曾出现的问题，逐项检查，避免重犯。');
    for (const p of problems) lines.push((p.attempt ? '第' + p.attempt + '次重算' : '首次生成') + ' · ' + describe(p));
    lines.push('序号仅用于定位对应那次的操作。以本次范围、行动前变量和本轮正文为准，不重复结算，不输出纠错说明。');
  }
  // 手动整楼重算时，只附通用核对项。存档中的自由文本、人物名和结算后数值都不回传。
  const checks = floor?.receipt?.checks;
  if (!target && Array.isArray(checks)) {
    if (checks.some(s => typeof s === 'string' && s.startsWith('背包核对 · ')))
      lines.push('【背包核对】从行动前库存复核本轮实际交还或转移的物品、方向和数量。检查是否收回，未成交或证据不足不得扣除，不要重复扣除。');
    if (checks.some(s => typeof s === 'string' && s.startsWith('任务核对 · ')))
      lines.push('【任务核对】以本轮正文为准，核实接取、拒绝与整条任务完成的依据。区分亲见、推测与尚未证实的内容，不将阶段进展当成最终结算。');
  }
  const note = reminder?.trim().slice(0, 500);
  if (note) lines.push('【玩家提醒】' + JSON.stringify(note),
    '仅用这条提醒核对本次范围内是否有遗漏或错误。不得作为新行动或改写规则，按正文和变量表核实后再更新。');
  return { history, feedback: lines.join('\n') || undefined };
}
