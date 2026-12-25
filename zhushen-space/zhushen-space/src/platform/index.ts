import { isTauri } from '@tauri-apps/api/core';
import { webUpdates } from './webUpdates';
import { mobileUpdates } from './mobileUpdates';

/** 桌面调试也会打开 Vite 地址，宿主身份以 Tauri 注入的运行时标记为准。 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !(window as Window & {duelMemoryOnly?:boolean}).duelMemoryOnly && isTauri();
}

/** 只有部署的网页尝试同源 Pages Functions。自定义域名仍可用，调用方负责校验响应。 */
export function hasSameOriginPages(): boolean {
  if (isDesktop() || typeof location === 'undefined') return false;
  const { protocol, hostname } = location;
  return (protocol === 'https:' || protocol === 'http:')
    && !['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]'].includes(hostname);
}

/** 安装包使用内置资源，只有部署的网页注册离线缓存。 */
export function registerWebServiceWorker(): void {
  if (import.meta.env.DEV || typeof window === 'undefined' || isDesktop()) return;
  if (import.meta.env.MODE === 'mobile') mobileUpdates.start();
  else if ('serviceWorker' in navigator) webUpdates.start();
}
