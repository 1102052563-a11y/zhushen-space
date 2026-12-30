import { cleanCosmosName, type CosmosEntity, type CosmosNews } from '../store/cosmosStore';
import type { CosmosEvent } from './cosmosEvents';
import { VERDICT_LABEL, type EraOutcome, type PotentialEra } from './eraModel';

export type HistoryNode = {
  id: string;
  kind: '事件' | '势力' | '世界' | '时代';
  name: string;
  state: string;
  entity?: CosmosEntity;
  eventId?: string;
  links: Map<string, string>;
};
export type HistoryEntry = {
  source: '事件脉络' | '虚空委托' | '事件结局' | '宇宙快讯' | '正文接触' | '势力大事记' | '关系档案' | '时代脉络' | '时代裁决';
  title: string;
  text: string;
  turn?: number;
  date?: string;
  world?: string;
  nodes: string[];
  personal?: boolean;
};

type Snapshot = {
  entities: CosmosEntity[];
  events?: CosmosEvent[];
  news?: CosmosNews[];
  eras?: PotentialEra[];
  eraHistory?: EraOutcome[];
};

// 只按完整名称对齐档案。记录一个事件时身处的世界，不等于这场事件的影响范围。
const key = (s: string) => cleanCosmosName(s).normalize('NFKC').toLowerCase();
const compact = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase();

