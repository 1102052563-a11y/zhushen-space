import { retiredVertexUrl } from './vertexUrl';

type Fields = Record<string, unknown>;

// 保留旧条目 ID、模型和路由，绝不把网关口令或旧的 base64 私钥当作直连凭据。
// 设备外的配置文件也不能导入/导出本机密钥引用，即使玩家选择了「含 API Key」。
export function vertexConfig<T>(state: T, portable = false): T {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return state;
  const read = (value: unknown) => {
    if (!value || typeof value !== 'object') return value;
    const item = value as Fields;
    if (retiredVertexUrl(item.baseUrl)) {
      const named = typeof item.name === 'string' && /^Vertex\s*[（(]网关/.test(item.name);
      return { ...item, ...(named ? { name: 'Vertex AI 直连' } : {}), protocol: 'vertex', apiKey: '', baseUrl: '' };
    }
    if (portable && (item.protocol === 'vertex' || String(item.apiKey || '').startsWith('vertex-local:'))) {
      return { ...item, apiKey: '' };
    }
    return value;
  };
  let patch: Fields | undefined;
  for (const [key, value] of Object.entries(state)) {
    if (key === 'apiLibrary' && Array.isArray(value)) {
      const entries = value.map(read);
      if (entries.some((entry, i) => entry !== value[i])) (patch ??= {})[key] = entries;
    } else if (key === 'api' || key.endsWith('Api')) {
      const next = read(value);
      if (next !== value) (patch ??= {})[key] = next;
    }
  }
  return patch ? { ...state, ...patch } : state;
}
