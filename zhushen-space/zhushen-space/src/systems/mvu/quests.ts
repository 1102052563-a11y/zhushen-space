import { isMainQuest, useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { compareWorldTimes, parseWorldTime } from '../evoGuard';
import {
  evidenceAnchored, gateNewAiTask, gateRingAdvance, gateRingsPatch, gateTaskSettle, isAdvancedNotice, isTerminalTaskStatus,
} from '../questGuard';
import { isHomeWorld, sameWorld } from '../worldScope';
import { narrativeEventView, pendingDerivations } from '../worldEvent';
import { MvuValidationError } from './validation';

type Data = Record<string, unknown>;
type State = ReturnType<typeof useMisc.getState>;
type Apply = () => void;
const writable = ['进度', '状态', '评级', '完成本环', '本环评级', '本环总结', '证据', '后续达成'];
const jumpLimit = (settings: State['settings']) => settings.questAdvanceGate === false ? 0 : settings.questRingJumpMax ?? 1;
// 空任务表也属于生成时所在世界。仅保存这一轮的来源，不向模型暴露内部边界戳。
const origins = new WeakMap<object, { world: string; boundary: number }>();
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 任务更新失败：' + why);
}

function record(value: unknown, required: string[], optional: string[] = []): Data {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), '需要任务对象');
  const allowed = new Set([...required, ...optional]);
  check(required.every(k => Object.hasOwn(value, k)) && Reflect.ownKeys(value).every(k => {
    const d = Object.getOwnPropertyDescriptor(value, k);
    return typeof k === 'string' && allowed.has(k) && d?.enumerable && 'value' in d && d.value !== undefined;
  }), '字段缺失或试图修改未开放的任务字段');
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
    名称: visible(t.name), 类型: t.kind || '支线', 描述: visible(t.desc),
    奖励: visible(t.reward), 惩罚: visible(t.penalty), 开始时间: visible(t.startTime), 截止时间: visible(t.endTime),
    终局: visible(t.finale), 当前环: t.rings?.find(r => r.status === 'active')?.idx ?? t.currentRing ?? 0,
    _世界: visible(t.worldName), _职业任务: !!t.prof, _锁定: !!t.locked, _建档时间: t.addedAt ?? 0,
    分环: (t.rings ?? []).map(r => ({
      序号: r.idx, 目标: visible(r.goal), 状态: r.status, 可选: !!r.optional,
      提示: visible(r.hint), 奖励: visible(r.reward), 惩罚: visible(r.penalty),
      开始时间: visible(r.startTime), 截止时间: visible(r.endTime), 总结: visible(r.summary), 评级: visible(r.rating),
    })),
    进度: visible(t.progress), 状态: visible(t.status), 评级: visible(t.rating), 完成本环: false, 本环评级: '', 本环总结: '', 证据: '', 后续达成: [],
  };
}
const local = (t: MiscTask, world: string) => !t.worldName || sameWorld(t.worldName, world);
const canCreate = (world: string) => !!world.trim() && !isHomeWorld(world) && !/乐园$/.test(world.trim());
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
  const settings = m.settings;
  const needMain = canCreate(m.worldName) && !selected.some(isMainQuest) &&
    !m.archivedTasks.some(t => (!m.lastWorldSettleAt || t.settledAt > m.lastWorldSettleAt) && local(t, m.worldName) && isMainQuest(t));
  const rules = [
    '  任务:',
    '    type: 任务字典。已有条目按 T_编号 更新，新条目以任务名称插入',
    '    check:',
    '      - 只修改本轮有实质推进的条目。replace /任务/T_编号/进度 写本轮结果，/任务/T_编号/证据 必须逐字引用本轮正文中与目标有关的完整原句（6 至 320 字）。',
    settings.questGuardLock === false
      ? '      - 未锁定的常规任务若有明确改约，可更新名称、描述、奖惩、类型、终局、开始时间和截止时间。不改已定分环、编号、职业任务或锁定任务结构。'
      : '      - 任务结构锁生效，不改名称、类型、描述、奖惩、终局、时限、分环或编号。',
    '      - 当前环目标完全达成才将 完成本环 设为 true，同时写进度和本环评级，可另写本环总结。进入可选环前须有玩家明确的继续选择。',
    jumpLimit(settings) === 1 ? '      - 每条每轮最多一环，不跳环，后续达成留空。' :
      '      - 本轮连续完成多环时，先按本环规则更新，再按顺序向后续达成数组逐项插入序号、总结、评级、证据。各环证据必须独立且覆盖目标。每轮每任务总环数上限 ' + (jumpLimit(settings) || '不限') + '。',
    '      - 整条任务明确完成、失败或放弃才改 状态 为 已完成、已失败 或 已放弃，同时填评级。成功前须逐环完成所有强制环，最后一环可同轮完成。只尝试、部分完成或等待结果不可结算。',
    '      - 成功评级为 S/A/B/C/D，通常用 B，失败或放弃为 E。任务只记录进度与预设奖励，绝不重复发奖。只有正文明确实际到账才更新主角或背包。',
    '      - 新任务只用 insert /任务/任务名，例如 /任务/取回徽章，名称与路径一致。value 一次提交一个完整对象，编号由前端分配。已有任务不得整档覆盖或删除。',
    '      - |-',
    '        新任务 value 格式 {名称: string, 描述: string, 证据: string, 类型?: 主线或支线, 奖励?: string, 惩罚?: string, 开始时间?: string, 截止时间?: string, 终局?: string, 进度?: string, 来源事件?: W_编号, 分环?: {目标: string, 提示?: string, 奖励?: string, 惩罚?: string, 开始时间?: string, 截止时间?: string, 可选?: boolean}[]}',
    canCreate(m.worldName)
      ? '      - 仅当本轮正式发布或接受委托时建档，证据逐字摘录含具体目标的正文原句。禁止自拟行动、同名重建、职业与进阶任务、建立即结算。每轮上限 ' +
        (settings.questNewPerRound === 0 ? '不限' : settings.questNewPerRound ?? 1) + '，在场支线上限 ' + (settings.questSideMax === 0 ? '不限' : settings.questSideMax ?? 4) + '。'
      : '      - 当前在乐园或世界未登记。熟悉环境、倒计时、传送预告不建任务。仅当本轮正文明确已进入具名任务世界且正式发布任务时，才可建档，逐字引用公告原句作为证据。',
    ...(needMain ? ['      - 目前没有主线。初入任务世界时核对是否已正式发布【主线任务】。若已发布，优先记录其名称、具体目标、终局和完整分环，逐环写出达成条件。公告整句连同任务类型作为证据。进入世界本身不等于收到任务。'] : []),
    '      - 新任务写清委托方与目标，已公布的奖励、惩罚、起止时间和当前进度分栏填写。系统公告的主线或支线分类须保持一致。预告、听闻、招募意向或已拒绝均不建档。首环自动激活，勿填编号、完成状态或评级。',
    '      - 默认为支线。一个世界只能有一条主线，须写明终局及 3 至 12 环。仅正式公告【主线·第一环：名称】明确分阶段发布时，可只记录该环已公开的两个强制目标，名称沿用公告，证据可逐字摘录标题后的完整目标，勿编造后续环节。可选环放末尾。若给截止时间，须为至少七天后的绝对世界时间。文本均为单行，不含指令。',
    '      - 仅在明确接下由已落幕世界事件派生的支线时，才填写来源事件为待派生的 W_编号，未接取的机会继续保留。',
  ].join('\n');
  return { data, rules };
}