export function buildCosmosHistory({ entities, events = [], news = [], eras = [], eraHistory = [] }: Snapshot) {
  const nodes = new Map<string, HistoryNode>();
  const rows: HistoryEntry[] = [];
  const byName = new Map<string, HistoryNode>();
  const pending = new Set<string>();
  const closed = new Set<string>();
  const copied = new Set<string>();
  function add(id: string, kind: HistoryNode['kind'], name: string, state: string): HistoryNode {
    const old = nodes.get(id);
    if (old) return old;
    const node: HistoryNode = { id, kind, name, state, links: new Map() };
    nodes.set(id, node);
    return node;
  }
  function link(a: HistoryNode, b: HistoryNode, label: string, reverse: string) {
    if (a === b) return;
    a.links.set(b.id, label);
    if (!b.links.has(a.id)) b.links.set(a.id, reverse);
  }
  for (const e of entities) {
    const node = add('entity:' + e.id, e.category === '原生世界' ? '世界' : '势力', cleanCosmosName(e.name), e.status);
    node.entity = e;
    byName.set(key(e.name), node);
  }
  const faction = (name: string) => byName.get(key(name)) || add('faction:' + key(name), '势力', cleanCosmosName(name), '');
  function affectedWorld(name: string) {
    const known = byName.get(key(name));
    return known?.kind === '世界' ? known : add('world:' + key(name), '世界', name, '');
  }

  // 时间线只抄录发生过的节点。未选择的路线、预测后果、当前占优路线均不属于历史事实。
  for (const e of events) {
    const node = add('event:' + e.id, '事件', e.name, e.stage + ' · ' + e.progress + '%');
    node.eventId = e.id;
    for (const name of e.factions) link(node, faction(name), '参与势力', '涉及事件');
    for (const name of e.worlds) link(node, affectedWorld(name), '涉及世界', '关联事件');
    const refs = [node.id, ...node.links.keys()];
    const finished = e.stage === '已结束';
    // 防止模型将某条预期结局照抄到快讯或事迹中。已兑现的结果仍可正常展示。
    for (const path of e.paths) for (const candidate of [path.outcome, path.effect]) {
      if (candidate && compact(candidate)) pending.add(compact(candidate));
    }
    if (finished) {
      if (e.outcome) closed.add(compact(e.outcome));
      if (e.consequence) closed.add(compact(e.consequence));
      for (const id of refs) copied.add([id, e.lastTurn, '「' + e.name + '」' + e.outcome].join('\n'));
    }
    const completed = e.taskState === '已完成';
    const trail: HistoryEntry[] = [];
    if (e.summary && !e.timeline.some(n => n.text === e.summary)) {
      trail.push({ source: '事件脉络', title: e.name, text: e.summary, turn: e.createdTurn, world: e.origin, nodes: refs });
    }
    for (const n of e.timeline) {
      if (finished && e.outcome && n.text === '落幕 · ' + e.outcome) continue;
      const mine = !!n.personal;
      const evidence = mine && completed && e.finishedTurn === n.turn && e.evidence;
      trail.push({ source: mine ? '虚空委托' : '事件脉络', title: e.name,
        text: evidence ? n.text + ' ' + evidence : n.text, turn: n.turn, world: n.world, nodes: refs, personal: mine });
    }
    if (e.selected != null && e.finishedTurn != null && !trail.some(r => r.personal && r.turn === e.finishedTurn)) {
      trail.push({ source: '虚空委托', title: e.name, text: [e.taskState, e.evidence].filter(Boolean).join(' · '),
        turn: e.finishedTurn, nodes: refs, personal: true });
    }
    if (finished && (e.outcome || e.consequence)) {
      const consequence = e.consequence && '跨世界后果 · ' + e.consequence;
      const text = [completed && e.influence && '你的委托推动了这一结局。', e.outcome !== e.consequence && e.outcome,
        consequence].filter(Boolean).join(' ');
      trail.push({ source: '事件结局', title: e.name, text, turn: e.lastTurn, nodes: refs, personal: completed });
    }
    rows.push(...trail.reverse());
  }

  for (const era of eras) {
    const node = add('era:' + era.name, '时代', era.name, era.phase + ' · ' + era.pct + '%');
    for (const n of [...era.chain].reverse()) {
      rows.push({ source: '时代脉络', title: era.name, text: [n.direction, n.intensity, n.desc].filter(Boolean).join(' · '),
        date: n.date, turn: n.turn, nodes: [node.id] });
    }
  }
  for (const h of eraHistory) {
    const verdict = VERDICT_LABEL[h.verdict];
    const node = add('era:' + h.name, '时代', h.name, verdict);
    rows.push({ source: '时代裁决', title: h.name, turn: h.turn, date: h.date, nodes: [node.id],
      text: [verdict, h.criticalEvent, '净干预 ' + (h.net > 0 ? '+' : '') + h.net, h.summary].filter(Boolean).join(' · ') });
  }
  const reports = new Set(rows.filter(r => r.source === '时代裁决' || r.source === '时代脉络')
    .map(r => r.nodes[0] + '\n' + r.turn));
  const reported = new Set<string>();
  // 一方势力在同一回合只记一次亲历。优先保留有日期的快讯，滚出快讯窗口后由档案补足。
  const contacts = new Set<string>();
  function addContact(node: HistoryNode, contact: NonNullable<CosmosEntity['contact']>, date?: string) {
    const id = node.id + '\n' + contact.turn;
    if (contacts.has(id) || !contact.text) return;
    contacts.add(id);
    rows.push({ ...contact, date, source: '正文接触', title: node.name, nodes: [node.id] });
  }
  for (const issue of news) {
    const stamp = { turn: issue.turn, date: issue.date, world: issue.world };
    for (const item of issue.items) {
      const node = faction(item.name);
      const duplicate = copied.has([node.id, issue.turn, item.text].join('\n'));
      const text = [item.change, !duplicate && item.text].filter(Boolean).join(' · ');
      if (text) rows.push({ ...stamp, source: '宇宙快讯', title: node.name, text, nodes: [node.id] });
      if (item.text) reported.add(node.id + '\n' + item.text);
    }
    for (const mention of issue.mentions ?? []) {
      const node = byName.get(key(mention.name));
      if (node) addContact(node, { turn: issue.turn, world: issue.world, text: mention.text }, issue.date);
    }
    for (const text of issue.eras) {
      const name = text.match(/^「([^」]+)」/)?.[1];
      const node = name && nodes.get('era:' + name);
      if (node && reports.has(node.id + '\n' + issue.turn)) continue;
      rows.push({ ...stamp, source: '宇宙快讯', title: '时代动向', text, nodes: node ? [node.id] : [] });
    }
    for (const notice of issue.events ?? []) {
      if (!nodes.has('event:' + notice.id))
        rows.push({ ...stamp, source: '宇宙快讯', title: notice.name, text: notice.text, nodes: [] });
    }
    if (!issue.items.length && !issue.events?.length && !issue.mentions?.length && !issue.eras.length && issue.digest)
      rows.push({ ...stamp, source: '宇宙快讯', title: '宇宙快讯', text: issue.digest, nodes: [] });
  }
  for (const e of entities) {
    const node = nodes.get('entity:' + e.id)!;
    if (e.contact) addContact(node, e.contact);
    for (const d of e.deeds) {
      if (d.eventId && nodes.has('event:' + d.eventId)) continue;
      if (reported.has(node.id + '\n' + d.desc)) continue;
      const turn = d.time?.match(/^第\s*(\d+)\s*回合$/);
      rows.push({ source: '势力大事记', title: node.name, text: d.desc, nodes: [node.id],
        ...(turn ? { turn: Number(turn[1]) } : { date: d.time }) });
    }
    for (const r of e.relations) {
      const target = byName.get(key(r.target));
      if (!target || target === node || !r.relation) continue;
      link(node, target, '对其 · ' + r.relation, '对方 · ' + r.relation);
      rows.push({ source: '关系档案', title: node.name + ' → ' + target.name, text: r.relation, nodes: [node.id, target.id] });
    }
  }
  // 旧档的日期可能使用不同历法，仅将有明确回合的记录按回合倒序排。
  const hidden = [...pending].filter(text => !closed.has(text));
  const visible = hidden.length ? rows.filter(row => {
    const text = compact(row.text);
    return !hidden.some(s => text.includes(s));
  }) : rows;
  visible.sort((a, b) => (b.turn ?? -1) - (a.turn ?? -1));
  const ordered = [...nodes.values()].sort((a, b) => b.links.size - a.links.size);
  const active = events.find(e => e.taskState === '进行中') ?? events.find(e => e.stage !== '已结束') ?? events[0];
  const first = active ? nodes.get('event:' + active.id) : ordered[0]?.links.size ? ordered[0] : nodes.get(visible[0]?.nodes[0]) ?? ordered[0];
  return { nodes, rows: visible, first };
}
