import { isBrokenDurability } from '../systems/mvu/itemLifecycle';
import { ForgeEmpty, ForgeIcon, ForgeSearch } from './ForgeKit';
import { useState, useMemo } from 'react';
import { useItems, gradeBadgeClass, gradeNameClass, isResourcePseudoItem, type InventoryItem } from '../store/itemStore';
import { useSettings } from '../store/settingsStore';
import { CAT_CFG } from './ItemVisuals';
import { ItemDetailModal } from './ItemDetailModal';
import { useItemDetail } from './useItemDetail';
import { usePlayer } from '../store/playerStore';
import { EquipmentFigure } from './EquipmentFigure';
import { ItemIcon } from './itemEffects/ItemIcon';
import { AtlasButton } from './resonance/AtlasButton';
import { ForgeMark } from './resonance/ForgeMark';
import { SLOT_DEFS, type SlotDef } from '../systems/equipSlots';
import { playerUnmetRequirements } from '../systems/playerAttrs';

/* 槽位定义已移到 systems/equipSlots.ts（避免组件循环依赖）；此处再导出以兼容原有引用 */
export { SLOT_DEFS };
export type { SlotDef };

/** 点击槽位后选择背包物品。 */
function SlotPicker({
  slotDef, candidates, onSelect, onClose,
}: {
  slotDef: SlotDef;
  candidates: InventoryItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [query, search] = useState('');
  const matched = candidates.filter(it => it.name.includes(query.trim()));
  return (
    <div data-sheet-veil=""
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label="选择装备" data-escape-layer="" data-sheet="Equipment" className="w-full max-w-lg bg-void border border-edge rounded-2xl max-h-[65dvh] overflow-hidden flex flex-col shadow-[0_0_40px_rgba(0,0,0,0.8)]">
        {/* 标题栏 */}
        <div data-sheet-head="" className="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-edge bg-panel">
          <ForgeIcon slot={slotDef.key} size={30} />
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="text-sm font-bold text-slate-100">选择装备</div>
            <div className="text-xs text-dim">{slotDef.label} · {candidates.length} 件</div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg">✕</button>
        </div>
        {candidates.length > 6 && <div className="px-3 pt-3"><ForgeSearch value={query} onChange={search} label="搜索装备名称" /></div>}
        {/* 候选列表 */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {matched.length === 0 ? (
            <ForgeEmpty id="equip" heading={candidates.length ? '没有匹配的装备' : '背包中无可用物品'}>
              可装入{slotDef.allowedCats.join('、')}
            </ForgeEmpty>
          ) : (
            matched.map((it) => {
              const cfg = CAT_CFG[it.category] ?? CAT_CFG['其他物品'];
              // 装备需求门槛：主角有效六维(含真实属性；四阶起真实属性玩家自动满足普通需求)未达 requirement → 该件不可穿戴（置灰 + 标红原因，点击无效）
              const unmet = playerUnmetRequirements(it.requirement);
              const broken = isBrokenDurability(it.durability);
              const locked = broken || unmet.length > 0;
              return (
                <button
                  key={it.id}
                  onClick={() => { if (!locked) onSelect(it.id); }}
                  disabled={locked}
                  title={broken ? '装备已破损，请先修复' : locked ? `属性不足，无法穿戴：${unmet.map((u) => `${u.label} ${u.need}（现${u.have}）`).join('、')}` : undefined}
                  className={`w-full text-left flex items-center gap-3 p-3 rounded-xl border transition-colors ${locked ? 'border-edge/40 bg-panel/40 opacity-60 cursor-not-allowed' : 'border-edge hover:border-god/40 bg-panel hover:bg-god/5'}`}
                >
                  <ItemIcon item={it}/>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-sm font-semibold truncate ${gradeNameClass(it.gradeDesc)}`}>{it.name}</span>
                      <ForgeMark item={it} compact/>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={`text-[11px] font-mono px-1 py-0.5 rounded border ${cfg.cls}`}>{it.category}</span>
                      {it.gradeDesc && (
                        <span className={`text-[12px] font-mono truncate ${gradeBadgeClass(it.gradeDesc)}`}>{it.gradeDesc}</span>
                      )}
                    </div>
                    {locked && (
                      <div className="text-[11px] font-mono text-blood/80 mt-1 leading-tight">
                        {broken ? '耐久耗尽，请先修复' : '属性不足 · ' + unmet.map((u) => `${u.label} ${u.need}（现${u.have}）`).join('、')}
                      </div>
                    )}
                  </div>
                  <span className={`text-[12px] font-mono shrink-0 border px-2 py-1 rounded ${locked ? 'text-dim/40 border-edge/40' : 'text-god/50 border-god/30'}`}>{locked ? '不可穿戴' : '装备'}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════
   主组件
════════════════════════════════════════════ */
export default function EquipmentPanel(_props: {
  onDetailOpen?: (id: string) => void;   // 调用方传入但当前未接线（点装备打开 NPC/详情的预留信号）；保留在 API、组件暂不消费
}) {
  const owner = usePlayer(s => s.profile.contractorId || s.profile.name);
  const items     = useItems((s) => s.items);
  const equipItem = useItems((s) => s.equipItem);
  const allowAutoEquip = useSettings((s) => s.allowAutoEquip);
  const setAllowAutoEquip = useSettings((s) => s.setAllowAutoEquip);

  // slotKey → InventoryItem 映射（已装备物品）
  const equippedMap = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    items.filter((it) => it.equipped && it.equipSlot)
         .forEach((it) => map.set(it.equipSlot!, it));
    return map;
  }, [items]);

  const [pickingSlotDef, setPickingSlotDef] = useState<SlotDef | null>(null);
  const [detailItem, setDetailItem] = useItemDetail();

  const candidates = pickingSlotDef
    ? items.filter((it) => !it.equipped && (pickingSlotDef.allowedCats as string[]).includes(it.category) && !isResourcePseudoItem(it))
    : [];

  const worn = SLOT_DEFS.filter(slot => equippedMap.has(slot.key)).length;
  return (
    <div className="forge-desk forge-gear flex-1 overflow-y-auto">
      <div className="forge-gear-overview">
        <div><span>已穿戴</span><strong>{worn}</strong><span>/ {SLOT_DEFS.length}</span></div>
        <AtlasButton/>
        <label title="关闭后拾取的装备只放入背包">
          允许自动装备物品
          <input type="checkbox" role="switch" checked={allowAutoEquip} onChange={e => setAllowAutoEquip(e.target.checked)} />
        </label>
      </div>
      <EquipmentFigure owner={'player:' + owner} items={equippedMap} onPick={setPickingSlotDef} onInspect={setDetailItem} />

      {/* 拾取器 */}
      {pickingSlotDef && (
        <SlotPicker
          slotDef={pickingSlotDef}
          candidates={candidates}
          onSelect={(id) => {
            const it = candidates.find((c) => c.id === id);
            if (it && playerUnmetRequirements(it.requirement).length) return;   // 属性不足 → 拒绝穿戴（防御性双保险）
            equipItem(id, pickingSlotDef.key);
            setPickingSlotDef(null);
          }}
          onClose={() => setPickingSlotDef(null)}
        />
      )}

      {/* 物品详情 */}
      {detailItem && (
        <ItemDetailModal
          item={detailItem}
          onClose={() => setDetailItem(null)}
        />
      )}
    </div>
  );
}
