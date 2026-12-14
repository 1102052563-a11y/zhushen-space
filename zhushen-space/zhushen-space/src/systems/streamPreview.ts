// 流式预览只替换同一 id 的末楼。每次变更使用独立版本号，保留列表前缀的身份。
// 不保存上一个数组或整个版本对象，以免一条消息牵住流式期间所有正文和历史数组。
interface Stamp { prefix: object; current: object; previous?: object }
const stamps = new WeakMap<readonly unknown[], Stamp>();

export function previewStamp(rows: readonly unknown[]): Readonly<Stamp> {
  let stamp = stamps.get(rows);
  if (!stamp) {
    stamp = { prefix: {}, current: {} };
    stamps.set(rows, stamp);
  }
  return stamp;
}

export function streamPrefixToken(rows: readonly unknown[]) {
  return previewStamp(rows).prefix;
}

/** 只在不可变的 updatePreview 调用后标记。追加、编辑、定稿及非末楼预览沿用完整校对。 */
export function markStreamPreview<T extends { id: number }>(previous: T[], next: T[]): T[] {
  const index = previous.length - 1;
  if (previous === next || index < 0 || previous.length !== next.length ||
      previous[index] === next[index] || previous[index].id !== next[index].id) return next;
  const from = previewStamp(previous);
  stamps.set(next, { prefix: from.prefix, current: {}, previous: from.current });
  return next;
}
