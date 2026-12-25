// 只恢复能确定边界的传输格式，不补写 JSON、变量值或被截断的操作。
export type EnvelopeMode = 'strict' | 'joint' | 'separate';
const fail = (reason: string): never => { throw Error('MVU 变量更新失败：' + reason); };
const tags = /<\/?(?:UpdateVariable|Analysis|JSONPatch)(?=[\s>]|$)/gi;
const fenced = /^```(?:xml|json|mvu)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$/i;
const strict = /^<UpdateVariable>\s*<Analysis>([\s\S]*?)<\/Analysis>\s*<JSONPatch>([\s\S]*?)<\/JSONPatch>\s*<\/UpdateVariable>$/;
const tagged = /^(<UpdateVariable\s*>)?\s*(?:<Analysis\s*>([\s\S]*?)<\/Analysis\s*>\s*)?<JSONPatch\s*>([\s\S]*?)(<\/JSONPatch\s*>)?\s*(<\/UpdateVariable\s*>)?$/i;

// 失败时也保留首个疑似块到末尾的完整片段，不能将多块或带尾文的回复裁成可执行单块。
export function mvuTail(text: string) {
  const pos = text.search(/<UpdateVariable(?=[\s>]|$)|<JSONPatch(?=[\s>]|$)|<Analysis\s*>[\s\S]*?<\/Analysis\s*>\s*<JSONPatch(?=[\s>]|$)/i);
  if (pos < 0) return '';
  const fence = text.slice(0, pos).match(/```(?:xml|json|mvu)?[ \t]*\r?\n\s*$/i);
  return text.slice(pos - (fence?.[0].length ?? 0));
}

function noPatch(text: string): never {
  if (!text) return fail('没有收到变量内容，无法在本地恢复。');
  if (/拒答|拒绝回复|拒绝了本次请求/.test(text)) return fail('变量接口报告正文拒答，没有返回 JSONPatch。请核对正文，必要时重新生成正文。');
  if (/缺少|没有.{0,12}(?:状态|角色|变量|资料)|请提供|无法核对|不足以/.test(text))
    return fail('变量接口要求补充资料，未返回 JSONPatch。请检查独立更新的变量表和预设。');
  if (/<(?:UpdateVariable|Analysis)\b/i.test(text))
    return fail('更新块不完整，缺少 JSONPatch 数组。可能是输出截断，请检查回复末尾与输出长度。');
  return fail('没有收到 JSONPatch 操作数组，本地无法凭正文推算变量。请核对模型返回。');
}

// JSON.parse 会把同一对象中靠前的重名字段静默覆盖。先按字符串边界扫描，
// 解码键名后逐对象检查。补档等严格模式不改写输入，正式回合也只允许删除尾逗号。
function readArray(body: string, mode: EnvelopeMode, note = ''): { patch: unknown; note?: string } {
  const repair = mode !== 'strict' && body.startsWith('[') && body.endsWith(']');
  const keys: Set<string>[] = [];
  const chunks: string[] = [];
  const skipSpaces = (pos: number) => {
    while (pos < body.length && /[ \r\n\t]/.test(body[pos])) pos++;
    return pos;
  };
  let previous = '', start = 0;
  try {
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (/[ \r\n\t]/.test(c)) continue;
      if (c === '"') {
        const from = i;
        while (++i < body.length) {
          if (body[i] === '\\') i++;
          else if (body[i] === '"') break;
        }
        const scope = keys.at(-1);
        if (scope && body[skipSpaces(i + 1)] === ':') {
          const key: string = JSON.parse(body.slice(from, i + 1));
          if (scope.has(key)) return fail('JSONPatch 同一对象内有重复字段，无法确定应保留的值，未执行任何操作。');
          scope.add(key);
        }
      } else if (c === '{') keys.push(new Set());
      else if (c === '}') keys.pop();
      else if (repair && c === ',' && /["0-9el}\]]/.test(previous)) {
        const next = body[skipSpaces(i + 1)];
        if (next === '}' || next === ']') {
          chunks.push(body.slice(start, i));
          start = i + 1;
        }
      }
      previous = c;
    }
    if (chunks.length) {
      note += '已移除 JSONPatch 中 ' + chunks.length + ' 个多余尾逗号。';
      chunks.push(body.slice(start));
    }
    const patch: unknown = JSON.parse(chunks.length ? chunks.join('') : body);
    return note ? { patch, note } : { patch };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    if (body.startsWith('[') && !body.endsWith(']'))
      return fail('JSONPatch 数组不完整，可能在生成时截断。请检查输出长度，未执行任何操作。');
    return fail('JSONPatch 不是合法 JSON，未执行任何操作。');
  }
}

