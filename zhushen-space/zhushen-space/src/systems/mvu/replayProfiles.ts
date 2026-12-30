import { useLocks, lkNpcField } from '../../store/lockStore';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import { useNpcChat } from '../../store/npcChatStore';
import { type Data, equal } from './castFields';
import { object } from './contextRows';
import { snapshotConflict } from './snapshotGuard';

// 只认本窗口实际生成的首份小传。手填、改写、换档或后续编辑都会产生不同的记录。
const generated = new WeakSet<NpcRecord>();
export function noteGeneratedStory(previous?: NpcRecord) {
  if (!previous || previous.lifeStory) return;
  const now = useNpc.getState().npcs[previous.id];
  if (now?.lifeStory?.trim() && now.name === previous.name && now.mvuUid === previous.mvuUid &&
      now.worldName === previous.worldName) generated.add(now);
}

export type ReplayProfiles = ReturnType<typeof captureReplayProfiles>;

// 仅限有同楼回退点的重算。重放标志、提示词和生成记录都不携带小传内容。
export function captureReplayProfiles() {
  const start = useNpc.getState().npcs, locks = useLocks.getState().locks, chats = useNpcChat.getState().chats;
  const keep = new Map<string, NpcRecord>();
  function unchanged() {
    if (useNpcChat.getState().chats !== chats && !equal(chats, useNpcChat.getState().chats)) return 'NPC 私聊记录';
    if (useLocks.getState().locks !== locks && !equal(locks, useLocks.getState().locks)) return '档案锁定设置';
    // 快照只记录有无小传。拦截同一篇的改写和请求完成后、真正回退前才写入的内容。
    const current = useNpc.getState().npcs;
    for (const [id, prior] of Object.entries(start)) {
      const saved = keep.get(id);
      if (saved ? current[id] !== saved : current[id]?.lifeStory !== prior.lifeStory)
        return /^[CG]\d{1,12}$/.test(id) ? '/NPC/' + id + '/小传' : '人物小传';
    }
    return '';
  }
  function compare(before: Data, now: Data) {
    const base = object(before.在场NPC), actors = object(now.在场NPC);
    let copy: Data | undefined;
    for (const [id, initial] of Object.entries(base)) {
      const a = object(initial), b = object(actors[id]);
      const prev = start[id], next = useNpc.getState().npcs[id];
      if (!/^[CG]\d{1,12}$/.test(id) || !prev || !next || !generated.has(next) || !next.lifeStory || prev.lifeStory ||
          prev.name !== next.name || prev.mvuUid !== next.mvuUid || locks[lkNpcField(id, 'lifeStory')] ||
          a._已有小传 !== false || b._已有小传 !== true || !Array.isArray(a._锁定) || !Array.isArray(b._锁定) ||
          !b._锁定.includes('新增小传') || !equal(a._锁定, b._锁定.filter(k => k !== '新增小传'))) continue;
      // 只还原用于比较的两个派生标记。人物状态、其他字段、真正的写锁仍逐一核对。
      copy ??= { ...actors };
      copy[id] = { ...b, _已有小传: false, _锁定: a._锁定 };
      keep.set(id, next);
    }
    return copy ? { ...now, 在场NPC: copy } : now;
  }
  return { compare, unchanged, keep };
}

type Snapshot = { data: Data; rules: string };
export function replayConflict(before: Snapshot, now: Snapshot, profiles?: ReplayProfiles) {
  const data = profiles?.compare(before.data, now.data) ?? now.data;
  const conflict = snapshotConflict(before, { data, rules: now.rules }) || profiles?.unchanged();
  if (!conflict) return '';
  if (conflict === '更新规则') return conflict;
  const hint = /_已有小传|\/小传/.test(conflict) ? '小传已变动，请等档案保存完成后再重试'
    : /锁定/.test(conflict) ? '档案或锁定设置已变动，请确认后再重试'
    : '请等本次变动完成后再重试';
  return conflict + '。' + hint;
}
