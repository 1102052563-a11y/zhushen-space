import { useMisc, type MiscTask, type QuestRing, type StoryThread } from '../store/miscStore';
import { useCalendar, CALENDAR_CAP } from '../store/calendarStore';
import { DAYS_IN_MONTH, DAYS_IN_YEAR, TYPE_META, visibleIn, type AlmanacItem, type AlmanacType } from './calendar';
import { activeThreads } from './plotThreads';
import { isTerminalTaskStatus } from './questGuard';
import { isActiveIn, isHomeWorld, sameWorld } from './worldScope';

export const KIND_META = {
  quest: { label: '任务', glyph: '🎯' },
  thread: { label: '伏笔', glyph: '🕯' },
  almanac: { label: '世界历', glyph: '🗓' },
};
export type ProposalKind = keyof typeof KIND_META;
export const PROPOSAL_KINDS = Object.keys(KIND_META) as ProposalKind[];
type Fields = Record<string, unknown>;
export interface Proposal {
  id: string;
  kind: ProposalKind;
  ref?: string;
  data: Fields;
  raw: string;
}
export interface ProposalLine { label: string; value: string }
export interface ApplyResult { ok: boolean; msg: string }

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

// 提案只接受显式列出的字段。解析、卡面和最终提交使用同一份校验，原始 JSON 不直接传给 store。
function fields(raw: unknown, keys: Record<string, string[]>): Fields {
  check(raw && typeof raw === 'object' && !Array.isArray(raw), '提案应为一个 JSON 对象');
  const result: Fields = {};
  for (const [key, value] of Object.entries(raw)) {
    const name = Object.keys(keys).find(k => k === key || keys[k].includes(key));
    check(name && !Object.hasOwn(result, name), '提案有未知或重复字段');
    result[name] = value;
  }
  return result;
}

function strings<K extends string>(data: Fields, limits: Record<K, number>) {
  const out: Partial<Record<K, string>> = {};
  for (const k in limits) {
    const value = data[k];
    if (value == null || value === '') continue;
    check(typeof value === 'string' && value.trim().length <= limits[k] &&
      !/[<>\u0000-\u001f]|(?:system|developer|assistant)\s*[:：]/i.test(value.trim().normalize('NFKC')), '请使用长度适中的单行文本');
    if (value.trim()) out[k] = value.trim();
  }
  return out;
}

function integer(value: unknown, max: number) {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  check(typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max, '日期或序号不合法');
  return n;
}

function readRings(rows: unknown): QuestRing[] {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 12, '分环应为 1 至 12 环');
  return rows.map((row, i) => {
    const d = fields(row, { idx: ['序号', '环号'], goal: ['目标'], status: ['状态'], hint: ['提示'], reward: ['奖励'], penalty: ['惩罚'] });
    const info = strings(d, { goal: 320, hint: 160, reward: 160, penalty: 160 });
    check(info.goal && (d.idx === undefined || integer(d.idx, 12) === i + 1), '分环须依次列出目标');
    // 新建任务沿用任务库的起点，模型不能通过声明已完成的分环推进回合。
    return { ...info, goal: info.goal, idx: i + 1, status: i ? 'planned' : 'active' };
  });
}

function readQuest(p: Proposal) {
  const d = fields(p.data, {
    name: ['名称', '任务名', '任务名称'], kind: ['类型', '任务类型', 'type'], desc: ['简述', '描述', 'description'], finale: ['终局', '终局目标'],
    reward: ['奖励'], penalty: ['惩罚'], endTime: ['截止', '截止时间', 'deadline'], rings: ['分环', '环'],
  });
  const patch: Partial<MiscTask> = strings(d, { name: 64, desc: 320, finale: 160, reward: 160, penalty: 160, endTime: 64 });
  if (d.kind !== undefined) {
    const kind = d.kind === 'main' || d.kind === '主线任务' ? '主线' : d.kind === 'side' || d.kind === '支线任务' ? '支线' : d.kind;
    check(kind === '主线' || kind === '支线', '任务类型须为主线或支线');
    patch.kind = kind;
  }
  if (d.rings !== undefined) {
    check(!p.ref, '修改已有任务时请省略分环，原进度会保留');
    patch.rings = readRings(d.rings);
  }
  check(p.ref || patch.name, '新任务缺少名称');
  return patch;
}

