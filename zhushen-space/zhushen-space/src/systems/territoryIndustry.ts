import { useTeam } from '../store/adventureTeamStore';
import { useCharacters } from '../store/characterStore';
import { isResourcePseudoItem, useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { BUILDING_MAX_LEVEL, buildingCap, tNorm, useTerritory, type Building, type TerritoryItem } from '../store/territoryStore';
import type { Blueprint } from '../store/territoryTypes';
import { learnedMode, productOf, recipeParts } from './craftLearned';
import { parseWorldTime } from './evoGuard';
import { datedMinutes, validClockParts } from './gameClock';
import { isLoanItem } from './mpExchangeGuard';
import { recordPanelFact } from './panelHistory';
import { runStateTransaction } from './stateTransaction';
import { territoryWorkers } from './territoryStaff';
import { isHomeWorld } from './worldScope';

interface CostPart { name: string; qty: number; category?: string; subType?: string; gradeDesc?: string }
interface Payout { name: string; category: string; effect?: string }
export interface TerritoryJob {
  id: string;
  name: string;
  kind: '施工' | '升级' | '研究' | '生产' | '生态';
  total: number;
  remaining: number;
  buildingId: string;
  // 施工和生产开工时冻结蓝图、原料与产物。结算不调用模型、不读取修改后的配置。
  blueprint?: Blueprint;
  workerId?: string;
  batches: number;
  done: number;
  soloMinutes?: number;
  product?: Payout;
}
export interface TerritoryIndustryState {
  anchor: string;
  jobs: TerritoryJob[];
  discoveries: { id: string; title: string; buildingId: string }[];
  away?: { world: string; elapsed: number; results: string[] };
  lastReport?: string;
}

const state = () => useTerritory.getState();
const newId = () => 'land_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
function industry(): TerritoryIndustryState {
  return state().industry ?? { jobs: [], anchor: '', discoveries: [] };
}

export const buildingBusy = (id: string) => industry().jobs.some(job => job.buildingId === id);
export const researchBonus = () => Math.min(15, industry().discoveries.length * 3);
export const workTime = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = Math.ceil(minutes % 60);
  return (h ? h + ' 小时' : '') + (m || !h ? (h ? ' ' : '') + m + ' 分钟' : '');
};

// 只使用轮回历。同一时刻重放、时钟倒退、不同纪年的校时都不会凭空产生工时。
function clockDelta(from: string, to: string): number | undefined {
  if (!from || !to || from === to) return 0;
  const a = parseWorldTime(from), b = parseWorldTime(to);
  if (a.md || b.md) return datedMinutes(from, to);
  if ((a.seq === null) !== (b.seq === null)) return;
  if (a.clockMin === null || b.clockMin === null) return;
  return ((b.seq ?? 0) - (a.seq ?? 0)) * 1440 + b.clockMin - a.clockMin;
}

function workerUnavailable(id: string): string {
  const npc = useNpc.getState().npcs[id], team = useTeam.getState();
  if (!state().members.some(m => m.id === id) || !npc || npc.archived || npc.frozenAt || npc.isDead) return '无法驻守';
  if (npc.inCombat || npc.partyMember || npc.onScene) return '随行或在场';
  if (team.dispatchActive?.memberIds.includes(id) || npc.auto?.phase === 'mission') return '外出中';
  if (team.injury[id]) return '疗伤中';
  return '';
}
export function workerReason(id: string) {
  return workerUnavailable(id) || (territoryWorkers().has(id) ? '已驻守' : '');
}

export function aptitude(id: string, b: Building, profession?: string) {
  if (!id) return 0;
  const npc = useNpc.getState().npcs[id];
  const data = useCharacters.getState().characters[id];
  const text = [b.name, b.effect, b.plan?.kind, b.plan?.input, b.plan?.output, profession].join(' ');
  const relevant = (name?: string) => !!name && name.length > 1 && text.includes(name);
  if (data?.subProfessions?.some(p => relevant(p.name))) return 25;
  if (relevant(npc?.profession) || data?.skills?.some(s => relevant(s.name)) ||
      relevant(state().members.find(m => m.id === id)?.role)) return 20;
  return 10;
}

