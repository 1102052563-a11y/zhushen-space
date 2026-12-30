import { compressWithMark, decompressMaybe, isCompressed } from '../compressedStorage';
import type { DmThread } from '../../store/dmStore';
import type { ReplayProfiles } from './replayProfiles';

type Person = { name: string; mvuUid?: string; isFriend?: boolean; lifeStory?: string; worldName?: string };
type Messages = { threads: Record<string, DmThread>; order: string[]; lastIncomingTurn: number };
type Progress = Record<string, string | null | undefined>;

// 只在同一楼重算时保留已认识的朋友与普通私信。交易卡与库存同进退，不能让一笔交易变成可领两次。
export function keepContacts(changes: Progress, people: Record<string, Person>, dm: Messages, profiles?: ReplayProfiles) {
  const changed = profiles?.unchanged();
  if (changed) throw Error('回退前档案再次变化，涉及 ' + changed);
  const npcKey = 'drpg-npc', dmKey = 'drpg-dm';
  const npcData = decompressMaybe(changes[npcKey] ?? null);
  if (!npcData && profiles?.keep.size) throw Error('回退点缺少角色，无法保留新生成的小传。');
  if (!npcData) return;
  const prior = JSON.parse(npcData);
  for (const [id, source] of profiles?.keep ?? []) {
    const original: Person | undefined = prior.state?.npcs?.[id];
    if (!original?.name || source !== people[id] || original.name !== source.name ||
        original.mvuUid !== source.mvuUid || original.worldName !== source.worldName || original.lifeStory)
      throw Error('回退点的 /NPC/' + id + ' 身份或小传已变化，已停止重算。');
    original.lifeStory = source.lifeStory;
  }
  const matched = new Set<string>();
  for (const [id, value] of Object.entries<Person>(prior.state?.npcs ?? {})) {
    const now = people[id];
    if (!now || !value?.name || now.name !== value.name || (value.mvuUid && now.mvuUid && now.mvuUid !== value.mvuUid)) continue;
    matched.add(id);
    value.isFriend = now.isFriend;
  }
  if (!matched.size) return;
  const encode = (original: string | null | undefined, data: unknown) => {
    const text = JSON.stringify(data);
    return isCompressed(original ?? null) ? compressWithMark(text) : text;
  };
  changes[npcKey] = encode(changes[npcKey], prior);
  const raw = decompressMaybe(changes[dmKey] ?? null);
  const old = raw ? JSON.parse(raw) : { version: 1, state: { threads: {}, order: [] } };
  const previous: Messages = old.state;
  if (!previous?.threads || !Array.isArray(previous.order)) return;
  const deals = (thread?: DmThread) => JSON.stringify(thread?.messages.filter(m => m.deal) ?? []);
  const preserved = dm.order.filter(key => {
    const thread = dm.threads[key];
    if (!thread?.targetId || !matched.has(thread.targetId) || thread.kind === 'group' ||
        deals(thread) !== deals(previous.threads[key]) || !key.startsWith('c:')) return false;
    previous.threads[key] = thread;
    return true;
  });
  if (!preserved.length) return;
  previous.order = [...new Set([...preserved, ...previous.order])];
  previous.lastIncomingTurn = dm.lastIncomingTurn;
  changes[dmKey] = encode(changes[dmKey], old);
}
