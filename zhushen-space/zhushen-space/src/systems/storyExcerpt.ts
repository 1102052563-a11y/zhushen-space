// 只处理聊天楼层已发布的 content。勿从 raw、推理、变量或预生成缓存截取预览。
const privateBlocks = /<(think(?:ing)?|think_battle|analysis|UpdateVariable|state|upstore|script|style|状态结算|变量更新|世界之源结算)(?=\s|>)[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const timing = /^[\s>*#\x60]*(?:【时间结算块|时间结算\s*[：:])/;
const format = (s: string) => s.replace(privateBlocks, '').replace(/<[^>]+>/g, '')
  .replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/^[ \t]*(?:#+|>|[-=]{2,})[ \t]*/gm, '')
  .replace(/\*{2}|\x60{1,3}/g, '').replace(/\s+/g, ' ').trim();

export function saveExcerpt(content: string) {
  const visible = content.replace(privateBlocks, '').trim();
  const lines = visible.split(/\r?\n/);
  if (timing.test(visible)) {
    lines.shift();
    while (lines.length && /^(?:\s*$|\s*>|\s*[*#]*(?:时间结算|任务期限|剩余时间|轮回历|世界时间|[（(](?:态势|临界)))/.test(lines[0])) lines.shift();
  }
  // 将旧版单行截断的时间头留空，防止把一段虚假的“正文摘要”带入新档。
  return Array.from(format(lines.join('\n')).slice(0, 184)).slice(0, 90).join('');
}

export function latestStoryExcerpt(messages: readonly { role?: string; content?: unknown; narrativeDraft?: string }[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const row = messages[i];
    if (row?.role !== 'assistant' || row.narrativeDraft || typeof row.content !== 'string') continue;
    const body = saveExcerpt(row.content);
    if (body) return body;
  }
  return '';
}

export function importedExcerpt(current: unknown, rows: Parameters<typeof latestStoryExcerpt>[0]) {
  const old = typeof current === 'string' ? current : '';
  return !old.trim() || timing.test(old) ? latestStoryExcerpt(rows) : saveExcerpt(old);
}

export function hitExcerpt(content: string, query: string) {
  const text = format(content);
  const term = query.trim();
  if (!term || /^#?\d+$/.test(term)) return;
  const index = text.toLowerCase().indexOf(term.toLowerCase());
  if (index < 0) return;
  const end = index + term.length;
  return {
    prefix: (index > 24 ? '…' : '') + text.slice(Math.max(0, index - 24), index),
    match: text.slice(index, end),
    suffix: text.slice(end, end + 38) + (text.length > end + 38 ? '…' : ''),
  };
}