export function spendable(it: TerritoryItem) {
  const snapshot = it.item;
  return Number.isSafeInteger(it.quantity) && it.quantity > 0 &&
    !isResourcePseudoItem(it) && (!it.category || ['材料','消耗品','灵药','丹药','符箓','凡物','其他物品'].includes(it.category)) &&
    (!snapshot || (!snapshot.locked && !snapshot.equipped && !snapshot.archived && !isLoanItem(snapshot)));
}

// 先检查整份订单，再按仓库 ID 扣款。没有品级约束、却遇到多个品级时不代替玩家选择。
function prepareCosts(parts: CostPart[]) {
  const deductions = new Map<string, number>();
  for (const p of parts) {
    if (!Number.isSafeInteger(p.qty) || p.qty < 1) return { reason: '每项用量必须是正整数' };
    const stacks = state().storageItems.filter(it =>
      it.name === p.name && spendable(it) && (!p.gradeDesc || it.gradeDesc === p.gradeDesc) &&
      (!p.subType || it.item?.subType === p.subType) && (!p.category || it.category === p.category));
    if (new Set(stacks.map(it => JSON.stringify([it.category, it.gradeDesc, it.item?.subType, it.effect]))).size > 1)
      return { reason: '仓库中有多种「' + p.name + '」，请先锁定或取出不想消耗的那种。' };
    let left = p.qty;
    for (const it of stacks) {
      const booked = deductions.get(it.id) ?? 0;
      const amount = Math.min(it.quantity - booked, left);
      if (amount > 0) deductions.set(it.id, booked + amount);
      left -= amount;
      if (!left) break;
    }
    if (left) return { reason: '领地仓库还缺「' + p.name + '」×' + left + '，锁定及装备物品不计。' };
  }
  return { pay() {
    for (const [id, qty] of deductions) {
      const before = state().storageItems.find(it => it.id === id);
      if (!before || !spendable(before) || before.quantity < qty) throw Error('原料已变化，请重新核对');
      state().takeItem(id, qty);
      const left = state().storageItems.find(it => it.id === id)?.quantity ?? 0;
      if (left !== before.quantity - qty) throw Error('未能扣除「' + before.name + '」，已撤销委托');
    }
  } };
}

function completeBuilding(job: TerritoryJob): string {
  const t = state(), plan = job.blueprint!;
  const old = t.buildings.find(b => b.id === job.buildingId);
  const facility: Building = {
    id: job.buildingId, name: plan.name, level: (old?.level ?? 0) + 1, plan,
    effect: plan.effect, appearance: plan.appearance, description: plan.description,
    builtAt: old?.builtAt ?? Date.now(),
  };
  useTerritory.setState({
    buildings: old ? t.buildings.map(b => b.id === old.id ? facility : b) : [...t.buildings, facility],
    effects: old ? t.effects.filter(e => e.buildingId ? e.buildingId !== old.id :
      e.source !== old.name && e.source !== old.name + 'Lv.' + old.level) : t.effects,
  });
  t.addProgress(25);
  return (old ? old.name + ' 升级为 ' : '落成 ') + facility.name + ' Lv.' + facility.level + '，建设进度 +25';
}

