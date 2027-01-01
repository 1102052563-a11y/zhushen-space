import { isMainQuest, useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { questDeadline, questStart, questTimeRule } from './questTime';
import { isTerminalTaskStatus } from '../questGuard';
import { alignNewQuestRings, currentQuestRing, questRings, ringState } from '../questRings';
import { boundedNumber } from './limits';
import { isRelaxedMvu, withRelaxedMvu } from './relaxed';
import { isHomeWorld, sameWorld } from '../worldScope';
import { MvuValidationError } from './validation';
import { unsafeText } from './worldValidation';
import { mvuQuestGuide, seedMainRoute } from './questGuide';
import { newMissionPenalty } from '../paradiseMission';
import { realmIdentity } from '../realmIdentity';
import { acceptedQuest } from './questReceipts';
import { combinedFinalReceipt, confirmsHandoff, confirmsRingSummary, hiddenQuestType, indexedFinalPair, mandatoryCleared, markMainChain, matchesReceiptEcho, namedReceipts, oldFirstRing, pairedReceipt, pendingHandoff, questNameKey as key, sideQuestNames, terminalReceipts } from './questChain';

type Data = Record<string, unknown>;
type State = ReturnType<typeof useMisc.getState>;
type Apply = () => void;
// 进度和分环总结会承接前几楼的线索，和装备长效果文本使用相同的容量。
const progressLimit = 4096;
const writable = ['进度', '状态', '评级', '完成本环', '本环评级', '本环总结', '证据', '后续达成', '下一环', '接取可选环'];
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
function text(value: unknown, field: string, limit: number, optional = false): string {
  if (optional && (value === undefined || value === '')) return '';
  check(typeof value === 'string' && value.trim() && value.length <= limit && visible(value) === value &&
    !unsafeText(value, field === '描述'),
  field + '必须是安全的单行文本，最多 ' + limit + ' 字符');
  return value.trim();
}

function view(t: MiscTask) {
  const rings = questRings(t);
  const offer = t.mvuChain && isMainQuest(t) && !t.prof && !t.awaitingNextRing && mandatoryCleared(rings) &&
    !rings.some(r => r.status === 'active') && rings.some(r => r.optional && r.status === 'planned');
  return {
    ...(t.refinement ? { _补充说明: visible(t.refinement) } : {}),
    名称: visible(t.name), 类型: t.hiddenQuest ? '隐藏' : t.kind || '支线', 描述: visible(t.desc),
    奖励: visible(t.reward), 惩罚: visible(t.penalty), 开始时间: visible(t.startTime), 截止时间: visible(t.endTime),
    终局: visible(t.finale), 当前环: currentQuestRing(t)?.idx ?? 0,
    ...(offer ? { 接取可选环: false } : isMainQuest(t) && !t.locked && !t.prof
      ? { 下一环: null, ...(t.awaitingNextRing ? { _待续: true } : {}) } : {}),
    _世界: visible(t.worldName), _职业任务: !!t.prof, _锁定: !!t.locked, _建档时间: t.addedAt ?? 0,
    分环: rings.map(r => ({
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
  if (!isTerminalTaskStatus(value) || /^(?:(?:主线|支线|紧急|隐藏)?任务)?(?:已经?)?(?:完成|达成|成功|失败|放弃|结束|取消|作废)[。！!]?$/.test(value)) return value;
  patch.progress ||= value;
  repairs?.push('状态「' + value + '」未明确整条任务结束，保留为进度');
  return '进行中';
}

// 只拦截正文点名本任务且明确否定的公告。旧回复的证据、正文用词和格式均非必需。
function denied(task: MiscTask, story: string, ending = false) {
  if (isRelaxedMvu()) return false;
  if (!ending && !isMainQuest(task) && acceptedQuest(story, task.name)) return false;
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
    '      - 任务必填名称、描述。可附类型（主线、支线、隐藏）、奖励、惩罚、开始时间、截止时间、终局、进度、状态、评级和分环。' + questRingExample + '每环必填目标，可附提示、奖励、惩罚、开始时间、截止时间和可选（布尔值）。',
    '      - 接取当天已完成首环并转入下一环时，总进度写“第一环已完成，进入第二环”，首环进度填“已完成，具体成果”。',
    '      - ' + questTimeRule + '文本用安全单行。',
    ...mvuQuestGuide(needMain),
    '      - 末尾可选环由玩家选择。必选环验收后尚未决定时只完成本环，暂不写整条已完成。表内出现接取可选环时，玩家明确接受才 replace /任务/T_编号/接取可选环 为 true，之后另行验收。若选择见好就收，写整条已完成。',
  ].join('\n');
}

// 旧版提示词用“时限”指代新分环的截止时间。仅在创建分环时兼容，既有任务和分环仍对照快照逐项校验。
function newRingRecord(value: unknown, additional: string[] = []): Data {
  const row = record(value, ['目标'], ['序号','奖励','惩罚','开始时间','截止时间','时限','可选','提示', ...additional]);
  if (!Object.hasOwn(row, '时限')) return row;
  const { 时限, ...canonical } = row;
  const alias = text(时限, '本环时限', 64, true);
  const end = text(row.截止时间, '本环截止时间', 64, true);
  check(!alias || !end || alias === end, '分环时限与截止时间不一致');
  return { ...canonical, 截止时间: end || alias };
}

// 新公开目标是一次性的提交字段，不能直接替换历史路线。续接扁平旧档时保留原目标作为第一环。
function extendQuest(t: MiscTask, rings: QuestRing[], extra: unknown, now: string, repairs?: string[]) {
  if (extra == null) return;
  const row = newRingRecord(extra);
  const goal = text(row.目标, '下一环目标', 160);
  const tail = rings.at(-1) ?? oldFirstRing(t);
  if ((rings.length ? rings : [tail]).some(r => key(r.goal) === key(goal))) return;
  if (rings.some(r => r !== tail && openRing(r))) {
    repairs?.push(t.id + ' 已有待开启环，保留原来的后续目标');
    return;
  }
  check(row.序号 === undefined || row.序号 === tail.idx + 1, '新公开的分环序号须连续');
  const ring = create({ 名称: '本环后续', 描述: goal, 分环: [{ ...row, 序号: 1 }] }, t.id, now, repairs).rings![0];
  if (!rings.length) rings.push(tail);
  rings.push({ ...ring, idx: tail.idx + 1, status: openRing(tail) ? 'planned' : 'active' });
  repairs?.push(t.id + ' 已接续第' + (tail.idx + 1) + '环，沿用原编号和已完成的环');
}

// 同一楼可以交接多项已公开的必选目标。仅接受明确终局、按原顺序逐环提交、
// 且正文同时提到每项目标及实绩的验收。旧环、可选环和本轮新增目标不参与。
function confirmsFinalBatch(task: MiscTask, rings: QuestRing[], current: QuestRing, row: Data, story: string) {
  if (!task.mvuChain || task.locked || task.prof || !isMainQuest(task) || task.awaitingNextRing ||
      row.状态 !== '已完成' || row.下一环 != null || row.当前环 !== current.idx ||
      !Array.isArray(row.后续达成) || !row.后续达成.length || !Array.isArray(row.分环) ||
      row.分环.length !== rings.length) return false;
  const pending = rings.filter(openRing);
  if (pending[0] !== current || current.status !== 'active' || pending.length !== row.后续达成.length + 1 ||
      pending.some((r,i) => r.optional || r.idx !== current.idx + i || (i && r.status !== 'planned'))) return false;
  const prose = story.replace(/<Think\b[^>]*>[\s\S]*?<\/Think>/gi, '').replace(/[*_]/g, '');
  const notice = prose.split(/[。！？\n]/).find(line => /主线(?:任务|目标)?[（(：:\s【]{1,4}(?:核心目标|所有目标|全部目标)?(?:均|全部)?已完成/.test(line));
  if (!notice || /示例|假如|如果|预告|假设/.test(prose) ||
      /主线[^\n。]{0,40}(?:尚未|并未|仍未|未能|没有|未)完成/.test(prose)) return false;
  if (!notice.includes(task.name) && active(useMisc.getState()).filter(isMainQuest).length !== 1) return false;
  const clean = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
  const body = clean(prose);
  const anchors = new Set<string>();
  for (let i = 0; i + 4 <= body.length; i++) anchors.add(body.slice(i, i + 4));
  const supported = (s: string) => {
    const value = clean(s);
    for (let i = 0; i + 4 <= value.length; i++) if (anchors.has(value.slice(i, i + 4))) return true;
    return false;
  };
  const reports = [row.本环总结, ...row.后续达成.map((raw, i) => {
    const r = record(raw, ['序号'], ['总结', '评级', '证据']);
    return r.序号 === pending[i+1].idx ? r.总结 : undefined;
  })];
  return new Set(reports).size === reports.length && reports.every((report, i) =>
    typeof report === 'string' && report.length <= progressLimit && supported(report) && supported(pending[i].goal));
}

// 证据仅兼容旧回复，不再参与任务判定或写回存档。
function update(t: MiscTask, value: unknown, narrative: string, repairs?: string[], now = '') {
  const old = view(t);
  const row = { ...record(value, Object.keys(old)) };
  const explicitCompletion = row.完成本环 === true;
  const proposedNext = row.下一环 != null;
  let combinedFinal = false;
  let handoffRecords:string[]|undefined;
  const unlocked = useMisc.getState().settings.questGuardLock === false && !t.locked && !t.prof;
  const meta: Partial<MiscTask> = {};
  const rings = questRings(t);
  const offer = '接取可选环' in old;
  let current = rings.find(r => r.status === 'active') ?? (offer ? undefined : rings.find(r => r.status === 'planned'));
  const progress = row.进度 !== old.进度 && typeof row.进度 === 'string' ? row.进度 : '';
  if (isRelaxedMvu() && current && !t.prof && !t.locked && !offer && isMainQuest(t) &&
      row.完成本环 === false && row.当前环 === current.idx + 1 && Array.isArray(row.分环)) {
    const index = rings.indexOf(current);
    const done = row.分环[index], next = row.分环[index+1];
    const handoff = progress.split(/[：:；;。]/)[0];
    if (done?.状态 === 'done' && next?.状态 === 'active' && rings[index+1]?.status === 'planned' &&
        !rings[index+1].optional && typeof done.总结 === 'string' && done.总结.trim().length >= 4 &&
        /^第.+环已完成/.test(handoff) && pendingHandoff(handoff, current.idx)) {
      row.完成本环 = true;
      repairs?.push(t.id + ' 已按当环验收总结及相邻环状态补记完成本环');
    }
  }
  if (isRelaxedMvu() && current && !t.prof && !t.locked && !offer && isMainQuest(t) &&
      row.完成本环 === false && row.当前环 === current.idx && Array.isArray(row.分环) &&
      row.分环.length === rings.length && !current.optional && current.status === 'active') {
    const i = rings.indexOf(current);
    const done = row.分环[i];
    if (done?.状态 === 'done' && typeof done.总结 === 'string' && done.总结 !== old.分环[i].总结 &&
        (!row.本环总结 || row.本环总结 === done.总结) && confirmsRingSummary(current.idx, progress, done.总结)) {
      row.完成本环 = true;
      repairs?.push(t.id + ' 已核对当前环完成标记、进度和验收总结');
    }
  }
  if (row.完成本环 === false && isMainQuest(t) && !t.prof && !t.locked &&
      confirmsHandoff(current?.idx ?? 1, progress, typeof row.本环总结 === 'string' ? row.本环总结 : '')) {
    row.完成本环 = true;
    repairs?.push(t.id + ' 已按本轮连续交接及验收结果补记完成本环');
  }
  let finalBatch = false;
  const relaxed = isRelaxedMvu();
  // 全部目标独立可选的支线可以转去跟进另一条线索。只认同轮进度伴随的单一激活，
  // 不验收旧环，也不允许借此改写目标、奖励、摘要或已结束的环。
  if (relaxed && progress.trim() && !isMainQuest(t) && !t.prof && !t.locked && row.类型 === old.类型 &&
      row.状态 === old.状态 && row.完成本环 === false && !row.本环总结 && !row.本环评级 &&
      Array.isArray(row.后续达成) && !row.后续达成.length && current?.status === 'active' &&
      rings.length > 1 && rings.every(r => r.optional && (r === current || r.status !== 'active'))) {
    const proposed = rows(row.分环, rings.length).map((r, i) => record(r, Object.keys(old.分环[i])));
    const selected = proposed.findIndex((r, i) => rings[i].status === 'planned' && r.状态 === 'active');
    if (selected >= 0) {
      proposed[selected] = { ...proposed[selected], 状态: 'planned' };
      row.分环 = proposed;
      meta.rings = rings.map((r, i) => i === selected ? { ...r, status: 'active' } :
        r === current ? { ...r, status: 'planned' } : r);
      meta.currentRing = rings[selected].idx;
      repairs?.push(t.id + ' 已切换到第' + meta.currentRing + '条可选目标，原目标保留未完成');
    }
  }
  // 严格回放也可能同时收到“完成本环”和同一 active 环的 done 回显。
  // 只消除已有明确验收及总结的重复状态和摘要，不用下标回显推断验收或修改评级。
  const echoedReceipt = explicitCompletion && current?.status === 'active' && current.idx === old.当前环 &&
    typeof row.本环总结 === 'string' && !!row.本环总结.trim();
  if (current && row.完成本环 === true && (relaxed || row.下一环 != null || echoedReceipt)) {
    const index = rings.indexOf(current);
    const proposed = rows(row.分环, rings.length + 1).slice();
    const turn = record(proposed[index], Object.keys(old.分环[index]));
    // 仅折叠同一环“完成”的重复写法。目标、编号、时限等仍逐一与原值比较。
    if (typeof turn.状态 === 'string' && ringState(turn.状态) === 'done' &&
        (relaxed || row.下一环 != null || (typeof turn.总结 === 'string' && turn.评级 === old.分环[index].评级))) {
      if (!row.本环总结 && turn.总结 !== old.分环[index].总结) row.本环总结 = turn.总结;
      if (!row.本环评级 && turn.评级 !== old.分环[index].评级) row.本环评级 = turn.评级;
      proposed[index] = { ...turn, 状态: old.分环[index].状态, 总结: old.分环[index].总结, 评级: old.分环[index].评级 };
      repairs?.push(t.id + ' 本环重复的完成标记已合并，只推进一次');
    }
    if (relaxed && confirmsFinalBatch(t, rings, current, row, narrative)) {
      finalBatch = true;
      // 同一验收可能又写入了只读数组。只丢弃重复的达成状态与摘要，保留结构校验。
      for (let i = index + 1; i < rings.length; i++) {
        if (rings[i].status !== 'planned') continue;
        const prior = old.分环[i];
        const echo = record(proposed[i], Object.keys(prior));
        if (typeof echo.状态 === 'string' && ringState(echo.状态) === 'done') {
          proposed[i] = { ...echo, 状态: prior.状态, 总结: prior.总结 };
        }
      }
      repairs?.push(t.id + ' 已逐项核对终局与连续必选环回执，合并为一次验收');
    }
    // 同一次交接可能还会把紧邻的计划环标为 active。只消除状态回显，仍逐项校验目标、编号、奖惩和时限。
    const following = rings[index + 1];
    if (echoedReceipt && !proposedNext && row.状态==='已完成' && row.终局===old.终局 &&
        typeof turn.状态==='string' && ringState(turn.状态)==='done' && typeof turn.总结==='string' &&
        turn.总结!==old.分环[index].总结 && typeof row.本环总结==='string' && index+2===rings.length &&
        proposed.length===rings.length && Array.isArray(row.后续达成) && !row.后续达成.length &&
        active(useMisc.getState()).filter(isMainQuest).length===1) {
      const initial=old.分环[index+1], last=record(proposed[index+1],Object.keys(initial));
      const pair=typeof last.状态==='string' && ringState(last.状态)==='done' && typeof last.总结==='string' &&
        last.总结!==initial.总结 && indexedFinalPair(t,narrative,progress,turn.总结,last.总结,row.本环总结);
      if (pair) {
        proposed[index+1]={...last,状态:initial.状态,总结:initial.总结};
        row.本环总结=pair[0];
        row.后续达成=[{序号:index+2,总结:pair[1]}];
        combinedFinal=true;
      }
    }
    if (echoedReceipt && !proposedNext && (row.状态==='已完成' || row.状态===old.状态) && proposed.length===rings.length &&
        Array.isArray(row.后续达成) && row.后续达成.length && typeof row.本环总结==='string') {
      const claims=rows(row.后续达成,12).map(v=>record(v,['序号'],['总结','评级','证据']));
      const first=typeof turn.总结==='string' && turn.总结.trim() && turn.总结!==old.分环[index].总结
        ? turn.总结 : row.本环总结;
      const endOfRoute=row.状态==='已完成';
      const accepted=namedReceipts(t,narrative,progress,first,claims,endOfRoute,row.终局) ??
        (first!==row.本环总结 ? namedReceipts(t,narrative,progress,row.本环总结,claims,endOfRoute,row.终局) : undefined);
      if (accepted) {
        for (let j=index+1; j<index+accepted.length; j++) {
          const initial=old.分环[j], echo=record(proposed[j],Object.keys(initial));
          if (typeof echo.状态==='string' && ringState(echo.状态)==='done' &&
              typeof echo.总结==='string' && (echo.总结===initial.总结 ||
              matchesReceiptEcho(echo.总结,accepted[j-index],narrative))) {
            proposed[j]={...echo,状态:initial.状态,总结:initial.总结};
          }
        }
        row.本环总结=accepted[0];
        if (row.当前环===index+accepted.length+Number(!endOfRoute)) row.当前环=old.当前环;
        // 旧任务未另列终局时，验证依据仍是已公布的最后一个目标，不能临时增补条件。
        if (endOfRoute && !t.finale && row.终局!==old.终局) row.终局=old.终局;
        if (endOfRoute) combinedFinal=true;
        else handoffRecords=accepted;
      }
    }
    if (echoedReceipt && !proposedNext && row.状态 === '已完成' && turn.状态 === 'done' &&
        typeof turn.总结 === 'string' && turn.总结.trim() && typeof row.本环总结 === 'string' &&
        index+2===rings.length && following?.status==='planned' && proposed.length===rings.length &&
        Array.isArray(row.后续达成) && rows(row.后续达成,Number.MAX_SAFE_INTEGER).length<=1) {
      const tail = old.分环[index+1], end = record(proposed[index+1],Object.keys(tail));
      const repeat = row.后续达成.length ? record(row.后续达成[0],['序号'],['总结','评级','证据']) : null;
      const repeated = repeat && repeat.序号===following.idx && typeof repeat.总结==='string' && repeat.评级===undefined ?
        text(repeat.总结,'后续成果',progressLimit,true) : '';
      const accepted = (!repeat || repeated) && end.状态==='done' && typeof end.总结==='string' && end.总结!==tail.总结 &&
        combinedFinalReceipt(t,narrative,progress,row.本环总结,end.总结,
          turn.总结!==old.分环[index].总结 && active(useMisc.getState()).filter(isMainQuest).length===1 ? turn.总结 : '',repeated);
      if (accepted) {
        // 仍由下面的只读校验逐项比较编号、目标、时限、奖惩、评级和其他所有环。
        proposed[index+1] = {...end,状态:tail.状态,总结:tail.总结};
        if (accepted === 'indexed') row.本环总结 = turn.总结;
        row.后续达成 = [{序号:following.idx,总结:end.总结}];
        combinedFinal = true;
      }
    }
    if (relaxed && following?.status === 'planned' && following.idx === current.idx + 1) {
      const planned = record(proposed[index + 1], Object.keys(old.分环[index + 1]));
      if (typeof planned.状态 === 'string' && ringState(planned.状态) === 'active') {
        proposed[index + 1] = { ...planned, 状态: old.分环[index + 1].状态 };
        repairs?.push(t.id + ' 已合并下一环的激活标记，按原计划推进');
      }
      // 已有后环时，模型可能另用“下一环”复述同一目标。此处不以新措辞改写原定路线。
      if (row.下一环 != null) {
        row.下一环 = null;
        repairs?.push(t.id + ' 下一环已有计划，保留既定目标');
      }
    }
    if (relaxed && proposed.length > rings.length && index === rings.length - 1 && !isTerminalTaskStatus(String(row.状态))) {
      const extra = { ...newRingRecord(proposed.pop(), ['状态']) };
      if (row.下一环 != null) {
        const handoff = newRingRecord(row.下一环);
        for (const [field, val] of Object.entries(handoff)) {
          check(!Object.hasOwn(extra, field) || extra[field] === val, '两处下一环' + field + '不一致');
          extra[field] = val;
        }
        row.下一环 = null;
      }
      check(extra.序号 === undefined || extra.序号 === current.idx + 1, '新公开的分环序号须连续');
      const ring = create({ 名称: '本环后续', 描述: extra.目标, 分环: [{ ...extra, 序号: 1 }] }, t.id, now, repairs).rings![0];
      if (!t.locked && !t.prof) {
        rings.push({ ...ring, idx: current.idx + 1, status: 'planned' });
        repairs?.push(t.id + ' 已按顺序录入新公开的第' + (current.idx + 1) + '环，原有分环不变');
      } else repairs?.push(t.id + ' 任务链已锁定，未追加分环，请核对最新进度');
    }
    if (relaxed && row.当前环 === current.idx + 1 && (rings.some(r => r.idx === row.当前环) || row.下一环 != null || t.locked || t.prof))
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
        const hidden = hiddenQuestType(val);
        check(val === '主线' || val === '支线' || hidden, '任务类型无效');
        meta.kind = val === '主线' ? '主线' : '支线';
        meta.hiddenQuest = hidden;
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
  let status = row.状态 !== old.状态 ? taskStatus(text(row.状态, '状态', 64), patch, repairs) : '';
  check(typeof row.完成本环 === 'boolean', '完成本环必须是布尔值');
  const completed = new Map<number, Partial<QuestRing>>();
  const summary = text(row.本环总结, '本环总结', progressLimit, true);
  const rating = text(row.本环评级, '本环评级', 64, true);
  const main = isMainQuest(t) && !t.prof && !t.locked;
  const oldCount = old.分环.length;
  if (main && (!isTerminalTaskStatus(status) || success(status))) {
    extendQuest(t, rings, row.下一环, now, repairs);
    if (!oldCount && row.完成本环 && !rings.length && pendingHandoff(progress, 1)) rings.push(oldFirstRing(t));
    if (rings.length > oldCount) {
      if (!oldCount) current = rings[0];
      patch.rings = rings;
      patch.currentRing = current?.idx ?? rings.at(-1)?.idx;
      if (rings.length > 1) patch.mvuChain = true;
      if (t.awaitingNextRing) patch.awaitingNextRing = false;
    }
  }
  const chain = isMainQuest(t) && !t.prof && (t.mvuChain || patch.mvuChain);
  const waiting = main && current && current === rings.at(-1) && pendingHandoff(progress, current.idx);
  const further = rows(row.后续达成, Number.MAX_SAFE_INTEGER).map(raw => record(raw, ['序号'], ['总结','评级','证据']));
  const verifiedEnd = main && chain && explicitCompletion && status === '已完成' && !proposedNext &&
    current?.idx === t.currentRing && oldCount === rings.length && !Object.keys(meta).length &&
    (combinedFinal || terminalReceipts(t, narrative, progress, summary, further));
  // 两种验收都已核对逐环记录，后续只推进一次。保留可选支线的原有切换规则。
  const completedAsBatch = finalBatch || verifiedEnd;
  if (verifiedEnd && !finalBatch) repairs?.push(t.id + ' 已按原定终局、连续环号及正文逐环核对完成记录');
  // 不能把提前发出的整条成功当成未做的后续环已达成。保留本轮真实成果，允许最后必选环直接结案。
  if (success(status) && (waiting || (main && t.awaitingNextRing) ||
      (chain && !completedAsBatch && rings.some(r => !r.optional && openRing(r) && r !== current)))) {
    status = '进行中';
    delete patch.rating;
    repairs?.push(t.id + ' 主线后续尚未完成，保留本轮进度，不提前归档');
  }
  const settle = !!status && isTerminalTaskStatus(status);
  if (status && !settle) patch.status = status;
  if (offer && !settle) {
    check(typeof row.接取可选环 === 'boolean', '接取可选环必须是布尔值');
    // 抉择点没有当前环，重复验收及预告均不能代替接单。接单也不能在同一笔中完成新环。
    if (row.接取可选环) {
      const choice = rings.find(r => r.optional && r.status === 'planned')!;
      patch.rings = rings.map(r => r === choice ? { ...r, status: 'active' } : r);
      patch.currentRing = choice.idx;
      if (!t.locked) patch.desc = choice.goal;
    }
    return Object.keys(patch).length ? { patch, terminal: undefined } : undefined;
  }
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
  const receipts = main && current && explicitCompletion && !settle && !status && !Object.keys(meta).length &&
    oldCount === rings.length && current.idx === t.currentRing && !t.awaitingNextRing &&
    (!further.length || handoffRecords || (further.length === 1 && further[0].序号 === current.idx+1))
    ? handoffRecords ?? pairedReceipt(t, narrative, progress, summary) : undefined;
  if (receipts && current) {
    try {
      const summaries=receipts.map(x=>text(x,'本环成果',512));
      for (const [j,value] of summaries.entries()) {
        const idx=current.idx+j;
        completed.set(idx,{...completed.get(idx),summary:value});
      }
      repairs?.push(t.id + ' 已按同一主线逐环验收公告和本轮进度核实第' + current.idx + '至' + (current.idx+summaries.length-1) + '环');
    } catch (err) {
      if (!(err instanceof MvuValidationError)) throw err;
    }
  }
  for (const r of further) {
    if (receipts && current && typeof r.序号==='number' && r.序号>current.idx && completed.has(r.序号)) continue;
    const target = rings.find(ring => ring.idx === r.序号);
    if (!target || !openRing(target) || completed.has(target.idx) || (chain && target !== current && !completedAsBatch)) {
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
  if (completed.size || (finish && rings.some(openRing)) || (!current && patch.rings?.length)) {
    const candidate = !settle && rings.find(r => openRing(r) && !completed.has(r.idx));
    const pause = chain && candidate && candidate.optional && rings.some(r => !r.optional) &&
      rings.every(r => r.optional || completed.has(r.idx) || r.status === 'done' || r.status === 'skipped');
    const next = !pause && candidate;
    patch.rings = (patch.rings ?? rings).map((r): QuestRing => {
      if (completed.has(r.idx)) return { ...r, status: 'done', ...completed.get(r.idx) };
      // 原生宽松以整条任务的明确终态为准，未单列的必选环随之关闭，不改旧环或补发奖励。
      if (finish && openRing(r)) return { ...r, status: r.optional ? 'skipped' : 'done' };
      if (pause && r.optional && r.status === 'active') return { ...r, status: 'planned' };
      if (next && r.idx === next.idx) return { ...r, status: 'active' };
      return r;
    });
    patch.currentRing = next ? next.idx : undefined;
    if (!settle && !next && waiting) patch.awaitingNextRing = true;
    if (next) {
      if (!t.locked && current !== next) {
        patch.desc ??= next.goal;
        if (next.reward && !t.contractReward && t.reward && t.reward !== current?.reward) patch.contractReward = t.reward;
        patch.reward ??= next.reward ?? t.reward;
        if (!t.penalty || t.penalty === current?.penalty) patch.penalty ??= next.penalty ?? t.penalty;
      }
    }
  }
  if (Object.keys(patch).length || settle) return { patch, terminal: settle ? status : undefined };
}

// 原生模式仍按原始字段直写。只有新的主线交接指令走相同的分环计算，不能让补录目标顺手完成下一环。
export function nativeQuestStep(task: MiscTask, data: Data, now: string) {
  if (!isMainQuest(task) || task.locked && !task.mvuChain || task.prof) return;
  const old = view(task);
  const progress = typeof data.进度 === 'string' && data.进度 !== old.进度 ? data.进度 : '';
  const handoff = confirmsHandoff(old.当前环 || 1, progress, String(data.本环总结 ?? ''));
  if (data.下一环 == null && !handoff && !pendingHandoff(progress, old.当前环 || 1) &&
      !task.awaitingNextRing && !task.mvuChain) return;
  const row: Data = { ...old };
  for (const key of writable) if (Object.hasOwn(data, key)) row[key] = data[key];
  if (Array.isArray(data.分环) && data.分环.length > old.分环.length && row.完成本环 === true) row.分环 = data.分环;
  const change = withRelaxedMvu(true, () => update(task, row, '', undefined, now));
  if (change) return { rating: task.rating, ...change.patch, status: change.terminal || change.patch.status || task.status };
  if ('接取可选环' in old) return {};
  // 新链已拒绝跳过当前环的请求，不能再交给原生的旧分环写入路径执行一次。
  if (task.mvuChain && Array.isArray(data.后续达成) && data.后续达成.length) return {};
}

function reward(value: unknown) {
  return text(value, '奖励', 160, true).replace(/(潜能点\s*\+?\s*)([0-9０-９]+)/gu,
    (_, prefix, amount) => prefix + boundedNumber(amount, '任务潜能点', 0, 4));
}

// 有些新任务照抄正文任务栏。只确认已有归属，不给任务增加可写的归属字段。
// 「失败惩罚」和「惩罚」只在新建时等价，两个名称同时出现时不得有冲突。
export function checkQuestDeclaration(row: Data) {
  if (Object.hasOwn(row, '所属乐园')) {
    const home = usePlayer.getState().profile.homeParadise?.trim();
    const declared = text(row.所属乐园, '所属乐园', 80);
    check(home && (declared === home || declared === realmIdentity(home).name), '新任务的所属乐园必须与角色已有归属一致');
  }
  if (!Object.hasOwn(row, '失败惩罚')) return;
  const penalty = text(row.失败惩罚, '失败惩罚', 160);
  check(!Object.hasOwn(row, '惩罚') || text(row.惩罚, '惩罚', 160) === penalty, '新任务的惩罚与失败惩罚不一致');
  return penalty;
}

function create(value: unknown, id: string, now: string, repairs?: string[]): MiscTask {
  const row = record(value, ['名称', '描述'], ['证据', '类型', '所属乐园', '终局', '奖励', '惩罚', '失败惩罚', '开始时间', '截止时间', '分环', '进度', '状态', '评级',
    ...(isRelaxedMvu() ? ['提示', '可选', '当前环'] : [])]);
  const name = text(row.名称, '名称', 64), desc = text(row.描述, '描述', 320);
  check(!/^[【\[]职业(?:任务)?[】\]]/.test(name), '职业任务只能通过世界卡建立');
  const hidden = hiddenQuestType(row.类型);
  const kind = hidden || row.类型 === '紧急' || row.类型 === '紧急任务' ? '支线' : row.类型 ?? '支线';
  check(kind === '主线' || kind === '支线', '任务类型只能是主线、支线或隐藏');
  const declaredPenalty = checkQuestDeclaration(row);
  // 宽松模型有时在已接取的支线或隐藏委托顶层重复标注可选，不代表主线的可选环。
  if ('可选' in row) check(kind === '支线' && typeof row.可选 === 'boolean', '可选仅可用于支线或隐藏任务且必须是布尔值');
  const finale = text(row.终局, '终局', 160, true);
  const listed = row.分环 === undefined ? [] : rows(row.分环, Number.MAX_SAFE_INTEGER);
  const declared = text(row.开始时间, '开始时间', 64, true);
  const startTime = questStart(now, declared);
  const endTime = questDeadline(startTime, text(row.截止时间, '截止时间', 64, true), id, repairs);
  const rings = listed.map((item, index): QuestRing => {
    const r = newRingRecord(item, isRelaxedMvu() ? ['进度', '状态'] : ['进度']);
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
  if (row.提示 !== undefined) {
    const hint = text(row.提示, '任务提示', 320, true);
    if (hint && rings[0] && !rings[0].hint) rings[0].hint = hint;
  }
  const state = { progress: text(row.进度, '进度', progressLimit, true) };
  let status = taskStatus(text(row.状态, '状态', 64, true), state, repairs) || '进行中';
  const { progress } = state;
  if ('当前环' in row) {
    check(row.当前环 === 1 && rings.length > 0 && !isTerminalTaskStatus(status), '新任务只能从第一环开始');
    repairs?.push(id + ' 已核对首环编号，按分环顺序建档');
  }
  if (kind === '主线' && success(status) && (rings.filter(r => !r.optional).length > 1 || pendingHandoff(progress, 1))) {
    status = '进行中';
    repairs?.push(id + ' 新主线尚有后续，已保留路线和实际交接记录');
  }
  if (success(status)) for (const ring of rings) ring.status = ring.optional ? 'skipped' : 'done';
  if (!isTerminalTaskStatus(status) && !listed.some(r => Object.hasOwn(r as Data, '状态'))) {
    alignNewQuestRings(rings, progress);
  }
  return {
    id, name, desc, kind, status, rating: text(row.评级, '评级', 64, true) || undefined, startTime, endTime, addedAt: 0, ...(progress ? { progress } : {}),
    ...(hidden ? { hiddenQuest: true } : {}),
    reward: reward(row.奖励) || rings[0]?.reward || '',
    penalty: declaredPenalty || text(row.惩罚, '惩罚', 160, true) || rings[0]?.penalty || '',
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
  const sides = sideQuestNames(m.worldName, m.lastWorldSettleAt, present, previous);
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
    const change = update(task, next[id], narrative, repairs, projectedTime || m.worldTime);
    if (change) steps.push(() => {
      const store = useMisc.getState();
      if (task.locked) store.updateTask(id, change.patch);
      else store.editTask(id, change.patch);
      if (change.terminal) store.settleTask(id, change.terminal);
    });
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
            if (current?.rings?.at(-1)?.goal === ring.goal && current.rings.length >= ring.idx) return;
            check(current && !current.locked && current.rings && !current.rings.some(openRing), '主线进度已变化，无法追加下一环');
            store.editTask(parent.id, { rings: [...current.rings, ring], currentRing: ring.idx,
              mvuChain: true, awaitingNextRing: false, desc: ring.goal });
          });
          repairs?.push(parent.id + ' 将「' + task.name + '」接在当前主线第' + ring.idx + '环，未重复建档');
          return;
        }
      }
      if (isMainQuest(task)) reserveMain();
      const name = key(task.name);
      if (!isMainQuest(task) && isRelaxedMvu() && sides.has(name)) {
        repairs?.push('本次旅程已登记「' + task.name + '」，不重复触发');
        return;
      }
      check(!names.has(name), '不能重复创建已有任务，请沿用原编号');
      names.add(name);
      if (!isMainQuest(task)) sides.add(name);
      const seeded = seedMainRoute(task, m.worldName);
      newMissionPenalty(seeded, canCreate(m.worldName) ? m.worldName : undefined);
      markMainChain(seeded);
      steps.push(() => {
        // MVU 已经按字段构造新任务。跳过常规演化的主线降级和按阶位删改奖励。
        useMisc.setState(live => ({ tasks: [...live.tasks, {
          ...seeded, addedAt: Math.max(Date.now(), (live.lastWorldSettleAt || 0) + 1),
          worldName: canCreate(m.worldName) ? m.worldName : undefined,
        }] }));
        if (isTerminalTaskStatus(seeded.status)) useMisc.getState().settleTask(seeded.id, seeded.status);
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
