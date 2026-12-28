import { gameStorage } from '../platform/gameStorage';
import { textHash } from './turnFingerprint';

// 仅标识单机对话。不要使用聊天室的账号 ID，也不要将存档名或玩家名交给插件。
export const PLUGIN_CHAT_KEY = 'drpg-plugin-chat';
export const isPluginChatId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:game-[a-f0-9]{32}|legacy-[a-f0-9]{8})$/.test(value);

export function pluginChatId() {
  const existing = gameStorage.getItem(PLUGIN_CHAT_KEY);
  if (isPluginChatId(existing)) return existing;
  const id = 'game-' + Array.from(crypto.getRandomValues(new Uint32Array(4)),
    n => n.toString(16).padStart(8, '0')).join('');
  gameStorage.setItem(PLUGIN_CHAT_KEY, id);
  return id;
}

export function restoredPluginChatId(saved: unknown, slot: string, undo: boolean) {
  if (isPluginChatId(saved)) return saved;
  // 无此字段的旧回退点仍属当前对话。普通旧档以档位区分，重复读取时保持一致。
  if (undo) {
    const current = gameStorage.getItem(PLUGIN_CHAT_KEY);
    return isPluginChatId(current) ? current : null;
  }
  return 'legacy-' + textHash(slot);
}