export function startConstruction(blueprint: Blueprint): string | undefined {
  if (!state().unlocked) return '请先开辟领地';
  const name = blueprint.name.trim(), key = tNorm(name);
  if (!key) return '请填写建筑名称';
  if (!Number.isSafeInteger(blueprint.cost) || blueprint.cost < 0) return '乐园币费用必须是非负整数';
  const minutes = Math.ceil(blueprint.hours * 60);
  if (!Number.isSafeInteger(minutes) || blueprint.hours < 0) return '请检查施工时间';
  if (blueprint.cycle != null && (!Number.isSafeInteger(Math.ceil(blueprint.cycle * 60)) || blueprint.cycle <= 0))
    return '生产或研究周期必须大于零';
  tickTerritory();
  const t = state(), current = industry();
  const old = t.buildings.find(b => b.id === blueprint.upgradeId);
  if (blueprint.upgradeId && !old) return '待升级的建筑已不存在';
  if (old && blueprint.upgradeFromLevel != null && old.level !== blueprint.upgradeFromLevel)
    return '建筑等级已变化，请重新规划升级';
  if (old && old.level >= BUILDING_MAX_LEVEL) return '建筑已满级';
  if (old && buildingBusy(old.id)) return '请等当前工作结束后再升级';
  if (t.buildings.some(b => b.id !== old?.id && tNorm(b.name) === key) ||
      current.jobs.some(j => j.blueprint && tNorm(j.name) === key)) return '已存在同名建筑或在建项目';
  if (!old && t.buildings.length + current.jobs.filter(j => j.kind === '施工').length >= buildingCap(t.level))
    return '建筑位已满，在建项目也占用建筑位';
  if (!(useItems.getState().currency.乐园币 >= blueprint.cost)) return '乐园币不足';
  const material = blueprint.material?.trim();
  const { pay, reason } = prepareCosts(material ? [{ name: material, qty: blueprint.amount ?? 1 }] : []);
  if (!pay) return reason;
  const job: TerritoryJob = {
    id: newId(), buildingId: old?.id ?? newId(), blueprint: { ...blueprint, name },
    kind: old ? '升级' : '施工', name, total: minutes, remaining: minutes, batches: 1, done: 0,
  };
  return runStateTransaction('领地施工', () => {
    pay();
    if (blueprint.cost) {
      const before = useItems.getState().currency.乐园币;
      if (!Number.isSafeInteger(before) || before < blueprint.cost) throw Error('乐园币余额异常，请核对');
      useItems.getState().adjustCurrency('乐园币', -blueprint.cost, job.kind + ' · ' + name);
      if (useItems.getState().currency.乐园币 !== before - blueprint.cost) throw Error('乐园币扣除失败');
    }
    if (minutes) useTerritory.setState({ industry: { ...current, jobs: [...current.jobs, job] } });
    const summary = minutes ? name + ' 开始' + job.kind + '，工期 ' + workTime(minutes) : completeBuilding(job);
    const spent = [blueprint.cost ? blueprint.cost + ' 乐园币' : '', material ? material + ' ×' + (blueprint.amount ?? 1) : ''].filter(Boolean);
    t.recordLog(summary + (spent.length ? '，投入 ' + spent.join('、') : ''));
    recordPanelFact('领地施工', summary);
    return undefined;
  });
}

export interface IndustryFormula {
  key: string;
  title: string;
  parts: CostPart[];
  profession?: string;
  product?: Payout;
}

export function formulasFor(b: Building): IndustryFormula[] {
  const plan = b.plan;
  if (!plan || !['生产', '研究', '生态'].includes(plan.kind)) return [];
  const output = plan.output?.trim(), input = plan.input?.trim();
  const list: IndustryFormula[] = [];
  if (plan.kind === '研究' || output) {
    list.push({
      key: 'plan', title: output || b.name + ' · 运行原理',
      parts: input ? [{ name: input, qty: 1 }] : [],
      product: plan.kind !== '研究' && output ? { name: output, category: '材料' } : undefined,
    });
  }
  if (plan.kind !== '生产') return list;
  // 只代制消耗品，不代替装备工坊生成装备、词缀、评分或练习进度。
  for (const p of useCharacters.getState().characters.B1?.subProfessions ?? []) {
    if (!['cook', 'alchemy', 'talisman'].includes(learnedMode(p.name) || '')) continue;
    for (const r of p.recipes ?? []) {
      const parts = recipeParts(r), name = productOf(r);
      if (!name || !parts.length) continue;
      list.push({ key: JSON.stringify([p.name, r.id]), title: name, profession: p.name, parts,
        product: { name, category: '消耗品', effect: r.output || r.desc } });
    }
  }
  return list;
}

