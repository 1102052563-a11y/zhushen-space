import { object, type Row } from './contextRows';
import { readMvuEnvelope } from './envelope';
import { pointer } from './protocol';
import { publicMvuData, publicMvuPath } from './publicPaths';
import { pathOf } from './settlementGroups';

function valueType(value: unknown) {
  if (value === undefined) return '未提供';
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
}

// 只在本次已经发送的公开变量中定位。查不到可能是精简、空栏、新增队列或路径有误，
// 不能从结算后的存档补数，也不能据此推断有新建权限。诊断不回传自由文本和对象内容。
function compare(data: Row, path: string, row: Row) {
  let keys: string[];
  try { keys = pointer(path); }
  catch { return { 核对: '检查路径格式和只读限制，不得猜测其他对象' }; }
  if (keys.at(-1) === '-') return { 核对: '按新增规则检查必填项和重复记录，不重复发放或入账' };
  let before: unknown = data;
  for (const key of keys) {
    if (!before || typeof before !== 'object' || !Object.hasOwn(before, key))
      return { 核对: '公开表未列此路径，核对原编号和补写规则，不按零值处理' };
    before = Reflect.get(before, key);
  }
  const scalar = typeof before === 'number' || typeof before === 'boolean';
  const hint = row.op === 'delta' ? '只填本次变化量，原值和增量须为数字'
    : row.op === 'remove' && (keys[0] === '物品' || keys[0] === '装备') && keys.length === 2
      ? '核对整件移除、实际接收人和最终归属，remove 不带 value。分组纠错须保留原路径与编号，不能另插交易或追加扣减'
    : row.op === 'remove' ? '核对整项移除依据，remove 不带 value'
    : row.op === 'replace' && before != null && valueType(before) !== valueType(row.value)
      ? '类型不一致，按字段规则和正文核对最终值' : undefined;
  return { 行动前类型: valueType(before), 行动前数值: scalar ? before : undefined, 核对: hint };
}

/** 原楼序号与失败小组的返回下标不同。旧路径已丢失时，只提示恢复原目标，不用错误目标查表。 */
export function repairDiagnosis(view: Row, code: string, indices?: number[], paths?: string[], groupOnly = false) {
  let rows: unknown;
  try { rows = readMvuEnvelope(code, 'separate').patch; }
  catch { return; } // 损坏的更新块沿用原有格式纠错或截断续写。
  if (!Array.isArray(rows) || !rows.length) return;
  const patch = rows;
  const visible = publicMvuData(view);
  const selected = indices?.length ? indices.slice(0, 16) : patch.slice(0, 16).map((_, i) => i);
  return selected.map((index, i) => {
    const row = object(patch[groupOnly ? i : index]);
    const path = publicMvuPath(pathOf(row));
    const target = { 原楼序号: index + 1, 返回值类型: valueType(row.value) };
    if (paths && paths[i] !== path) return { ...target, 核对: '与原楼指定路径不一致，按原序号核对目标和整件移除规则' };
    if (row.op === 'move') return { ...target, 核对: '核对 from 和 to 的路径及写入权限' };
    return { ...target, ...compare(visible, path, row) };
  });
}
