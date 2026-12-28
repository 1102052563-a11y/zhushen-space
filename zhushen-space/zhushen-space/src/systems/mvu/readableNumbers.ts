import { equal } from './castFields';
import { object, type Row } from './contextRows';

function repeated(row: Row, panel: Row, label: string, amount: string) {
  if (row[label] === amount || (label === '每段伤害' && row.伤害 === amount)) return true;
  if (label === '目标上限' && typeof panel.maxTargets === 'number' && amount === panel.maxTargets + ' 名') return true;
  // 只比较完整条目，避免“力量+1”错误匹配“力量+10”。
  return [row.属性加成, panel.intensity].some(text => typeof text === 'string' &&
    text.split(/[、，,；;]/u).some(part => part.trim() === label + amount));
}

/** 仅处理只读的 _数值。主角和未开启 NPC 精简的模板保持原有显示方式。 */
export function readableNumbers(row: Row, value: Row, compact = false): Row | undefined {
  const panel = object(row.数值);
  if (!value.mvu || typeof value.mvu !== 'object' || Array.isArray(value.mvu)) {
    // 旧技能可能只有战斗配置，没有新版摘要。按字段保留独立数据和资源条件。
    if (!compact && !('combat' in value || 'basis' in value || 'auto' in value)) return value;
    const { combat: _combat, basis: _basis, auto: _auto, ...visible } = value;
    if (compact) for (const [key, v] of Object.entries(visible)) {
      if (key !== 'resCost' && key !== 'resGate' && Object.hasOwn(panel, key) && equal(v, panel[key])) delete visible[key];
    }
    return Object.keys(visible).length ? visible : undefined;
  }
  const view: Row = {}, mvu = object(value.mvu);
  const metrics = Array.isArray(mvu.metrics) ? mvu.metrics : [];
  const lines = new Set<string>();
  for (const metric of metrics) {
    const { label, value: amount } = object(metric);
    if (typeof label !== 'string' || typeof amount !== 'string') continue;
    if (!label.trim() || label.length > 20 || !amount.trim() || amount.length > 96) continue;
    if (compact) {
      if (repeated(row, panel, label, amount)) continue;
    } else {
      if (typeof row[label] === 'string' && row[label]) continue;
      if (label === '每段伤害' && row.伤害) continue;
      if (typeof row.属性加成 === 'string' && row.属性加成.includes(label + amount)) continue;
    }
    lines.add(label + ' ' + amount);
    if (lines.size >= 10) break;
  }
  if (lines.size) view.机制 = [...lines].join('，');
  for (const field of ['resCost', 'resGate']) {
    const binding = object(value[field]);
    if (typeof binding.id === 'string' && typeof binding.amount === 'number')
      view[field] = { id: binding.id, amount: binding.amount };
  }
  return Object.keys(view).length ? view : undefined;
}
