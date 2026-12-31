import { boundedNumber } from './limits';
import { MvuValidationError } from './validation';

export type Data = Record<string, unknown>;
export type Apply = () => void;

export function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 杂项更新失败：' + reason);
}

export function record(value: unknown, required: string[], optional: string[] = []): Data {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)), '需要普通对象');
  const allowed = new Set([...required, ...optional]);
  check(required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return typeof key === 'string' && allowed.has(key) && d?.enumerable && 'value' in d && d.value !== undefined;
  }), '字段缺失或含有未知字段');
  return value as Data;
}

export function list(value: unknown, cap = Number.MAX_SAFE_INTEGER): unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= cap &&
    Reflect.ownKeys(value).length === value.length + 1, '列表格式或条数无效');
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    check(d?.enumerable && 'value' in d, '列表不能留空');
  }
  return value;
}

export function same(current: unknown, next: unknown) {
  if (Array.isArray(current)) {
    const arr = list(next, current.length);
    check(arr.length === current.length, '不能删改历史记录');
    current.forEach((row, i) => same(row, arr[i]));
  } else if (current && typeof current === 'object') {
    const row = record(next, Object.keys(current));
    for (const [key, old] of Object.entries(current)) same(old, row[key]);
  } else check(current === next, '只读字段或游戏数据已经改变');
}

export function change(old: Data, value: unknown, writable: string[]): Data {
  const row = record(value, Object.keys(old));
  const patch: Data = {};
  for (const [key, current] of Object.entries(old)) {
    if (!writable.includes(key)) same(current, row[key]);
    else if (JSON.stringify(current) !== JSON.stringify(row[key])) patch[key] = row[key];
  }
  return patch;
}

export const show = (s?: string) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029<>]/gu, ' ');

// 只在中文行文或独立名称中识别「缩写（机构全称）」。先辨认原始全角括号，
// 再对等长的校验副本执行 NFKC，不能把半角调用、混合标识符或嵌套参数当成注释。
const organization = /(^|[\p{Script=Han}，。、“”‘’！？《》「」【】])([ 　]*)([A-Z]{2,6})（(\p{Script=Han}{2,16}(?:局|署|厅|院|委员会|基金会|协会|公司|集团|联盟|公会|研究所))）(?=[ 　]*(?:$|[\p{Script=Han}，。、“”‘’！？《》「」【】]))/gu;
const command = /^(?:ADD|SET|GET|PUT|DEL|DELETE|REMOVE|UPDATE|INSERT|MOVE|CREATE|DROP|CALL|RUN|CMD|EXEC|EVAL|ALERT|PROMPT|FETCH|OPEN|PRINT|SYSTEM)$/;
export function unsafeText(value: string, organizations = false) {
  const checked = organizations ? value.replace(organization, (all, left, space, abbr, name) =>
    command.test(abbr) ? all : left + space + abbr + '【' + name + '】') : value;
  return /["\\={}\x60<>]|[a-z_]\w*\s*\(|(?:system|developer|assistant)\s*:|忽略.{0,12}(?:指令|规则|提示词)/i.test(checked.normalize('NFKC'));
}

export function text(value: unknown, max: number, empty = false, organizations = false): string {
  if (empty && (value === undefined || value === '')) return '';
  check(typeof value === 'string' && value.trim() && value.length <= max && show(value) === value &&
    !unsafeText(value, organizations),
  '须用不含指令的安全单行文本，最多 ' + max + ' 字符');
  return value.trim();
}

export function int(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER, field = 'MVU 杂项数值'): number {
  return boundedNumber(value, field, min, max);
}

export function pick<const T extends string>(value: unknown, choices: readonly T[]): T {
  check(choices.some(v => v === value), '只能选择' + choices.join('、'));
  return value as T;
}
