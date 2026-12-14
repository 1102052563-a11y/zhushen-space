import { trimIdleCaches } from '../systems/idleCaches';
import { modelTasks } from './modelTasks';
import { sqlite } from './sqlite';

const MENU_IDLE = 10_000;
const BACKGROUND_IDLE = 30_000;

// 同一次停留只回收一次。快速返回、切换面板或组件卸载时取消尚未执行的任务。
// 正文生成和后台请求结束后再尝试，既不终止任务，也不在回收时调用写入或重载接口。
export function watchIdleMemory(onMenu: boolean, busy: () => boolean, releaseText: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function collect() {
    timer = undefined;
    if (!document.hidden && !onMenu) return;
    if (busy() || modelTasks.snapshot().some(task => task.ended === undefined)) {
      schedule();
      return;
    }
    releaseText();
    trimIdleCaches();
    // 只释放可以重建的本机索引。失败时保留原有数据，不产生存档写入警告。
    void sqlite({ op: 'trimCaches' }).catch(() => {});
  }
  function schedule() {
    clearTimeout(timer);
    if (document.hidden || onMenu) {
      timer = setTimeout(collect, document.hidden ? BACKGROUND_IDLE : MENU_IDLE);
    }
  }
  document.addEventListener('visibilitychange', schedule);
  schedule();
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', schedule);
  };
}