export function readMvuEnvelope(text: string, mode: EnvelopeMode) {
  const raw = text.trim(), tail = mvuTail(raw);
  const found = raw.match(tags)?.map(t => t.toLowerCase()) ?? [];
  const count = (tag: string) => found.filter(t => t === tag).length;
  if (count('<updatevariable') > 1 || count('<jsonpatch') > 1 || count('<analysis') > 1)
    return fail('发现多个更新块或重复标签，无法确定哪一份有效，未执行任何操作。');
  const separate = mode === 'separate';
  let code = separate ? raw : tail;
  if (mode !== 'strict') {
    const wrap = code.match(fenced);
    if (wrap) code = wrap[1].trim();
  }
  if (!separate && raw !== tail && /(?:示例|范例|举例|例如|样例|example)\s*[:：]?\s*$/i.test(raw.slice(0, -tail.length)))
    return fail('回复只给出了操作示例，无法将其认定为本轮更新。');
  const canonical = code.match(strict);
  if (canonical?.[1].trim() && found.length === 6) {
    const body = canonical[2].trim();
    const inner = mode === 'strict' ? null : body.match(fenced);
    return readArray(inner?.[1].trim() ?? body, mode, inner || code !== (separate ? raw : tail)
      ? '已移除更新块的代码围栏，保留原始操作。' : '');
  }
  if (mode === 'strict') {
    if (!count('<jsonpatch')) return noPatch(raw);
    return fail('更新块应以 Analysis 和 JSONPatch 顺序完整收尾。');
  }
  if (!found.length) {
    // 只有整条来自独立变量接口的 JSON 才有明确的执行意图，不从剧情或自然语言中捞取数组。
    if (!separate || !code.startsWith('[')) return noPatch(raw);
    const result = readArray(code, mode, '独立接口只返回操作数组，已按原顺序校验。');
    if (!Array.isArray(result.patch) || !result.patch.length) return noPatch(raw);
    return result;
  }
  if (!count('<jsonpatch')) return noPatch(raw);
  const match = code.match(tagged);
  if (!match) return fail('更新块不完整、标签顺序有误或含额外文字。请核对原始返回。');
  const [, open, analysis, body, endPatch, endBlock] = match;
  if (found.length !== Number(!!open) + (analysis !== undefined ? 2 : 0) + 1 + Number(!!endPatch) + Number(!!endBlock) ||
    (endBlock && (!open || !endPatch)) || (!endPatch && !open))
    return fail('更新块不完整或标签错位，未执行任何操作。');
  if (!separate && !open && raw !== tail) {
    const prefix = raw.slice(0, -tail.length);
    if (!/\n[ \t]*$/.test(prefix))
      return fail('缺少外层 UpdateVariable，无法将正文与操作示例安全区分。');
  }
  const content = body.trim();
  const result = readArray(content.match(fenced)?.[1].trim() ?? content, mode,
    '更新块标签或代码围栏不规范，已按完整 JSONPatch 数组校验，未补写操作。');
  if (!Array.isArray(result.patch)) return fail('JSONPatch 必须是合法的操作数组，最外层使用方括号');
  return result;
}

export function envelopeProblem(text: string, separate: boolean, pending?: string) {
  if (!separate && pending && /无法将正文|只给出了操作示例|多个更新块/.test(pending)) return pending;
  // 旧版随正文模式可能只存了多个片段中的一个。完整标签与当时报错矛盾时不能重放。
  if (!separate && pending && /缺少唯一完整|顺序完整收尾/.test(pending) && strict.test(text.trim()))
    return '旧楼层记录与原始格式错误不一致，无法确认唯一更新块。请核对正文后重 Roll MVU。';
  try {
    const { patch } = readMvuEnvelope(text, separate ? 'separate' : 'joint');
    if (!Array.isArray(patch)) return 'JSONPatch 必须是完整的操作数组。';
  } catch (error) {
    return error instanceof Error ? error.message : '更新块不完整。';
  }
}
