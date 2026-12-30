const flag = 'lunhui.plugins.v1.metheus';

// 在存档和插件工作区异步恢复之前，正文渲染也要知道上次是否启用了脚本。
export function setMetheusActive(active: boolean) {
  try {
    if (active) localStorage.setItem(flag, '1');
    else localStorage.removeItem(flag);
  } catch { /* 无可写存储时仍允许本次会话使用。 */ }
  session = active;
}
let session: boolean | undefined;
export function metheusActive() {
  if (session !== undefined) return session;
  try { return localStorage.getItem(flag) === '1'; } catch { return false; }
}

// 仅解析两种正文标记协议。玩家导入的酒馆规则留在插件沙箱，
// 不在游戏页面执行规则里的正则表达式或注入其 HTML。
function spans(s: string) {
  const out: { index: number; end: number; prompt: string }[] = [];
  let start = -1, position = -1, closing = '';
  for (const token of s.matchAll(/<\/?local_img>|【\/?local_img】/g)) {
    if (!token[0].includes('/')) {
      start = token.index!;
      position = start + token[0].length;
      closing = token[0][0] === '<' ? '</local_img>' : '【/local_img】';
    } else if (token[0] === closing) {
      out.push({ index: start, end: token.index! + token[0].length, prompt: s.slice(position, token.index) });
      closing = '';
    }
  }
  return out;
}

export function localImageEntries(s: string) {
  if (!s.includes('local_img') || !metheusActive()) return [];
  return spans(s).map(({ index, prompt }) => ({ index, prompt: prompt.trim() })).filter(entry => entry.prompt);
}

function render(s: string, history: boolean) {
  if (!/local_img|ld-solidified|data-ld-hash/.test(s) || !metheusActive()) return s;
  const clean = s.replace(/<div\b[^>]*\bclass=["']ld-solidified["'][^>]*>.*?<\/div\s*>/gis, '')
    .replace(/<img\b[^>]*>/gi, tag => tag.includes('data-ld-hash=') && tag.includes('data-ld-prompt=') ? '' : tag);
  let text = '', offset = 0;
  for (const { index, end, prompt } of spans(clean)) {
    text += clean.slice(offset, index);
    if (history) text += '<local_img>' + prompt + '</local_img>';
    offset = end;
  }
  return text + clean.slice(offset);
}

export const localImageContext = (s: string) => render(s, true);
export const stripLocalImages = (s: string) => render(s, false);
