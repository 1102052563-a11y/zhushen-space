// 仅用于独立的档案补全和单人补录。返回的代码仍须通过原有操作、路径与权限校验。
const fail = (reason: string): never => { throw Error('MVU 补录格式错误：' + reason); };
const heading = /^(?:#{1,4}[ \t]*)?(?:以下是|这里是|这是|here is (?:the )?)?(?:本次|本轮)?(?:补全后|补全|补录|更新)?的?[ \t]*(?:MVU[ \t]*)?(?:JSONPatch(?:[ \t]*操作数组)?|UpdateVariable|变量更新|更新块|操作数组|补全结果|补录结果|档案更新|人物档案|档案)(?:[ \t]*[：:]\s*|[ \t]*\r?\n\s*)/i;
const nonUpdate = /示例|例子|举例|例如|范例(?!台词)|样例|仅供参考|拒答|拒绝(?:回答|回复|生成|响应)|抱歉|对不起|(?:无法|不能)(?:回应|处理|提供|补全|生成|满足)|(?:examples?|sample|illustration|sorry|cannot|can['’]t|unable to)\b/i;
const tags = ['<UpdateVariable>', '<Analysis>', '</Analysis>', '<JSONPatch>', '</JSONPatch>', '</UpdateVariable>'];
const tagPattern = /<\s*\/?\s*(?:UpdateVariable|Analysis|JSONPatch)\s*>/gi;
const fence = /^\x60{3}(?:json|jsonpatch|xml|mvu)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}$/i;

function isOperation(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.hasOwn(value, 'op') && typeof Reflect.get(value, 'op') === 'string';
}

// 单个对象没有数组边界，只有字段完整且没有多余字段时才允许补上括号。
function isSingleOperation(value: unknown) {
  if (!isOperation(value)) return false;
  const path = (v: unknown) => typeof v === 'string' && v.startsWith('/') && !/~(?![01])/.test(v);
  const size = Object.keys(value).length;
  if (value.op === 'move') return size === 3 && path(value.from) && path(value.to);
  if (!path(value.path)) return false;
  if (value.op === 'remove') return size === 2;
  if (size !== 3 || !Object.hasOwn(value, 'value')) return false;
  return value.op === 'insert' || value.op === 'add' || value.op === 'replace' || (value.op === 'delta' && Number.isFinite(value.value));
}

// JSON.parse 会静默保留最后一个同名键。先排除歧义，只在字符串外移除紧随完整值的尾逗号。
function checkJson(raw: string, manual: boolean) {
  const keys: Set<string>[] = [];
  return raw.replace(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]|,(?=\s*[\]}])/g,
    (token: string, colon: string | undefined, index: number) => {
      if (token === '{') keys.push(new Set());
      else if (token === '}') keys.pop();
      else if (colon) {
        let key: string;
        try { key = JSON.parse(token.slice(0, -colon.length)); }
        catch { return fail('JSON 字段名不完整。'); }
        const group = keys.at(-1);
        if (!group || group.has(key)) return fail('发现重复或错位的 JSON 字段，无法确定唯一更新。');
        if (['__proto__', 'constructor', 'prototype'].includes(key)) return fail('JSON 含保留字段，不能写入。');
        group.add(key);
      } else if (manual && token === ',') {
        let i = index - 1;
        while (i >= 0 && /\s/.test(raw[i])) i--;
        if (i >= 0 && /["}\]\dle]/.test(raw[i])) return '';
      }
      return token;
    });
}

function normalizeArray(raw: string, manual: boolean, allowEmpty: boolean, repairs: string[]) {
  // 必须从第一个字符到最后一个字符整体解析，不能从损坏的父对象里抽出可解析的子对象。
  let json = checkJson(raw, manual);
  if (json !== raw) repairs.push('已移除 JSON 数组或对象的尾逗号。');
  let parsed: unknown;
  try { parsed = JSON.parse(json); }
  catch { return fail('需要唯一完整的 JSONPatch 操作数组。请检查截断、重复更新块或额外文字。'); }
  if (manual && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const keys = Object.keys(parsed);
    if (keys.length === 1 && /^(?:JSONPatch|operations)$/i.test(keys[0]) && Array.isArray(Reflect.get(parsed, keys[0]))) {
      // 只解开一层单键数组，保留内部 JSON 原文和数字表示，不递归寻找候选。
      parsed = Reflect.get(parsed, keys[0]);
      json = json.slice(json.indexOf('['), json.lastIndexOf(']') + 1);
      repairs.push('已提取唯一的 ' + keys[0] + ' 操作数组。');
    }
  }
  let operations: unknown[];
  if (Array.isArray(parsed)) operations = parsed;
  else {
    if (!manual || !isSingleOperation(parsed)) return fail('JSONPatch 须为操作数组，不能从其他对象推断更新。');
    repairs.push('已为单个完整操作补上数组方括号。');
    json = '[' + json + ']';
    operations = [parsed];
  }
  if (!operations.every((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)))
    return fail('数组只能包含操作对象。');
  if (operations.some(v => !isOperation(v))) {
    // 仅允许在本地修复中隔离夹在完整操作之间的无效对象，后续仍须逐条通过严格协议。
    if (!manual || !operations.some(isOperation))
      return fail('数组只能包含操作对象。');
    repairs.push('已检查数组中的异常对象，仅保留通过校验的操作。');
  }
  if (!operations.length && !allowEmpty) return fail('未标明更新用途的空数组不能作为补录结果。');
  const pending = operations.flatMap(op => Object.values(op));
  while (pending.length) {
    const v = pending.pop();
    if (isOperation(v)) return fail('检测到嵌套操作，无法确认唯一的更新。');
    if (v && typeof v === 'object') for (const child of Object.values(v)) pending.push(child);
  }
  return json;
}

export function normalizeFillEnvelope(text: string, manual = false): { code: string; repairs: string[] } {
  const repairs: string[] = [];
  let body = text.trim();
  const unwrap = () => {
    const wrapped = body.match(fence);
    if (wrapped) {
      body = wrapped[1].trim();
      repairs.push('已移除配对代码围栏。');
    }
  };
  if (manual && heading.test(body)) {
    body = body.replace(heading, '');
    repairs.push('已移除补录结果标题。');
  }
  unwrap();
  // 允许标签缺失，但不能有第二个候选、嵌套或错位。保留原始标签长度，避免改写 JSON 字符串。
  const seen = new Map<number, string>();
  let last = -1;
  for (const [tag] of body.matchAll(tagPattern)) {
    const normalized = tag.replace(/\s/g, '').toLowerCase();
    const index = tags.findIndex(t => t.toLowerCase() === normalized);
    if (index <= last) return fail('更新标签重复、嵌套或顺序有误。');
    seen.set(index, tag);
    last = index;
  }
  const take = (index: number, end = false) => {
    const tag = seen.get(index);
    if (!tag) return;
    if (!(end ? body.endsWith(tag) : body.startsWith(tag))) return fail('更新块含额外文字或标签错位。');
    body = (end ? body.slice(0, -tag.length) : body.slice(tag.length)).trim();
  };
  take(0);
  take(5, true);
  if (seen.has(0) || seen.has(5)) unwrap();
  take(1);
  let analysis = '';
  const labelled = manual && !seen.has(1) && !seen.has(2) && seen.has(3) && /^(?:Analysis|分析)[ \t]*[:：]/i.test(body);
  if (seen.has(1) || seen.has(2) || labelled) {
    if (labelled) body = body.replace(/^(?:Analysis|分析)[ \t]*[:：][ \t]*/i, '');
    const boundary = seen.get(2) ?? seen.get(3);
    const pos = boundary ? body.indexOf(boundary) : body.search(/[[{\x60]/);
    if (pos < 0) return fail('缺少完整的 JSONPatch 操作数组。');
    analysis = body.slice(0, pos).trim();
    if (nonUpdate.test(analysis) || /\[\s*[[\]{}]|[{}]|\x60{3}|<\s*\/?\s*(?:UpdateVariable|Analysis|JSONPatch)\b/i.test(analysis))
      return fail('分析中含示例、拒答或其他候选操作，不能确认本次更新。');
    body = body.slice(pos);
    take(2);
  }
  if (manual && !seen.has(3) && /^JSONPatch[ \t]*[：:]/i.test(body)) {
    body = body.replace(/^JSONPatch[ \t]*[：:]\s*/i, '');
    repairs.push('已识别 JSONPatch 标题。');
  }
  take(3);
  take(4, true);
  unwrap();
  if (/<\s*\/?\s*(?:UpdateVariable|Analysis|JSONPatch)\b/i.test(body))
    return fail('操作数组中含嵌套更新标签，无法确认唯一更新。');
  const json = normalizeArray(body, manual, seen.has(3) || (seen.has(0) && seen.has(5)), repairs);
  if (seen.size !== tags.length) repairs.push('已补齐缺失的更新标签：' + tags.filter((_, i) => !seen.has(i)).join('、'));
  if ([...seen].some(([i, tag]) => tag !== tags[i])) repairs.push('已规范更新标签的大小写与空格。');
  if (!analysis) {
    analysis = 'Local format repair.';
    repairs.push('缺少分析说明，已标记为本地格式修复。');
  }
  const code = repairs.length
    ? '<UpdateVariable><Analysis>' + analysis + '</Analysis><JSONPatch>' + json + '</JSONPatch></UpdateVariable>'
    : text;
  return { code, repairs };
}