export interface IndustryOrder {
  buildingId: string;
  formula: string;
  batches: number;
  workerId?: string;
  topic?: string;
}

function makeOrder(order: IndustryOrder) {
  const { buildingId, batches, workerId } = order;
  if (!state().unlocked) return { error: '请先开辟领地' };
  const facility = state().buildings.find(b => b.id === buildingId);
  if (!facility?.plan || buildingBusy(buildingId)) return { error: '设施已被占用或不存在' };
  const { kind, cycle } = facility.plan;
  if (kind !== '生产' && kind !== '研究' && kind !== '生态') return { error: '该建筑没有生产或研究项目' };
  const formula = formulasFor(facility).find(r => r.key === order.formula);
  if (!formula) return { error: '请在建筑蓝图中指定产物，或选择已学配方' };
  if (workerId && workerReason(workerId)) return { error: workerReason(workerId) };
  if (!Number.isSafeInteger(batches) || batches < 1 || batches > (kind === '研究' ? 1 : 24))
    return { error: '研究一次一项，生产可安排 1 至 24 批' };
  const title = kind === '研究' ? order.topic?.trim() || formula.title : formula.title;
  if (!tNorm(title) || title.length > 80) return { error: '请将项目名称控制在 1 至 80 字' };
  if (formula.product && isResourcePseudoItem(formula.product)) return { error: '不能生产货币或点数' };
  if (kind === '研究' && (industry().discoveries.some(d => tNorm(d.title) === tNorm(title)) ||
      industry().jobs.some(j => j.kind === '研究' && tNorm(j.name) === tNorm(title)))) return { error: '该课题已立项或研究完成' };
  const skill = aptitude(workerId || '', facility, formula.profession);
  const efficiency = Math.max(0, facility.level - 1) * 5 + researchBonus();
  const raw = (cycle ?? 6) * 60;
  const duration = (bonus: number) => Math.max(1, Math.ceil(raw * (100 - bonus) / 100));
  const soloMinutes = duration(efficiency), minutes = duration(efficiency + skill);
  const total = minutes * batches;
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(soloMinutes * batches) || raw <= 0) return { error: '请检查建筑周期' };
  const costs = formula.parts.map(p => ({ ...p, qty: p.qty * batches }));
  const payment = prepareCosts(costs);
  const job: TerritoryJob = {
    id: '', kind, name: title, buildingId, workerId, product: formula.product, batches, done: 0,
    total, remaining: total, soloMinutes,
  };
  return { job, costs, skill, efficiency, facility, error: payment.reason, pay: payment.pay };
}
export function previewOrder(order: IndustryOrder) {
  const { job, costs, skill, efficiency, error } = makeOrder(order);
  return { job, costs, skill, efficiency, error };
}
export function startOrder(order: IndustryOrder): string | undefined {
  tickTerritory();
  const { job, facility, costs, pay, error } = makeOrder(order);
  if (!job || !pay) return error;
  const worker = job.workerId && useNpc.getState().npcs[job.workerId]?.name;
  const parts = costs.map(p => p.name + ' ×' + p.qty);
  return runStateTransaction('领地' + job.kind, () => {
    pay();
    const current = industry();
    useTerritory.setState({ industry: { ...current, jobs: [...current.jobs, { ...job, id: newId() }] } });
    state().recordLog(facility.name + ' · ' + (worker ? worker + ' 驻守，' : '') + job.kind + '「' + job.name + '」' +
      (job.batches > 1 ? ' ×' + job.batches : '') + (parts.length ? '，投入 ' + parts.join('、') : ''));
    return undefined;
  });
}

