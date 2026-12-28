import { useEffect, useState } from 'react';
import { useItems, type InventoryItem } from '../store/itemStore';

/** 打开详情后仍以库存为准。收起时不扫描背包，也不保留已用尽的物品快照。 */
export function useItemDetail() {
  const [id, setId] = useState<string>();
  const item = useItems(s => id ? s.items.find(it => it.id === id) : undefined);
  useEffect(() => {
    if (id && !item) setId(undefined);
  }, [id, item]);
  return [item, (next: InventoryItem | null) => setId(next?.id)] as const;
}