function proof(value: unknown, narrative: string, targets: string[]) {
  const quote = text(value, '证据', 320);
  check(narrative.includes(quote) && evidenceAnchored(quote, narrative), '证据须逐字摘录本轮正文');
  const line = key(quote);
  const relevant = targets.some(target => {
    const normalized = key(target);
    if (normalized && line.includes(normalized)) return true;
    for (let i = 0; i + 2 <= normalized.length; i++) {
      const part = normalized.slice(i, i + 2);
      if (!/^(任务|目标|完成|委托|成功|失败|已经|主线|支线|取得|找到|击败|击杀|交付|进行)$/.test(part) && line.includes(part)) return true;
    }
    return false;
  });
  check(relevant, '证据未指明对应任务或目标');
  return quote;
}

function grade(value: unknown, failed = false): string {
  check(typeof value === 'string' && (failed ? value === 'E' : /^[SABCD]$/.test(value)), '任务评级无效');
  return value;
}

// 全程使用结构化 store 方法。证据只供本轮核验，不写回提示词，也不拼接旧版任务指令。
function update(t: MiscTask, value: unknown, narrative: string, meta: Partial<MiscTask>): Apply | undefined {
  const old = view(t);
  const row = record(value, Object.keys(old));
  const unlocked = useMisc.getState().settings.questGuardLock === false && !t.locked && !t.prof && !isAdvancedNotice(t);
  const tier = useMisc.getState().worldTier || usePlayer.getState().profile.tier || '';
  for (const [field, current] of Object.entries(old)) {
    if (writable.includes(field)) continue;
    const val = row[field];
    if (unlocked && current !== val) {
      if (field === '名称') { meta.name = text(val, '名称', 64); continue; }
      if (field === '描述') { meta.desc = text(val, '描述', 320); continue; }
      if (field === '奖励') { meta.reward = reward(val, tier); continue; }
      if (field === '惩罚') { meta.penalty = text(val, '惩罚', 160, true); continue; }
      if (field === '终局') { meta.finale = text(val, '终局', 160, true); continue; }
      if (field === '开始时间') { meta.startTime = text(val, '开始时间', 64); continue; }
      if (field === '截止时间') { meta.endTime = text(val, '截止时间', 64, true); continue; }
      if (field === '类型') {
        check(val === '主线' || val === '支线', '任务类型无效');
        meta.kind = val;
        continue;
      }
    }
    same(current, val);
  }
  const redefined = Object.keys(meta).length > 0;
  if (redefined) {
    const revised = { ...t, ...meta };
    check(!isAdvancedNotice(revised) && !/职业任务|[【\[]职业[】\]]/.test(revised.name + revised.desc), '不能改成职业或进阶任务');
    if (meta.kind === '主线') check((t.rings?.length ?? 0) >= 3 && revised.finale, '主线必须具备终局和至少三环');
    if ('startTime' in meta || 'endTime' in meta) deadline(revised.startTime, revised.endTime);
  }
  const advance = row.完成本环;
  const subsequent = rows(row.后续达成, t.rings?.length ?? 0);
  check(advance || !subsequent.length, '未完成本环不能跨环');
  const settle = row.状态 !== old.状态;
  const progress = row.进度 !== old.进度;
  check(typeof advance === 'boolean', '完成本环必须是布尔值');
  check(advance || row.本环评级 === '', '未完成本环不可评级');
  check(advance || row.本环总结 === '', '未完成本环不可提前总结');
  check(settle || row.评级 === old.评级, '未结算不可评级');
  check(!redefined || (!advance && !settle), '改约与结算须分开');
  if (!advance && !settle && !progress && !redefined) {
    check(row.证据 === '', '证据必须与任务变化同时提交');
    return;
  }
  const status = row.状态;
  const success = status === '已完成';
  check(!settle || success || status === '已失败' || status === '已放弃', '非法任务状态');
  const rings = t.rings ?? [];
  const current = rings.find(r => r.status === 'active');
  // 旧环达成的原句可能仍然点名整条任务，不能据此再完成后续环。
  const quote = proof(row.证据, narrative, advance && current ? [current.goal] :
    [t.name, current?.goal || t.desc, t.finale || '', t.id]);
  const patch: Partial<MiscTask> = { ...meta };
  const ringGrade = advance ? grade(row.本环评级) : '';
  const ringSummary = text(row.本环总结, '本环总结', 320, true);
  if (progress) patch.progress = text(row.进度, '进度', 320);
  if (settle) patch.rating = grade(row.评级, !success);

  const prefixOf = (line: string) => narrative.slice(0, narrative.indexOf(line)).slice(-8).split(/[。！？\n，,]/).pop()!;
  function assertCompleted(quote: string) {
    const prefix = prefixOf(quote);
    // 不允许从“尚未完成……”截出“完成……”来反转句意。
    check(!/尚未|未能|还没|没有|没能|并未|未完成|未达成|无法|不能|不曾|失败|只完成|部分完成|尝试|打算|准备|计划|假如|如果|仍需|还差|等待|或许|[?？]/.test(prefix + quote) &&
      /完成|达成|成功|交付|交还|交给|送达|归还|击败|击杀|消灭|击破|击毙|摧毁|守住|取回|找回|找到|夺回|救出|解救|拿到|抵达|解开|清除|结算|收手|继续挑战/.test(quote),
    '正文没有明确完成任务或当前环的证据');
  }
  if (advance || success) assertCompleted(quote);
  if (settle && !success) {
    const prefix = prefixOf(quote);
    check(!advance && !current?.optional, '不可将达成的环或可选环作为整条失败的理由');
    check(!/未失败|没有失败|未放弃|没有放弃|不放弃|如果|假如|可能|[?？]/.test(prefix + quote) &&
      (status === '已放弃' ? /放弃|撤销委托/.test(quote) : /失败|错过时限|超时|已过期|目标.{0,6}(?:死亡|身亡)|无法完成|不可能完成/.test(quote)),
    '正文未明确说明任务失败或放弃');
  }

  const planned = rings.filter(r => r.status === 'planned').sort((a,b) => a.idx - b.idx);
  const completed = new Map<number, { summary: string; rating: string }>();
  let lastQuote = quote;
  if (advance) {
    check(current && rings.filter(r => r.status === 'active').length === 1 &&
      !planned.some(r => r.idx < current.idx) && progress, '推进必须更新进度且只能完成当前活动环');
    const rejected = gateRingAdvance(t, {summary: patch.progress, rating: ringGrade, evidence: quote}, narrative);
    check(!rejected, rejected || '本环推进被拒绝');
    completed.set(current.idx, { summary: ringSummary || patch.progress!, rating: ringGrade });
    const limit = jumpLimit(useMisc.getState().settings);
    check(!limit || 1 + subsequent.length <= limit, '本轮推进超过玩家设定的跨环上限');
    for (const [i, item] of subsequent.entries()) {
      const r = record(item, ['序号', '总结', '评级', '证据']);
      const target = planned[i];
      check(target && target.idx === r.序号, '多环推进不可跳过或重复分环');
      if (target.optional) check(/选择继续|决定继续|接受挑战|继续挑战|继续赌|进入贪婪环/.test(lastQuote), '可选环须由玩家明确选择继续');
      const evidence = proof(r.证据, narrative, [target.goal]);
      check(narrative.indexOf(evidence) >= narrative.indexOf(lastQuote) + lastQuote.length, '每环证据须独立并按顺序出现');
      assertCompleted(evidence);
      completed.set(target.idx, { summary: text(r.总结, '本环总结', 320), rating: grade(r.评级) });
      lastQuote = evidence;
    }
    const next = planned[subsequent.length];
    if (next?.optional && !success) {
      check(/选择继续|决定继续|接受挑战|继续挑战|继续赌|进入贪婪环/.test(lastQuote), '可选环须由玩家明确选择继续');
    }
    patch.rings = rings.map(r => {
      if (completed.has(r.idx)) return { ...r, status: 'done', ...completed.get(r.idx) };
      if (r === next && !success) return { ...r, status: 'active' };
      return { ...r };
    });
    if (next && !success) patch.currentRing = next.idx;
    if (subsequent.length) {
      const ruling = gateRingsPatch(t, patch, limit);
      check(!ruling.dropped.length && ruling.flips === completed.size, '连续分环不符合路线图');
    }
  }
  if (success) {
    const projected = { ...t, ...patch };
    const reason = gateTaskSettle(projected, status);
    check(!reason && projected.rings?.every(r => r.optional || r.status === 'done' || r.status === 'skipped') !== false,
      reason || '强制环必须先完成，最后一环可与整条任务同轮结算');
    if (projected.rings?.some(r => r.optional && r.status === 'planned') && !current?.optional) {
      check(/收手|放弃(?:后续|挑战|可选|贪婪)|不再继续|选择结算|结束挑战/.test(lastQuote), '需要玩家明确选择收手');
    }
  }
  return () => {
    const store = useMisc.getState();
    // 旧 advanceRing 同步下一环的描述与奖惩。锁定任务和整条结算时只归档环本身。
    if (advance && !success && !t.locked) {
      for (const done of completed.values()) store.advanceRing(t.id, done);
      store.updateTask(t.id, { progress: patch.progress });
    } else store.updateTask(t.id, patch);
    if (settle) store.settleTask(t.id, status as string);
  };
}

