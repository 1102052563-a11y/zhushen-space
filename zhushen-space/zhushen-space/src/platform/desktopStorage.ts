import { obsoleteStoryKeys, oldStoryChanges, migrateOldStory } from '../systems/oldStory';
import { legacySlots } from '../systems/saveDb';
import { legacyChat } from '../systems/chatDb';
import { hydrateGameStorage } from './gameStorage';
import { sqlite, type StorageInfo } from './sqlite';
import { gameStorageKeys } from './storageKeys';
import { invoke } from '@tauri-apps/api/core';
import { setLocalResourcePacks } from './resourceUrl';
import type { PackCatalog } from './resourcePacks';

// 仅查询本机已挂载的包。可选资源不可用不能阻塞游戏启动或存档恢复。
async function prepareResourceSources() {
  if (import.meta.env.MODE !== 'desktop' || import.meta.env.DEV) return;
  try {
    const catalog = await invoke<PackCatalog>('resource_packs');
    setLocalResourcePacks(catalog.packs);
  } catch { /* 旧客户端无资源管理接口时仍可按需联网 */ }
}

/** 在导入 App 及任何业务 store 前完成。旧 WebView 数据只读，普通浏览器数据由迁移包导入。 */
export async function prepareDesktopStorage(progress: (message: string) => void) {
  const info = await sqlite<StorageInfo>({ op: 'info', startup: true });
  let count = info.messages;
  if (!info.migrated) {
    progress('正在检查旧版桌面存档…');
    await sqlite({ op: 'migrationBegin' });
    try {
      let slots = 0;
      for await (const slot of legacySlots()) {
        await sqlite({ op: 'migrationSlot', slot });
        progress('正在迁移桌面存档，已读取 ' + (++slots) + ' 份。请保持窗口开启。');
      }
      const states: Record<string, string> = {};
      for (const key of [...gameStorageKeys, ...obsoleteStoryKeys]) {
        const value = localStorage.getItem(key);
        if (value !== null) states[key] = value;
      }
      progress('正在载入对话与游戏状态…');
      const { messages, archive } = await legacyChat();
      await sqlite({ op: 'migrationCommit', slots, messages, archive, states: migrateOldStory(states) });
      count = messages.length;
    } catch (error) {
      await sqlite({ op: 'migrationRollback' }).catch(() => {});
      throw error;
    }
  }
  const [states] = await Promise.all([sqlite<Record<string, string>>({ op: 'states' }), prepareResourceSources()]);
  const changes = oldStoryChanges(states);
  if (Object.keys(changes).length) {
    await sqlite({ op: 'statePatch', changes });
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete states[key];
      else states[key] = value;
    }
  }
  hydrateGameStorage(states);
  // 只有明确没有检查点时才允许停留在轻量封面。缺少字段仍走完整启动。
  return info.hasPendingTurn === false && Number.isSafeInteger(count) && count >= 0
    ? { hasChat: count > 0 } : undefined;
}
