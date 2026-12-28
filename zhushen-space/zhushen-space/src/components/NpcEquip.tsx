import { EffectLine } from './itemEffects/ItemDossier';
import { ItemField, ItemSeal, ItemStats, ItemSurface } from './itemEffects/ItemSurface';
import { ItemForgeLabel, ItemShowcase } from './itemEffects/ItemShowcase';
import { useState } from 'react';
import { useNpc, type NpcRecord, type NpcOwnedItem } from '../store/npcStore';
import { ITEM_GRADES, equipmentGradeNumber, gradeNameClass, splitAffixEntries, isResourcePseudoItem, asText } from '../store/itemStore';
import { EquipmentFigure } from './EquipmentFigure';
import { useSettings } from '../store/settingsStore';
import { releaseRetiredSlots, SLOT_DEFS, type SlotDef } from '../systems/equipSlots';
import { CAT_CFG } from './ItemVisuals';
import { ItemIcon } from './itemEffects/ItemIcon';
import { ForgeMark } from './resonance/ForgeMark';

/* AI 的槽位名 → 规范槽位 key */
function normalizeSlot(raw: string, category: string): string | null {
  const s = (raw || '').toLowerCase();
  const [grp, partRaw = ''] = s.split(':');
  const part = partRaw.replace('#', '');
  if (grp === 'weapon') {
    if (['off1', 'off', 'left', '2', 'secondary'].includes(part)) return 'weapon:off1';
    if (['off2', '3'].includes(part)) return 'weapon:off2';
    if (['off3', '4'].includes(part)) return 'weapon:off3';
    return 'weapon:main';
  }
  if (grp === 'armor') {
    const m: Record<string, string> = {
      head: 'armor:head', helmet: 'armor:head',
      upper: 'armor:upper', outer: 'armor:upper', armor: 'armor:upper', body: 'armor:upper', chest: 'armor:upper', torso: 'armor:upper', robe: 'armor:upper', jacket: 'armor:upper', coat: 'armor:upper',
      inner: 'armor:inner', lining: 'armor:inner', undershirt: 'armor:inner', undergarment: 'armor:inner', baselayer: 'armor:inner',
      lower: 'armor:lower', legs: 'armor:lower', leg: 'armor:lower', pants: 'armor:lower',
      feet: 'armor:feet', foot: 'armor:feet', boots: 'armor:feet', shoes: 'armor:feet',
      hands: 'armor:hands', hand: 'armor:hands', gloves: 'armor:hands',
      arms: 'armor:arms', arm: 'armor:arms', bracer: 'armor:arms', vambrace: 'armor:arms', sleeve: 'armor:arms', wrist: 'armor:arms',
      shoulder: 'armor:shoulder', pauldron: 'armor:shoulder',
      belt: 'armor:belt', waist: 'armor:belt',
    };
    return m[part] ?? null; // inner/underwear 等无对应槽 → overflow
  }
  if (grp === 'accessory') { const n = parseInt(part); return n >= 1 && n <= 6 ? `accessory:#${n}` : 'accessory:#1'; }
  if (grp === 'vehicle' || ['mount', 'ride', 'mech', 'steed', '坐骑', '载具'].includes(part)) return 'vehicle:#1';
  // 没有规范槽位前缀 → 按分类兜底
  if (category === '武器') return 'weapon:main';
  if (category === '防具') return 'armor:upper';
  if (category === '饰品') return 'accessory:#1';
  if (category === '载具') return 'vehicle:#1';
  return null;
}

const slotGroup = (key: string): SlotDef['group'] | null => SLOT_DEFS.find((s) => s.key === key)?.group ?? null;

