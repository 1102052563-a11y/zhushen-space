import { splitSourceFooter } from './sourceFooter';
import { readVariableBatch } from '../variableBatch';
import { isVariableRefusal, mvuVariableRefusalReason } from './refusal';

// 只恢复能确定边界的传输格式，不补写 JSON、变量值或被截断的操作。
export type EnvelopeMode = 'strict' | 'joint' | 'separate';
const fail = (reason: string): never => { throw Error('MVU 变量更新失败：' + reason); };
const tags = /<\/?(?:UpdateVariable|Analysis|JSONPatch)(?=[\s>]|$)/gi;
const fenced = /^```(?:xml|json|mvu)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```$/i;
const strict = /^<UpdateVariable>\s*<Analysis>([\s\S]*?)<\/Analysis>\s*<JSONPatch>([\s\S]*?)<\/JSONPatch>\s*<\/UpdateVariable>$/;
const tagged = /^(<UpdateVariable\s*>)?\s*(?:<Analysis\s*>([\s\S]*?)<\/Analysis\s*>\s*)?<JSONPatch\s*>([\s\S]*?)(<\/JSONPatch\s*>)?\s*(<\/UpdateVariable\s*>)?$/i;

// 失败时也保留首个疑似块到末尾的完整片段，不能将多块或带尾文的回复裁成可执行单块。
export function mvuTail(text: string) {
  let pos = text.search(/<UpdateVariable(?=[\s>]|$)|<JSONPatch(?=[\s>]|$)|<Analysis\s*>[\s\S]*?<\/Analysis\s*>\s*<JSONPatch(?=[\s>]|$)/i);
  if (pos < 0) return '';
  if (text[pos - 1] === '\\' && text[pos - 2] !== '\\') pos--;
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

// 只恢复两个完整操作之间缺少的外层右括号。嵌套数组、残缺的 value 和末项截断不推断。
function recoverOperation(body: string, comma: number, index: number, note: string) {
  const fixed = body.slice(0, comma) + '}' + body.slice(comma);
  // 重新核对全部键。这里只允许等值文字，不能再补第二个括号或删除逗号。
  const { patch, note: merged } = readArray(fixed, 'separate', '', 'recheck');
  if (!Array.isArray(patch)) return;
  const row = patch[index], next = patch[index + 1];
  if (!row || !['insert', 'replace'].includes(row.op) || typeof row.path !== 'string' ||
      !row.path.startsWith('/') || Object.keys(row).length !== 3 ||
      !row.value || typeof row.value !== 'object' || Array.isArray(row.value)) return;
  if (!next || !['insert', 'replace', 'delta', 'remove', 'move'].includes(next.op) ||
      (next.op === 'move' ? typeof next.from !== 'string' || typeof next.to !== 'string' : typeof next.path !== 'string')) return;
  return { patch, note: note + (merged ?? '') + '已补全 JSONPatch 第' + (index + 1) + '条操作末尾缺少的右花括号，未更改字段或值。' };
}

// 完整操作的 value 中偶尔会重复输出同一项文字。比较解码后的字符串，
// 不把数值、对象、数组或指令字段交给 JSON.parse 的重名覆盖规则。
function sameText(body: string, a: number, b: number) {
  if (body[a] !== '"' || body[b] !== '"') return false;
  const read = (start: number) => {
    for (let i = start + 1; i < body.length; i++) {
      if (body[i] === '\\') i++;
      else if (body[i] === '"') return JSON.parse(body.slice(start, i + 1)) as string;
    }
    throw new SyntaxError();
  };
  return read(a) === read(b);
}

function canMerge(key: string) {
  return !!key && !key.startsWith('_') && !['constructor', 'prototype', 'op', 'path', 'from', 'to', 'value'].includes(key);
}

// 只核对指令的外形；路径权限和变量类型仍交给原协议逐项检查。
function completeOperation(row: unknown) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const op = row as Record<string,unknown>, count = Object.keys(row).length;
  const path = (s:unknown) => typeof s === 'string' && s.startsWith('/') && s.length > 1;
  if (op.op === 'move') return count === 3 && path(op.from) && path(op.to);
  if (!path(op.path)) return false;
  if (op.op === 'remove') return count === 2;
  return count === 3 && Object.hasOwn(row,'value') &&
    (op.op === 'replace' || op.op === 'insert' || op.op === 'delta' && Number.isFinite(op.value));
}

