import { readMvuEnvelope } from './envelope';
import type { MvuIssue } from './settlementGroups';

export type MvuCodeLocation = {
  start: number;
  end: number;
  line: number;
  column: number;
  operation?: number;
  path?: string;
  field?: string;
  /** 代码本身还不能解析时，只定位到开头附近的疑似区间。 */
  approximate?: boolean;
};

type Span = { start: number; end: number };
type LocationIssue = Partial<Pick<MvuIssue, 'indices' | 'reason' | 'code'>>;

function skipSpace(text: string, pos: number) {
  while (pos < text.length && /\s/.test(text[pos])) pos++;
  return pos;
}

/** 只扫描 JSON 值本身，保留短路径，不把整段更新块当错误值。 */
function valueEnd(text: string, start: number) {
  if (start >= text.length) return start;
  if (text[start] === '"') {
    let i = start + 1;
    while (i < text.length) {
      if (text[i] === '\\') i += 2;
      else if (text[i++] === '"') return i;
    }
    return text.length;
  }
  if (text[start] === '{' || text[start] === '[') {
    let depth = 0, string = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (string) {
        if (c === '\\') i++;
        else if (c === '"') string = false;
      } else if (c === '"') string = true;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return text.length;
  }
  let i = start;
  while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
  return i;
}

