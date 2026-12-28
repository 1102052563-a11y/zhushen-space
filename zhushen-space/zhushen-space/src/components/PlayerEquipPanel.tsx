import QuickShelf from './QuickShelf';
import { useItemDetail } from './useItemDetail';
import { useShallow } from 'zustand/react/shallow';
import { useItems } from '../store/itemStore';
import { DeferredItemDetail } from './DeferredItemDetail';
import { deferredPanel } from './deferredPanel';

const EquipList = deferredPanel(() => import('./ShelfEquipment'), { label: '主角装备' });

export default function PlayerEquipPanel() {
  // 只订阅已穿戴的那几件：AI 新建战利品/改数量/加消耗品都会换掉整个 items 数组，
  // 订阅整表的话这些跟装备无关的写入每次都白重渲这个常驻浮窗。
  const equipped = useItems(useShallow((s) => s.items.filter((it) => it.equipped)));
  const [detailItem, setDetailItem] = useItemDetail();

  if (equipped.length === 0) return null;

  return (
    <>
      <QuickShelf icon="shield" name="主角装备" count={equipped.length}>
        <EquipList equipped={equipped} onOpen={setDetailItem} />
      </QuickShelf>
      {detailItem && <DeferredItemDetail item={detailItem} onClose={() => setDetailItem(null)} />}
    </>
  );
}
