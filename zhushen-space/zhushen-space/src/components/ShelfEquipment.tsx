import { useRef } from 'react';
import { useItems, gradeBadgeClass, gradeNameClass, asText, type InventoryItem } from '../store/itemStore';
import { SLOT_DEFS } from '../systems/equipSlots';
import { ItemIcon } from './itemEffects/ItemIcon';
import { ForgeMark } from './resonance/ForgeMark';
import { useHoloViewer } from '../store/holoViewerStore';


const CARD_H = 80;
const MAX_VISIBLE = 4;

export default function EquipList({ equipped, onOpen }: { equipped: InventoryItem[]; onOpen(item: InventoryItem): void }) {
  return (
    <div
      className="overflow-y-auto p-1.5 space-y-1.5 onscene-scroll"
      style={{ maxHeight: MAX_VISIBLE * (CARD_H + 6) + 6 }}
    >
      {equipped.map((it) => (
        <EquipCard key={it.id} item={it} onOpen={() => onOpen(it)} />
      ))}
    </div>
  );
}

function EquipCard({ item, onOpen }: { item: InventoryItem; onOpen: () => void }) {
  const updateItem = useItems((s) => s.updateItem);
  const fileRef = useRef<HTMLInputElement>(null);
  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { alert('图片请小于 3MB'); return; }
    const reader = new FileReader();
    reader.onload = () => updateItem(item.id, { image: String(reader.result) });
    reader.readAsDataURL(file);
  }
  const slotLabel = SLOT_DEFS.find(slot => slot.key === item.equipSlot)?.label ?? item.equipSlot;
  return (
    <div
      onClick={onOpen} onKeyDown={e => { if (e.target === e.currentTarget && e.key === 'Enter') e.currentTarget.click(); }} tabIndex={0}
      className="forge-worn-item group flex gap-2 p-1.5 rounded-lg border border-edge/60 bg-panel/70 hover:border-god/40 hover:bg-god/5 transition-colors cursor-pointer"
      style={{ minHeight: CARD_H }}
      title="点击查看/卸下"
    >
      <div className="relative shrink-0 w-12 h-16 self-center rounded-md overflow-hidden border border-edge/60 bg-void/60">
        {item.image
          ? <img src={item.image} alt={item.name}
              onClick={(e) => { e.stopPropagation(); useHoloViewer.getState().showItem(item); }}
              title="点击查看大图"
              className="w-full h-full object-cover cursor-zoom-in" />
          : <div className="w-full h-full flex items-center justify-center"><ItemIcon item={item} size={44}/></div>}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
        <button
          onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}
          className="absolute bottom-0 inset-x-0 py-px text-[11px] bg-black/80 text-slate-100 opacity-0 group-hover:opacity-100 hover:text-god transition-opacity"
          title="上传图片"
        >{item.image ? '换图' : '图'}</button>
      </div>
      <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
        <div className="flex items-center gap-1.5">
          <span className={`text-[13px] font-semibold truncate ${gradeNameClass(item.gradeDesc)}`}>{item.name}</span>
          <ForgeMark item={item} compact/>
        </div>
        <div className="text-[11px] font-mono text-dim/55 truncate">
          {item.category}{item.gradeDesc ? <>·<span className={gradeBadgeClass(item.gradeDesc)}>{item.gradeDesc}</span></> : ''}
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono text-dim/50 truncate">
          {item.combatStat && <span className="text-amber-300/70">{asText(item.combatStat)}</span>}
          {slotLabel && <span className="text-god/50">{slotLabel}</span>}
        </div>
        {item.affix && <div className="text-[10px] leading-tight text-amber-200/70 truncate" title={String(item.affix)}><span className="text-dim/40">缀·</span>{String(item.affix)}</div>}
        {item.effect && <div className="text-[10px] leading-tight text-slate-300/65 truncate" title={String(item.effect)}><span className="text-god/40">效·</span>{String(item.effect)}</div>}
      </div>
    </div>
  );
}