/* 装备详情/卸下浮窗 */
function EquipDetail({ npcId, item, onClose, readOnly }: { readOnly: boolean; npcId: string; item: NpcOwnedItem; onClose: () => void }) {
  const unequip = useNpc((s) => s.unequipNpcItem);
  const removeItem = useNpc((s) => s.removeNpcItem);
  const updateItem = useNpc((s) => s.updateNpcItem);
  const [editAffix, setEditAffix] = useState<string | null>(null);   // 词缀编辑（null=不在编辑）
  const grade=ITEM_GRADES[equipmentGradeNumber(item)-1];
  const slotName = SLOT_DEFS.find(s => s.key === item.equipSlot)?.label;
  const num = (item.numeric ?? {}) as Record<string, any>;
  const statLines: string[] = Array.isArray(num.statLines) ? num.statLines : [];
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <ItemSurface item={item} sheet="NpcItemDetail" className="max-w-sm max-h-[84dvh]">
        <header data-sheet-head="" className="flex items-center border-b">
          <ItemSeal category={item.category}/>
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="truncate">{item.name}</div>
            <div className="item-meta items-center">
              <span>{item.category}</span>
              {slotName && <span>{slotName}</span>}
              <ItemForgeLabel item={item}/>
              {item.locked && <span>🔒 锁定</span>}
            </div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg">✕</button>
        </header>
        <div className="item-body flex-1 overflow-y-auto p-4 space-y-3">
          <ItemShowcase item={item}/>
          {item.gradeDesc && item.gradeDesc !== grade && <ItemField label="品级" feature>
            <span className="item-grade-label">{item.gradeDesc}</span>
          </ItemField>}
          <ItemStats item={item}/>
          {item.requirement && <ItemField label="装备需求">{asText(item.requirement)}</ItemField>}
          {/* 词缀（可改/可加）*/}
          {editAffix !== null ? (
            <ItemField label="词缀" feature>
              <textarea value={editAffix} onChange={(e) => setEditAffix(e.target.value)} rows={2}
                placeholder="如：[烈焰] 攻击附带 15% 火焰伤害"
                className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-fuchsia-300/80 focus:outline-none focus:border-god/50 resize-none" />
              <div className="flex gap-2">
                <button onClick={() => { updateItem(npcId, item.id, { affix: editAffix.trim() }); setEditAffix(null); }}
                  className="text-[11px] font-mono text-emerald-300 border border-emerald-600/40 rounded px-2 py-0.5 hover:bg-emerald-500/10">保存</button>
                <button onClick={() => setEditAffix(null)} className="text-[11px] font-mono text-dim/50 border border-edge rounded px-2 py-0.5">取消</button>
              </div>
            </ItemField>
          ) : item.affix ? (
            <ItemField label="词缀" feature>
              <div className="flex items-start gap-2">
                <div className="flex-1 space-y-1">{splitAffixEntries(item.affix).map((a, i) => <EffectLine key={i} text={a}/>)}</div>
                {!readOnly && <button onClick={() => setEditAffix(item.affix ?? '')} className="shrink-0">✎ 改</button>}
              </div>
            </ItemField>
          ) : (
            <button hidden={readOnly} onClick={() => setEditAffix('')} className="item-text-action">＋ 添加词缀</button>
          )}
          {item.effect && <ItemField label="效果" feature>
            {splitAffixEntries(item.effect).map((a, i) => <EffectLine key={i} text={a}/>)}
          </ItemField>}
          {typeof item.effectDetail === 'string' && item.effectDetail.trim() && (
            <ItemField label="补充说明">
              <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.effectDetail}</div>
            </ItemField>
          )}
          {statLines.length > 0 && <ItemField label="属性词条" feature>{statLines.join(' / ')}</ItemField>}
          {item.intro && <ItemField label="简介">{item.intro}</ItemField>}
          <ItemField label="外观">{item.appearance || '（未填写——重新生成可补全，AI 生图需要它）'}</ItemField>
          {item.acquisition && <ItemField label="获得途径">{item.acquisition}</ItemField>}
        </div>
        {!readOnly && <footer className="item-tools">
          <button onClick={() => { unequip(npcId, item.id); onClose(); }} className="px-3 py-1.5 text-sm font-mono rounded-lg border border-edge text-dim hover:border-amber-600/50 hover:text-amber-400 transition-colors">卸下到储存空间</button>
          <button aria-pressed={!!item.locked} onClick={() => updateItem(npcId, item.id, { locked: !item.locked })}
            title={item.locked ? '解锁后 AI 可删除/消耗此物品' : '锁定后 AI 不会删除/消耗此物品（手动删除也隐藏）'}
            className={`px-3 py-1.5 text-sm font-mono rounded-lg border transition-colors ${item.locked ? 'border-blue-500/50 text-blue-400 bg-blue-900/20' : 'border-edge text-dim hover:border-blue-500/40 hover:text-blue-400'}`}>
            {item.locked ? '🔒 已锁定' : '🔓 锁定'}
          </button>
          {!item.locked && (
            <button data-item-action="danger" onClick={() => { removeItem(npcId, item.id); onClose(); }} className="px-3 py-1.5 text-sm font-mono rounded-lg border border-blood/40 text-blood/80 hover:bg-blood/10 transition-colors">删除</button>
          )}
        </footer>}
      </ItemSurface>
    </div>
  );
}

