import { backgroundGeneration } from './backgroundGeneration';
import { modelTasks } from './modelTasks';
import { flushDesktopWrites } from './storageLifecycle';
import { isDesktop } from './index';
import { flushChatWrites } from '../systems/chatDb';
import { flushPersistWrites, persistWritesSuspended } from '../systems/compressedStorage';
import { prepareChunkReload } from '../systems/resumeFlag';

export function updateBlock() {
  if (persistWritesSuspended()) return '正在切换存档，请稍后重试。';
  if (backgroundGeneration.snapshot().busy || modelTasks.snapshot().some(task => task.ended === undefined)) {
    return '还有 AI 请求或生成任务未完成，请等待结束后再更新。';
  }
}

function requireIdle(blocked: () => string | undefined) {
  const reason = blocked() || updateBlock();
  if (reason) throw Error(reason);
}

export async function saveForUpdate(blocked: () => string | undefined) {
  requireIdle(blocked);
  if (isDesktop()) await flushDesktopWrites();
  else {
    flushPersistWrites();
    await flushChatWrites();
    flushPersistWrites();
  }
  requireIdle(blocked);
}

export function reloadAfterUpdate(blocked: () => string | undefined) {
  requireIdle(blocked);
  prepareChunkReload();
  location.reload();
}
