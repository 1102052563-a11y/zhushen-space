// 与已写入的正文检查点、自动存档和压缩世界书保持相同的文本指纹。
export function textHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function anchorHash(row?: { id: number; role: string; content: string; raw?: string }) {
  return row ? textHash(JSON.stringify([row.id, row.role, row.content, row.raw])) : '';
}
