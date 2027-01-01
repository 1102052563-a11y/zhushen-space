import { isStackableCat } from '../../store/itemStore';
import { isLockedKey, lkNpcField } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { itemFields, itemKey, line } from './inventory';
import { ensureTrade } from './tradeEvidence';

type Data = Record<string, unknown>;
type Bag = Record<string, Data>;
type Person = { 姓名: string; 在场: boolean; 背包?: Bag; 新增物品?: Data[] };
type People = Record<string, Person>;

function actor(state: Data, target: string) {
  const actors = [...Object.entries((state.在场NPC ?? {}) as People), ...Object.entries((state.宠物 ?? {}) as People)];
  const matches = actors.filter(([id, n]) => id === target || n.姓名 === target);
  ensureTrade(matches.length <= 1, '对方姓名有歧义，请使用人物编号');
  return matches[0];
}

// NPC 的工具可通过 /物品/- 交到主角手里。模型常把失效等新状态混写进效果。
// 只处理新接收的同名普通工具，不改原快照或已有库存，不允许借描述变化增加数值和装备能力。
const toolFields = new Set(['名称', '类型', '品级', '数量', '效果', '细分类型', '外观', '简介', '备注', '标签', '产地', '获得途径']);
function receiveTool(owned: Data, item: Data) {
  if (owned.类型 !== '工具' || owned.名称 !== item.名称 || (item.类型 !== '凡物' && item.类型 !== '工具')) return;
  ensureTrade(Object.keys(item).every(k => toolFields.has(k)), '接收普通工具时请仅填写物品资料，勿附加装备能力或数值');
  if (item.效果 !== owned.效果) {
    ensureTrade(typeof item.效果 === 'string' && (!item.效果 || line(4096).safeParse(item.效果).success), '工具效果格式无效');
    if (item.效果) {
      ensureTrade(item.备注 === undefined || itemFields.备注.safeParse(item.备注).success, '工具备注格式无效');
      const note = String(item.备注 ?? '');
      if (!note.includes(item.效果)) {
        const combined = (note ? note + '；' : '') + '交接时记录：' + item.效果;
        ensureTrade(combined.length <= 2048, '工具交接记录过长，请保留原效果，把当前状态精简写入备注');
        item.备注 = combined;
      }
    }
    item.效果 = owned.效果;
  }
  item.类型 = owned.类型;
}

// 仅记录本次交易规划亲自核过的接收行。不同主角编号可以转入同一堆，不能把模型直写当成上一笔。
export function transferBatch() {
  return new Map<Data, { outgoing: boolean; expected: number }>();
}

