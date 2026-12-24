/** 提示词条件与计算仅使用本次调用的变量、上下文和随机源。 */
export interface PromptConditions {
  seedContent?: string;
  random?: () => number;
  vars?: Record<string, string>;
}

const NORMAL_OPS: Record<string, string> = {
  '＞': '>', '＜': '<', '＝': '==', '≥': '>=', '≦': '<=', '≤': '<=', '≠': '!=',
};

export function evaluateVarExpr(expression: string, ctx: PromptConditions): boolean {
  const normalized = expression.replace(/[＞＜＝≥≦≤≠]/g, op => NORMAL_OPS[op]);
  const match = normalized.match(/^(.+?)(>=|<=|!=|==|~=|>|<)(.*)$/);
  if (!match || !match[1].trim()) return false;
  const op = match[2], name = match[1].trim(), compare = match[3].trim();
  const raw = ctx.vars?.[name];
  if (raw === undefined || !String(raw).trim()) return op === '!=';
  if (op === '~=') return String(raw).includes(compare);
  // 字符串里的阶位或 Lv. 数字不按纯数值比较。
  const numeric = /^-?\d+(?:\.\d+)?$/.test(String(raw).trim()) && Number.isFinite(parseFloat(compare));
  const a = numeric ? Number(raw) : String(raw);
  const b = numeric ? parseFloat(compare) : compare;
  switch (op) {
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    case '==': return a === b;
    case '!=': return a !== b;
    default: return false;
  }
}

// 未知条件保持未定义，不能被 ! 取反或由另一个分支误激活。
type Result = boolean | undefined;
function expressionResult(source: string, atom: (term: string) => Result): Result {
  const tokens = source.split(/([(),|&])/).map(s => s.trim()).filter(Boolean);
  let index = 0;
  function term(depth: number): Result {
    if (depth > 32) return;
    let token = tokens[index++];
    if (!token) return;
    let negate = false;
    while (token.startsWith('!')) {
      negate = !negate;
      token = token.slice(1).trim() || tokens[index++];
      if (!token) return;
    }
    let result: Result;
    if (token === '(') {
      result = or(depth + 1);
      if (tokens[index++] !== ')') return;
    } else {
      if (/^[),|&]$/.test(token)) return;
      result = atom(token);
    }
    return result === undefined ? undefined : negate !== result;
  }
  function and(depth: number): Result {
    let value = term(depth);
    while (value !== undefined && tokens[index] === '&') {
      index++;
      const right = term(depth);
      if (right === undefined) return;
      value = value && right;
    }
    return value;
  }
  function or(depth: number): Result {
    let value = and(depth);
    while (value !== undefined && (tokens[index] === ',' || tokens[index] === '|')) {
      index++;
      const right = and(depth);
      if (right === undefined) return;
      value = value || right;
    }
    return value;
  }
  const result = or(0);
  return index === tokens.length ? result : undefined;
}

export function evaluateSeed(expression: string, content: string): boolean {
  if (!content) return false;
  const lower = content.toLowerCase();
  return expressionResult(expression, kw => lower.includes(kw.toLowerCase())) === true;
}

function testCondition(expression: string, ctx: PromptConditions): Result {
  return expressionResult(expression, term => {
    const atom = term.match(/^(var|seed|random):(.+)$/i);
    if (!atom) return;
    switch (atom[1].toLowerCase()) {
      case 'var': return evaluateVarExpr(atom[2], ctx);
      case 'seed': return evaluateSeed(atom[2], ctx.seedContent ?? '');
      case 'random': return (ctx.random ?? Math.random)() * 100 < parseFloat(atom[2]);
    }
  });
}

export function evaluateCond(expression: string, ctx: PromptConditions): boolean {
  return testCondition(expression, ctx) === true;
}

export function passActiveWhen(activeWhen: string | undefined, ctx: PromptConditions): boolean {
  if (activeWhen == null || (typeof activeWhen === 'string' && !activeWhen.trim())) return true;
  return typeof activeWhen === 'string' && evaluateCond(activeWhen, ctx);
}

// 旧版依赖已经停用的数据源时，整段（含兜底）静默跳过，保留用户原始预设。
function branch(type: string, expr: string, ctx: PromptConditions): Result {
  switch (type.toLowerCase()) {
    case 'seed': return evaluateSeed(expr, ctx.seedContent ?? '');
    case 'var': return evaluateVarExpr(expr, ctx);
    case 'cond': return testCondition(expr, ctx);
  }
}

