import { invoke } from '@tauri-apps/api/core';
import { flushPersistWrites, hasPendingPersistWrites } from '../systems/compressedStorage';
import { flushChatWrites, hasPendingChatWrites } from '../systems/chatDb';
import { flushGameStorage, hasPendingGameWrites } from './gameStorage';
import { drainSqlite, reportStorageFailure } from './sqlite';
import { isDesktop } from './index';

export async function flushDesktopWrites() {
  flushPersistWrites();
  const desktop = isDesktop();
  const images = desktop ? await import('./images') : undefined;
  const library = desktop ? await import('../systems/wbDb') : undefined;
  for (;;) {
    if (images) await images.flushImageMirror();
    if (library) await library.flushLibrary();
    await flushChatWrites();
    await flushGameStorage();
    await drainSqlite();
    // 在等另一个队列时，结算可能又排入状态、图片或资料库写入。
    // 定时器里的修改尚未进入 SQLite，必须一并提交后才允许关闭、重载或备份。
    if (!desktop || !(hasPendingPersistWrites() || hasPendingGameWrites() || hasPendingChatWrites()
      || images?.hasPendingImageWrites() || library?.hasPendingLibraryWrites())) return;
    flushPersistWrites();
  }
}

export function reloadGame() {
  if (!isDesktop()) return location.reload();
  void flushDesktopWrites().then(() => location.reload()).catch(reportStorageFailure);
}

function warn(message: string, closing = false) {
  const id = 'lunhui-write-warning';
  document.getElementById(id)?.remove();
  const bar = document.createElement('div');
  bar.id = id;
  bar.setAttribute('role', 'alert');
  bar.style.cssText = 'position:fixed;z-index:2147483647;top:12px;left:50%;transform:translateX(-50%);width:min(92vw,42rem);background:#241818;color:#fed7aa;border:1px solid #b97258;padding:1rem;border-radius:8px;overflow-wrap:anywhere';
  bar.textContent = (closing ? '保存失败，已暂停关闭窗口。' : '游戏数据保存异常。') + message;
  const button = (label: string, action: () => void) => {
    const el = document.createElement('button');
    el.textContent = label;
    el.style.cssText = 'margin-left:1em;text-decoration:underline';
    el.onclick = action;
    bar.append(el);
  };
  button('重试写入', () => {
    void flushDesktopWrites().then(() => bar.remove()).catch(error => warn(String(error), closing));
  });
  if (closing) button('放弃未保存的进度并退出', () => { void invoke('finish_close'); });
  document.body.append(bar);
}

export async function installStorageLifecycle() {
  let closing = false;
  window.addEventListener('lunhui:chat-unavailable', () => {
    const dialog = document.createElement('dialog');
    dialog.oncancel = event => event.preventDefault();
    dialog.style.cssText = 'margin:auto;padding:1.5rem;background:#101922;color:#f5d5b5;border-radius:12px;max-width:90vw';
    dialog.textContent = '未能读取本机对话，已暂停游戏以保护历史记录。';
    const retry = document.createElement('button');
    retry.textContent = '重新载入';
    retry.style.cssText = 'margin-left:1rem;text-decoration:underline';
    retry.onclick = reloadGame;
    dialog.append(retry);
    document.body.append(dialog);
    dialog.showModal();
  }, { once: true });
  window.addEventListener('lunhui:storage-error', event => warn((event as CustomEvent<string>).detail));
  window.addEventListener('lunhui:close', async () => {
    if (closing) return;
    closing = true;
    try {
      await flushDesktopWrites();
      await invoke('finish_close');
    } catch (error) {
      closing = false;
      warn(String(error), true);
    }
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'F5' || (event.ctrlKey && event.key.toLowerCase() === 'r')) {
      event.preventDefault();
      reloadGame();
    }
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void flushDesktopWrites().catch(reportStorageFailure);
  });
  await invoke('enable_close_guard');
}
