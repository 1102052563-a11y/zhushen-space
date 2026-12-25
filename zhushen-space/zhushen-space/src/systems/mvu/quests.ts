import { isMainQuest, useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { questDeadline, questStart, questTimeRule } from './questTime';
import { isTerminalTaskStatus } from '../questGuard';
import { boundedNumber } from './limits';
import { isHomeWorld, sameWorld } from '../worldScope';
import { narrativeEventView, pendingDerivations } from '../worldEvent';
import { MvuValidationError } from './validation';

type Data = Record<string, unknown>;
type State = ReturnType<typeof useMisc.getState>;
type Apply = () => void;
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
  const needMain = canCreate(m.worldName) && !selected.some(isMainQuest) &&
    !m.archivedTasks.some(t => (!m.lastWorldSettleAt || t.settledAt > m.lastWorldSettleAt) && local(t, m.worldName) && isMainQuest(t));
  const rules = [
    '  任务:',
    '    type: 任务字典。已有条目按 T_编号 更新，新条目以任务名称插入',
    '    check:',
    '      - replace /任务/T_编号/进度 写本轮变化。完成本环设为 true，可附本环评级、总结。后续达成填对象数组，含序号，可附总结、评级。不要求摘录证据。',
    m.settings.questGuardLock === false
      ? '      - 未锁定的常规任务可修改名称、类型、描述、奖励、惩罚、终局、开始时间、截止时间。已定分环和编号只读。'
      : '      - 玩家开启任务结构保护，仅更新进度、状态、评级和分环达成情况。',
    '      - 整条结束时将状态写已完成、已失败或已放弃，可附评级。记录奖励不等于实际到账，不重复发奖。',
    '      - insert /任务/任务名 每次登记一个对象，编号由前端分配。乐园或尚无任务世界时登记为跨世界任务。类型默认支线，紧急任务按支线记录。首环自动激活。',
    '      - 任务对象 {名称: string, 描述: string, 类型?: 主线或支线, 奖励?: string, 惩罚?: string, 开始时间?: string, 截止时间?: string, 终局?: string, 进度?: string, 状态?: string, 评级?: string, 来源事件?: W_编号, 分环?: {目标: string, 提示?: string, 奖励?: string, 惩罚?: string, 开始时间?: string, 截止时间?: string, 可选?: boolean}[]}。',
    ...(needMain ? ['      - 若已发布主线，优先记录具体目标、终局和已公开的分环。'] : []),
    '      - ' + questTimeRule + '来源事件仅填当前世界已公开且待派生的 W_编号。文本用安全单行。',
  ].join('\n');
  return { data, rules };
}

