import { clearMissingStory } from './oldStory';
import type { ChatMessage } from './chatMessage';
import { compressWithMark, decompressMaybe, isCompressed } from './compressedStorage';
import { clearResumeFlag, getResumeFlag, stageReplay, PENDING_ROLLBACK_KEY } from './resumeFlag';

// 仅作为回退点的元数据保存，恢复时不写进实时游戏状态。编号区分相同输入和回合号的不同分支。
export const TURN_POINT_KEY = '__turnPointV1';
export interface TurnPoint {
  id: string;
  before: number;
  /** 仅手动操作使用。旧版已消费的回退槽仍在原位，提交前需再次核对。 */
  recoveredFrom?: string;
}
export interface ManualUndo {
  turn: number;
  point?: TurnPoint | null;
  /** 只在主动回退时接回前一轮的回退点。重放仍要复用当前点。 */
  stepBack?: boolean;
  keepContacts?: boolean;
  /** 同一篇正文只重算 MVU 时保留已提交的宇宙棋盘。 */
  keepCosmos?: boolean;
  replayProfiles?: import('./mvu/replayProfiles').ReplayProfiles;
  /** 仅持久化已挂起的本次恢复可传入 suspended，回合及楼层身份仍须一致。 */
  current?(phase?: 'suspended'): boolean;
}
export interface TurnRollback {
  point: TurnPoint;
  inputId: number;
  replyId: number;
  current(): boolean;
  rows(): ChatMessage[];
}

export function newTurnPoint(before: number): TurnPoint {
  return { before, id: globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) };
}

// 旧存档缺键时仍走原有兼容逻辑。新回退点中，行动前没有存过的进度域需恢复为空，
// 否则本轮第一次得到的物品、第一次结识的角色或第一笔账会在回退后留下。
const progress = new Set([
  'zhushen-save-v1', 'drpg-items', 'drpg-ledger', 'drpg-characters', 'drpg-npc', 'drpg-player-evo',
  'drpg-faction', 'drpg-team', 'drpg-territory', 'drpg-cosmos', 'drpg-variables', 'drpg-worldrecord',
  'drpg-calendar', 'drpg-canon-route', 'drpg-locations', 'drpg-resource', 'drpg-loadout',
  'drpg-turn-insight', 'drpg-field-history', 'drpg-outfit', 'drpg-memory', 'drpg-worldrecord',
]);

export function markTurnPoint(stores: Record<string, string>, point: TurnPoint) {
  stores[TURN_POINT_KEY] = JSON.stringify({ ...point, missing: [...progress].filter(k => !(k in stores)) });
}

export function readTurnPoint(stores: Record<string, string>) {
  try {
    const raw = stores[TURN_POINT_KEY];
    if (!raw) return;
    const data = JSON.parse(raw);
    if (typeof data?.id !== 'string' || !data.id || !Number.isSafeInteger(data.before) || data.before < 0 ||
        !Array.isArray(data.missing)) return;
    const missing = new Set<string>(data.missing.filter((k: string) => progress.has(k) && !(k in stores)));
    return { id: data.id as string, before: data.before as number, missing };
  } catch { return; }
}

// 对话只多一条玩家行动，并不能证明存档里的累计回合数也正确。切换世界后楼号还会重新开始。
// 在写入实时进度前核对真正要载入的槽，防止预检通过后槽被其他窗口替换。
export function checkManualUndo(check: ManualUndo, stores: Record<string, string>, current: string | null) {
  const before = check.turn - 1;
  const point = readTurnPoint(stores);
  if (check.current?.() === false || !Number.isSafeInteger(before) || before < 0 ||
      (check.point === null && point) ||
      (TURN_POINT_KEY in stores && !point) || (point && point.before !== before) ||
      (check.point && (check.point.id !== point?.id || check.point.before !== before))) {
    throw Error('回退点已变化或不属于上一回合，已取消回退。');
  }
  const saved = stores['drpg-misc'];
  const source = saved ?? current;
  const misc = source == null ? { state: {}, version: 0 } : JSON.parse(decompressMaybe(source) ?? 'null');
  if (!misc?.state || typeof misc.state !== 'object' || Array.isArray(misc.state)) {
    throw Error('回退点的回合记录无法读取，已取消回退。');
  }
  if (saved != null && misc.state.turnCount !== undefined) {
    if (misc.state.turnCount !== before) throw Error('回退点累计回合数不符，已取消回退。');
    return;
  }
  // 旧版回退点缺少累计计数时，保留已核实的上一轮编号。不能继承当前回合，也不能只数本世界的楼。
  if (saved == null) clearMissingStory(misc.state);
  misc.state.turnCount = before;
  const json = JSON.stringify(misc);
  return source && isCompressed(source) ? compressWithMark(json) : json;
}

export function checkTurnRollback(rollback: TurnRollback, stores: Record<string, string>) {
  const point = readTurnPoint(stores);
  if (point?.id !== rollback.point.id || point.before !== rollback.point.before || !rollback.current()) {
    throw Error('回退点或当前回合已经变化。');
  }
  let savedTurn: unknown;
  try { savedTurn = JSON.parse(decompressMaybe(stores['drpg-misc']) ?? 'null')?.state?.turnCount; }
  catch { /* 无法核实存档内容时保留现场，交给玩家选择。 */ }
  if (savedTurn !== point.before) throw Error('存档回合数与回退点不匹配。');
  const rows = rollback.rows(), last = rows.at(-1);
  const user = rows.find(row => row.id === rollback.inputId);
  if (!user || user.role !== 'user' || last?.role !== 'assistant' || last.narrativeDraft ||
      last.id !== rollback.replyId || user.id >= last.id) throw Error('当前行动与正文楼层不匹配。');
  return user;
}

export type ReturnedAction = { turn: number; input: string; images?: string[] };

/** 只在读档完成后激活草稿。与重新生成互斥，绝不据此自动调用模型。 */
export function stageReturnedAction(turn: number, user: ChatMessage) {
  const payload: ReturnedAction = { turn, input: user.raw ?? user.content, images: user.inputImages };
  return stageReplay(PENDING_ROLLBACK_KEY, JSON.stringify(payload));
}

export function takeReturnedAction(before: number): ReturnedAction | undefined {
  const raw = getResumeFlag(PENDING_ROLLBACK_KEY);
  if (!raw) return;
  clearResumeFlag(PENDING_ROLLBACK_KEY);
  return readReturnedAction(raw, before);
}

export function readReturnedAction(raw: string, before: number): ReturnedAction | undefined {
  try {
    const data = JSON.parse(raw);
    if (data?.turn !== before + 1 || typeof data.input !== 'string') return;
    const images = Array.isArray(data.images)
      ? data.images.filter((s: unknown) => typeof s === 'string' && /^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(s))
      : undefined;
    return { turn: data.turn, input: data.input, images };
  } catch { return; }
}
