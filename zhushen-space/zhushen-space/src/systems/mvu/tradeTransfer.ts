import { isStackableCat } from '../../store/itemStore';
import { isLockedKey, lkNpcField } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { itemFields, itemKey } from './inventory';
import { ensureTrade } from './tradeEvidence';
import { boundedNumber } from './limits';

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

export function mirrorTransfer(before: Data, after: Data, target: string, item: Data, requested: number, outgoing: boolean) {
  const name = String(item.名称);
  const visibleNames = Object.values(useNpc.getState().npcs)
    .filter(n => n.onScene && n.name.split('|')[0].trim() === target);
  ensureTrade(visibleNames.length < 2, '对方姓名有歧义，请使用人物编号');
  const match = actor(before, target);
  if (!match) {
    ensureTrade(!/^[BCG]\d+$/i.test(target) &&
      !Object.values(useNpc.getState().npcs).some(n => n.name.split('|')[0].trim() === target), '对方档案编号无效或未列入本轮数据');
    return;
  }
  const [id, old] = match;
  ensureTrade(!isLockedKey(lkNpcField(id, 'items')), '对方背包已锁定');
  const next = actor(after, id)?.[1];
  ensureTrade(next && (old.在场 !== false || id.startsWith('G')), '交接对象已变化或不在场');
  ensureTrade(old.背包 && next.背包 && Array.isArray(next.新增物品), '未召唤的宠物不能交接物品');
  const found = Object.entries(old.背包).filter(([, row]) => itemKey(String(row.名称)) === itemKey(name));
  ensureTrade(found.length < 2 && !next.新增物品.some(row => itemKey(String(row.名称)) === itemKey(name)), '人物背包同名冲突或重复交付');
  const previous = found.length ? Number(found[0][1].数量) : 0;
  // NPC 物品数量上限与 castRows 一致。按接收方容量确定同一笔实际交接数量，双方共用。
  const expected = outgoing ? boundedNumber(previous + requested, '人物物品数量', 0, 999999) : previous - requested;
  const amount = Math.abs(expected - previous);
  if (outgoing) ensureTrade(expected > previous, '对方背包已无法接收' + name);
  ensureTrade(Number.isSafeInteger(expected) && expected >= 0, '对方没有足够的' + name);
  if (found.length) {
    const [itemId, owned] = found[0];
    const updated = next.背包[itemId];
    ensureTrade(updated && !owned.已锁定 && !owned.已装备 && !owned.锁定字段 &&
      (!outgoing || isStackableCat(String(owned.类型))) && owned.类型 === item.类型 &&
      owned.品级 === (item.品级 ?? '') && owned.效果 === item.效果, '对方物品被锁定、穿戴或同名详情不一致');
    ensureTrade(JSON.stringify(owned) === JSON.stringify(updated), '不能在交接时重复修改对方的物品');
    updated.数量 = expected;
  } else {
    ensureTrade(outgoing && item.品级, '转交新物品需要明确品级');
    // 交由人物背包自身的新增、锁定与数值校验，不透传玩家物品的编号、装备状态等字段。
    const row: Data = { 名称: name, 类型: item.类型, 效果: item.效果, 数量: amount };
    for (const key of [...Object.keys(itemFields), '宝石部位', '宝石属性', '宝石套装']) {
      const value = item[key];
      if (value != null && value !== '' && value !== false && key !== '条件加成') row[key] = value;
    }
    next.新增物品.push(row);
  }
  return { id, amount, verify() {
    ensureTrade(!isLockedKey(lkNpcField(id, 'items')), '对方背包在交接前已锁定');
    const rows = useNpc.getState().npcs[id]?.items.filter(row => itemKey(row.name) === itemKey(name)) ?? [];
    ensureTrade(expected === 0 ? rows.length === 0 : rows.length === 1 && rows[0].quantity === expected, '人物背包实际交接数量不符');
  } };
}
