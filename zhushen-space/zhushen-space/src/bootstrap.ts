import { isDesktop, registerWebServiceWorker } from './platform';
import './index.css';

// 不能静态 import main.tsx。Zustand 在模块求值时就会恢复持久化状态。
async function boot() {
  const root = document.getElementById('root')!;
  // 先隔离子窗口，再载入任何会创建角色或恢复进度的模块。主窗口始终走正常启动流程。
  if (window.self !== window.top && location.hash === '#battle-training') {
    try {
      for (const key of ['localStorage','sessionStorage']) {
        const data = new Map<string,string>();
        const memory: Storage = {
          get length() { return data.size; },
          clear() { data.clear(); },
          getItem(k: string) { return data.get(String(k)) ?? null; },
          setItem(k: string,v: string) { data.set(String(k),String(v)); },
          removeItem(k: string) { data.delete(String(k)); },
          key(i: number) { return [...data.keys()][i] ?? null; },
        };
        Object.defineProperty(window,key,{value:memory,configurable:false});
      }
      Object.defineProperty(window,'duelMemoryOnly',{value:true});
      await import('./training');
    } catch {
      root.textContent = '演练场启动失败，请退出演练后重试。';
    }
    return;
  }
  registerWebServiceWorker();
  let menu: { hasChat: boolean } | undefined;
  const desktop = isDesktop();
  const status = document.createElement('section');
  status.style.cssText = 'max-width:34rem;margin:20vh auto;padding:1.5rem;line-height:1.8;color:#cae3e1;overflow-wrap:anywhere;font-family:system-ui,sans-serif';
  try {
    if (desktop) {
      status.setAttribute('role', 'status');
      root.replaceChildren(status);
      const progress = (message: string) => { status.textContent = message; };
      progress('轮回乐园 · 正在打开本机数据库…');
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
    } else {
      const { recoverWebRestore } = await import('./systems/webRestore');
      await recoverWebRestore();
    }
  } catch (error) {
    status.setAttribute('role', 'alert');
    status.textContent = desktop ? '本机数据库未能就绪。为保护已有进度，游戏已暂停启动。'
      : '无法确认浏览器中的存档是否完整。请检查存储权限和剩余空间，关闭其他游戏标签页后重试。';
    const detail = document.createElement('p');
    detail.textContent = String(error);
    const retry = document.createElement('button');
    retry.textContent = '重新尝试';
    retry.style.cssText = 'margin-top:1rem;border:1px solid #49bea6;border-radius:6px;padding:.35rem 1rem';
    retry.onclick = () => location.reload();
    status.append(detail, retry);
    root.replaceChildren(status);
    return;
  }
  const { mountGame } = await import('./main');
  mountGame(menu);
}
void boot();