// 证据仅兼容旧回复，不再参与任务判定或写回存档。
function update(t: MiscTask, value: unknown, repairs?: string[]): Apply | undefined {
  const old = view(t);
  const row = record(value, Object.keys(old));
  const unlocked = useMisc.getState().settings.questGuardLock === false && !t.locked && !t.prof;
  const meta: Partial<MiscTask> = {};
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
  if (row.进度 !== old.进度) patch.progress = text(row.进度, '进度', 320, true);
  if (row.评级 !== old.评级) patch.rating = text(row.评级, '评级', 64, true);
  const status = row.状态 !== old.状态 ? text(row.状态, '状态', 64) : '';
  const settle = !!status && isTerminalTaskStatus(status);
  if (status && !settle) patch.status = status;
  check(typeof row.完成本环 === 'boolean', '完成本环必须是布尔值');
  const rings = t.rings ?? [];
  const current = rings.find(r => r.status === 'active') ?? rings.find(r => r.status === 'planned');
  const completed = new Map<number, Partial<QuestRing>>();
  const summary = text(row.本环总结, '本环总结', 320, true);
  const rating = text(row.本环评级, '本环评级', 64, true);
  if (row.完成本环 && current) {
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
    if (!target) {
      repairs?.push(t.id + ' 的后续达成未找到对应环号，保留其他任务变化');
      continue;
    }
    completed.set(target.idx, {
      summary: text(r.总结, '分环总结', 320, true) || target.summary,
      rating: text(r.评级, '分环评级', 64, true) || target.rating,
    });
  }
  if (completed.size) {
    const next = !settle && rings.find(r => (r.status === 'active' || r.status === 'planned') && !completed.has(r.idx));
    patch.rings = (patch.rings ?? rings).map((r): QuestRing => {
      if (completed.has(r.idx)) return { ...r, status: 'done', ...completed.get(r.idx) };
      if (next && r.idx === next.idx) return { ...r, status: 'active' };
      return r;
    });
    if (next) {
      patch.currentRing = next.idx;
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
  const row = record(value, ['名称', '描述'], ['证据', '类型', '终局', '奖励', '惩罚', '开始时间', '截止时间', '分环', '进度', '来源事件', '状态', '评级']);
  const name = text(row.名称, '名称', 64), desc = text(row.描述, '描述', 320);
  const kind = row.类型 === '紧急' || row.类型 === '紧急任务' ? '支线' : row.类型 ?? '支线';
  check(kind === '主线' || kind === '支线', '任务类型只能是主线或支线');
  const finale = text(row.终局, '终局', 160, true);
  const listed = row.分环 === undefined ? [] : rows(row.分环, Number.MAX_SAFE_INTEGER);
  const declared = text(row.开始时间, '开始时间', 64, true);
  const startTime = questStart(now, declared);
  const endTime = questDeadline(startTime, text(row.截止时间, '截止时间', 64, true), id, repairs);
  const rings = listed.map((item, index): QuestRing => {
    const r = record(item, ['目标'], ['提示', '奖励', '惩罚', '可选', '开始时间', '截止时间']);
    const goal = text(r.目标, '分环目标', 160);
    check(r.可选 === undefined || typeof r.可选 === 'boolean', '可选必须为布尔值');
    const optional = r.可选 === true;
    const ringStart = text(r.开始时间, '本环开始时间', 64, true);
    const from = questStart(startTime, ringStart);
    // 未激活环的相对时限从该环开始算，不能用整条任务的接取时间提前倒计时。
    const ringEnd = questDeadline(from, text(r.截止时间, '本环截止时间', 64, true), id + ' 第' + (index+1) + '环',
      repairs, index > 0 && !ringStart);
    return { idx: index+1, goal, optional, status: index ? 'planned' : 'active',
      hint: text(r.提示, '分环提示', 320, true) || undefined, startTime: ringStart ? from : undefined, endTime: ringEnd || undefined,
      reward: reward(r.奖励) || undefined, penalty: text(r.惩罚, '惩罚', 160, true) || undefined };
  });
  const progress = text(row.进度, '进度', 320, true);
  return {
    id, name, desc, kind, status: text(row.状态, '状态', 64, true) || '进行中', rating: text(row.评级, '评级', 64, true) || undefined, startTime, endTime, addedAt: 0, ...(progress ? { progress } : {}),
    reward: reward(row.奖励) || rings[0]?.reward || '',
    penalty: text(row.惩罚, '惩罚', 160, true) || rings[0]?.penalty || '',
    ...(finale ? {finale} : {}), ...(rings.length ? {rings,currentRing:1} : {}),
  };
}

export function planQuests(before: Data, after: Data, _narrative: string,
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
  const names = new Set<string>();
  for (const id of ids) {
    const task = available.find(t => t.id === id);
    check(task && all.filter(t => t.id === id).length === 1, '任务已结算、编号冲突或不属于当前世界');
    same(view(task), base[id]);
    const apply = update(task, next[id], repairs);
    if (apply) steps.push(apply);
    const row = next[id] as Data;
    if (!isTerminalTaskStatus(row.状态 as string) && local(task, m.worldName)) names.add(key(m.settings.questGuardLock === false && !task.locked && !task.prof ? row.名称 as string : task.name));
  }
  const tier = m.worldTier || usePlayer.getState().profile.tier || '';
  if (additions.length) {
    const start = Number(m.nextTaskId().slice(2));
    const derived = new Set<string>();
    additions.forEach((entry, i) => {
      const id = 'T_' + (start+i);
      check(/^T_[1-9]\d{0,11}$/.test(id) && !all.some(t => t.id === id), '无法分配任务编号');
      const task = create(entry, id, projectedTime || m.worldTime, repairs);
      const source = text((entry as Data).来源事件, '来源事件', 32, true);
      if (source) {
        const event = pendingDerivations(m.worldEvents).find(e => e.id === source && e.settledAt &&
          (!e.worldName || sameWorld(e.worldName, m.worldName)) && narrativeEventView(e) && e.visibility !== 'trace');
        if (event && !derived.has(source)) {
          derived.add(source);
          steps.push(() => {
            check(useMisc.getState().worldEvents.includes(event), '来源事件已发生变化');
            useMisc.getState().markEventDerived(source);
          });
        } else repairs?.push(id + ' 未匹配可用来源事件，任务独立登记');
      }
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
