import { captureBackground } from './backgroundTasks';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useDm } from '../store/dmStore';
import type { DmThread } from '../store/dmStore';

// 所有社交请求都跟随当前进度的生命周期。部分接口取消后仍能回包，写入前再次核对目标。
export function socialRequest(valid: () => boolean = () => true) {
  const active = captureBackground();
  const world = useMisc.getState().worldName;
  return {
    signal: active.signal,
    current: () => active() && useMisc.getState().worldName === world && valid(),
  };
}

// 同一个名字可删掉会话再重开。同毫秒重建也不能接收旧回复，用消息对象确认原请求归属。
export function threadRequest(th: DmThread) {
  const anchor = th.messages.at(-1);
  const group = th.kind === 'group';
  return socialRequest(() => {
    const live = useDm.getState().threads[th.id];
    if (!live || live.instanceId !== th.instanceId || live.createdAt !== th.createdAt || live.targetId !== th.targetId ||
        live.targetName !== th.targetName || live.kind !== th.kind || live.members !== th.members) return false;
    if (anchor && !live.messages.includes(anchor)) return false;
    if (group || !th.targetId) return true;
    const rec = useNpc.getState().npcs[th.targetId];
    return !!rec && !rec.isDead && !rec.archived &&
      (!rec.name || rec.name === th.targetName || rec.name === th.targetName.trim().slice(0, 24));
  });
}

export function waitForReply(signal: AbortSignal, ms: number) {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

// 仅允许当前请求释放刷新标记。旧回包不能在下一次刷新期间清除忙碌状态。
export function refreshOwner() {
  let owner: object | undefined;
  return (setRefreshing: (value: boolean) => void, refreshing: () => boolean) => {
    const key = owner = {};
    const request = socialRequest(() => owner === key && refreshing());
    function release() {
      request.signal.removeEventListener('abort', release);
      if (owner === key) {
        owner = undefined;
        if (refreshing()) setRefreshing(false);
      }
    }
    setRefreshing(true);
    request.signal.addEventListener('abort', release, { once: true });
    return { ...request, release };
  };
}
