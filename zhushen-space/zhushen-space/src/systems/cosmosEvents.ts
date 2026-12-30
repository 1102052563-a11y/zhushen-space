import type { CosmosEntity, CosmosNews } from '../store/cosmosStore';

export const COSMOS_EVENT_STEP = 20;
const ACTIVE_LIMIT = 3;

export interface CosmosEventPath {
  title: string;
  goal: string;
  outcome: string;
  /** 适用世界的具体后续变化。旧版或简短回复未提供时沿用实际结局。 */
  effect?: string;
}

export interface CosmosEvent {
  id: string;
  name: string;
  summary: string;
  factions: string[];
  worlds: string[];
  origin: string;
  stage: '酝酿' | '升级' | '临界' | '已结束';
  danger: '低' | '中' | '高' | '极高';
  progress: number;
  createdTurn: number;
  lastTurn: number;
  timeline: { turn: number; text: string; world: string; personal?: boolean }[];
  paths: CosmosEventPath[];
  lead: number;
  selected?: number;
  taskState: '可接取' | '进行中' | '已完成' | '已放弃' | '已过期';
  acceptedTurn?: number;
  finishedTurn?: number;
  evidence?: string;
  outcome?: string;
  influence?: boolean;
  consequence?: string;
}

type EventNotice = NonNullable<CosmosNews['events']>[number];
type Row = Record<string, unknown>;
type Context = {
  turn: number; world: string; entities: CosmosEntity[]; narrative: string; blank: boolean;
};
const row = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (s: unknown, max = 140) => typeof s === 'string' && !/[<>]/.test(s)
  ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const nameOf = (s: unknown) => text(s, 48).replace(/^[「『【《]+|[」』】》]+$/g, '');
const key = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase();
const names = (input: unknown) => Array.isArray(input) ? [...new Set(input.map(nameOf).filter(s => key(s).length >= 2))] : [];

function readPath(v: unknown): CosmosEventPath | undefined {
  if (!row(v) || typeof v.title !== 'string' || /[\p{C}\[\]{}()【】（）「」『』《》]/u.test(v.title)) return;
  const title = text(v.title, 21), goal = text(v.goal, 102).replace(/[。.!！]$/, ''), outcome = text(v.outcome);
  if (title.length < 2 || title.length > 20 || goal.length < 6 || goal.length > 100 ||
      /[。！？!?]/.test(goal) || outcome.length < 4) return;
  return { title, goal, outcome, effect: text(v.effect) || undefined };
}

function seedEvent(r: Row, c: Context): CosmosEvent | undefined {
  const name = nameOf(r.name), summary = text(r.summary, 180);
  if (key(name).length < 2 || summary.length < 6 || !Array.isArray(r.paths) || r.paths.length !== 2) return;
  const available = new Map(c.entities.filter(e => !e.destroyed).map(e => [key(e.name), e.name]));
  const factions = [...new Set(names(r.factions).map(n => available.get(key(n))).filter((n): n is string => !!n))].slice(0, 5);
  if (factions.length < 2) return;
  if (c.blank && !factions.some(n => c.narrative.includes(n))) return;
  const worlds = names(r.worlds).filter(n => !c.blank || n === c.world || c.narrative.includes(n)
    || c.entities.some(e => e.category === '原生世界' && e.name === n)).slice(0, 4);
  const [a, b] = r.paths.map(readPath);
  if (!a || !b || key(a.title) === key(b.title) || key(a.goal) === key(b.goal) || key(a.outcome) === key(b.outcome)) return;
  const danger = r.danger === '低' || r.danger === '高' || r.danger === '极高' ? r.danger : '中';
  return {
    id: 'void-' + c.turn + '-' + key(name), name, summary, factions, worlds, origin: c.world,
    stage: '酝酿', danger, progress: 0, createdTurn: c.turn, lastTurn: c.turn,
    timeline: [{ turn: c.turn, world: c.world, text: summary }], paths: [a, b],
    taskState: '可接取', lead: r.lead === 1 ? 1 : 0,
  };
}

