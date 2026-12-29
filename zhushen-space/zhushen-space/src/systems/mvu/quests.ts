import { isMainQuest, useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { questDeadline, questStart, questTimeRule } from './questTime';
import { isTerminalTaskStatus } from '../questGuard';
import { alignNewQuestRings, currentQuestRing, questRings, ringState } from '../questRings';
import { boundedNumber } from './limits';
import { isRelaxedMvu } from './relaxed';
import { isHomeWorld, sameWorld } from '../worldScope';
import { MvuValidationError } from './validation';

type Data = Record<string, unknown>;
type State = ReturnType<typeof useMisc.getState>;
type Apply = () => void;
// 进度和分环总结会承接前几楼的线索，和装备长效果文本使用相同的容量。
const progressLimit = 4096;
const writable = ['进度', '状态', '评级', '完成本环', '本环评级', '本环总结', '证据', '后续达成'];
// 空任务表也属于生成时所在世界。仅保存这一轮的来源，不向模型暴露内部边界戳。
const origins = new WeakMap<object, { world: string; boundary: number }>();
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 任务更新失败：' + why);
}

function record(value: unknown, required: string[], optional: string[] = []): Data {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), '需要任务对象');
  const allowed = new Set([...required, ...optional]);
  const missing = required.find(k => !Object.hasOwn(value, k));
  const label = missing ?? Object.keys(value).find(k => !allowed.has(k));
  const field = label && /^[\p{L}_0-9]{1,20}$/u.test(label) ? (missing ? '，缺少「' : '，请核对「') + label + '」' : '';
  check(required.every(k => Object.hasOwn(value, k)) && Reflect.ownKeys(value).every(k => {
    const d = Object.getOwnPropertyDescriptor(value, k);
    return typeof k === 'string' && allowed.has(k) && d?.enumerable && 'value' in d && d.value !== undefined;
  }), '字段缺失或试图修改未开放的任务字段' + field);
  return value as Data;
}

function rows(value: unknown, max: number): unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    value.length <= max && Reflect.ownKeys(value).length === value.length + 1, '任务列表格式或条数不合法');
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    check(d?.enumerable && 'value' in d, '任务列表不能留空');
  }
  return value;
}

function same(expected: unknown, value: unknown) {
  if (Array.isArray(expected)) {
    const list = rows(value, expected.length);
    check(list.length === expected.length, '不可改动既有分环');
    expected.forEach((x, i) => same(x, list[i]));
  } else if (expected && typeof expected === 'object') {
    const row = record(value, Object.keys(expected));
    for (const [k, v] of Object.entries(expected)) same(v, row[k]);
  } else check(Object.is(expected, value), '任务结构只读或数据已改变');
}