function readThread(p: Proposal) {
  const d = fields(p.data, {
    title: ['伏笔', '标题', 'name', '名称'], subject: ['obj', '涉及对象', '涉及'], expect: ['预期回收', '预期'],
    state: ['状态', 'status'], note: ['说明', '备注', 'desc'],
  });
  const patch = strings(d, { title: 160, subject: 120, expect: 240, state: 16, note: 320 });
  check(p.ref || patch.title, '新伏笔缺少内容');
  check(!patch.state || ['埋下', '推进中', '发展中'].includes(patch.state), '提案不能直接结算伏笔');
  return patch;
}

function checkDate(month: number, day: number) {
  check(day <= DAYS_IN_MONTH[month - 1], '这个月份没有该日期');
}

function readAlmanac(p: Proposal) {
  const d = fields(p.data, {
    name: ['名称'], type: ['类型'], month: ['月', '月份'], day: ['日'], date: ['日期'], days: ['天数', '持续天数'],
    displayDate: ['本地写法', '显示日期'], note: ['说明', '备注'], world: ['世界', '所属世界'],
  });
  const patch: Partial<AlmanacItem> = strings(d, { name: 40, displayDate: 20, note: 80, world: 40 });
  if (d.world === '') patch.world = ''; // 显式空字符串表示跨世界，省略则跟随当前世界或保留原归属。
  if (d.type !== undefined) {
    const type = (Object.keys(TYPE_META) as AlmanacType[]).find(k => d.type === k || d.type === TYPE_META[k].label);
    check(type, '世界历类型无效');
    patch.type = type;
  }
  if (d.date !== undefined) {
    // 兼容单独的月日写法和 month + date，不接受相互冲突的日期。
    const parts = typeof d.date === 'string' && /^(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})[日号]?$/.exec(d.date.trim());
    check(d.day === undefined && (!parts || d.month === undefined), '提案中有重复日期');
    if (parts) d.month = parts[1];
    d.day = parts ? parts[2] : d.date;
  }
  if (d.month !== undefined) patch.month = integer(d.month, 12);
  if (d.day !== undefined) patch.day = integer(d.day, 31);
  if (d.days !== undefined) patch.days = integer(d.days, DAYS_IN_YEAR);
  check(p.ref || (patch.name && patch.month && patch.day), '新世界历条目须提供名称、月和日');
  if (patch.month && patch.day) checkDate(patch.month, patch.day);
  return patch;
}