/** 只有新一轮成功推演才走一步。即使模型没有续写，事件也会按当前领先路线自然收束。 */
export function evolveCosmosEvents(events: CosmosEvent[], raw: unknown[], c: Context) {
  const updates: EventNotice[] = [];
  const rows = raw.filter(row);
  const known = new Set(events.map(e => key(e.name)));
  const ended: CosmosEvent[] = [];
  const next = events.map((old): CosmosEvent => {
    if (old.stage === '已结束' || old.lastTurn >= c.turn) return old;
    const change = rows.find(r => key(nameOf(r.name)) === key(old.name));
    const node = text(change?.node);
    const fresh = node.length >= 4 && !old.timeline.some(n => key(n.text) === key(node));
    const lead = fresh && (change?.lead === 0 || change?.lead === 1) ? change.lead : old.lead;
    const progress = Math.min(100, old.progress + COSMOS_EVENT_STEP);
    const stage = progress >= 100 ? '已结束' : progress >= 60 ? '临界' : progress >= 40 ? '升级' : '酝酿';
    const event: CosmosEvent = { ...old, lead, stage, progress, lastTurn: c.turn };
    let update = fresh ? node : stage !== old.stage ? '局势' + (stage === '临界' ? '进入临界阶段' : '升级') : '';
    if (stage === '已结束') {
      const changed = old.taskState === '已完成' && old.influence === true && old.selected != null;
      const winner = changed ? old.selected! : lead;
      const path = old.paths[winner];
      event.lead = winner;
      event.outcome = path.outcome;
      event.consequence = path.effect || path.outcome;
      if (old.taskState === '可接取' || old.taskState === '进行中') {
        event.taskState = '已过期';
        event.finishedTurn = c.turn;
      }
      update = '落幕 · ' + path.outcome;
      ended.push(event);
    }
    if (update) {
      event.timeline = [...old.timeline, { turn: c.turn, world: c.world, text: update }];
      updates.push({ id: old.id, name: old.name, text: update });
    }
    return event;
  });
  if (next.filter(e => e.stage !== '已结束').length < ACTIVE_LIMIT && !events.some(e => e.createdTurn === c.turn)) {
    for (const r of rows) {
      if (known.has(key(nameOf(r.name)))) continue;
      const event = seedEvent(r, c);
      if (!event || events.some(e => key(e.summary) === key(event.summary))) continue;
      next.unshift(event);
      updates.push({ id: event.id, name: event.name, text: event.summary });
      break;
    }
  }
  return { events: next, updates, ended };
}

export function latestCosmosDevelopment(event: CosmosEvent) {
  for (let i = event.timeline.length - 1; i > 0; i--) {
    const node = event.timeline[i];
    if (!node.personal && !/^局势(升级|进入临界阶段)$/.test(node.text)) return node.text;
  }
}

export function serializeCosmosEvents(events: CosmosEvent[]) {
  const live = events.filter(e => e.stage !== '已结束').map(e => ({
    name: e.name, stage: e.stage, progress: e.progress, factions: e.factions, worlds: e.worlds,
    summary: e.summary, recent: latestCosmosDevelopment(e), lead: e.lead,
    paths: e.paths.map(p => p.outcome),
    intervention: e.influence && e.selected != null ? e.paths[e.selected]?.title : undefined,
  }));
  const closed = events.filter(e => e.stage === '已结束').sort((a,b) => b.lastTurn - a.lastTurn).slice(0, 5)
    .map(e => ({ name: e.name, outcome: e.outcome, effect: e.consequence }));
  return [
    '【虚空大事件】同一 JSON 的 events 数组，跨势力的争端、封锁、灾变或迁徙才建档。普通新闻不要升级为大事件，无新进展给 []。',
    '每轮已有事件可各续一条 {"name":"原名","node":"本次新增的公开事实","lead":0}。lead 是占优路线下标 0 或 1，变更须有因果。推进、委托和结局由系统处理，禁止提前宣告结局。不要泄露个人行动、代接委托、重复发奖或改写既定结果。',
    '在途 ' + JSON.stringify(live), '已结束（只承接后果）' + JSON.stringify(closed),
    live.length < ACTIVE_LIMIT
      ? '本轮最多新建一件。形如 {"name":"事件名","summary":"公开起因","factions":["棋盘已有势力甲","棋盘已有势力乙"],"worlds":["明确受影响的世界名"],"danger":"低|中|高|极高","lead":0,"paths":[{"title":"委托名","goal":"以具体动词开头的可执行目标","outcome":"这一方胜出时的明确结果","effect":"会在相关世界持续出现的具体变化"},{"title":"另一项委托","goal":"目标与前者互斥","outcome":"另一方获胜的具体结果","effect":"另一种后续变化"}]}。两个路线名各2至20字，不加括号。目标用一个完整的短句，限6至100字，主角能够实际完成，低阶可协助。worlds 不确定时用空数组。'
      : '当前有三件大事件，只续写，暂不开新线。',
  ].join('\n');
}
