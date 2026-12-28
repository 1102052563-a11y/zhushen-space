import { lenientJsonParse } from './stateParser';

function stripFences(text: string) {
  return text.replace(/```(?:json)?/gi, '').trim();
}

/** 成就、称号只允许一份结果。保留首尾花括号间的完整文本，避免误用多个候选中的某一个。 */
export function parseSingleObjectReply(text: string) {
  const body = stripFences(String(text ?? ''));
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  return lenientJsonParse(start >= 0 && end > start ? body.slice(start, end + 1) : body);
}

/** 技能树和副职业的回复可能包含示例。优先取最后一个含对象的代码块，再从末尾找出完整对象。 */
export function parseLastObjectReply(text: string) {
  const raw = String(text ?? '');
  let body = raw;
  for (const [, block] of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (block.includes('{')) body = block;
  }
  body = stripFences(body);
  const end = body.lastIndexOf('}');
  let depth = 0, quote = '';
  for (let i = end; i >= 0; i--) {
    const c = body[i];
    if (quote && c !== quote) continue;
    if (c === '"' || c === "'") {
      // 反向扫描时，只有引号之前连续的反斜杠为奇数个才是转义。
      let slashes = 0;
      while (body[i - slashes - 1] === '\\') slashes++;
      if (slashes % 2 === 0) quote = quote ? '' : c;
    } else if (c === '}') depth++;
    else if (c === '{' && --depth === 0) return lenientJsonParse(body.slice(i, end + 1));
  }
  return parseSingleObjectReply(body);
}
