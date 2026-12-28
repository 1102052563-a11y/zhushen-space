import QuickShelf from './QuickShelf';
import { useState } from 'react';
import { useItems } from '../store/itemStore';
import { DeferredItemDetail } from './DeferredItemDetail';
import { useItemDetail } from './useItemDetail';
import { deferredPanel } from './deferredPanel';
import type { EquipFilter } from './ShelfItems';

// 收起时保留筛选条件。展开后才加载图标、锻造标记并订阅完整清单。
const ItemList = deferredPanel(() => import('./ShelfItems'), { label: '物品栏' });

export default function ItemListPanel() {
  const count = useItems((s) => s.items.length);
  const [cat, setCat] = useState<string>('all');
  const [equip, setEquip] = useState<EquipFilter>('all');
  const [detailItem, setDetailItem] = useItemDetail();

  if (!count) return null;
  return (
    <>
      <QuickShelf icon="bag" name="物品栏" count={count}>
        <ItemList cat={cat} setCat={setCat} equip={equip} setEquip={setEquip} onOpen={setDetailItem} />
      </QuickShelf>
      {detailItem && <DeferredItemDetail item={detailItem} onClose={() => setDetailItem(null)} />}
    </>
  );
}