function patchBodyRange(code: string): { start: number; end: number } | undefined {
  const tagged = /<JSONPatch\b[^>]*>([\s\S]*?)<\/JSONPatch\s*>/i.exec(code);
  if (tagged) {
    const from = tagged.index + tagged[0].indexOf('>') + 1;
    const to = tagged.index + tagged[0].lastIndexOf('<');
    const body = code.slice(from, to);
    const open = body.indexOf('['), close = body.lastIndexOf(']');
    if (open < 0 || close <= open) return undefined;
    return { start: from + open + 1, end: from + close };
  }
  const fence = /```(?:xml|json|mvu)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/i.exec(code);
  const text = fence ? fence[1] : code;
  const offset = fence ? fence.index + fence[0].indexOf(fence[1]) : 0;
  const open = text.indexOf('['), close = text.lastIndexOf(']');
  return open >= 0 && close > open ? { start: offset + open + 1, end: offset + close } : undefined;
}

/** 扫描顶层数组，记录每个操作对象的原文范围，不改变 JSON 内容。 */
function elementSpans(body: string): Span[] {
  const spans: Span[] = [];
  let depth = 0, string = false, start = -1;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (string) {
      if (c === '\\') i++;
      else if (c === '"') string = false;
      continue;
    }
    if (c === '"') {
      string = true;
      if (depth === 0 && start < 0) start = i;
      continue;
    }
    if (c === '{' || c === '[') {
      if (depth === 0 && start < 0) start = i;
      depth++;
      continue;
    }
    if (c === '}' || c === ']') {
      depth--;
      if (depth === 0 && start >= 0) {
        spans.push({ start, end: i + 1 });
        start = -1;
      }
      continue;
    }
    if (c === ',' && depth === 0 && start >= 0) {
      spans.push({ start, end: i });
      start = -1;
      continue;
    }
    if (depth === 0 && c !== undefined && !/\s/.test(c) && start < 0) start = i;
  }
  if (start >= 0) spans.push({ start, end: body.length });
  return spans;
}

function collectKeys(value: unknown, result: Set<string>, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, result, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (/^[\p{Script=Han}A-Za-z_][\p{Script=Han}\w·.-]{0,27}$/u.test(key)) result.add(key);
    collectKeys(child, result, depth + 1);
  }
}

function lineAt(text: string, pos: number) {
  let line = 1, lineStart = 0;
  for (let i = 0; i < pos; i++) {
    if (text[i] === '\n') { line++; lineStart = i + 1; }
  }
  return { line, column: pos - lineStart + 1 };
}

function quotedValue(code: string, key: string, from: number, to: number): { field: string; start: number; end: number } | undefined {
  const literal = JSON.stringify(key);
  let at = code.indexOf(literal, from);
  while (at >= 0 && at < to) {
    let colon = skipSpace(code, at + literal.length);
    if (code[colon] === ':') {
      const start = skipSpace(code, colon + 1);
      return { field: key, start, end: Math.min(to, valueEnd(code, start)) };
    }
    at = code.indexOf(literal, at + literal.length);
  }
}

function fieldHint(reason: string) {
  // 名称/字段名常被引号或括号包住；只用于把定位窗口收窄到对应实体。
  const hits = [...reason.matchAll(/[「『【]([^」』】]{1,48})[」』】]/g)].map(m => m[1]);
  return hits.filter(Boolean);
}

// 入场和时钟会与任务一起重算。旧记录的摘要可能只列出了时间、地点和天气。
function taskOperation(ops: Record<string, unknown>[], hinted: number[], reason: string) {
  const scope = hinted.length ? hinted : ops.map((_, i) => i);
  const tasks = scope.filter(i => typeof ops[i]?.path === 'string' && /^\/(?:stat_data\/)?(?:新增)?任务\//.test(ops[i].path as string));
  const field = /请核对「([^」]+)」/.exec(reason)?.[1] ?? fieldHint(reason)[0];
  const matching = field ? tasks.filter(i => {
    const keys = new Set<string>();
    collectKeys(ops[i].value, keys);
    return keys.has(field);
  }) : [];
  const candidates = matching.length ? matching : tasks;
  return candidates.find(i => reason.includes(String(ops[i].path))) ?? candidates[0];
}

/** 只编辑未写入组时，草稿按原组顺序列出操作，位置从零重新计算。 */
export function locateMvuGroupDraft(code: string, issue?: LocationIssue) {
  return locateMvuIssue(code, true, { ...issue, indices: issue?.indices?.map((_, i) => i) });
}

function fallbackLocation(code: string, reason: string): MvuCodeLocation {
  const inferred = reason.match(/([\p{Script=Han}·A-Za-z_][\p{Script=Han}\w·.-]{1,27}?)(?:应为|须为|必须|无效|已锁定|只读|超出|越界|缺少)/u)?.[1];
  const from = 0, to = code.length;
  if (inferred) {
    const found = quotedValue(code, inferred, from, to);
    if (found) return { start: found.start, end: found.end, ...lineAt(code, found.start), field: found.field };
  }
  const start = skipSpace(code, 0);
  return { start, end: Math.min(code.length, start + Math.min(160, Math.max(1, code.length - start))),
    ...lineAt(code, start), approximate: true };
}

/**
 * 把一条 MVU 错误定位回原始代码：优先定位出错的字段值，其次定位操作路径或整条操作。
 * 不依赖执行结果，不修改代码，也不会向模型发请求。
 */
export function locateMvuIssue(
  code: string,
  separate: boolean,
  issue?: LocationIssue,
  operationOverride?: number,
): MvuCodeLocation {
  const reason = issue?.reason ?? '';
  const range = patchBodyRange(code);
  if (!range) return fallbackLocation(code, reason);
  const body = code.slice(range.start, range.end);
  const spans = elementSpans(body);
  if (!spans.length) return fallbackLocation(code, reason);

  let patch: unknown;
  try { patch = readMvuEnvelope(code, separate ? 'separate' : 'joint').patch; } catch { /* 位置仍可按原文扫描 */ }
  const sourceOps = Array.isArray(patch) ? patch : [];
  const hinted = issue?.indices?.filter(i => Number.isSafeInteger(i) && i >= 0) ?? [];
  let index = operationOverride ?? hinted[0] ?? 0;
  // 交易组第一条常常是钱包。保留整组重算顺序，编辑器默认定位到已核实的错误交易。
  const position = /MVU 交易未结算，JSONPatch 第(\d+)(?:、\d+)*条/.exec(reason);
  const tradeIndex = position ? Number(position[1]) - 1 : -1;
  const trade = sourceOps[tradeIndex];
  const auto = operationOverride === undefined || operationOverride === hinted[0];
  if (auto && (issue?.code === 'MVU-500' || /MVU[- ](?:500|任务更新失败)/.test(reason))) {
    index = taskOperation(sourceOps, hinted, reason) ?? index;
  } else if (auto && (!hinted.length || hinted.includes(tradeIndex)) &&
    trade && /^\/(?:stat_data\/)?交易事件\/-$/.test(trade.path)) {
    index = tradeIndex;
  } else if (operationOverride === undefined && !hinted.length && reason) {
    // 缺少原始序号时，找最可能含报错字段的操作。
    const keys = new Set<string>();
    for (const op of sourceOps) collectKeys(op && typeof op === 'object' ? (op as Record<string, unknown>).value : undefined, keys);
    const token = [...keys].filter(key => reason.includes(key)).sort((a, b) => b.length - a.length)[0];
    if (token) {
      const at = sourceOps.findIndex(op => JSON.stringify(op).includes(JSON.stringify(token).slice(1, -1)));
      if (at >= 0) index = at;
    }
  }
  index = Math.max(0, Math.min(index, spans.length - 1));
  const span = spans[index];
  const op = sourceOps[index] && typeof sourceOps[index] === 'object' ? sourceOps[index] as Record<string, unknown> : undefined;
  const path = typeof op?.path === 'string' ? op.path.replace(/^\/stat_data\//, '') : undefined;
  let from = range.start + span.start;
  const to = range.start + span.end;

  // 先按错误信息里提到的实体名把范围收窄到对应的对象/条目，再在其中找字段。
  const names = fieldHint(reason).map(name => JSON.stringify(name));
  for (const name of names) {
    const at = code.indexOf(name, from);
    if (at >= 0 && at < to) { from = at; break; }
  }
  const keys = new Set<string>();
  collectKeys(op?.value, keys);
  const candidates = [...keys].filter(key => reason.includes(key)).sort((a, b) => b.length - a.length);
  for (const key of candidates) {
    const found = quotedValue(code, key, from, to);
    if (found) return {
      start: found.start, end: found.end, ...lineAt(code, found.start),
      operation: index, ...(path ? { path } : {}), field: found.field,
    };
  }
  if (path) {
    const found = quotedValue(code, 'path', range.start + span.start, to);
    if (found) return { start: found.start, end: found.end, ...lineAt(code, found.start), operation: index, path };
  }
  return { start: range.start + span.start, end: to, ...lineAt(code, range.start + span.start),
    operation: index, ...(path ? { path } : {}), approximate: true };
}

export function locationText(location: MvuCodeLocation) {
  return '第 ' + location.line + ' 行，第 ' + location.column + ' 列' +
    (location.operation !== undefined ? ' · 第 ' + (location.operation + 1) + ' 条' : '') +
    (location.field ? ' · ' + location.field : location.path ? ' · ' + location.path : '');
}