// 离岗仅按剩余工作量恢复原工时。已投入原料不再扣，已产出的批次不重复发放。
function leavePost(job: TerritoryJob): TerritoryJob {
  const total = (job.soloMinutes ?? job.total / job.batches) * job.batches;
  return { ...job, workerId: undefined, total, remaining: Math.ceil(total * job.remaining / job.total) };
}
export function recallWorker(jobId: string) {
  tickTerritory();
  const current = industry(), job = current.jobs.find(j => j.id === jobId);
  if (!job?.workerId) return;
  runStateTransaction('领地交班', () => {
    useTerritory.setState({ industry: { ...current, jobs: current.jobs.map(j => j === job ? leavePost(j) : j) } });
    state().recordLog('「' + job.name + '」已解除驻守，剩余工作改为自动运行');
  });
}

function advanceJobs(data: TerritoryIndustryState, minutes: number) {
  const results: string[] = [], jobs: TerritoryJob[] = [];
  const discoveries = [...data.discoveries];
  for (let job of data.jobs) {
    if (job.workerId && workerUnavailable(job.workerId)) {
      results.push('「' + job.name + '」成员离岗，改为自动运行');
      job = leavePost(job);
    }
    const remaining = Math.max(0, job.remaining - minutes);
    const done = Math.floor((job.total - remaining) / (job.total / job.batches));
    if (done > job.done) {
      if (job.blueprint) {
        results.push(completeBuilding(job));
      } else if (job.kind === '研究') {
        const before = Math.min(15, discoveries.length * 3);
        discoveries.unshift({ id: job.id, title: job.name, buildingId: job.buildingId });
        results.push('研究完成「' + job.name + '」' + (before < 15 ? '，新委托工时再减 3%' : '，收录成果'));
      } else if (job.product) {
        const quantity = done - job.done;
        const previous = state().storageItems;
        state().storeItem({ ...job.product, quantity, gradeDesc: '白色' });
        if (state().storageItems === previous) throw Error('「' + job.product.name + '」入库失败，请检查库存上限');
        results.push(job.product.name + ' ×' + quantity + ' 已入库');
      }
    }
    if (remaining) jobs.push({ ...job, remaining, done });
  }
  for (const text of results) state().recordLog(text);
  return { jobs, results, discoveries };
}

export function tickTerritory() {
  if (!state().unlocked) return;
  const data = industry(), { worldName, paradiseTime } = useMisc.getState();
  const away = !!worldName && !isHomeWorld(worldName);
  // 旧档首个有效时刻只作基准。世界当地时间、墙上时钟、回合数均不参与结算。
  const now = validClockParts(paradiseTime) ? paradiseTime : data.anchor;
  if (now === data.anchor && away === !!data.away &&
      !data.jobs.some(j => j.workerId && workerUnavailable(j.workerId))) return;
  const delta = clockDelta(data.anchor, now);
  const elapsed = delta != null && Number.isSafeInteger(delta) && delta > 0 ? delta : 0;
  const anchor = delta != null && delta < 0 ? data.anchor : now;
  runStateTransaction('领地工期结算', () => {
    const { jobs, discoveries, results } = advanceJobs(data, elapsed);
    const next: TerritoryIndustryState = { ...data, anchor, jobs, discoveries };
    if (away || data.away) {
      const previous = data.away || { world: worldName, elapsed: 0, results: [] };
      const report = { world: previous.world, elapsed: previous.elapsed + elapsed,
        results: [...previous.results, ...results].slice(-24) };
      if (away) next.away = report;
      else {
        next.away = undefined;
        next.lastReport = '从「' + report.world + '」归来 · 乐园经过 ' + workTime(report.elapsed) + ' · ' +
          (report.results.join('、') || '暂无完工项目') + ' · 进行中 ' + jobs.length + ' 项';
        state().recordLog(next.lastReport);
      }
    }
    useTerritory.setState({ industry: next });
  });
}
