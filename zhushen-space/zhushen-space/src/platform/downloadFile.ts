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
  link.hidden = true;
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

type ConfigSaveResult = { kind: 'saved' | 'shared' | 'download'; name: string };
export type OnPickerPending = (downloadInstead: (() => void) | null) => void;

/** 从用户点击直接调用。普通下载无法确认落盘，只有完成写入后才返回 saved。 */
export async function saveConfigFile(blob: Blob, filename: string, onPending?: OnPickerPending): Promise<ConfigSaveResult> {
  if (import.meta.env.MODE === 'mobile') {
    const { saveMobileConfig } = await import('./mobileFiles');
    return saveMobileConfig(blob, filename);
  }
  const host = window as Window & { showSaveFilePicker?: SavePicker };
  if (typeof host.showSaveFilePicker === 'function') {
    let handle: FileSystemFileHandle | undefined;
    try {
      const picker = host.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: '全局配置 JSON', accept: { 'application/json': ['.json'] } }],
      });
      // WebView 可能一直不返回。仅在用户选择直接下载时放弃等待，迟到的句柄不再写入。
      handle = onPending ? await Promise.race([
        picker, new Promise<undefined>(resolve => onPending(() => resolve(undefined))),
      ]) : await picker;
    } catch (e) {
      // 有些嵌入环境暴露了选择器却不允许打开。用户取消或拒绝授权时不另行下载。
      if (!(e instanceof DOMException && ['SecurityError', 'NotSupportedError'].includes(e.name))) throw e;
    } finally {
      onPending?.(null);
    }
    if (handle) {
      const writer = await handle.createWritable();
      try {
        await writer.write(blob);
        await writer.close();
      } catch (e) {
        try { await writer.abort(); } catch { /* 保留最初的写入错误 */ }
        throw e;
      }
      return { kind: 'saved', name: handle.name };
    }
  }
  await downloadFile(blob, filename);
  return { kind: 'download', name: filename };
}

// 部分手机文件提供方会把 JSON、zsvec 标为通用二进制。仍由各导入器校验内容。
export const jsonFileTypes = import.meta.env.MODE === 'mobile' ? undefined : '.json,application/json';
