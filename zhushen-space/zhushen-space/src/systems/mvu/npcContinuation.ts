import { keyOf, type Data } from './castFields';
import { isNpcNameKey } from './npcPaths';

const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (op: Data) => Object.hasOwn(op, 'value') && Object.keys(op).every(k => ['op', 'path', 'value'].includes(k));
const append = (op: Data) => op.op === 'insert' || op.op === 'add';
const child = new Set(['物品', '技能', '天赋', '称号', '经历', '记忆', '限时状态']);
const scalar = new Set([
  '身份', '状态', '在场', '好感度', '关系', 'HP', 'EP', '信任', '尊重', '性别', '年龄', '形态',
  '等级', '阶位', '位阶', '生物强度', '战斗中', '性格', '对主角称呼', '背景', '内心想法',
  '外观', '常驻外貌', '外貌详情', '当前动机', '短期目标', '长期目标', '头衔', '职业', '评价',
  '自述', '范例台词', '原则底线', '生图标签', '生图提示词', '小传', '心声', '位置', '种族', '所属势力', '立场',
]);

// 仅拼合同批首次出现的具名 NPC。在场、离场、重名和编号寻址仍交给原档案解析器。
// 输入是 applyMvuPatch 独占的深拷贝。合并后仍走完整的路径、字段、身份和子表校验。
export function joinNpcContinuations(ops: unknown[], data: Data, notes: string[], positions?: number[]) {
  const start = new Map<string, { index: number; name: string; value: Data }>();
  const used = new Set<string>();
  function occupy(name: unknown) {
    if (typeof name !== 'string') return;
    const id = keyOf(name);
    used.add(id);
    start.delete(id);
  }
  for (const group of [data.在场NPC, data.宠物, data._离场NPC]) {
    if (object(group)) for (const entry of Object.values(group)) occupy(object(entry) ? entry.姓名 : entry);
  }
  for (const [index, op] of ops.entries()) {
    if (!object(op) || !append(op) || typeof op.path !== 'string' || !object(op.value)) continue;
    const match = /^\/(?:stat_data\/)?(NPC|新增NPC|人物档案库)\/([^/]+)$/.exec(op.path);
    if (!match) continue;
    const [, root, key] = match;
    const name = op.value.姓名 ?? op.value.名称 ?? key;
    if (typeof name !== 'string' || !isNpcNameKey(name)) continue;
    const id = keyOf(name);
    if (used.has(id) || !exact(op) || root === '人物档案库' || (key !== '-' && (root !== 'NPC' || key !== name)) ||
        ['名称', '姓名'].some(k => Object.hasOwn(op.value as Data, k) && (op.value as Data)[k] !== name)) {
      occupy(name);
      continue;
    }
    used.add(id);
    start.set(id, { index, name, value: op.value });
  }
  if (!start.size) return;
  const retained: number[] = [];
  const source = (i: number) => positions?.[i] ?? i;
  const patch = ops.filter((op, i) => {
    const keep = () => { retained.push(source(i)); return true; };
    if (!object(op) || !exact(op) || typeof op.path !== 'string') return keep();
    const match = /^\/(?:stat_data\/)?NPC\/([^/]+)\/([^/]+)(\/-)?$/.exec(op.path);
    if (!match) return keep();
    const [, name, field, tail] = match;
    const first = start.get(keyOf(name));
    if (!first || first.name !== name || first.index >= i) return keep();
    const row = first.value;
    if (!tail && op.op === 'replace' && scalar.has(field) && ['string', 'number', 'boolean'].includes(typeof op.value)) {
      if (Object.hasOwn(row, field) && row[field] !== op.value) return keep();
      row[field] = op.value;
    } else if (tail && append(op) && object(op.value)) {
      const sheet = field === '背包' ? '物品' : field.replace(/^新增/, '');
      if (!child.has(sheet)) return keep();
      const group = Object.hasOwn(row, '新增' + sheet) ? '新增' + sheet : sheet;
      if (!Object.hasOwn(row, group)) row[group] = [];
      const target = row[group];
      if (!Array.isArray(target)) return keep();
      target.push(op.value);
    } else return keep();
    notes.push('第' + (source(i) + 1) + '条：' + field + '并入第' + (source(first.index) + 1) + '条新人物档案');
    return false;
  });
  if (patch.length !== ops.length) return { patch, positions: retained };
}