function selectBranches(content: string, ctx: PromptConditions): string {
  const tag = /<if\s+([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>|<else>|<\/if>/gi;
  const stack: { parent: boolean; fallback: boolean }[] = [];
  let active = true, offset = 0, output = '';
  for (const m of content.matchAll(tag)) {
    if (active) output += content.slice(offset, m.index);
    offset = m.index + m[0].length;
    if (m[1]) {
      const result: Result = active ? branch(m[1], m[2] ?? m[3], ctx) : undefined;
      stack.push({ parent: active, fallback: result === false });
      active = result === true;
    } else if (!stack.length) {
      output += m[0];
    } else if (m[0].toLowerCase() === '<else>') {
      active = stack[stack.length - 1].fallback;
      stack[stack.length - 1].fallback = false;
    } else {
      active = stack.pop()!.parent;
    }
  }
  return active ? output + content.slice(offset) : output;
}

// 只计算数字和四则运算、余数、括号，不解释脚本。
function calculate(expr: string): number | undefined {
  const items = expr.match(/\d+(?:\.\d*)?|\.\d+|[^\s]/g) ?? [];
  let i = 0;
  function number(depth: number): number {
    if (depth > 32) return NaN;
    const token = items[i++];
    if (token === '-') return -number(depth + 1);
    if (token === '+') return number(depth + 1);
    if (token !== '(') return Number(token);
    const result = sum(depth + 1);
    return items[i++] === ')' ? result : NaN;
  }
  function product(depth: number): number {
    let value = number(depth);
    while (['*', '/', '%'].includes(items[i])) {
      const op = items[i++];
      const rhs = number(depth);
      value = op === '*' ? value * rhs : op === '/' ? value / rhs : value % rhs;
    }
    return value;
  }
  function sum(depth: number): number {
    let value = product(depth);
    while (items[i] === '+' || items[i] === '-') {
      const op = items[i++];
      const rhs = product(depth);
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }
  const result = sum(0);
  return i === items.length && Number.isFinite(result) ? Math.floor(result) : undefined;
}

const MARKER = /<if\s|<(?:random|calc|max|min)\s|\$(?:random|calc|max|min|v):|\{\[(?:db\.|sql\s)/i;
export function hasPromptConditions(text: string): boolean {
  return !!text && MARKER.test(text);
}

export function resolvePromptConditions(text: string, ctx: PromptConditions = {}): string {
  if (!hasPromptConditions(text)) return text;
  const values = new Map<string, number | undefined>();
  const substitute = (s: string, final = false) => s.replace(/\$(?:random|calc|max|min):[a-zA-Z_]\w*/g,
    key => values.has(key) ? String(values.get(key) ?? (final ? '' : 'NaN')) : key);
  const active = selectBranches(text, ctx);
  const computed = active.replace(/<(random|calc|max|min)\s+([^>]+?)\s*\/?>/gi, (match, kind: string, attrs: string) => {
    const field = (key: string) => attrs.match(new RegExp('\\b' + key + '\\s*=\\s*"([^"]*)"', 'i'))?.[1];
    const id = field('id');
    const name = kind.toLowerCase();
    let value: number | undefined;
    if (name === 'random') {
      const a = parseInt(field('min') ?? '', 10), b = parseInt(field('max') ?? '', 10);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return match;
      value = Math.floor((ctx.random ?? Math.random)() * (Math.abs(b - a) + 1)) + Math.min(a, b);
      if (!id) return String(value);
    } else {
      if (!id) return match;
      if (name === 'calc') value = calculate(substitute(field('expr') ?? ''));
      else {
        const numbers = substitute(field('values') ?? '').split(',').map(x => x.trim()).filter(Boolean).map(Number);
        if (numbers.length) value = numbers.reduce((a, b) => name === 'max' ? Math.max(a, b) : Math.min(a, b));
      }
    }
    values.set('$' + name + ':' + id, Number.isFinite(value) ? value : undefined);
    return '';
  });
  return substitute(computed, true)
    .replace(/\{\[(?:db\.|sql\s)[\s\S]*?(?:\]\}|$)/gi, '')
    .replace(/\$v:[a-zA-Z_]\w*/g, '');
}
