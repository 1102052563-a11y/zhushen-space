/** 手机 WebView 不能直接把 blob: 下载到文件管理器，交给系统的保存 / 分享面板。 */
export async function downloadFile(blob: Blob, filename: string): Promise<void> {
  if (import.meta.env.MODE === 'mobile') {
    const { shareFile } = await import('./mobileFiles');
    return shareFile(blob, filename);
  }
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  try { link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 30_000); }
}

// 部分手机文件提供方会把 JSON、zsvec 标为通用二进制。仍由各导入器校验内容。
export const jsonFileTypes = import.meta.env.MODE === 'mobile' ? undefined : '.json,application/json';