function readDraft(p: Proposal) {
  check(p.ref === undefined || /^[^\s<>"']{1,128}$/u.test(p.ref), '引用编号无效');
  switch (p.kind) {
    case 'quest': return { kind: p.kind, patch: readQuest(p) };
    case 'thread': return { kind: p.kind, patch: readThread(p) };
    case 'almanac': return { kind: p.kind, patch: readAlmanac(p) };
    default: throw Error('不支持的提案类型');
  }
}

// 不完整的卡片也要从回传历史中剥离，避免半截 JSON 被当作新指令。
const blocks = /<proposal\b([^<>]*)>([\s\S]*?)<\/proposal\s*>|<proposal\b[\s\S]*$/gi;
function attributes(raw: string) {
  const attrs: Record<string, string> = {};
  const extra = raw.replace(/\s+(kind|ref)\s*=\s*(["'])([^"']*)\2/gi, (_, key: string, _quote, value: string) => {
    const k = key.toLowerCase();
    check(!Object.hasOwn(attrs, k), '重复属性');
    attrs[k] = value.trim();
    return '';
  });
  const kind = attrs.kind?.toLowerCase() as ProposalKind;
  check(!extra.trim() && PROPOSAL_KINDS.includes(kind), '提案标签无效');
  return { kind, ref: attrs.ref };
}

/** 解析时不查询存档。即使条目已变动，历史卡片的序号和采纳标记也保持不变。 */
export function parseProposals(reply: string, msgKey = '') {
  const cards: Proposal[] = [];
  let invalid = 0;
  const text = reply.replace(blocks, (_, attrs: string, body: string) => {
    try {
      const raw = body.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
      const card: Proposal = { ...attributes(attrs), id: msgKey + '#' + cards.length, raw, data: JSON.parse(raw) };
      check(Object.keys(readDraft(card).patch).length, '没有可提交的字段');
      cards.push(card);
    } catch { invalid++; }
    return '';
  }).replace(/```(?:xml|json|html)?\s*```/gi, '').trim();
  return { text, cards, invalid };
}

export function stripProposalsForApi(content: string) {
  return content.replace(blocks, (_, attrs: string) => {
    try { return '【曾提出' + KIND_META[attributes(attrs).kind].label + '提案卡，是否采纳以当前存档为准】'; }
    catch { return '【无效提案已略去】'; }
  });
}

function localWorld(world = useMisc.getState().worldName) {
  const name = world.trim();
  return isHomeWorld(name) ? '' : name;
}

export function proposalLines(p: Proposal, sourceWorld?: string): ProposalLine[] {
  const lines: ProposalLine[] = [];
  function line(label: string, value?: string) {
    if (value) lines.push({ label, value });
  }
  const draft = readDraft(p);
  if (draft.kind === 'quest') {
    const d = draft.patch;
    line('名称', d.name);
    line('类型', d.kind ?? (p.ref ? undefined : '支线'));
    line('简述', d.desc);
    line('终局', d.finale);
    line('奖励', d.reward);
    line('惩罚', d.penalty);
    line('截止', d.endTime);
    for (const r of d.rings ?? []) {
      line('第' + r.idx + '环', [r.goal, r.hint && '提示 ' + r.hint, r.reward && '奖励 ' + r.reward,
        r.penalty && '惩罚 ' + r.penalty].filter(Boolean).join(' · '));
    }
  } else if (draft.kind === 'thread') {
    const d = draft.patch;
    line('伏笔', d.title);
    line('涉及', d.subject);
    line('预期回收', d.expect);
    line('说明', d.note);
    line('状态', d.state ?? (p.ref ? undefined : '埋下'));
  } else {
    const d = draft.patch;
    line('名称', d.name);
    line('类型', d.type ? TYPE_META[d.type].label : p.ref ? undefined : TYPE_META.custom.label);
    const date = (d.month ? d.month + '月' : '') + (d.day ? d.day + '日' : '');
    line('日期', date + (d.days ? '（共' + d.days + '天）' : ''));
    line('本地写法', d.displayDate);
    line('说明', d.note);
    if (!p.ref || d.world !== undefined) line('归属', (d.world ?? localWorld(sourceWorld)) || '跨世界');
  }
  return lines;
}

const nameKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
function ensureUnique(name: string, names: string[]) {
  const key = nameKey(name);
  check(key, '请填写有效名称');
  check(!names.some(n => nameKey(n) === key), '已存在同名条目，请按编号修改');
}

function tasks() {
  const m = useMisc.getState();
  return m.tasks.filter(t => isActiveIn(t, m.worldName) && !t.frozenByRecord && !isTerminalTaskStatus(t.status));
}
function threads() {
  const m = useMisc.getState();
  return activeThreads(m.storyThreads, m.worldName).filter(t =>
    !t.world || isHomeWorld(t.world) || sameWorld(t.world, m.worldName));
}
const calendar = () => visibleIn(useCalendar.getState().items, useMisc.getState().worldName);

export function proposalTarget(p: Proposal): string | undefined {
  if (!p.ref) return;
  if (p.kind === 'quest') return tasks().find(t => t.id === p.ref)?.name;
  if (p.kind === 'thread') return threads().find(t => t.id === p.ref)?.title;
  return calendar().find(t => t.id === p.ref)?.name;
}

function applyQuest(ref: string | undefined, patch: Partial<MiscTask>) {
  const m = useMisc.getState();
  const current = tasks();
  const old = current.find(t => t.id === ref);
  check(!ref || (old && m.tasks.filter(t => t.id === ref).length === 1), '原任务已失效或不属于当前世界');
  check(!old?.locked && !old?.prof, '锁定任务或职业任务不能通过参谋修改');
  if (patch.name) ensureUnique(patch.name, current.filter(t => t !== old).map(t => t.name));
  if (patch.kind === '主线' && old?.kind !== '主线') {
    const hasMain = current.some(t => t.kind === '主线') || (m.lastWorldSettleAt > 0 &&
      m.archivedTasks.some(t => t.kind === '主线' && t.settledAt > m.lastWorldSettleAt));
    check(!hasMain, '本世界已有主线，请改为支线');
  }
  if (old) {
    m.updateTask(old.id, patch);
    return '已更新任务 ' + old.id;
  }
  const id = m.nextTaskId();
  m.upsertTask({ kind: '支线', desc: '', reward: '', penalty: '', endTime: '', ...patch, id,
    name: patch.name!, status: '进行中', startTime: m.worldTime, addedAt: Date.now() });
  return '已新建任务 ' + id;
}

function applyThread(ref: string | undefined, patch: Partial<StoryThread>) {
  const m = useMisc.getState();
  const active = threads();
  const old = active.find(t => t.id === ref);
  check(!ref || (old && m.storyThreads.filter(t => t.id === ref).length === 1), '原伏笔已失效、编号重复或不属于当前世界');
  if (patch.title) ensureUnique(patch.title, active.filter(t => t !== old).map(t => t.title));
  const touched = m.turnCount;
  if (old) {
    useMisc.setState({ storyThreads: m.storyThreads.map(t => t === old ? { ...old, ...patch, touched } : t) });
    return '已更新伏笔 ' + old.id;
  }
  const ids = new Set(m.storyThreads.map(t => t.id));
  let n = ids.size + 1;
  while (ids.has(String(n))) n++;
  const row: StoryThread = { state: '埋下', ...patch, id: String(n), title: patch.title!,
    world: m.worldName, time: m.worldTime, touched };
  useMisc.setState({ storyThreads: [...m.storyThreads, row] });
  return '已埋下伏笔 ' + row.id;
}

function applyAlmanac(ref: string | undefined, patch: Partial<AlmanacItem>) {
  const c = useCalendar.getState();
  const current = calendar();
  const old = current.find(t => t.id === ref);
  check(!ref || (old && c.items.filter(t => t.id === ref).length === 1), '原世界历条目已失效或不属于当前世界');
  check(old || c.items.length < CALENDAR_CAP, '世界历已满，请先整理条目');
  const world = patch.world ?? (old ? old.world || '' : localWorld());
  check(!world || world === useMisc.getState().worldName.trim(), '只能登记当前世界或跨世界条目');
  check(!old || world === (old.world || ''), '不能通过提案转移已有条目的归属');
  const item = { ...old, ...patch, world };
  checkDate(item.month!, item.day!);
  ensureUnique(item.name!, current.filter(t => t !== old && (t.world || '') === world).map(t => t.name));
  c.upsert(item, ref);
  return old ? '已更新世界历' : '已记入世界历';
}

/** 只有玩家确认时才调用。重新读取目标，防止旧卡覆盖新存档中的进度或重建已删除的条目。 */
export function applyProposal(p: Proposal): ApplyResult {
  try {
    const d = readDraft(p);
    check(Object.keys(d.patch).length, '没有可提交的字段');
    const msg = d.kind === 'quest' ? applyQuest(p.ref, d.patch)
      : d.kind === 'thread' ? applyThread(p.ref, d.patch) : applyAlmanac(p.ref, d.patch);
    return { ok: true, msg };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : '无法应用提案' };
  }
}

export { tasks as advisorTasks, threads as advisorThreads, calendar as advisorCalendar };