function readArray(body: string, mode: EnvelopeMode, note = '',
  boundary: 'normal' | 'outer' | 'recheck' = 'normal'): { patch: unknown; note?: string } {
  const complete = mode !== 'strict' && body.startsWith('[') && body.endsWith(']');
  const repair = complete && boundary !== 'recheck';
  const keys: Map<string, number>[] = [];
  let rootKey = '', duplicates = 0, restored = 0;
  const chunks: string[] = [];
  const skipSpaces = (pos: number) => {
    while (pos < body.length && /[ \r\n\t]/.test(body[pos])) pos++;
    return pos;
  };
  let previous = '', start = 0;
  let arrays = 0, index = 0, missing = -1;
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
          let key: string = JSON.parse(body.slice(from, i + 1));
          // 只修复操作顶层的精确传输占位符。按修复后的键查重，不能覆盖已有 value。
          if (repair && arrays === 1 && keys.length === 1 && /^value<\|place_holder_mm_span_\d{4}\|>$/.test(key)) {
            chunks.push(body.slice(start, from), '"value"');
            start = i + 1;
            key = 'value';
            restored++;
          }
          const value = skipSpaces(skipSpaces(i + 1) + 1);
          if (keys.length === 1) rootKey = key;
          // 缺失括号时先重新划分操作，避免将下一条字段误报在前一条。
          const prior = missing < 0 ? scope.get(key) : undefined;
          if (prior !== undefined) {
            if (!complete || keys.length < 2 || rootKey !== 'value' || !canMerge(key) || !sameText(body, prior, value)) {
              const label = /^[\p{Script=Han}a-zA-Z0-9_]{1,30}$/u.test(key) ? '「' + key + '」' : '';
              return fail('JSONPatch 第' + (index + 1) + '条同一对象内有重复字段' + label + '，无法确定应保留的值，未执行任何操作。');
            }
            duplicates++;
          }
          scope.set(key, value);
        }
      } else if (c === '[') arrays++;
      else if (c === ']') arrays--;
      else if (c === '{') keys.push(new Map());
      else if (c === '}') {
        // 仅操作已闭合、下一条或最外层数组的结束位置明确时，移除一个无配对的 }。
        // 整批严格重读，不叠加补括号、去逗号、合并字段等修复。
        if (repair && boundary === 'normal' && arrays === 1 && !keys.length && previous === '}' &&
            !chunks.length && !duplicates && missing < 0) {
          const next = skipSpaces(i + 1);
          if (next === body.length - 1 || body[next] === ',' && body[skipSpaces(next + 1)] === '{') {
            const {patch} = readArray(body.slice(0,i) + body.slice(i+1), 'strict', '', 'recheck');
            if (Array.isArray(patch) && patch.length > index && patch.every(completeOperation)) {
              return {patch, note:note + '已移除 JSONPatch 第' + (index + 1) + '条操作后多余的右花括号，未更改操作或值。'};
            }
          }
        }
        keys.pop();
      }
      else if (c === ',' && /["0-9el}\]]/.test(previous)) {
        const next = body[skipSpaces(i + 1)];
        if (arrays === 1 && !keys.length) index++;
        // 只有操作对象仍打开，且对象值已完整结束。对象的下一个键不可能以 { 开头。
        if (repair && missing < 0 && arrays === 1 && keys.length === 1 && previous === '}' && next === '{' &&
            keys[0].size === 3 && ['op', 'path', 'value'].every(k => keys[0].has(k))) missing = i;
        if (repair && boundary === 'normal' && (next === '}' || next === ']')) {
          chunks.push(body.slice(start, i));
          start = i + 1;
        }
      }
      previous = c;
    }
    if (chunks.length) {
      const commas = chunks.length - restored * 2;
      if (commas) note += '已移除 JSONPatch 中 ' + commas + ' 个多余尾逗号。';
      if (restored) note += '已还原 JSONPatch 中 ' + restored + ' 个被传输占位符干扰的 value 键。';
      chunks.push(body.slice(start));
    }
    const patch: unknown = JSON.parse(chunks.length ? chunks.join('') : body);
    if (duplicates) note += '已合并 JSONPatch 中 ' + duplicates + ' 处同名同值的重复文本字段。';
    return note ? { patch, note } : { patch };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    if (repair && missing >= 0 && !chunks.length && arrays === 0 && keys.length === 1) {
      const result = recoverOperation(body, missing, index, note);
      if (result) return result;
    }
    if (body.startsWith('[') && !body.endsWith(']'))
      return fail('JSONPatch 数组不完整，可能在生成时截断。请检查输出长度，未执行任何操作。');
    return fail('JSONPatch 不是合法 JSON，未执行任何操作。');
  }
}

// 原生入口接受多块和对象封套，也不能让 JSON.parse 静默覆盖冲突值。
export function readNativeJson(body: string) {
  return readArray(body, 'separate', '', 'recheck').patch;
}

