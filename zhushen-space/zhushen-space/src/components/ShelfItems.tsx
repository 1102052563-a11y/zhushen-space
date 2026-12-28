import { useMemo } from 'react';
import { useItems, gradeNameClass, type InventoryItem } from '../store/itemStore';
import { CAT_CFG } from './ItemVisuals';
import { ItemIcon } from './itemEffects/ItemIcon';
import { ForgeMark } from './resonance/ForgeMark';

export type EquipFilter = 'all' | 'equipped' | 'bag';

export default function ItemList({ cat, setCat, equip, setEquip, onOpen }: {
  cat: string; setCat(value: string): void;
  equip: EquipFilter; setEquip(value: EquipFilter): void;
  onOpen(item: InventoryItem): void;
}) {
  const items = useItems((s) => s.items);
  // 出现过的分类（只列有物品的分类，省下拉长度）
  const cats = useMemo(() => Array.from(new Set(items.map((it) => it.category))), [items]);

  const filtered = items.filter((it) =>
    (cat === 'all' || it.category === cat) &&
    (equip === 'all' || (equip === 'equipped' ? it.equipped : !it.equipped)),
  );

  return (
    <>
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

      <div className="px-3 py-1 text-xs text-dim">
        {filtered.length !== items.length ? `筛选结果 ${filtered.length} / ${items.length} 种` : `共 ${items.length} 种`}
        {' · '}{filtered.reduce((sum, it) => sum + it.quantity, 0)} 件
      </div>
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
                onClick={() => onOpen(it)}
                className="w-full flex items-center gap-2 px-2.5 py-1 text-left hover:bg-god/5 transition-colors"
                title={it.name}
              >
                <ItemIcon item={it} size={24} fallback={<span className={`shrink-0 w-1.5 h-1.5 rounded-full ${dot}`} />}/>
                <span className={`flex-1 min-w-0 truncate text-[12px] ${gradeNameClass(it.gradeDesc)}`}>{it.name}</span>
                {it.quantity > 1 && <span className="shrink-0 text-xs text-god">×{it.quantity}</span>}
                {it.locked && <span className="shrink-0 text-[10px] text-blue-300">已锁</span>}
                <ForgeMark item={it} compact/>
                {it.equipped && <span className="shrink-0 text-[9px] font-mono text-god/60">装</span>}
              </button>
            );
          })
        )}
      </div>
    </>
  );
}