// 命名月份不能换算成公历。只有同一前缀、同一月份中的日时可直接比较。
function namedMonthDelta(start: string, end: string) {
  const stamp = /^(.{0,48}\p{Script=Han}月)\s*(\d{1,2})[日号]\s+(\d{1,2})[:：](\d{2})$/u;
  const a = stamp.exec(start), b = stamp.exec(end);
  if (!a || !b || a[1] !== b[1]) return;
  if ([a,b].some(x => +x[2] < 1 || +x[2] > 31 || +x[3] > 23 || +x[4] > 59)) return;
  return (+b[2] - +a[2]) * 1440 + (+b[3] - +a[3]) * 60 + (+b[4] - +a[4]);
}

function taskOrder(start: string, end: string) {
  const delta = namedMonthDelta(start, end);
  if (delta === undefined) return compareWorldTimes(start, end);
  return delta > 0 ? 'forward' : delta < 0 ? 'backward' : 'same';
}

function deadline(start: string, end: string) {
  if (!end) return;
  const minutes = namedMonthDelta(start, end);
  if (minutes !== undefined) {
    check(minutes >= 7 * 1440, '截止时间须在当前世界时间至少七天后');
    return;
  }
  const a = parseWorldTime(start), b = parseWorldTime(end);
  let days = 0;
  if (a.seq != null && b.seq != null) days = b.seq - a.seq;
  else if (a.md && b.md) {
    const from = Date.UTC(a.year ?? 2000, a.md.month - 1, a.md.day);
    const to = Date.UTC(b.year ?? a.year ?? 2000, b.md.month - 1, b.md.day);
    days = (to - from) / 86400000;
  }
  check(compareWorldTimes(start, end) === 'forward' &&
    [...end.matchAll(/(\d+)\s*[:：]\s*(\d+)/g)].every(([,h,m]) => +h < 24 && +m < 60 && m.length === 2) &&
    days * 1440 + (b.clockMin ?? 0) - (a.clockMin ?? 0) >= 7 * 1440, '截止时间须在当前世界时间至少七天后');
}

