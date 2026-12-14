import { isDesktop } from './platform';
import './index.css';

// 不能静态 import main.tsx。Zustand 在模块求值时就会恢复持久化状态。
async function boot() {
  const root = document.getElementById('root')!;
  let menu: { hasChat: boolean } | undefined;
  if (isDesktop()) {
    const status = document.createElement('section');
    // 短暂的载入文字不必触发整套正文中文字体的读取与解析。
    status.style.cssText = 'max-width:34rem;margin:20vh auto;padding:1.5rem;line-height:1.8;color:#cae3e1;overflow-wrap:anywhere;font-family:system-ui,sans-serif';
    status.setAttribute('role', 'status');
    root.replaceChildren(status);
    const progress = (message: string) => { status.textContent = message; };
    progress('轮回乐园 · 正在打开本机数据库…');
    try {
      const { prepareDesktopStorage } = await import('./platform/desktopStorage');
      menu = await prepareDesktopStorage(progress);
      progress('轮回乐园 · 正在检查和迁移本机图片…');
      const { prepareImages } = await import('./platform/images');
      await prepareImages();
      progress('轮回乐园 · 正在载入世界书和预设…');
      const { prepareLibrary } = await import('./systems/wbDb');
      await prepareLibrary();
      const { installStorageLifecycle } = await import('./platform/storageLifecycle');
      await installStorageLifecycle();
      progress('轮回乐园 · 正在载入游戏…');
    } catch (error) {
      progress('本机数据库未能就绪。为保护已有进度，游戏已暂停启动。');
      const detail = document.createElement('p');
      detail.textContent = String(error);
      const retry = document.createElement('button');
      retry.textContent = '重新尝试';
      retry.style.cssText = 'margin-top:1rem;border:1px solid #49bea6;border-radius:6px;padding:.35rem 1rem';
      retry.onclick = () => location.reload();
      status.append(detail, retry);
      return;
    }
  }
  const { mountGame } = await import('./main');
  mountGame(menu);
}
void boot();
