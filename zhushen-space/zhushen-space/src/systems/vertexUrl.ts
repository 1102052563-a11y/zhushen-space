// 只识别原内置转发路径，不按名称或模型误删用户自定义的兼容接口。
export function retiredVertexUrl(value: unknown) {
  return typeof value === 'string' && /\/api\/gw\/vertex(?:[/?#]|$)/i.test(value.replace(/%2f/ig, '/').replace(/%3f/ig, '?'));
}

// 编辑时允许项目和区域尚未填完。发请求时重新构造地址，拒绝导入配置中的自定义主机、路径或参数。
function vertexHost(location: string) {
  if (location === 'global') return 'aiplatform.googleapis.com';
  if (location === 'us' || location === 'eu') return `aiplatform.${location}.rep.googleapis.com`;
  return `${location}-aiplatform.googleapis.com`;
}

export function vertexBaseUrl(projectId: string, location: string): string {
  return `https://${vertexHost(location)}/v1/projects/${projectId}/locations/${location}/publishers/google`;
}

export function parseVertexBase(baseUrl: string) {
  const parts = /^https:\/\/[^/?#]+\/v1\/projects\/([^/?#]*)\/locations\/([^/?#]*)\/publishers\/google$/.exec(baseUrl);
  return parts ? { projectId: parts[1], location: parts[2] } : { projectId: '', location: 'global' };
}

export function vertexChatUrl(baseUrl: string, modelId: string): string {
  const { projectId, location } = parseVertexBase(baseUrl);
  if (!/^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,20})$/.test(projectId)) {
    throw new Error('请填写有效的 Google Cloud 项目 ID。');
  }
  if (!/^(?:global|us|eu|[a-z]+(?:-[a-z]+)+[0-9]+)$/.test(location) || location.length > 40) {
    throw new Error('请填写有效的 Vertex 区域，例如 global 或 us-central1。');
  }
  const base = vertexBaseUrl(projectId, location);
  if (base !== baseUrl) throw new Error('Vertex 直连仅支持 Google 官方地址，请重新设置项目和区域。');
  const model = modelId.trim().replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(model)) throw new Error('请填写有效的 Vertex Gemini 模型 ID。');
  return `${base}/models/${model}:streamGenerateContent?alt=sse`;
}