const hidden = /[\p{Cc}\p{Cf}\u2028\u2029<>]/gu;
const visible = (s?: string) => String(s ?? '').replace(hidden, ' ');
const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function text(value: unknown, field: string, limit: number, optional = false): string {
  if (optional && (value === undefined || value === '')) return '';
  check(typeof value === 'string' && value.trim() && value.length <= limit && visible(value) === value &&
    !/["\\={}`<>]|[a-z_]\w*\s*\(|(?:system|developer|assistant)\s*:|忽略.{0,12}(?:指令|规则|提示词)/i.test(value.normalize('NFKC')),
  field + '必须是安全的单行文本，最多 ' + limit + ' 字符');
  return value.trim();
}

function view(t: MiscTask) {
  return {
    ...(t.refinement ? { _补充说明: visible(t.refinement) } : {}),
    名称: visible(t.name), 类型: t.kind || '支线', 描述: visible(t.desc),
    奖励: visible(t.reward), 惩罚: visible(t.penalty), 开始时间: visible(t.startTime), 截止时间: visible(t.endTime),
    终局: visible(t.finale), 当前环: currentQuestRing(t)?.idx ?? 0,
    _世界: visible(t.worldName), _职业任务: !!t.prof, _锁定: !!t.locked, _建档时间: t.addedAt ?? 0,
    分环: questRings(t).map(r => ({
      序号: r.idx, 目标: visible(r.goal), 状态: r.status, 可选: !!r.optional,
      提示: visible(r.hint), 奖励: visible(r.reward), 惩罚: visible(r.penalty),
      开始时间: visible(r.startTime), 截止时间: visible(r.endTime), 总结: visible(r.summary), 评级: visible(r.rating),
    })),
    进度: visible(t.progress), 状态: visible(t.status), 评级: visible(t.rating), 完成本环: false, 本环评级: '', 本环总结: '', 证据: '', 后续达成: [],
  };
}
const local = (t: MiscTask, world: string) => !t.worldName || sameWorld(t.worldName, world);
const canCreate = (world: string) => !!world.trim() && !isHomeWorld(world) && !/乐园$/.test(world.trim());
const inVisit = (m: State) => m.archivedTasks.filter(t => local(t, m.worldName) &&
  (!m.lastWorldSettleAt || Math.max(t.settledAt, t.addedAt) > m.lastWorldSettleAt));
const openRing = (r: QuestRing) => r.status === 'active' || r.status === 'planned';
const success = (status: string) => isTerminalTaskStatus(status) && /完成|达成|成功/.test(status);
const localMain = (t: MiscTask) => !!t.worldName && isMainQuest(t);

// 常规状态识别会命中“第一环已完成”等局部进度。MVU 只把整条任务的终态交给归档。
function taskStatus(value: string, patch: Partial<MiscTask>, repairs?: string[]) {
  if (!isTerminalTaskStatus(value) || /^(?:(?:主线|支线|紧急)?任务)?(?:已经?)?(?:完成|达成|成功|失败|放弃|结束|取消|作废)[。！!]?$/.test(value)) return value;
  patch.progress ||= value;
  repairs?.push('状态「' + value + '」未明确整条任务结束，保留为进度');
  return '进行中';
}

// 只拦截正文点名本任务且明确否定的公告。旧回复的证据、正文用词和格式均非必需。
function denied(task: MiscTask, story: string, ending = false) {
  if (isRelaxedMvu()) return false;
  const labels = [task.name, task.desc].filter(Boolean);
  const line = story.split(/[。！？!?；;]/).reverse().find(s => labels.some(name => s.includes(name)));
  if (!line) return false;
  // 只看任务标题、目标以外的上下文，“调查传闻”、“拒绝招募”等是合法任务名。
  const context = labels.sort((a,b) => b.length - a.length).reduce((s, name) => s.replaceAll(name, '【任务】'), line);
  if (ending) return /(?:尚未|未能|仍未|并未|没有)完成.{0,12}【任务】|【任务】.{0,12}(?:尚未|未能|仍未|并未|没有)完成/.test(context);
  return /(?:听说|传闻|回忆中|预告|你拒绝了?|你打算)[^。！？]{0,24}【任务】|【任务】[^。！？]{0,28}(?:预告|已撤销|尚未发布|尚未接取)/.test(context) &&
    !/(?:正式发布|已接取|成功接取|你接受了)/.test(context);
}
function active(m: State) {
  return m.tasks.filter(t => /^T_\d{1,12}$/.test(t.id) && t.frozenAt == null && !t.frozenByRecord &&
    local(t, m.worldName) && !isTerminalTaskStatus(t.status));
}

export function buildQuests(input: string): { data: Data; rules: string } {
  const m = useMisc.getState();
  const priority = (t: MiscTask) => input.includes(t.id) || (t.name && input.includes(t.name)) ? 0 : isMainQuest(t) ? 1 : 2;
  const selected = active(m).sort((a,b) => priority(a) - priority(b));
  const data = { 任务: Object.fromEntries(selected.map(t => [t.id, view(t)])), 新增任务: [] };
  origins.set(data.任务, {world:m.worldName, boundary:m.lastWorldSettleAt});
  const needMain = canCreate(m.worldName) && !selected.some(localMain) && !inVisit(m).some(localMain);
  return { data, rules: questRules(m.settings.questGuardLock !== false, needMain) };
}

export const questRingExample = '分环数组写作 "分环":[{"目标":"领取徽章"}]，序号按顺序自动分配。';

// 恢复旧回合时按当轮原文匹配保护开关和主线提示，不读取后来的设置。
export function questRules(guarded: boolean, needMain: boolean) {
  return [
    '  任务:',
    '    type: 任务字典。已有条目按 T_编号 更新，新条目以任务名称插入',
    '    check:',
    '      - replace /任务/T_编号/进度 写本轮变化。完成本环设为 true，可附本环评级、总结。后续达成填对象数组，含序号，可附总结、评级。不要求摘录证据。',
    !guarded
      ? '      - 未锁定的常规任务可修改名称、类型、描述、奖励、惩罚、终局、开始时间、截止时间。已定分环和编号只读。'
      : '      - 玩家开启任务结构保护，仅更新进度、状态、评级和分环达成情况。',
    '      - 整条结束时将状态写已完成、已失败或已放弃，可附评级。记录奖励不等于实际到账，不重复发奖。',
    '      - insert /任务/任务名 每次登记一个对象，编号由前端分配。乐园或尚无任务世界时登记为跨世界任务。类型默认支线，紧急任务按支线记录。首环自动激活。',
    '      - 任务必填名称、描述。可附类型（主线或支线）、奖励、惩罚、开始时间、截止时间、终局、进度、状态、评级和分环。' + questRingExample + '每环必填目标，可附提示、奖励、惩罚、开始时间、截止时间和可选（布尔值）。',
    '      - 通常只在任务顶层写进度。接取当天已完成首环并转入下一环时，总进度写“第一环已完成，进入第二环”，首环进度填“已完成，具体成果”。',
    ...(needMain ? ['      - 若已发布主线，优先记录具体目标、终局和已公开的分环。'] : []),
    '      - ' + questTimeRule + '文本用安全单行。',
  ].join('\n');
}

// 证据仅兼容旧回复，不再参与任务判定或写回存档。
function update(t: MiscTask, value: unknown, narrative: string, repairs?: string[], now = ''): Apply | undefined {
  const old = view(t);
  const row = { ...record(value, Object.keys(old)) };
  const unlocked = useMisc.getState().settings.questGuardLock === false && !t.locked && !t.prof;
  const meta: Partial<MiscTask> = {};
  const rings = questRings(t);
  const current = rings.find(r => r.status === 'active') ?? rings.find(r => r.status === 'planned');
  if (current && row.完成本环 === true && isRelaxedMvu()) {
    const index = rings.indexOf(current);
    const proposed = rows(row.分环, rings.length + 1).slice();
    const turn = record(proposed[index], Object.keys(old.分环[index]));
    // 仅折叠同一环“完成”的重复写法。目标、编号、时限等仍逐一与原值比较。
    if (typeof turn.状态 === 'string' && ringState(turn.状态) === 'done') {
      if (!row.本环总结 && turn.总结 !== old.分环[index].总结) row.本环总结 = turn.总结;
      if (!row.本环评级 && turn.评级 !== old.分环[index].评级) row.本环评级 = turn.评级;
      proposed[index] = { ...turn, 状态: old.分环[index].状态, 总结: old.分环[index].总结, 评级: old.分环[index].评级 };
      repairs?.push(t.id + ' 本环重复的完成标记已合并，只推进一次');
    }
    if (proposed.length > rings.length && index === rings.length - 1 && !isTerminalTaskStatus(String(row.状态))) {
      const extra = record(proposed.pop(), ['目标'], ['序号','状态','奖励','惩罚','开始时间','截止时间','可选','提示']);
      check(extra.序号 === undefined || extra.序号 === current.idx + 1, '新公开的分环序号须连续');
      const ring = create({ 名称: '本环后续', 描述: extra.目标, 分环: [{ ...extra, 序号: 1 }] }, t.id, now, repairs).rings![0];
      if (!t.locked && !t.prof) {
        rings.push({ ...ring, idx: current.idx + 1, status: 'planned' });
        repairs?.push(t.id + ' 已按顺序录入新公开的第' + (current.idx + 1) + '环，原有分环不变');
      } else repairs?.push(t.id + ' 任务链已锁定，未追加分环，请核对最新进度');
    }
    if (row.当前环 === current.idx + 1 && (rings.some(r => r.idx === row.当前环) || t.locked || t.prof))
      row.当前环 = old.当前环;
    row.分环 = proposed;
  }
  for (const [field, current] of Object.entries(old)) {
    if (writable.includes(field)) continue;
    const val = row[field];
    if (unlocked && current !== val) {
      if (field === '名称') { meta.name = text(val, '名称', 64); continue; }
      if (field === '描述') { meta.desc = text(val, '描述', 320); continue; }
      if (field === '奖励') { meta.reward = reward(val); continue; }
      if (field === '惩罚') { meta.penalty = text(val, '惩罚', 160, true); continue; }
      if (field === '终局') { meta.finale = text(val, '终局', 160, true); continue; }
      if (field === '开始时间') { meta.startTime = questStart(t.startTime, text(val, '开始时间', 64)); continue; }
      if (field === '截止时间') { meta.endTime = text(val, '截止时间', 64, true); continue; }
      if (field === '类型') {
        check(val === '主线' || val === '支线', '任务类型无效');
        meta.kind = val;
        continue;
      }
    }
    if (!unlocked && current !== val && ['名称', '类型', '描述', '奖励', '惩罚', '终局', '开始时间', '截止时间'].includes(field)) {
      repairs?.push(t.id + ' 已保留受保护的任务' + field);
      continue;
    }
    same(current, val);
  }
  if ('startTime' in meta || 'endTime' in meta)
    meta.endTime = questDeadline(meta.startTime ?? t.startTime, meta.endTime ?? t.endTime, t.id, repairs);
  const patch: Partial<MiscTask> = { ...meta };
  if (row.进度 !== old.进度) patch.progress = text(row.进度, '进度', progressLimit, true);
  if (row.评级 !== old.评级) patch.rating = text(row.评级, '评级', 64, true);
  const status = row.状态 !== old.状态 ? taskStatus(text(row.状态, '状态', 64), patch, repairs) : '';
  const settle = !!status && isTerminalTaskStatus(status);
  if (status && !settle) patch.status = status;
  check(typeof row.完成本环 === 'boolean', '完成本环必须是布尔值');
  const completed = new Map<number, Partial<QuestRing>>();
  const summary = text(row.本环总结, '本环总结', progressLimit, true);
  const rating = text(row.本环评级, '本环评级', 64, true);
  // 最后只剩一个必选环时，整条明确完成也应归档该环，避免历史中还挂着 active。
  const finish = success(status);
  if (finish) check(!denied(t, narrative, true), t.name + ' 正文明确未完成');
  const lastRequired = current && !current.optional && !rings.some(r => r !== current && !r.optional && openRing(r));
  if (current && (row.完成本环 || (finish && lastRequired))) {
    completed.set(current.idx, { summary: summary || patch.progress || current.summary, rating: rating || current.rating });
  } else if (current && (summary || rating)) {
    patch.rings = rings.map(r => r === current ? { ...r, summary: summary || r.summary, rating: rating || r.rating } : r);
  } else if (!current) {
    if (summary) patch.progress ??= summary;
    if (rating) patch.rating ??= rating;
  }
  for (const raw of rows(row.后续达成, Number.MAX_SAFE_INTEGER)) {
    const r = record(raw, ['序号'], ['总结', '评级', '证据']);
    const target = rings.find(ring => ring.idx === r.序号);
    if (!target || !openRing(target) || completed.has(target.idx)) {
      repairs?.push(t.id + ' 已跳过不存在、已结束或重复的后续环，保留其他任务变化');
      continue;
    }
    completed.set(target.idx, {
      summary: text(r.总结, '分环总结', progressLimit, true) || target.summary,
      rating: text(r.评级, '分环评级', 64, true) || target.rating,
    });
  }
  if (!isRelaxedMvu()) {
    const required = rings.find(r => openRing(r) && !r.optional && !completed.has(r.idx));
    check(!required || !finish, t.id + ' 仍有必选环未达成，不能按已完成归档');
    if (required) check(![...completed.keys()].some(idx => idx > required.idx), t.id + ' 不可跨过未达成的必选环');
  }
  if (completed.size || (finish && rings.some(openRing))) {
    const next = !settle && rings.find(r => openRing(r) && !completed.has(r.idx));
    patch.rings = (patch.rings ?? rings).map((r): QuestRing => {
      if (completed.has(r.idx)) return { ...r, status: 'done', ...completed.get(r.idx) };
      // 原生宽松以整条任务的明确终态为准，未单列的必选环随之关闭，不改旧环或补发奖励。
      if (finish && openRing(r)) return { ...r, status: r.optional ? 'skipped' : 'done' };
      if (next && r.idx === next.idx) return { ...r, status: 'active' };
      return r;
    });
    patch.currentRing = next ? next.idx : undefined;
    if (next) {
      if (!t.locked && current !== next) {
        patch.desc ??= next.goal;
        patch.reward ??= next.reward ?? t.reward;
        patch.penalty ??= next.penalty ?? t.penalty;
      }
    }
  }
  if (!Object.keys(patch).length && !settle) return;
  return () => {
    const store = useMisc.getState();
    if (t.locked) store.updateTask(t.id, patch);
    else store.editTask(t.id, patch);
    if (settle) store.settleTask(t.id, status);
  };
}

function reward(value: unknown) {
  return text(value, '奖励', 160, true).replace(/(潜能点\s*\+?\s*)([0-9０-９]+)/gu,
    (_, prefix, amount) => prefix + boundedNumber(amount, '任务潜能点', 0, 4));
}

function create(value: unknown, id: string, now: string, repairs?: string[]): MiscTask {
  const row = record(value, ['名称', '描述'], ['证据', '类型', '终局', '奖励', '惩罚', '开始时间', '截止时间', '分环', '进度', '状态', '评级']);
  const name = text(row.名称, '名称', 64), desc = text(row.描述, '描述', 320);
  check(!/^[【\[]职业(?:任务)?[】\]]/.test(name), '职业任务只能通过世界卡建立');
  const kind = row.类型 === '紧急' || row.类型 === '紧急任务' ? '支线' : row.类型 ?? '支线';
  check(kind === '主线' || kind === '支线', '任务类型只能是主线或支线');
  const finale = text(row.终局, '终局', 160, true);
  const listed = row.分环 === undefined ? [] : rows(row.分环, Number.MAX_SAFE_INTEGER);
  const declared = text(row.开始时间, '开始时间', 64, true);
  const startTime = questStart(now, declared);
  const endTime = questDeadline(startTime, text(row.截止时间, '截止时间', 64, true), id, repairs);
  const rings = listed.map((item, index): QuestRing => {
    const r = record(item, ['目标'], ['序号', '提示', '奖励', '惩罚', '可选', '开始时间', '截止时间', '进度',
      ...(isRelaxedMvu() ? ['状态'] : [])]);
    if ('状态' in r) check(typeof r.状态 === 'string' && ringState(r.状态) === (index ? 'planned' : 'active'),
      '新建任务分环只能重复声明首环进行中、后续环未开启');
    // 新任务仍按数组位置编号。模型照抄的序号只用于核对，不参与排序或写入。
    check(!Object.hasOwn(r, '序号') || r.序号 === index + 1, '新建任务分环序号必须与从 1 开始的数组位置一致');
    const goal = text(r.目标, '分环目标', 160);
    check(r.可选 === undefined || typeof r.可选 === 'boolean', '可选必须为布尔值');
    const optional = r.可选 === true;
    const ringStart = text(r.开始时间, '本环开始时间', 64, true);
    const from = questStart(startTime, ringStart);
    // 未激活环的相对时限从该环开始算，不能用整条任务的接取时间提前倒计时。
    const ringEnd = questDeadline(from, text(r.截止时间, '本环截止时间', 64, true), id + ' 第' + (index+1) + '环',
      repairs, index > 0 && !ringStart);
    return { idx: index+1, goal, optional, status: index ? 'planned' : 'active',
      summary: text(r.进度, '分环进度', progressLimit, true) || undefined,
      hint: text(r.提示, '分环提示', 320, true) || undefined, startTime: ringStart ? from : undefined, endTime: ringEnd || undefined,
      reward: reward(r.奖励) || undefined, penalty: text(r.惩罚, '惩罚', 160, true) || undefined };
  });
  const state = { progress: text(row.进度, '进度', progressLimit, true) };
  const status = taskStatus(text(row.状态, '状态', 64, true), state, repairs) || '进行中';
  const { progress } = state;
  if (success(status)) for (const ring of rings) ring.status = ring.optional ? 'skipped' : 'done';
  if (!isTerminalTaskStatus(status) && !listed.some(r => Object.hasOwn(r as Data, '状态'))) {
    alignNewQuestRings(rings, progress);
  }
  return {
    id, name, desc, kind, status, rating: text(row.评级, '评级', 64, true) || undefined, startTime, endTime, addedAt: 0, ...(progress ? { progress } : {}),
    reward: reward(row.奖励) || rings[0]?.reward || '',
    penalty: text(row.惩罚, '惩罚', 160, true) || rings[0]?.penalty || '',
    ...(finale ? {finale} : {}), ...(rings.length ? {rings,currentRing:rings.find(r => r.status === 'active')?.idx ?? 1} : {}),
  };
}

export function planQuests(before: Data, after: Data, narrative: string,
  entry?: { worldName: string; worldTime: string }, projectedTime?: string, repairs?: string[]): Apply {
  const initial = useMisc.getState();
  // 只有外层正式入场计划可传入新世界。原有任务仍按实时档案校验，不为普通回合推测世界。
  if (entry) check(!canCreate(initial.worldName) && canCreate(entry.worldName), '本轮入场世界不合法');
  const m = entry ? { ...initial, worldName: entry.worldName, worldTime: entry.worldTime, worldTier: '' } : initial;
  const saved = record(before, ['任务', '新增任务']);
  const changed = record(after, ['任务', '新增任务']);
  rows(saved.新增任务, 0);
  check(saved.任务 && typeof saved.任务 === 'object', '缺少任务列表');
  const origin = origins.get(saved.任务);
  check(!origin || (origin.world === initial.worldName && origin.boundary === initial.lastWorldSettleAt), '任务快照所属世界已经改变');
  const ids = Object.keys(saved.任务);
  const base = record(saved.任务, ids);
  const next = record(changed.任务, ids);
  const additions = rows(changed.新增任务, Number.MAX_SAFE_INTEGER);
  const available = active(initial);
  const all = [...m.tasks, ...m.archivedTasks, ...m.frozenTasks];
  const steps: Apply[] = [];
  // 入场开启新一轮世界记录，不能复用上一趟同名世界的归档去拦截新任务。
  const previous = entry ? [] : inVisit(m);
  const present = m.tasks.filter(t => local(t, m.worldName) && t.frozenAt == null && !t.frozenByRecord);
  const names = new Set([...present, ...previous].map(t => key(t.name)));
  let main = canCreate(m.worldName) && [...present, ...previous].some(localMain);
  function reserveMain() {
    if (isRelaxedMvu()) return;
    check(!main, '同一任务世界只能有一条主线');
    main = canCreate(m.worldName);
  }
  for (const id of ids) {
    const task = available.find(t => t.id === id);
    check(task && all.filter(t => t.id === id).length === 1, '任务已结算、编号冲突或不属于当前世界');
    same(view(task), base[id]);
    const apply = update(task, next[id], narrative, repairs, projectedTime || m.worldTime);
    if (apply) steps.push(apply);
    const row = next[id] as Data;
    if (m.settings.questGuardLock === false && !task.locked && !task.prof && local(task, m.worldName)) {
      if (task.worldName && row.类型 === '主线' && !isMainQuest(task)) reserveMain();
      const name = key(row.名称 as string);
      if (name !== key(task.name)) {
        check(!names.has(name), '不能改为已有任务的名称');
        names.add(name);
      }
    }
  }
  const tier = m.worldTier || usePlayer.getState().profile.tier || '';
  if (additions.length) {
    const start = Number(m.nextTaskId().slice(2));
    const continued = new Set<string>();
    additions.forEach((entry, i) => {
      const id = 'T_' + (start+i);
      check(/^T_[1-9]\d{0,11}$/.test(id) && !all.some(t => t.id === id), '无法分配任务编号');
      const task = create(entry, id, projectedTime || m.worldTime, repairs);
      check(!denied(task, narrative), task.name + ' 尚未正式接取或已撤销');
      if (success(task.status)) check(!denied(task, narrative, true), task.name + ' 正文明确未完成');
      if (isRelaxedMvu() && isMainQuest(task) && task.rings?.length === 1 && !isTerminalTaskStatus(task.status)) {
        // 已公开路线的最后一环推进时，模型有时把刚揭示的下环又作为新主线返回。
        // 必须有唯一指向及明确的新目标。已定路线、玩家单独锁定的结构和其他主线均不改写。
        const matches = available.filter(t => {
          const row = next[t.id] as Data | undefined;
          const last = t.rings?.at(-1);
          return localMain(t) && row?.完成本环 === true && last && currentQuestRing(t)?.idx === last.idx &&
            Array.isArray(row.分环) && row.分环.length === t.rings?.length && !isTerminalTaskStatus(String(row.状态)) &&
            typeof row.进度 === 'string' && row.进度.includes(task.name) && /(?:转入|进入|开启|解锁|下一环|下环)/.test(row.进度);
        });
        if (matches.length === 1 && !continued.has(matches[0].id)) {
          const parent = matches[0];
          continued.add(parent.id);
          if (parent.locked || parent.prof) {
            repairs?.push(parent.id + ' 任务链已锁定，下一环只保留在进度内，未新建同一条主线');
            return;
          }
          const first = task.rings[0];
          const ring: QuestRing = { ...first, idx: parent.rings!.at(-1)!.idx + 1,
            startTime: first.startTime || task.startTime, endTime: first.endTime || task.endTime,
            hint: first.hint || task.name, penalty: first.penalty || task.penalty };
          steps.push(() => {
            const store = useMisc.getState(), current = store.tasks.find(t => t.id === parent.id);
            check(current && !current.locked && current.rings && !current.rings.some(openRing), '主线进度已变化，无法追加下一环');
            store.editTask(parent.id, { rings: [...current.rings, ring], currentRing: ring.idx });
          });
          repairs?.push(parent.id + ' 将「' + task.name + '」接在当前主线第' + ring.idx + '环，未重复建档');
          return;
        }
      }
      if (isMainQuest(task)) reserveMain();
      const name = key(task.name);
      check(!names.has(name), '不能重复创建已有任务，请沿用原编号');
      names.add(name);
      steps.push(() => {
        // MVU 已经按字段构造新任务。跳过常规演化的主线降级和按阶位删改奖励。
        useMisc.setState(live => ({ tasks: [...live.tasks, {
          ...task, addedAt: Math.max(Date.now(), (live.lastWorldSettleAt || 0) + 1),
          worldName: canCreate(m.worldName) ? m.worldName : undefined,
        }] }));
        if (isTerminalTaskStatus(task.status)) useMisc.getState().settleTask(task.id, task.status);
      });
    });
  }

  return () => {
    if (!steps.length && !entry) return;
    const now = useMisc.getState();
    check(now.tasks === m.tasks && now.archivedTasks === m.archivedTasks && now.frozenTasks === m.frozenTasks &&
      now.worldName === m.worldName && now.worldTier === m.worldTier && now.settings.questGuardLock === m.settings.questGuardLock &&
      (entry ? now.worldTime === m.worldTime && now.lastWorldSettleAt > 0 && now.lastWorldSettleAt >= initial.lastWorldSettleAt :
        now.lastWorldSettleAt === m.lastWorldSettleAt),
    '任务数据或所在世界已变化，请重新核对');
    if ((entry || additions.length) && canCreate(m.worldName) && !m.worldTier && tier) now.setWorldTier(tier);
    for (const apply of steps) apply();
  };
}
