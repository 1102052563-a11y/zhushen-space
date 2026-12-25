import QuickShelf from './QuickShelf';
import { useMemo, useState } from 'react';
import { useItems, gradeNameClass, type InventoryItem } from '../store/itemStore';
import { CAT_CFG } from './ItemVisuals';
import { ItemIcon } from './itemEffects/ItemIcon';
import { DeferredItemDetail } from './DeferredItemDetail';

/* 阅读栏只显示物品栏入口，展开后显示筛选和完整清单。 */
type EquipFilter = 'all' | 'equipped' | 'bag';

export default function ItemListPanel() {
  const items = useItems((s) => s.items);
  const [cat, setCat] = useState<string>('all');
  const [equip, setEquip] = useState<EquipFilter>('all');
  const [detailItem, setDetailItem] = useState<InventoryItem | null>(null);

  // 出现过的分类（只列有物品的分类，省下拉长度）
  const cats = useMemo(() => Array.from(new Set(items.map((it) => it.category))), [items]);

  const filtered = items.filter((it) =>
    (cat === 'all' || it.category === cat) &&
    (equip === 'all' || (equip === 'equipped' ? it.equipped : !it.equipped)),
  );

  if (items.length === 0) return null;

  return (
    <>
      <QuickShelf icon="bag" name="物品栏" count={items.length}>
            {/* 筛选 */}
            <div className="flex gap-1 px-1.5 py-1.5 border-b border-edge/50">
              <select
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                className="flex-1 min-w-0 bg-void border border-edge/60 rounded px-1 py-0.5 text-[11px] font-mono text-slate-300 outline-none focus:border-god/50"
              >
                <option value="all">全部分类</option>
                {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select
                value={equip}
                onChange={(e) => setEquip(e.target.value as EquipFilter)}
                className="w-[58px] shrink-0 bg-void border border-edge/60 rounded px-1 py-0.5 text-[11px] font-mono text-slate-300 outline-none focus:border-god/50"
              >
                <option value="all">全部</option>
                <option value="equipped">已装备</option>
                <option value="bag">背包</option>
              </select>
            </div>

            {filtered.length !== items.length && <div className="px-3 py-1 text-xs text-dim">筛选结果 {filtered.length} / {items.length}</div>}
            {/* 名称列表 */}
            <div className="overflow-y-auto py-1 onscene-scroll" style={{ maxHeight: 220 }}>
              {filtered.length === 0 ? (
                <div className="px-3 py-3 text-center text-[11px] font-mono text-dim/35">（无匹配物品）</div>
              ) : (
                filtered.map((it) => {
                  const dot = (CAT_CFG[it.category as keyof typeof CAT_CFG] ?? CAT_CFG['其他物品']).dot;
                  return (
                    <button
                      key={it.id} data-open-detail
                      onClick={() => setDetailItem(it)}
                      className="w-full flex items-center gap-2 px-2.5 py-1 text-left hover:bg-god/5 transition-colors"
                      title={it.name}
                    >
                      <ItemIcon item={it} size={24} fallback={<span className={`shrink-0 w-1.5 h-1.5 rounded-full ${dot}`} />}/>
                      <span className={`flex-1 min-w-0 truncate text-[12px] ${gradeNameClass(it.gradeDesc)}`}>{it.name}</span>
                      {it.equipped && <span className="shrink-0 text-[9px] font-mono text-god/60">装</span>}
                    </button>
                  );
                })
              )}
            </div>
      </QuickShelf>

      {detailItem && <DeferredItemDetail item={detailItem} onClose={() => setDetailItem(null)} />}
    </>
  );
}