/* 空槽 → 从 NPC 储物袋挑选 */
function SlotPicker({ npcId, slot, bag, onClose }: { npcId: string; slot: SlotDef; bag: NpcOwnedItem[]; onClose: () => void }) {
  const equip = useNpc((s) => s.equipNpcItem);
  const cands = bag.filter((it) => (slot.allowedCats as string[]).includes(it.category) && !isResourcePseudoItem(it));
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="NpcEquipment" role="dialog" aria-modal="true" aria-label="选择人物装备" className="w-full max-w-lg bg-void border border-edge rounded-2xl max-h-[60dvh] overflow-hidden flex flex-col">
        <div data-sheet-head="" className="flex items-center gap-2 px-4 py-3 border-b border-edge bg-panel">
          <span>{slot.icon}</span>
          <div className="flex-1"><div className="text-sm font-bold text-slate-100">装备到 {slot.label}</div></div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {cands.length === 0 ? <div className="py-8 text-center text-dim/30 text-sm font-mono">储存空间无可装备物品</div> :
            cands.map((it) => (
              <button key={it.id} onClick={() => { equip(npcId, it.id, slot.key); onClose(); }} className="w-full text-left flex items-center gap-3 p-3 rounded-xl border border-edge hover:border-god/40 bg-panel hover:bg-god/5 transition-colors">
                <ItemIcon item={it}/>
                <div className="flex-1 min-w-0">
                  <div className={`text-sm font-semibold truncate ${gradeNameClass(it.gradeDesc)}`}>{it.name}</div>
                  <div className="text-[12px] text-dim/50 truncate">{it.category}{it.gradeDesc ? ` · ${it.gradeDesc}` : ''}</div>
                </div>
                <ForgeMark item={it} compact/>
                <span className="text-[12px] font-mono text-god/50 border border-god/30 px-2 py-1 rounded">装备</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

export default function NpcEquip({ npc, readOnly = false }: { npc: NpcRecord; readOnly?: boolean }) {
  const [picking, setPicking] = useState<SlotDef | null>(null);
  const [detail, setDetail]   = useState<NpcOwnedItem | null>(null);
  const allowAutoEquipNpc = useSettings((s) => s.allowAutoEquipNpc);
  const setAllowAutoEquipNpc = useSettings((s) => s.setAllowAutoEquipNpc);

  // 订阅 store 里的实时记录：装备/卸下后立即重渲染（之前只读 npc prop 是静态的，点装备看不到变化）
  const liveNpc = useNpc((s) => s.npcs[npc.id]) ?? npc;
  const items = releaseRetiredSlots(liveNpc.items ?? []);
  const equipped = items.filter((i) => i.equipped);
  const bag = items.filter((i) => !i.equipped);

  // 归一化放置：每件装备分配到规范槽位，冲突时找同组空位，否则进 overflow
  const slotMap = new Map<string, NpcOwnedItem>();
  const overflow: NpcOwnedItem[] = [];
  for (const it of equipped) {
    const raw = it.equipSlot ?? '';
    if (raw.toLowerCase().startsWith('technique')) { overflow.push(it); continue; }
    const pref = normalizeSlot(raw, it.category);
    if (!pref) { overflow.push(it); continue; }
    if (!slotMap.has(pref)) { slotMap.set(pref, it); continue; }
    // 冲突：同组找空位
    const grp = slotGroup(pref);
    const free = SLOT_DEFS.find((s) => s.group === grp && !slotMap.has(s.key));
    if (free) slotMap.set(free.key, it); else overflow.push(it);
  }

  return (
    <div className="nd-gear flex flex-col gap-5">
      {/* NPC 自动装备开关（全局，对所有 NPC 生效）：关闭后 NPC 拾取/初始装备只入储存空间，需手动穿戴 */}
      {!readOnly && <div className="flex items-center justify-between gap-3 rounded-lg border border-edge bg-panel px-3 py-2">
        <div>
          <div className="text-sm text-slate-200">允许自动装备 NPC</div>
          <div className="text-[12px] text-dim/60 mt-0.5">关闭后 NPC 的初始/拾取装备只入储存空间，需在此手动穿戴（对所有 NPC 生效）</div>
        </div>
        <button role="switch" aria-label="允许自动装备 NPC" aria-checked={allowAutoEquipNpc} onClick={() => setAllowAutoEquipNpc(!allowAutoEquipNpc)}
          className={`shrink-0 w-9 h-5 rounded-full border transition-colors ${allowAutoEquipNpc ? 'bg-god/30 border-god/50' : 'bg-void border-edge'}`}>
          <div className="w-3 h-3 rounded-full bg-white mx-1 transition-all" style={{ transform: allowAutoEquipNpc ? 'translateX(16px)' : 'none' }} />
        </button>
      </div>}
      <EquipmentFigure owner={'npc:' + npc.id + ':' + npc.name} items={slotMap} onPick={setPicking} onInspect={setDetail} readOnly={readOnly} />

      {/* 其他已装备（无法归类的槽位） */}
      {overflow.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-mono text-dim/40 uppercase tracking-wider">其他已装备</span>
            <div className="flex-1 h-px bg-edge/20" />
            <span className="text-[12px] font-mono text-dim/30">{overflow.length}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {overflow.map((it) => {
              const cfg = CAT_CFG[it.category as keyof typeof CAT_CFG] ?? CAT_CFG['其他物品'];
              return (
                <button key={it.id} onClick={() => setDetail(it)} className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm ${cfg.cls}`}>
                  <ItemIcon item={it} size={26}/>
                  <span className={`font-semibold ${gradeNameClass(it.gradeDesc)}`}>{it.name}</span>
                  <ForgeMark item={it} compact/>
                  {it.locked && <span className="text-blue-400 text-[12px]">🔒</span>}
                  {it.equipSlot && <span className="text-dim/50 font-mono text-[12px]">{SLOT_DEFS.find(s => s.key === it.equipSlot)?.label}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {picking && <SlotPicker npcId={npc.id} slot={picking} bag={bag} onClose={() => setPicking(null)} />}
      {detail && <EquipDetail readOnly={readOnly} npcId={npc.id} item={items.find(it=>it.id===detail.id) ?? detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
