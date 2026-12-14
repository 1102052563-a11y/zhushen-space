/** 只保留 HTTP(S) 主机和端口。鉴权可能出现在用户名、路径、查询串或代理嵌套地址中。 */
export function apiLogHost(address?: string): string {
  if (!address) return '';
  try {
    const url = new URL(address);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.host;
  } catch { /* 解析失败时不回显原文 */ }
  return '';
}

/** 服务端错误可能原样带回密钥或用户输入，只记录可识别的状态码和异常类型。 */
export function apiLogFailure(error: unknown): string {
  if (error instanceof Error) {
    const status = /^HTTP ([1-5]\d{2})\b/.exec(error.message);
    if (status) return status[0];
    if (['AbortError', 'TimeoutError', 'TypeError', 'NotAllowedError', 'NotSupportedError'].includes(error.name)) {
      return error.name;
    }
  }
  return '请求异常';
}
