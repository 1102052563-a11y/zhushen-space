/** 短签名：FNV-1a 32 位 → base36。先把 \r\n 归一成 \n——同一段文字在 CRLF/LF 构建下必须同签名。 */
export function promptSig(text: string): string {
  const t = (text || '').replace(/\r\n/g, '\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