export function mirrorTransfer(before: Data, after: Data, target: string, item: Data, requested: number, outgoing: boolean,
  newGoods = false, transfers = transferBatch(), peerItemId?: string) {
  const name = String(item.名称);
  const visibleNames = Object.values(useNpc.getState().npcs)
    .filter(n => n.onScene && n.name.split('|')[0].trim() === target);
  ensureTrade(visibleNames.length < 2, '对方姓名有歧义，请使用人物编号');
  const match = actor(before, target);
  if (!match) {
    ensureTrade(peerItemId === undefined, '指定对方物品编号时须提供对应的在场人物');
    ensureTrade(!/^[BCG]\d+$/i.test(target) &&
      !Object.values(useNpc.getState().npcs).some(n => n.name.split('|')[0].trim() === target), '对方档案编号无效或未列入本轮数据');
    return;
  }
  const [id, old] = match;
  ensureTrade(!isLockedKey(lkNpcField(id, 'items')), '对方背包已锁定');
  const next = actor(after, id)?.[1];
  ensureTrade(next && (old.在场 !== false || id.startsWith('G')), '交接对象已变化或不在场');
  ensureTrade(old.背包 && next.背包 && Array.isArray(next.新增物品), '未召唤的宠物不能交接物品');
  const sameName = (row: Data) => itemKey(String(row.名称)) === itemKey(name);
  const found = Object.entries(old.背包).filter(([, row]) => sameName(row));
  // 同名堆不能靠排序、容量或锁定状态选中。只接受精确的归属编号，或唯一兼容的普通物品。
  let selected = found.length === 1 ? found[0] : undefined;
  if (peerItemId !== undefined) {
    selected = found.find(([key]) => key === peerItemId);
    ensureTrade(selected && /^I_[CG]\d+_\d+$/.test(peerItemId) && peerItemId.startsWith('I_' + id + '_') &&
      selected[1]._编号 === peerItemId, '对方物品编号与持有者或物品不符');
  } else if (found.length > 1) {
    const candidates = found.filter(([, row]) => isStackableCat(String(row.类型)) &&
      row.类型 === item.类型 && row.品级 === (item.品级 ?? '') && row.效果 === item.效果);
    ensureTrade(candidates.length === 1, '人物背包有同名物品，请填写对方物品编号');
    selected = candidates[0];
  }
  for (const [key, row] of found) {
    const updated = next.背包[key];
    ensureTrade(updated && (transfers.has(updated) || JSON.stringify(row) === JSON.stringify(updated)),
      '不能在交接时重复修改对方的物品');
  }
  const added = next.新增物品.filter(sameName);
  ensureTrade(!added.length || !selected && added.length === 1 && transfers.has(added[0]), '人物背包同名冲突或重复交付');
  const itemId = selected?.[0];
  const owned = selected?.[1] ?? added[0];
  let updated = itemId ? next.背包[itemId] : added[0];
  const prior = updated && transfers.get(updated);
  ensureTrade(!prior || prior.outgoing === outgoing, '同一人物物品不能在同轮交接中反复转入转出');
  const previous = prior?.expected ?? (owned ? Number(owned.数量) : 0);
  ensureTrade(Number.isSafeInteger(previous) && previous >= 0 && previous <= 999999 &&
    Number.isSafeInteger(requested) && requested > 0, '交接数量或人物库存无效');
  // 与人物物品上限一致，不能先截断接收数量再据此改写主角的实交数量。
  const expected = outgoing ? previous + requested : previous - requested;
  ensureTrade(expected <= 999999, '对方背包容量不足，无法接收本次全部' + name);
  ensureTrade(expected >= 0, '对方没有足够的' + name);
  if (owned) {
    ensureTrade(!owned.已锁定 && !owned.锁定字段, '对方「' + name + '」或其字段已锁定');
    ensureTrade(!owned.已装备, '对方仍在穿戴「' + name + '」，请先卸下');
    ensureTrade(!outgoing || isStackableCat(String(owned.类型)), '对方已有同名且不可堆叠的「' + name + '」');
    ensureTrade(owned.品级 === (item.品级 ?? ''), '「' + name + '」品级与对方背包不一致');
    if (!outgoing && newGoods) receiveTool(owned, item);
    ensureTrade(owned.类型 === item.类型, '「' + name + '」类型与对方背包不一致');
    ensureTrade(owned.效果 === item.效果, '「' + name + '」效果与对方背包不一致，请将本轮状态写入备注');
  } else {
    ensureTrade(outgoing && item.品级, '转交新物品需要明确品级');
    // 交由人物背包自身的新增、锁定与数值校验，不透传玩家物品的编号、装备状态等字段。
    updated = { 名称: name, 类型: item.类型, 效果: item.效果 };
    for (const key of [...Object.keys(itemFields), '宝石部位', '宝石属性', '宝石套装']) {
      const value = item[key];
      if (value != null && value !== '' && value !== false && key !== '条件加成') updated[key] = value;
    }
    next.新增物品.push(updated);
  }
  updated.数量 = expected;
  const total = prior ?? { outgoing, expected };
  if (prior) prior.expected = expected;
  else transfers.set(updated, total);
  return { id, amount: requested, verify() {
    ensureTrade(!isLockedKey(lkNpcField(id, 'items')), '对方背包在交接前已锁定');
    const rows = useNpc.getState().npcs[id]?.items.filter(row =>
      itemId ? row.id === itemId : itemKey(row.name) === itemKey(name)) ?? [];
    ensureTrade(total.expected === 0 ? rows.length === 0 : rows.length === 1 &&
      itemKey(rows[0].name) === itemKey(name) && rows[0].quantity === total.expected, '人物背包实际交接数量不符');
  } };
}
