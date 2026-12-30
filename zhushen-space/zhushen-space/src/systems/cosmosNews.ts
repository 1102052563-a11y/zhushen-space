import { cosmosNameEq, type CosmosEntity, type CosmosNews } from '../store/cosmosStore';
import { traitSummary } from './cosmosTraits';

type Item = CosmosNews['items'][number];

/** 只报道实际写入的变化。按最终棋盘比对，避免模型重复列出未变化的档案。 */
function difference(before: CosmosEntity | undefined, now: CosmosEntity): Pick<Item, 'change' | 'text'> | undefined {
  const changes: string[] = [];
  if (!before) changes.push('首次记录 · ' + now.status);
  else {
    if (before.status !== now.status) changes.push(before.status + ' → ' + now.status);
    if (before.rank !== now.rank && now.rank != null)
      changes.push(before.rank == null ? '新上榜 · 第' + now.rank : '第' + before.rank + ' → 第' + now.rank);
    if (!before.isPlayerKnown && now.isPlayerKnown) changes.push(now.contact ? '首次接触' : '已知势力');
  }
  if (now.trait && before?.trait?.progress !== now.trait.progress) {
    const trait = traitSummary(now);
    if (trait) changes.push(trait);
  }
  const deed = now.deeds.find(d => !before?.deeds.some(old => old.desc === d.desc))?.desc;
  const field = (['goal', 'territory', 'resources', 'towardParadise', 'power', 'era'] as const)
    .find(k => now[k] && before?.[k] !== now[k]);
  const relation = now.relations.find(r => !before?.relations.some(x => x.target === r.target && x.relation === r.relation));
  const extra = Object.keys(now.extra).find(k => now.extra[k] && now.extra[k] !== before?.extra[k]);
  const text = deed || (field && now[field]) || (relation && relation.target + ' · ' + relation.relation)
    || (extra && extra + ' · ' + now.extra[extra]) || '';
  if (!text && !changes.length) return;
  return { text: text.slice(0, 220), change: changes.join(' · ') };
}

export function buildCosmosNews(before: CosmosEntity[], after: CosmosEntity[], context: {
  turn: number; date: string; world: string; home: string; digest: string; updates: string[];
  events?: CosmosNews['events'];
}): CosmosNews | undefined {
  const { turn, date, world, home, updates } = context;
  const old = new Map(before.map(e => [e.id, e]));
  const items: Item[] = [];
  for (const e of after) {
    if (e.lastEvolvedTurn !== turn && e.trait?.lastTurn !== turn) continue;
    const diff = difference(old.get(e.id) ?? before.find(v => cosmosNameEq(v.name, e.name)), e);
    if (!diff) continue;
    items.push({ ...diff, name: e.name, relevant: e.isPlayerKnown || cosmosNameEq(e.name, home)
      || (e.name.length >= 2 && world.includes(e.name)) });
  }
  const event = context.events?.[0];
  if (!items.length && !updates.length && !event) return;
  items.sort((a, b) => Number(b.relevant) - Number(a.relevant));
  const first = items[0];
  const digest = context.digest.trim().slice(0, 160) || (event && event.name + ' · ' + event.text)
    || updates[0] || (first.name + ' · ' + (first.text || first.change));
  return {
    id: 'cosmos-' + turn + '-' + Date.now(), turn, date, world, digest,
    items: items.slice(0, 12), eras: updates.slice(0, 10),
    ...(event && { events: context.events }),
  };
}