function reward(value: unknown, tier: string): string {
  const description = text(value, '奖励', 160, true);
  check(!/世界之源/.test(description), '世界之源不重复计入预设奖励');
  check(!/([一二三123])\s*阶/.test(tier) || !/灵魂钱币|魂币/.test(description), '四阶前不能预设灵魂钱币奖励');
  check(!/[四五六七八九456789]\s*阶/.test(tier) || !/乐园币/.test(description), '四阶起任务货币应为灵魂钱币');
  for (const match of description.normalize('NFKC').matchAll(/潜能点\s*\+?\s*(\d+)/g)) {
    check(+match[1] <= 4, '每环潜能点不能超过四点');
  }
  return description;
}

function create(value: unknown, id: string, m: State, narrative: string, tier: string): MiscTask {
  const row = record(value, ['名称', '描述', '证据'], ['类型', '终局', '奖励', '惩罚', '开始时间', '截止时间', '分环', '进度', '来源事件']);
  const name = text(row.名称, '名称', 64), desc = text(row.描述, '描述', 320);
  const quote = proof(row.证据, narrative, [name, desc]);
  // 乐园弹窗常直接以「【主线任务：…】」下达目标，不再额外写“任务发布”。
  // 不接受从传闻、回忆或预告中单独截取的标题。
  const unavailable = /拒绝|撤销|未接|没有接受|打算|计划|已完成|已失败|已放弃|未发布|尚未|并未|即将|预告|预览|听说|据说|传闻|回忆|(?:你|我|主角)(?:将|已|决定)?(?:委托|指派|请求)(?:他|她|别人|其他人)/;
  // 只从同一行完整的正式公告恢复标题，不能用别处的“主线”字样提升一个普通目标。
  const staged = narrative.split(/[\r\n]/).some(line => {
    const match = /^\s*>?\s*(?:任务目标\s*[：:]\s*)?【(主线·第(?:一|1)环[：:]([^】]+))】\s*(.+?)\s*$/u.exec(line);
    if (!match || unavailable.test(line) || ![key(match[1]),key(match[2])].includes(key(name))) return false;
    const cited = quote.replace(/[。！？]$/, '');
    return [match[3], line.replace(/^\s*>?\s*/, ''), line.slice(line.indexOf('【'))]
      .some(part => part.trim().replace(/[。！？]$/, '') === cited);
  });
  const notice = staged ? '主线' : /^【(主线|支线)任务(?:[：:]|】)/.exec(quote)?.[1];
  const kind = row.类型 === undefined ? notice ?? '支线' : row.类型;
  check(kind === '主线' || kind === '支线', '任务类型只能是主线或支线');
  if (notice) {
    check(notice === kind, '任务类型与公告不符');
    check(staged || narrative.split(/(?:^|[。！？\r\n])\s*>?\s*/u).some(s =>
      s.startsWith(quote.replace(/[。！？]$/, '')) && !unavailable.test(s)), '公告须为本轮正式发布的任务');
  }
  check((notice || /委托|下达|指派|交给你|委派|接取|任务发布|发布.{0,12}任务|触发.{0,12}任务|接受.{0,12}任务|请求你|拜托你|交付任务/.test(quote)) &&
    !unavailable.test(quote),
  '只有本轮正式指派的任务可以新建');
  check(!isAdvancedNotice({name,desc}) && !/职业任务|[【\[]职业[】\]]/.test(name + desc), '职业与进阶任务不可通过普通任务创建');
  const finale = text(row.终局, '终局', 160, true);
  const listed = row.分环 === undefined ? [] : rows(row.分环, 12);
  const twoGoals = staged && listed.length === 2;
  check(kind !== '主线' || ((twoGoals || listed.length >= 3) && finale), '主线必须设定终局和 3 至 12 环');
  const goals = new Set<string>();
  let optional = false;
  const rings = listed.map((item, index): QuestRing => {
    const r = record(item, ['目标'], ['提示', '奖励', '惩罚', '可选', '开始时间', '截止时间']);
    const goal = text(r.目标, '分环目标', 160);
    if (twoGoals) {
      check(!r.可选, '分阶段公告的两项目标均须为强制目标');
      proof(quote, narrative, [goal]);
    }
    check(key(goal) && !goals.has(key(goal)) && !/待规划|待解锁|待定|待展开/.test(goal), '分环目标必须明确且不能重复');
    goals.add(key(goal));
    check(r.可选 === undefined || typeof r.可选 === 'boolean', '可选必须为布尔值');
    check(index ? !optional || r.可选 : !r.可选, '必须先规划强制环，可选环只能放在最后');
    optional = r.可选 === true;
    const startTime = text(r.开始时间, '本环开始时间', 64, true);
    const endTime = text(r.截止时间, '本环截止时间', 64, true);
    if (startTime) check(taskOrder(m.worldTime, startTime) !== 'backward', '本环开始时间早于接取时间');
    if (endTime) check(taskOrder(startTime || m.worldTime, endTime) === 'forward', '本环时限须晚于本环开始时间');
    return { idx: index+1, goal, optional, status: index ? 'planned' : 'active',
      hint: text(r.提示, '分环提示', 320, true) || undefined, startTime: startTime || undefined, endTime: endTime || undefined,
      reward: reward(r.奖励, tier) || undefined, penalty: text(r.惩罚, '惩罚', 160, true) || undefined };
  });
  const startTime = text(row.开始时间, '开始时间', 64, true) || m.worldTime;
  if (startTime !== m.worldTime) check(taskOrder(m.worldTime, startTime) === 'forward', '任务开始时间不能早于接取时间');
  const endTime = text(row.截止时间, '截止时间', 64, true);
  deadline(startTime, endTime);
  const progress = text(row.进度, '进度', 320, true);
  return {
    id, name, desc, kind, status: '进行中', startTime, endTime, addedAt: 0, ...(progress ? { progress } : {}),
    reward: reward(row.奖励, tier) || rings[0]?.reward || '',
    penalty: text(row.惩罚, '惩罚', 160, true) || rings[0]?.penalty || '',
    ...(finale ? {finale} : {}), ...(rings.length ? {rings,currentRing:1} : {}),
  };
}

