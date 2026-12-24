import { create } from 'zustand';

/** 每个图片请求单独登记。取消时立即释放提示，迟到的 finally 不得扣减下一次生成。 */
interface ImageBusyState {
  busy: number;
  title: string;
  preview: string;
  start(title: string, preview: string, signal: AbortSignal): () => void;
}

export const useImageBusy = create<ImageBusyState>((set) => {
  const active = new Set<{ title: string; preview: string }>();
  return {
    busy: 0, title: '', preview: '',
    start(title, preview, signal) {
      if (signal.aborted) return () => {};
      const job = { title, preview };
      function done() {
        if (!active.delete(job)) return;
        signal.removeEventListener('abort', done);
        const latest = [...active].at(-1);
        set({ busy: active.size, title: latest?.title ?? '', preview: latest?.preview ?? '' });
      }
      active.add(job);
      signal.addEventListener('abort', done, { once: true });
      set({ busy: active.size, title, preview });
      return done;
    },
  };
});
