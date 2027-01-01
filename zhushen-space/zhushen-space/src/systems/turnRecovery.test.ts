import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { compressWithMark } from './compressedStorage';
import { getResumeFlag, PENDING_REGEN_KEY, PENDING_ROLLBACK_KEY, setResumeFlag } from './resumeFlag';
import {
  checkTurnRollback, markTurnPoint, newTurnPoint, readTurnPoint,
  stageReturnedAction, takeReturnedAction, TURN_POINT_KEY, type TurnRollback,
} from './turnRecovery';

function fixture() {
  const point = newTurnPoint(7);
  const stores: Record<string, string> = {
    'drpg-misc': compressWithMark(JSON.stringify({ state: { turnCount: 7 } })),
    'drpg-npc': 'old',
  };
  markTurnPoint(stores, point);
  const rows: ChatMessage[] = [
    { role: 'user', id: 33, content: '打开背包', raw: '打开【背包】' },
    { role: 'assistant', id: 34, content: '找到了物品' },
  ];
  const rollback: TurnRollback = { point, current: () => true, inputId: 33, replyId: 34, rows: () => rows };
  return { point, stores, rows, rollback };
}

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe('整轮恢复', () => {
  it('入场前的世界记录只在缺键时标记为空，已有世界志与设备偏好不受影响', () => {
    const { stores, point } = fixture();
    expect(readTurnPoint(stores)?.missing.has('drpg-worldrecord')).toBe(true);
    stores['drpg-worldrecord'] = '{"state":{"records":[],"activeId":null}}';
    markTurnPoint(stores, point);
    const missing = readTurnPoint(stores)!.missing;
    expect(missing.has('drpg-worldrecord')).toBe(false);
    expect(missing.has('drpg-settings')).toBe(false);
    expect(missing.has('drpg-image-gen')).toBe(false);
  });

  it('只清除首次写入的进度，不接受元数据中的任意键，也兼容没有标记的旧档', () => {
    const { stores } = fixture();
    expect(readTurnPoint(stores)?.missing.has('drpg-faction')).toBe(true);
    expect(readTurnPoint(stores)?.missing.has('drpg-worldrecord')).toBe(true);
    const raw = JSON.parse(stores[TURN_POINT_KEY]);
    raw.missing = ['drpg-settings', 'drpg-npc', 'drpg-faction'];
    stores[TURN_POINT_KEY] = JSON.stringify(raw);
    expect(readTurnPoint(stores)?.missing).toEqual(new Set(['drpg-faction']));
    expect(readTurnPoint({})).toBeUndefined();
    expect(readTurnPoint({ [TURN_POINT_KEY]: '{' })).toBeUndefined();
  });

  it('同回合的异分支、已停止的操作及楼层不符的回复都不能触发恢复', () => {
    const { stores, rows, rollback } = fixture();
    expect(checkTurnRollback(rollback, stores)).toBe(rows[0]);
    for (const patch of [{ point: newTurnPoint(7) }, { current: () => false }, { inputId: 34 }, { replyId: 32 }]) {
      expect(() => checkTurnRollback({ ...rollback, ...patch }, stores)).toThrow();
    }
    rows[1].narrativeDraft = 'pending';
    expect(() => checkTurnRollback(rollback, stores)).toThrow(/楼层/);
  });

  it('核对存档内实际累计回合数，缺失、损坏或回合不符时均不读档', () => {
    const { rollback, stores } = fixture();
    for (const misc of ['', '{', '{}', '{"state":{"turnCount":6}}']) {
      stores['drpg-misc'] = misc;
      expect(() => checkTurnRollback(rollback, stores)).toThrow(/回合数/);
    }
  });

  it('读档完成后才能取回原始行动与图片，消费一次且不会触发重发', () => {
    const { rows } = fixture();
    const image = 'data:image/png;base64,AAAA';
    setResumeFlag(PENDING_REGEN_KEY, 'old');
    const commit = stageReturnedAction(8, { ...rows[0], inputImages: [image, 'file:///old'] });
    expect(takeReturnedAction(7)).toBeUndefined();
    commit();
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
    expect(takeReturnedAction(7)).toEqual({ turn: 8, input: rows[0].raw, images: [image] });
    expect(takeReturnedAction(7)).toBeUndefined();
  });

  it('错误回合、损坏或过期的载荷不会覆盖下一条行动', () => {
    vi.useFakeTimers();
    const { rows } = fixture();
    stageReturnedAction(8, rows[0])();
    expect(takeReturnedAction(6)).toBeUndefined();
    expect(takeReturnedAction(7)).toBeUndefined();
    setResumeFlag(PENDING_ROLLBACK_KEY, '{');
    expect(takeReturnedAction(7)).toBeUndefined();
    stageReturnedAction(8, rows[0])();
    vi.advanceTimersByTime(60001);
    expect(takeReturnedAction(7)).toBeUndefined();
  });
});
