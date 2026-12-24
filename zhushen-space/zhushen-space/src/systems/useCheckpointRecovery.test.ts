import { expect, it, vi } from 'vitest';
import type { NarrativeMeta } from './narrativeCheckpoint';
import { createCheckpointSession } from './useCheckpointRecovery';

const meta: NarrativeMeta = {
  id: 'run', revision: 2, presetName: '', updatedAt: 1, anchorId: 7, floorId: 8,
  draftKey: 'draft-2', turnCount: 4,
};

it('相同正文票据只展示一次，换修订号同步更新恢复状态', () => {
  const show = vi.fn();
  const session = createCheckpointSession(show);
  session.setPendingTurn(meta);
  session.setPendingTurn(meta);
  expect(show).toHaveBeenCalledExactlyOnceWith(meta);
  expect(session.pendingTurn.current).toBe(meta);
  const updated = { ...meta, revision: 3 };
  session.setPendingTurn(updated);
  expect(show).toHaveBeenLastCalledWith(updated);
  expect(session.pendingTurn.current).toBe(updated);
  session.setPendingTurn();
  expect(session.pendingTurn.current).toBeUndefined();
  expect(show).toHaveBeenLastCalledWith(undefined);
});

it('卸载时票据立即失效且不再通知弹窗', () => {
  const show = vi.fn();
  const session = createCheckpointSession(show);
  session.setPendingTurn(meta);
  session.dispose();
  expect(session.pendingTurn.current).toBeUndefined();
  expect(show).toHaveBeenCalledOnce();
});
