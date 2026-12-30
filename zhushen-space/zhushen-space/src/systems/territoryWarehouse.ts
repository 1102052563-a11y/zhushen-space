import { useTerritory, type TerritoryItem } from '../store/territoryStore';
import { useItems, type InventoryItem, type ItemCategory } from '../store/itemStore';
import { isLoanItem } from './mpExchangeGuard';
import { runStateTransaction } from './stateTransaction';

export function toStashPayload(item: InventoryItem) {
  // 生图缓存沿用原背包策略，不把大图写入领地存档。
  const { image: _image, ...snapshot } = item;
  return {
    name: item.name, quantity: item.quantity, category: item.category,
    gradeDesc: item.gradeDesc, effect: item.effect, desc: item.notes, appearance: item.appearance,
    item: snapshot,
  };
}

export function canStoreInTerritory(item: InventoryItem) {
  return !item.equipped && !isLoanItem(item) && !!item.name.trim() &&
    Number.isSafeInteger(item.quantity) && item.quantity > 0;
}

export function depositTerritory(items: readonly InventoryItem[]) {
  if (!items.length) return;
  runStateTransaction('领地存入', () => {
    if (!useTerritory.getState().unlocked) throw Error('领地尚未开辟');
    for (const item of items) {
      const bag = useItems.getState();
      const land = useTerritory.getState();
      if (!canStoreInTerritory(item) || bag.items.find(it => it.id === item.id) !== item)
        throw Error('背包物品已变化，请重新选择');
      land.storeItem(toStashPayload(item));
      if (useTerritory.getState().storageItems.length !== land.storageItems.length + 1) throw Error('物品未能入库');
      bag.removeItem(item.id);
      if (useItems.getState().items.length !== bag.items.length - 1) throw Error('背包未能转出物品');
    }
    useTerritory.getState().recordLog('存入仓库 · ' + items.map(it => it.name + ' ×' + it.quantity).join('、').slice(0, 160));
  });
}

export interface Withdrawal { row: TerritoryItem; quantity: number }

export function withdrawTerritory(requests: readonly Withdrawal[]) {
  if (!requests.length) return;
  runStateTransaction('领地取出', () => {
    const land = useTerritory.getState();
    if (!land.unlocked) throw Error('领地尚未开辟');
    const amounts = new Map<string, number>();
    for (const { row, quantity } of requests) {
      if (land.storageItems.find(it => it.id === row.id) !== row || amounts.has(row.id))
        throw Error('库存已变化，请重新选择');
      if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > row.quantity || !Number.isSafeInteger(row.quantity))
        throw Error('取出数量需为库存范围内的正整数');
      if (row.item && isLoanItem(row.item)) throw Error('借入物品不能转移');
      amounts.set(row.id, quantity);
    }
    for (const { row, quantity } of requests) {
      const bag = useItems.getState();
      // 不传旧 id，避免覆盖背包中后来取得的同编号物品。锁定的物品只允许原样转回。
      if (row.item) {
        const { id: _id, addedAt: _time, ...snapshot } = row.item;
        bag.addItem({ ...snapshot, quantity, equipped: false, equipSlot: undefined, archived: false }, 'territory');
      } else {
        bag.addItem({
          name: row.name, category: (row.category || '其他物品') as ItemCategory, quantity,
          gradeDesc: row.gradeDesc || '', effect: row.effect || '', appearance: row.appearance,
          notes: row.desc, tags: [], equipped: false,
        }, 'territory');
      }
      if (useItems.getState().items.length !== bag.items.length + 1) throw Error('物品未能转入背包');
    }
    if (land.storageItems !== useTerritory.getState().storageItems) throw Error('库存已变化，请重新选择');
    useTerritory.setState({ storageItems: land.storageItems.flatMap(row => {
      const amount = amounts.get(row.id);
      if (!amount) return [row];
      const quantity = row.quantity - amount;
      return quantity ? [{ ...row, quantity, item: row.item && { ...row.item, quantity } }] : [];
    }) });
    land.recordLog('取回背包 · ' + requests.map(r => r.row.name + ' ×' + r.quantity).join('、').slice(0, 160));
  });
}
