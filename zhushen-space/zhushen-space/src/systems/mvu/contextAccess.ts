import { object, type Row } from './contextRows';
import type { CastIndex } from './contextCast';
import { keyOf } from './castFields';
import { pointer, type VerifiedPatch } from './protocol';

const filtered = new Set(['背包','装备','技能','天赋','称号','在场NPC','宠物','副职业','势力','任务','主角档案',
  '世界事件','传闻','世界历','领地','万族','经济','成就','主角经历']);
const own = (row: unknown, key: string) => !!row && typeof row === 'object' && Object.hasOwn(row, key);

// 整行和整表操作也要核对子项，避免用移出、清空父节点来间接删除未发送的字段。
function containsHidden(original: unknown, visible: unknown): boolean {
  if (original === visible || !original || typeof original !== 'object') return false;
  return Object.entries(original).some(([key, value]) =>
    !own(visible, key) || containsHidden(value, (visible as Row)[key]));
}

/** 只检查解析器还原后的内部路径。业务规划器仍独立检查新增、归属、锁和证据。 */
export function checkContextAccess(base: Row, visible: Row, op: VerifiedPatch['operations'][number],
  index?: CastIndex, next?: Row) {
  for (const path of op.op === 'move' ? [op.from, op.to] : [op.path]) {
    const parts = pointer(path);
    const [group, id] = parts;
    if (group === '新增NPC' && base._离场NPC !== visible._离场NPC) {
      // 新建流程将离场同名人物识别为返场。姓名、别名与局部修正不能绕开本轮索引。
      const value = 'value' in op ? op.value : undefined;
      const list = next?.新增NPC;
      const rows = !id && Array.isArray(list) ? list :
        [id === '-' || !Array.isArray(list) ? value : list[Number(id)]];
      for (const row of rows) {
        const name = object(row).姓名 ?? object(row).名称;
        if (typeof name !== 'string') continue;
        const target = keyOf(name);
        for (const [key, original] of Object.entries(object(base._离场NPC))) {
          if (own(visible._离场NPC, key)) continue;
          const names = index?.[key]?.names ?? (typeof original === 'string' ? [original] : []);
          if (names.some(n => keyOf(n) === target)) throw Error('返场人物未列在本轮变量表中，已保留原记录');
        }
      }
    }
    if (group === '返场NPC') {
      const target = op.op === 'insert' && typeof op.value === 'string' ? op.value : '';
      if (!target || (!own(visible._离场NPC, target) && !own(visible.在场NPC, target)))
        throw Error('返场人物未列在本轮变量表中，已保留原记录');
      continue;
    }
    if (!filtered.has(group)) continue;
    const label = group === '背包' ? '物品' : group === '在场NPC' ? 'NPC' : group;
    const reject = () => { throw Error(label + '编号或字段未列在本轮变量表中，已保留原记录'); };
    if ((group === '副职业' || group === '势力') && (!id || !Object.hasOwn(object(visible[group]), id))) reject();
    let original: unknown = base, sent: unknown = visible;
    for (const key of parts) {
      // 新增键、追加队列及同一补丁中新行的后续操作由原协议处理。
      if (!own(original, key)) { original = undefined; break; }
      // 短列表只展示尾部，不能把摘要中的下标当作原档下标。
      if (Array.isArray(original) && Array.isArray(sent) && original.length !== sent.length) reject();
      if (!own(sent, key)) reject();
      original = (original as Row)[key];
      sent = (sent as Row)[key];
    }
    if (containsHidden(original, sent)) reject();
  }
}
