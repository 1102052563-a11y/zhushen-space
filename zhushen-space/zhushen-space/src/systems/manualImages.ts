import { captureBackground } from './backgroundTasks';
import { shrinkDataUrl } from './imageGen';

type ImageTarget = () => boolean;
type ShowError = (message: string) => void;
type ImageWork = (current: ReturnType<typeof captureBackground>) => Promise<void>;

// 手动补图允许关掉面板后继续。取消时立刻解锁，不等慢接口返回；旧 finally 不能影响之后发起的生成。
export async function manualImageTask(setBusy: (busy: boolean) => void, setError: ShowError,
  available: ImageTarget, work: ImageWork) {
  const session = captureBackground();
  const current = Object.assign(() => session() && available(), { signal: session.signal });
  if (!current()) return;
  const cancel = () => setBusy(false);
  session.signal.addEventListener('abort', cancel, { once: true });
  setBusy(true);
  setError('');
  try {
    await work(current);
  } catch (error) {
    if (current()) setError(error instanceof Error ? error.message : '生成失败');
  } finally {
    session.signal.removeEventListener('abort', cancel);
    if (session()) setBusy(false);
  }
}

export function uploadManualImage(file: File, available: ImageTarget, save: (image: string) => void,
  setError: ShowError, maxDim = 1024) {
  if (file.size > 3 * 1024 * 1024) { alert('图片请小于 3MB'); return; }
  const current = captureBackground();
  if (!current() || !available()) return;
  const reader = new FileReader();
  const stop = () => reader.abort();
  const cleanup = () => current.signal.removeEventListener('abort', stop);
  const failed = () => { if (current() && available()) setError('图片读取失败，请检查图片格式'); };
  current.signal.addEventListener('abort', stop, { once: true });
  reader.onloadend = cleanup;
  reader.onerror = failed;
  reader.onload = async () => {
    if (!current() || !available()) return;
    try {
      const image = await shrinkDataUrl(String(reader.result), maxDim);
      if (current() && available()) save(image);
    } catch { failed(); }
  };
  try { reader.readAsDataURL(file); }
  catch { cleanup(); failed(); }
}