// 仅恢复明确的 Markdown 复制转义。行尾反斜线、缩进实体须在字符串之外。
// 不重写物品描述、JSON 转义、正文或存档内保留的原始代码。
function restoreCopiedBlock(raw: string, mode: EnvelopeMode) {
  const tail = mode === 'separate' ? raw : mvuTail(raw);
  if (!/^\\?<(?:UpdateVariable|JSONPatch)\s*>/i.test(tail) || !/\\<|\\\r?\n|^(&#(?:x20|32);)/im.test(tail)) return raw;
  const lines = tail.split(/\r?\n/);
  if (lines.some(line => /\\{2,}$/.test(line))) return raw;
  const cleaned = lines.map(line => line
    .replace(/^(?:[ \t]|&#(?:x20|32);)+/i, spaces => spaces.replace(/&#(?:x20|32);/gi, ' '))
    .replace(/\\$/, '')
    .replace(/^(\s*)\\(<\/?(?:UpdateVariable|Analysis|JSONPatch)\s*>\s*)$/i, '$1$2')
  ).join('\n');
  if (!/^<UpdateVariable\s*>[\s\S]*<\/UpdateVariable\s*>$/i.test(cleaned) &&
      !/^<JSONPatch\s*>[\s\S]*<\/JSONPatch\s*>$/i.test(cleaned)) return raw;
  return raw.slice(0, -tail.length) + cleaned;
}

export function readMvuEnvelope(text: string, mode: EnvelopeMode) {
  const original = text.trim();
  const footer = mode === 'joint' ? splitSourceFooter(original) : undefined;
  const clean = footer?.code ?? original;
  const normalized = mode === 'strict' ? clean : restoreCopiedBlock(clean, mode);
  const result = readEnvelope(normalized, mode);
  if (normalized === original) return result;
  const note = (clean === original ? '' : footer?.zero ? '识别到更新块之后的世界之源零增量说明，未据此增减。' :
    '已识别更新块后的世界之源分项，单独核对实际入账。') +
    (normalized === clean ? '' : '已还原复制产生的标签、换行或缩进转义。');
  return { ...result, note: note + (result.note ?? '') };
}

// 部分独立接口将 Analysis 和 JSONPatch 的标签剥掉。仅接受单行时长结算＋明确的已更新说明，
// 后接独立一段完整数组。示例、拒绝、指令、含有其他结构片段的前言均不作为执行依据。
function untaggedSettlement(code: string) {
  const summary = /^([^\r\n]{1,768})\r?\n[ \t]*\r?\n[ \t]*(?=\[)/.exec(code);
  if (!summary) return;
  const line = summary[1];
  if (!/^(?:\d{1,6} (?:seconds?|minutes?|hours?|days?) elapsed\b|(?:本轮)?(?:时间推进|时间流逝|经过)\s*\d{1,6}\s*(?:秒|分钟|小时|天))/i.test(line) ||
      !/(?:[.。;；]\s*updated\s+(?:time|location|weather|inventory|items?|status|player|profile|world|quest|NPCs?|transactions?)\b|已更新(?:世界|时间|天气|地点|主角|状态|物品|任务|背包|交易|NPC))/i.test(line)) return;
  if (/[\[\]{}<>`"=\\?？]|\b(?:if|not|never|cannot|can't|would|could|should|example|sample|template|hypothetical|draft|test|format|ignore|fake|demonstration|proposal|unable|instead|invalid|do not|refusal|preview|only|pending|possible)\b|示例|范例|样例|假设|例如|如果|不能|拒绝更新|尚未|没有|未更新|预览|草稿|仅供|不要|格式|无法|禁止/i.test(line)) return;
  return code.slice(summary[0].length);
}

function readEnvelope(text: string, mode: EnvelopeMode) {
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
    // 不从剧情中查找对象或数组，也不裁掉操作后的任何内容。
    if (separate && code.startsWith('{')) {
      try {
        return { patch: readVariableBatch(code), note: '独立接口返回结构化变量，已按原顺序校验。' };
      } catch (error) {
        if (error instanceof Error && /字段重复/.test(error.message)) return fail('结构化变量含重复字段或受保护的键。');
        return fail('结构化变量需要唯一、完整的「更新」数组。');
      }
    }
    if (!separate) return raw
      ? fail('正文回复中没有收到 JSONPatch 操作数组，本轮变量未更新。可在最新楼层点「重 Roll MVU」保留正文，单独请求一次变量更新。')
      : noPatch(raw);
    if (isVariableRefusal(code)) throw Error(mvuVariableRefusalReason);
    const array = code.startsWith('[') ? code : untaggedSettlement(code);
    if (!array) return noPatch(raw);
    const result = readArray(array, mode, array === code ? '独立接口只返回操作数组，已按原顺序校验。'
      : '独立接口返回时间结算和完整操作数组，已按原顺序校验。');
    if (!Array.isArray(result.patch) || !result.patch.length) return noPatch(raw);
    return result;
  }
  if (!count('<jsonpatch')) return noPatch(raw);
  const match = code.match(tagged);
  if (!match) return fail('更新块不完整、标签顺序有误或含额外文字。请核对原始返回。');
  const [, open, analysis, body, endPatch, endBlock] = match;
  // 独立更新有时直接在完整数组后关闭外层。仍须有明确外层结束位置，不放行尾逗号。
  if (separate && found.length === 5 && open && endBlock && !endPatch && analysis?.trim() &&
      !/(?:示例|范例|样例|拒绝更新|不要执行|\b(?:sample|example|template|draft|do not apply)\b)/i.test(analysis)) {
    const result = readArray(body.trim(), mode, '缺少 JSONPatch 结束标签，已按外层结束位置校验完整数组。', 'outer');
    if (Array.isArray(result.patch) && result.patch.length) return result;
    return fail('缺少结束标签时须提供完整的非空 JSONPatch 操作数组。');
  }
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
