import { readTurnPoint, TURN_POINT_KEY } from './turnRecovery';
import { migrateOldStory } from './oldStory';
import { compressWithMark, decompressMaybe, isCompressed } from './compressedStorage';
import { currentStore } from './retiredConfig';
import { isPluginChatId, PLUGIN_CHAT_KEY } from './pluginChatIdentity';
import type { SaveSlot } from './saveManager';

// 只识别凭据字段。世界书关键词、变量名、物品等使用的 key / *Key 要原样保留。
const SECRET = /^(?:apiKey|apiToken|openaiKey|localOpenaiKey|azureKey|googleKey|depthKey|rerankKey|adminKey|xApiKey|authorization|proxyAuthorization|accessToken|refreshToken|chatToken|authToken|token|password|clientSecret|cookie)$/i;
const isSecret = (name: string) => SECRET.test(name.replace(/[_-]/g, ''));

/** 已配置密钥的连接保留整个对象，避免旧密钥被发往导入文件中的新地址。 */
export function hasCredentials(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCredentials);
  return isRecord(value) && Object.entries(value).some(([key, v]) =>
    (isSecret(key) && typeof v === 'string' && !!v) || hasCredentials(v));
}

function cleanParams(params: URLSearchParams, depth = 0) {
  const clean = new URLSearchParams();
  for (const [key, value] of params) {
    if (isSecret(key) || /^(key|secret|sig|signature|auth)$/i.test(key)) continue;
    // 代理网关把真正的上游 URL 放在 ?url= 中，URLSearchParams 已解码一层。
    const nested = /^(url|upstream|target|endpoint)$/i.test(key) || /^https?:\/\//i.test(value);
    clean.append(key, nested ? cleanEndpoint(value, depth + 1) : value);
  }
  return clean;
}

function cleanEndpoint(value: string, depth = 0): string {
  if (depth > 6) return '';
  if (!/[?#@]/.test(value)) return value;
  try {
    const relative = /^\/(?!\/)/.test(value);
    const url = relative ? new URL(value, 'https://local.invalid') : new URL(value);
    url.username = url.password = url.hash = '';
    url.search = cleanParams(url.searchParams, depth).toString();
    // 尾部单独的 # 是接口原样使用标记，生图代理还会用 {url} 作替换占位符。
    const literal = value.indexOf('#') === value.length - 1 ? '#' : '';
    const clean = (relative ? url.pathname + url.search : url.href) + literal;
    return value.includes('{url}') ? clean.replace(/%7Burl%7D/gi, '{url}') : clean;
  } catch {
    // 相对路径和代理模板可能不是完整 URL，不能确认安全的查询串不随包导出。
    return value.split(/[?#]/)[0].replace(/\/\/[^/]*@/, '//');
  }
}

// 兼容未压缩旧档和带 LZ 标记的新版存储。出错时中止，绝不回退为写出原串。
function cleanStore(raw: string, key: string): string {
  try {
    // 插件对话标识是定长的纯文本，普通读档后也会写入旧档的回退点。
    if (key === PLUGIN_CHAT_KEY) {
      if (!isPluginChatId(raw)) throw new Error();
      return raw;
    }
    const plain = decompressMaybe(raw);
    if (!plain) throw new Error();
    const parsed = JSON.parse(plain);
    if (!isRecord(parsed)) throw new Error();
    const value = isRecord(parsed.state)
      ? { ...parsed, state: currentStore(key, parsed.state) }
      : currentStore(key, parsed);
    const clean = JSON.stringify(stripKeys(value));
    if (clean === plain) return raw;
    return isCompressed(raw) ? compressWithMark(clean) : clean;
  } catch {
    throw new Error('存档中的数据损坏或无法脱敏，操作已取消。');
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 不修改原对象和本地存档。仅处理结构化凭据，玩家在剧情或提示词中手填的内容属于正文。 */
export function stripKeys<T>(obj: T): T {
  if (Array.isArray(obj)) return obj.map(stripKeys) as T;
  if (!isRecord(obj)) return obj;
  const fields = Object.entries(obj).map(([key, value]) => {
    if (isSecret(key) && typeof value === 'string') return [key, ''];
    if (key === 'stores' && isRecord(value)) {
      // SaveSlot.data.stores 和 data.undo.stores，含旧版存档嵌入的快照。
      return [key, Object.fromEntries(Object.entries(value).map(([k, v]) => [
        k, typeof v === 'string' && (k.startsWith('drpg-') || k === 'zhushen-save-v1') ? cleanStore(v, k) : stripKeys(v),
      ]))];
    }
    if (typeof value === 'string') {
      if (/^(?:baseUrl|apiUrl|apiBase|rerankBase|openaiBaseUrl|localOpenaiUrl|sovitsUrl|depthUrl|endpoint|corsProxy)$/i.test(key)) return [key, cleanEndpoint(value)];
      if (key === 'sovitsExtra') return [key, cleanParams(new URLSearchParams(value)).toString()];
      if (key === 'workflowJson' && value.trim()) {
        try { return [key, JSON.stringify(stripKeys(JSON.parse(value)))]; }
        catch { return [key, '']; }
      }
    }
    return [key, stripKeys(value)];
  });
  return Object.fromEntries(fields) as T;
}

/** 所有离开本机存档库的副本（手动导出、目录备份、云端、迁移包）共用这一出口。 */
export function portableSlot(slot: SaveSlot, allowed: ReadonlySet<string>): SaveSlot {
  const data = slot?.data;
  if (!isRecord(data?.stores) || (data.undo != null && !isRecord(data.undo?.stores))) {
    throw new Error('存档格式不正确');
  }
  const pick = (stores: Record<string, string>) => Object.fromEntries(
    Object.entries(migrateOldStory(stores)).filter(([key]) => allowed.has(key)).map(([key, value]) => {
      if (typeof value !== 'string') throw new Error('存档中的数据格式不正确');
      return [key, value];
    }),
  );
  const stores = pick(data.stores);
  if (!Object.keys(stores).length) throw new Error('未找到可识别的存档数据。');
  const undo = data.undo && pick(data.undo.stores);
  if (data.undo && undo && TURN_POINT_KEY in data.undo.stores) {
    const point = readTurnPoint(data.undo.stores);
    if (!point) throw new Error('存档中的回退点格式不正确。');
    undo[TURN_POINT_KEY] = JSON.stringify({ id: point.id, before: point.before, missing: [...point.missing] });
  }
  return stripKeys({
    ...slot,
    data: {
      ...data,
      stores,
      ...(data.undo && undo ? { undo: { ...data.undo, stores: undo } } : {}),
    },
  });
}
