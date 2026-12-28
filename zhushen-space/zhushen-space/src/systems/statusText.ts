/** 状态字段里的换行、分号和竖线可能属于描述。只在最外层切。 */
export function statusParts(text: string, separator: 'rows' | 'fields' | 'prose' = 'rows') {
  const parts: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if ('(（【['.includes(c)) depth++;
    else if (')）】]'.includes(c)) depth = Math.max(0, depth - 1);
    if (depth) continue;
    const pipe = c === '|' || c === '｜';
    if (separator === 'fields' ? pipe : /[;；\n]/.test(c) ||
        (separator === 'prose' && pipe && /\s/.test(text[i-1]) && /\s/.test(text[i+1]))) {
      parts.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  parts.push(text.slice(from).trim());
  return separator === 'fields' ? parts : parts.filter(Boolean);
}

export function statusFields(raw: string) {
  const value = raw.replace(/\*\*([^*\n]+)\*\*/g, '$1').trim();
  const open = value.search(/[（(]/);
  const bracket = open > 0 && /[)）]$/.test(value);
  const head = bracket ? value.slice(0, open).trim() : value;
  const sep = head.search(/(?<!\d)[:：]/);
  const label = sep > 0 ? head.slice(0, sep).trim() : head;
  const tail = sep > 0 ? head.slice(sep + 1).trim() : '';
  const emoji = tail && /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200D\uFE0F]+$/u.test(tail) ? tail : '';
  const content = bracket ? value.slice(open + 1, -1) : '';
  const [effect, activate, end, ...source] = statusParts(content, 'fields');
  return { name: label, emoji, effect: [!emoji && tail, effect].filter(Boolean).join(' · '),
    activate, end, source: source.filter(Boolean).join(' · ') };
}

export const departureTimer = (name: string) =>
  /^(?:强制|限时|任务世界|衍生世界|主线)?(?:返程|返回乐园|回归(?:乐园)?|撤离|离场|传送)(?:时限|窗口|倒计时|待命|准备期|等待|期限|倒数)$/.test(name.trim());

export function clearDepartureStatus(status: string) {
  const list = statusParts(status);
  const kept = list.filter(line => !departureTimer(statusFields(line).name));
  return kept.length === list.length ? status : kept.join(';') || '一切正常';
}
