import { createJSONStorage, persist as zustandPersist } from 'zustand/middleware';
import { isDesktop } from './index';
import { gameStorage } from './gameStorage';
import { gameStorageKeys } from './storageKeys';

// 网页也要遵守切档时的写入挂起。禁用 Web Storage 时保留 Zustand 的纯内存模式。
function storage() {
  if (!isDesktop() && typeof localStorage === 'undefined') throw Error('本机存储不可用');
  return gameStorage;
}

// 保留 Zustand 的泛型推断、partialize 及迁移选项。压缩和延迟写入由自身适配器处理。
export const persist: typeof zustandPersist = (initializer, options) =>
  zustandPersist(initializer, options.storage
    ? options
    : { ...options, storage: createJSONStorage(storage) });

// 桌面快照与诊断只枚举迁移白名单，避免混入旧数据和账户信息。网页沿用已有范围。
export function activeStorageKeys(): readonly string[] {
  if (isDesktop()) return gameStorageKeys;
  const keys: string[] = [];
  for (let i = 0; i < gameStorage.length; i++) {
    const key = gameStorage.key(i);
    if (key) keys.push(key);
  }
  return keys;
}