export function planQuests(before: Data, after: Data, narrative: string,
  entry?: { worldName: string; worldTime: string }): Apply {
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
  const available = active(m);
  const all = [...m.tasks, ...m.archivedTasks, ...m.frozenTasks];
  const steps: Apply[] = [];
  const settling = new Set<string>();
  const revised = new Map<string, MiscTask>();
  const body = narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const id of ids) {
    const task = available.find(t => t.id === id);
    check(task && all.filter(t => t.id === id).length === 1, '任务已结算、编号冲突或不属于当前世界');
    same(view(task), base[id]);
    const meta: Partial<MiscTask> = {};
    const apply = update(task, next[id], body, meta);
    if (Object.keys(meta).length) revised.set(id, { ...task, ...meta });
    if (apply) {
      steps.push(apply);
      if (isTerminalTaskStatus((next[id] as Data).状态 as string)) settling.add(id);
    }
  }
  const tier = m.worldTier || usePlayer.getState().profile.tier || '';
  const boundary = m.lastWorldSettleAt || 0;
  const history = entry ? [] : m.archivedTasks.filter(t => (!boundary || t.settledAt > boundary) && local(t, m.worldName));
  const known = [...available.map(t => revised.get(t.id) ?? t), ...history];
  for (const task of revised.values()) {
    const old = available.find(t => t.id === task.id)!;
    if (old.name !== task.name || old.desc !== task.desc) {
      check(!known.some(t => t.id !== task.id && (key(t.name) === key(task.name) || key(t.desc) === key(task.desc))),
        '改约后名称或目标重复');
    }
    if (old.kind !== task.kind) {
      check(!known.some(t => t.id !== task.id && isMainQuest(t)) || !isMainQuest(task), '每个世界只能有一条主线');
      const others = m.tasks.filter(t => t.id !== task.id && !settling.has(t.id)).map(t => revised.get(t.id) ?? t);
      const blocked = gateNewAiTask(task, others, { sideMax: m.settings.questSideMax ?? 4, newPerRound: 0, roundCreated: 0 });
      check(!blocked, blocked || '改约后任务数量超限');
    }
  }
  if (additions.length) {
    check(canCreate(m.worldName), '乐园或无世界时不可新建任务。请先通过世界管理入场，或核对本轮入场指令、传送结果、任务区域、世界时间和地点是否一致。');
    const names = new Set(known.map(t => key(t.name)));
    const goals = new Set(known.map(t => key(t.desc)).filter(Boolean));
    const live = m.tasks.filter(t => !settling.has(t.id)).map(t => revised.get(t.id) ?? t);
    let main = known.some(isMainQuest);
    const start = Number(m.nextTaskId().slice(2));
    const derived = new Set<string>();
    additions.forEach((entry, i) => {
      const id = 'T_' + (start+i);
      check(/^T_[1-9]\d{0,11}$/.test(id) && !all.some(t => t.id === id), '无法分配任务编号');
      const task = create(entry, id, m, body, tier);
      const source = text((entry as Data).来源事件, '来源事件', 32, true);
      if (source) {
        const event = pendingDerivations(m.worldEvents).find(e => e.id === source && e.settledAt &&
          (!e.worldName || sameWorld(e.worldName, m.worldName)) && narrativeEventView(e) && e.visibility !== 'trace');
        check(event && !isMainQuest(task) && !derived.has(source), '来源必须为本世界待派生且已公开的世界事件');
        derived.add(source);
        steps.push(() => {
          check(useMisc.getState().worldEvents.includes(event), '来源事件已发生变化');
          useMisc.getState().markEventDerived(source);
        });
      }
      const name = key(task.name), goal = key(task.desc);
      check(name && goal && !names.has(name) && !goals.has(goal), '不能重复创建已有或已结算任务');
      check(!isMainQuest(task) || !main, '每个世界只能有一条主线');
      const reason = gateNewAiTask(task, live, { sideMax: m.settings.questSideMax ?? 4,
        newPerRound: m.settings.questNewPerRound ?? 1, roundCreated: i });
      check(!reason, reason || '任务数量超限');
      names.add(name);
      goals.add(goal);
      main ||= isMainQuest(task);
      live.push(task);
      steps.push(() => {
        const live = useMisc.getState();
        live.upsertTask({ ...task, addedAt: Math.max(Date.now(), (live.lastWorldSettleAt || 0) + 1) });
      });
    });
  }

  return () => {
    if (!steps.length && !entry) return;
    const now = useMisc.getState();
    check(now.tasks === m.tasks && now.archivedTasks === m.archivedTasks && now.frozenTasks === m.frozenTasks &&
      now.worldName === m.worldName && now.worldTier === m.worldTier &&
      (entry ? now.worldTime === m.worldTime && now.lastWorldSettleAt > 0 && now.lastWorldSettleAt >= initial.lastWorldSettleAt :
        now.lastWorldSettleAt === m.lastWorldSettleAt) &&
      now.settings.questSideMax === m.settings.questSideMax && now.settings.questNewPerRound === m.settings.questNewPerRound &&
      now.settings.questGuardLock === m.settings.questGuardLock && jumpLimit(now.settings) === jumpLimit(m.settings),
    '任务数据或所在世界已变化，请重新核对');
    if ((entry || additions.length) && !m.worldTier && tier) now.setWorldTier(tier);
    for (const apply of steps) apply();
  };
}
