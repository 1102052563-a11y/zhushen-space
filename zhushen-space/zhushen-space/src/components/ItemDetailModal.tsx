import { moveStorage, vaultLocked } from '../systems/personalVault';
import { runStateTransaction } from '../systems/stateTransaction';
import { isLoanItem } from '../systems/mpExchangeGuard';
import { isBoundScythe, SCYTHE_LOCK } from '../systems/molianBinding';
import { canDiscard, discardInventoryItem } from '../systems/inventoryActions';
import { isBrokenDurability } from '../systems/mvu/itemLifecycle';
import './ForgeKit.css';
import { JewelDesk } from './JewelDesk';
import { JewelInfo } from './JewelInfo';
import { jewelActive } from '../systems/jewel';
import { EnchantDesk, EnchantInfo } from './EnchantDesk';
import { enchantActive } from '../systems/enchant';
import { SmithDesk } from './SmithDesk';
import { smithDescription } from '../systems/smithCatalog';
import { smithActive } from '../systems/smith';
import { useState, useRef } from 'react';
import { useItems, ITEM_CATEGORIES, ITEM_GRADES, equipmentGradeNumber, gradeColorClass, gradeNameClass, socketsOf, splitAffixEntries, isResourcePseudoItem, asText, type InventoryItem, type ItemCategory } from '../store/itemStore';
import { isEquippableCategory } from '../systems/equipSlots';   // 可装备分类单一来源（与槽位定义同源）
import { applyItemActiveBuff } from '../systems/statusAttrs';
import { useTerritory } from '../store/territoryStore';
import { useImageGen, effectiveEquipService } from '../store/imageGenStore';
import { generateImage, buildEquipPrompt, shrinkDataUrl } from '../systems/imageGen';
import { manualImageTask, uploadManualImage } from '../systems/manualImages';
import { useComposer } from '../store/composerStore';
import { genEquipTags, isTagService } from '../systems/imageTags';
import { ItemForgeLabel, ItemShowcase } from './itemEffects/ItemShowcase';
import { ItemField as Field, ItemSeal, ItemSurface } from './itemEffects/ItemSurface';
import { ItemStats, DetailGlyph, EffectLine } from './itemEffects/ItemDossier';
import { Ico, ICO_LOCK_CLOSED, ICO_LOCK_OPEN, ICO_EDIT, ICO_TRASH, ICO_SAVE } from './ItemVisuals';

/* 物品图片：上传/替换/移除/AI生成（dataURL 存 InventoryItem.image）*/
function ItemImageBlock({ item, onUpdate }: { item: InventoryItem; onUpdate: (patch: Partial<InventoryItem>) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [gening, setGening] = useState(false);
  const [err, setErr] = useState('');
  const sameImage = () => {
    const selected = useItems.getState().items.find(row => row.id === item.id);
    return !!selected && selected.image === item.image;
  };
  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    uploadManualImage(file, sameImage, image => onUpdate({ image }), setErr, 768);
  }
  async function handleGen() {
    return manualImageTask(setGening, setErr, sameImage, async current => {
      const ig = useImageGen.getState();
      const service = effectiveEquipService(ig);
      // NAI/ComfyUI 等标签模型：把中文装备描述翻成英文 danbooru tags；自然语言模型用中文模板
      let prompt = '';
      if (isTagService(service)) {
        const desc = [item.name, item.category, item.gradeDesc, item.appearance, item.effect].filter(Boolean).join('，');
        prompt = await genEquipTags(desc, current.signal);
        if (!current()) return;
      }
      if (!prompt) prompt = buildEquipPrompt({ name: item.name, category: item.category, gradeDesc: item.gradeDesc, appearance: item.appearance, effect: item.effect });
      const url = await generateImage(service, { prompt, negative: ig.equipNegative, label: `生成装备图 ${item.name}`, signal: current.signal });
      if (!current()) return;
      const image = await shrinkDataUrl(url, 768);
      if (current()) onUpdate({ image });
    });
  }
  return (
    <div>
      <ItemShowcase item={item}/>
      <div className="relic-actions">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
        <button data-item-action="primary" onClick={handleGen} disabled={gening}
          className="px-3 py-1.5 text-[13px] font-mono border border-god/50 text-god rounded hover:bg-god/10 disabled:opacity-40 transition-colors">
          <DetailGlyph name="stars"/>{gening ? '生成中…' : 'AI 生成'}
        </button>
        <button onClick={() => fileRef.current?.click()}
          className="px-3 py-1.5 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors">
          <DetailGlyph name="photo"/>{item.image ? '替换图片' : '上传图片'}
        </button>
        {item.image && (
          <button data-item-action="danger" onClick={() => onUpdate({ image: '' })}
            className="px-3 py-1.5 text-[13px] font-mono border border-edge text-dim rounded hover:border-blood/40 hover:text-blood transition-colors"><DetailGlyph name="remove"/>移除</button>
        )}
        {err && <div className="text-[11px] text-blood font-mono relic-error w-full leading-snug whitespace-pre-line">{err}</div>}
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════
   物品详情浮窗
════════════════════════════════════════════ */
import { depositTerritory } from '../systems/territoryWarehouse';
export { toStashPayload } from '../systems/territoryWarehouse';

export function ItemDetailModal({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const consumeItem = useItems((s) => s.consumeItem);
  const unequipItem = useItems((s) => s.unequipItem);
  const updateItem  = useItems((s) => s.updateItem);
  const territoryUnlocked = useTerritory((s) => s.unlocked);
  const bound = isBoundScythe(item);
  const serial = item.mechanic?.uid || item.mechPart?.uid;
  const linked = item.mechMount || item.mechanic?.mount || item.mechanic?.stationed;
  const current = () => useItems.getState().items.find(it => it.id === item.id);
  // 背包 → 领地仓库：整件存入（携带完整快照，取出无损），再从背包移除
  const depositToTerritory = () => {
    if (current() !== item || item.equipped || isLoanItem(item) || bound) return;
    try { depositTerritory([item]); }
    catch (error) { alert(error instanceof Error ? error.message : '存入失败'); return; }
    onClose();
  };

  const [jw,setJw] = useState(false);
  const [enchantOpen,setEnchantOpen] = useState(false);
  const [smithOpen,setSmithOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    name: item.name, gradeDesc: item.gradeDesc,
    category: item.category, subType: item.subType ?? '',   // 可改物品类别(决定装备槽)+类型细分——治 AI 演化把饰品乱改成武器/特殊物品
    effect: asText(item.effect),
    appearance: item.appearance ?? '',
    // affix/effect 若被 AI 写成对象数组 [{name,desc}] → 拆成干净多行文本，编辑+保存即把脏数据洗成字符串（治"词缀显示成 [object Object]"）
    notes: item.notes ?? '', acquisition: item.acquisition ?? '', affix: splitAffixEntries(item.affix).join('\n'),
    activeEffect: asText(item.activeEffect),
    activeDuration: item.activeDuration ?? '',
  });

  const grade = ITEM_GRADES[equipmentGradeNumber(item)-1];
  // 可装备类别与当前开放的槽位一致，伪物品（能量条等）除外。
  const canEquip   = isEquippableCategory(item.category) && !isResourcePseudoItem(item);
  const canConsume = !bound && (['消耗品','丹药','符箓','灵药'] as string[]).includes(item.category);

  const saveEdit = () => {
    const catChanged = draft.category !== item.category;
    const patch: Partial<InventoryItem> = {
      name: draft.name, gradeDesc: draft.gradeDesc,
      category: draft.category as ItemCategory, subType: draft.subType.trim() || undefined,
      effect: draft.effect, appearance: draft.appearance, notes: draft.notes, acquisition: draft.acquisition, affix: draft.affix,
      activeEffect: draft.activeEffect.trim() || undefined,
      activeDuration: draft.activeDuration.trim() || undefined,
    };
    // 改了类别且此刻装备中 → 一并卸下：否则出现"饰品改成武器仍卡在武器槽 / 改成消耗品却还显示装备中"这类槽位错乱
    //   （用户报"饰品变成武器还在武器栏上面"）。改回正确类别后到装备面板重新穿戴即可。
    if (catChanged && item.equipped) { patch.equipped = false; patch.equipSlot = undefined; }
    updateItem(item.id, patch);
    setEditing(false);
  };

  if (jw && jewelActive()) return <JewelDesk fromWorkshop initialItemId={item.id} back={()=>setJw(false)} close={onClose}/>;
  if (enchantOpen) return <EnchantDesk fromWorkshop initialItemId={item.id} back={()=>setEnchantOpen(false)} close={onClose}/>;
  if (smithOpen && smithActive()) return <SmithDesk fromWorkshop initialItemId={item.id} back={onClose} close={onClose} />;
  return (
    <div data-sheet-veil=""
      className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <ItemSurface item={item} sheet="ItemDetail" className="forge-desk forge-item max-w-xl max-h-[85dvh]">

        {/* ── 顶部标题栏 ── */}
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-edge bg-panel">
          <ItemSeal category={item.category}/>
          <div className="flex-1 min-w-0">
            {editing ? (
              <input
                value={draft.name}
                readOnly={bound || item.forgeName?.locked}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                className="w-full bg-void border border-god/40 rounded px-2 py-0.5 text-sm font-bold text-slate-100 focus:outline-none"
              />
            ) : (
              <div data-sheet-title="" className="truncate">{item.name}</div>
            )}
            <div className="item-meta items-center">
              {editing ? (
                <select
                  value={draft.category}
                  disabled={bound}
                  onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value as ItemCategory }))}
                  title="改物品类别：决定它算武器/防具/饰品…以及能装到哪个槽（治 AI 演化把饰品乱改成武器）"
                  className="text-[12px] font-mono px-1 py-0.5 rounded border border-god/50 bg-void text-slate-200 focus:outline-none focus:border-god/70"
                >
                  {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              ) : (
                <span>{item.category}</span>
              )}
              {item.equipped && (
                <span>装备中</span>
              )}
              <ItemForgeLabel item={item}/>
              {item.locked && (
                <span className="text-[12px] font-mono px-1.5 py-0.5 rounded border border-blue-500/40 text-blue-400">{isLoanItem(item) ? '本局借入 · 离线归还' : '锁定'}</span>
              )}
            </div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg font-mono">✕</button>
        </header>

        {/* ── 滚动内容区 ── */}
        <div className="item-body flex-1 overflow-y-auto p-4 space-y-4">

          {bound && <p className="text-xs text-amber-300 leading-relaxed">{SCYTHE_LOCK} 可正常装备和卸下。</p>}
          {item.seal && <Field label="封印工坊">
            <div>封具 {item.seal.uid} · {item.seal.maker} 制</div>
            <div>有效层 {item.seal.layers} · 裂损 {item.seal.damage} · 印材 {item.seal.charges} / 2</div>
            {item.seal.hold && <div>在押 · {item.seal.hold}，请前往保管簿查看及交接。</div>}
            {item.seal.signed && <div>宗师署名 · {item.seal.signed}</div>}
          </Field>}
          {serial && <Field label="机械工坊">
            <div>工号 {serial}</div>
            {item.mechanic && <div>{item.mechanic.maker} 制 · 余电 {item.mechanic.power} · 机况 {item.mechanic.condition} / 3</div>}
            <div>可在合成工坊的机械工单中整备。</div>
          </Field>}
          {linked && <Field label={item.mechanic?.stationed ? '正在驻站' : '机械挂载'}>{linked} · 先卸挂或交接才可转移。</Field>}
          {/* 物品展示与图片操作*/}
          <ItemImageBlock item={item} onUpdate={(patch) => updateItem(item.id, patch)} />

          {item.forgeName && <div className="text-xs text-dim break-words">{item.forgeName.locked ? "真名已锁定" : "器名履历"} · 初名「{item.forgeName.original}」{item.forgeName.aliases?.filter(n=>n!==item.forgeName!.original).map(n=><span key={n}> · 曾用名「{n}」</span>)}</div>}
          <JewelInfo item={item}/>
          {jewelActive() && (item.jewel || ['武器','防具','饰品','宝石'].includes(item.category)) && <button className="text-xs text-cyan-200" onClick={()=>setJw(true)}>带入宝石工坊</button>}
          {item.enchant && <EnchantInfo item={item}/>}
          {(item.enchant || (enchantActive() && ['武器','防具','饰品'].includes(item.category))) && <button className="text-xs text-teal-200" onClick={()=>setEnchantOpen(true)}>附魔工坊 · 查看与装配 →</button>}
          {item.smith && <section className="rounded-lg border border-amber-600/40 p-3 text-xs leading-relaxed text-amber-100">
            <b>匠印 · {item.smith.maker}　修订 {item.smith.revision}</b>
            <p>{smithDescription(item.smith.effect)}</p>
            {item.smith.care && <p>护理 · {item.smith.care.kind}</p>}
            {item.smith.scar && <p>原伤 · {item.smith.scar.name}，需要 {item.smith.scar.material}</p>}
            <details><summary>制作与改修记录</summary>{item.smith.history.map((line,i)=><p key={i}>{line}</p>)}</details>
          </section>}
          {smithActive() && ['武器','防具','饰品'].includes(item.category) && <button className="text-xs text-amber-300" onClick={()=>setSmithOpen(true)}>验损 · 送锻造师工坊 →</button>}
          <ItemStats item={item} owned={item} editor={editing ?
            <input value={draft.subType} onChange={e=>setDraft(d=>({...d, subType:e.target.value}))} aria-label="类型（细分）"
              placeholder="如 长刀 / 戒指 / 护符" className="w-full bg-void border border-god/40 rounded px-2 py-1 text-sm" />
            : undefined}/>

          {/* 品级（颜色品质）*/}
          {(editing || (item.gradeDesc && item.gradeDesc !== grade)) && (
            <Field label="品级" feature>
              {editing ? (
                <select
                  value={draft.gradeDesc}
                  onChange={(e) => setDraft((d) => ({ ...d, gradeDesc: e.target.value }))}
                  className={`w-full bg-void border border-edge rounded px-2 py-1 text-[13px] font-mono focus:outline-none focus:border-god/50 ${gradeColorClass(draft.gradeDesc)}`}
                >
                  <option value="">（未定级）</option>
                  {ITEM_GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                  {!ITEM_GRADES.includes(draft.gradeDesc as any) && draft.gradeDesc && <option value={draft.gradeDesc}>{draft.gradeDesc}（自定义）</option>}
                </select>
              ) : (
                <div className="item-grade-label">{item.gradeDesc}</div>
              )}
            </Field>
          )}

          {/* 效果 */}
          {(item.effect || editing) && (
            <Field label="效果" feature>
              <div>
                {editing ? (
                  <textarea
                    value={draft.effect}
                    onChange={(e) => setDraft((d) => ({ ...d, effect: e.target.value }))}
                    rows={4}
                    className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-dim/80 focus:outline-none focus:border-god/50 resize-none"
                  />
                ) : (
                  <div className="space-y-1">
                    {splitAffixEntries(item.effect).map((a, i) => <EffectLine key={i} text={a}/>)}
                  </div>
                )}
              </div>
            </Field>
          )}

          {typeof item.effectDetail === 'string' && item.effectDetail && <Field label="补充说明">{item.effectDetail}</Field>}
          {/* 主动效果（需发动/使用才生效·天然不计入常驻六维）*/}
          {(item.activeEffect || editing) && (
            <Field label="主动效果 · 需发动" feature>
              <div className="space-y-2">
                {editing ? (
                  <textarea
                    value={draft.activeEffect}
                    onChange={(e) => setDraft((d) => ({ ...d, activeEffect: e.target.value }))}
                    rows={3}
                    placeholder="要使用 / 发动才临时生效的效果（如：发动后 60 分钟攻击附带 20% 吸血、临时体质+15…）。写在这里的加成不会常驻算进属性，发动时交由正文结算。"
                    className="w-full bg-void border border-amber-400/30 rounded px-2 py-1 text-[13px] text-amber-100/90 focus:outline-none focus:border-amber-400/60 resize-none"
                  />
                ) : (
                  <div className="space-y-1">
                    {splitAffixEntries(item.activeEffect).map((a, i) => <EffectLine key={i} text={a}/>)}
                  </div>
                )}
                {/* 持续时长：变身/限时增益专用——⚡发动时按此精确定时（优先于上面文本里的时长；缺省默认3回合）。兼容"10回合"与"1小时/3天" */}
                {editing ? (
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 text-[12px] text-amber-300/70 font-mono">⏳ 持续时长</span>
                    <input
                      value={draft.activeDuration}
                      onChange={(e) => setDraft((d) => ({ ...d, activeDuration: e.target.value }))}
                      placeholder="如 10回合 / 1小时 / 3天（留空默认3回合）"
                      className="flex-1 min-w-0 bg-void border border-amber-400/30 rounded px-2 py-1 text-[13px] text-amber-100/90 focus:outline-none focus:border-amber-400/60"
                    />
                  </div>
                ) : item.activeDuration ? (
                  <div className="text-[12px] text-amber-300/75 font-mono">⏳ 持续 {item.activeDuration} · 发动后到点自动回落</div>
                ) : null}
              </div>
            </Field>
          )}

          {/* 装备需求 */}
          {item.requirement && (
            <Field label="装备需求">
              <div className="text-[13px] text-sky-200/80 leading-relaxed">{item.requirement}</div>
            </Field>
          )}

          {/* 词缀（可编辑：进入编辑模式后可改/加词缀）*/}
          {(item.affix || editing) && (
            <Field label="词缀" feature>
              {editing ? (
                <textarea
                  value={draft.affix}
                  onChange={(e) => setDraft((d) => ({ ...d, affix: e.target.value }))}
                  rows={2}
                  placeholder="每条词缀写「【名】：说明」，如 【烈焰】：攻击附带 15% 火焰伤害"
                  className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-amber-200/85 focus:outline-none focus:border-god/50 resize-none"
                />
              ) : (
                <div className="space-y-1">
                  {splitAffixEntries(item.affix).map((a, i) => <EffectLine key={i} text={a}/>)}
                </div>
              )}
            </Field>
          )}

          {canEquip && <div className="item-bonus">
            <div className="item-bonus-controls">
              <span><DetailGlyph name="bonus"/>六维加成</span>
              <div role="group" aria-label="六维加成生效方式">
                {[false,true].map(condBonus=><button key={String(condBonus)} type="button"
                  aria-pressed={!!item.condBonus===condBonus}
                  onClick={()=>{if (!!item.condBonus!==condBonus) updateItem(item.id,{condBonus});}}>
                  {condBonus?'需发动':'常驻'}
                </button>)}
              </div>
            </div>
            <p>{item.condBonus?'发动后临时生效，不计入常驻属性。':'计入常驻属性，触发和限时效果除外。'}</p>
          </div>}

          {(['武器', '防具', '饰品'] as string[]).includes(item.category) && socketsOf(item)>0 && (
            <Field label={'镶嵌孔　'+(item.gems ?? []).length+' / '+socketsOf(item)}>
              <div className="item-sockets">
                {Array.from({length:socketsOf(item)}, (_,i)=>{
                  const gem = item.gems?.[i];
                  return gem ? <div className="item-gem" data-high={!!gem.high} key={i}>
                    <DetailGlyph name="gem"/>
                    <div><strong className={gradeNameClass(gem.tier)}>{gem.name}</strong><p>{gem.statText}</p></div>
                  </div> : <span className="item-socket" key={i} title={'空孔 '+(i+1)}><DetailGlyph name="gem"/></span>;
                })}
                {(item.gems?.length ?? 0)<socketsOf(item) && <small>空孔可在强化所镶嵌宝石</small>}
              </div>
            </Field>
          )}

          {/* 获得途径 */}
          {(item.acquisition || editing) && (
            <Field label="获得途径">
              {editing ? (
                <input
                  value={draft.acquisition}
                  onChange={(e) => setDraft((d) => ({ ...d, acquisition: e.target.value }))}
                  className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-dim/80 focus:outline-none focus:border-god/50"
                />
              ) : (
                <div className="text-[13px] text-dim/70 leading-relaxed">{item.acquisition}</div>
              )}
            </Field>
          )}

          {/* 简介 */}
          {item.intro && <Field label="简介">{item.intro}</Field>}

          {/* 外观（生图依据——务必填写，AI 据此生成装备图）；始终显示，空则提示补充 */}
          <Field label="外观（生图依据）">
            {editing ? (
              <textarea
                value={draft.appearance}
                onChange={(e) => setDraft((d) => ({ ...d, appearance: e.target.value }))}
                rows={3}
                placeholder="描述物品的外形/材质/颜色/纹饰等，用于生成配图"
                className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-dim/80 focus:outline-none focus:border-god/50 resize-none"
              />
            ) : item.appearance ? (
              <div className="text-[13px] text-dim/60 leading-relaxed italic border-l-2 border-edge/40 pl-2">
                {item.appearance}
              </div>
            ) : (
              <div className="text-[12px] text-dim/35 italic leading-relaxed border-l-2 border-edge/30 pl-2">
                可在「编辑物品」中补充外观，用于生成配图。
              </div>
            )}
          </Field>

          {/* 备注 */}
          {(item.notes || editing) && (
            <Field label="备注">
              {editing ? (
                <textarea
                  value={draft.notes}
                  onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                  rows={2}
                  className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-dim/60 focus:outline-none focus:border-god/50 resize-none"
                />
              ) : (
                <div className="text-[13px] text-dim/60 leading-relaxed italic">{item.notes}</div>
              )}
            </Field>
          )}
        </div>

        {/* ── 底部操作栏 ── */}
        {item.seal || item.sealHold ? <footer className="forge-item-actions item-tools">请在合成工坊 → 封印工坊处理此物。</footer> : <footer className="forge-item-actions item-tools">
          {/* 使用：把「使用此物品」填入输入框，发送后由 AI 结算效果（如增加属性）；旁边「−1」仅直接减数量不走 AI */}
          {canConsume && item.quantity > 0 && canDiscard(item) && (
            <>
              <button
                onClick={() => {
                  if (current() !== item || !canDiscard(item)) return;
                  const eff = asText(item.effect).trim();
                  useComposer.getState().fill(eff ? `使用【${item.name}】（效果：${eff}）` : `使用【${item.name}】`);
                  onClose();
                }}
                title="把「使用此物品」填入输入框，发送给 AI 结算效果（如增加属性）"
                className="px-3 py-1.5 border border-emerald-700/50 text-emerald-400 hover:bg-emerald-900/20 rounded-lg text-sm font-mono transition-colors"
              >
                使用
              </button>
              <button
                onClick={() => {
                  if (current() !== item || !canDiscard(item)) return;
                  runStateTransaction('背包使用', () => consumeItem(item.id, 1));
                  if (!current()) onClose();
                }}
                title="直接消耗 1 个（仅减少数量，不触发 AI 结算）"
                className="px-2 py-1.5 border border-edge text-dim/70 hover:text-emerald-400 hover:border-emerald-700/50 rounded-lg text-sm font-mono transition-colors"
              >
                −1
              </button>
            </>
          )}
          {/* 旧装备即使不再能穿戴，也应允许卸下。 */}
          {item.equipped ? (
            <button
              data-item-action="unequip" onClick={() => unequipItem(item.id)}
              className="px-3 py-1.5 border border-god/30 text-god/70 hover:border-blood/40 hover:text-blood rounded-lg text-sm font-mono transition-colors"
            >
              <Ico d="M4 12h16M10 6l-6 6 6 6"/>卸下
            </button>
          ) : canEquip ? (
            // 不在背包里直接装备：请到「⚔ 装备」面板先选槽位再穿戴
            <span className="px-3 py-1.5 text-[12px] font-mono text-dim/40 border border-dashed border-edge rounded-lg">{isBrokenDurability(item.durability) ? '已破损 · 修复后可穿戴' : '到「⚔ 装备」面板穿戴'}</span>
          ) : null}

          {/* 发动主动效果：前端即时登记为「限时状态」（六维立刻生效、到点自动撤销），同时填输入框让 AI 叙述 */}
          {item.activeEffect && !editing && !(canEquip && isBrokenDurability(item.durability)) && (
            <button
              onClick={() => {
                applyItemActiveBuff(item);   // 立刻建限时状态 → 六维即时跳、到点由 expireStatuses 自动回落
                useComposer.getState().fill(`发动【${item.name}】的主动效果：${asText(item.activeEffect)}${item.activeDuration ? `\n（持续时长：${item.activeDuration}——请按此时长叙述，勿改成其它回合数）` : ''}\n（已登记为限时状态、六维已即时生效，请在正文叙述发动过程与效果，勿再发 addStatus 重复加成）`);
                onClose();
              }}
              title="发动此装备的主动效果：立即登记为限时状态（六维即时生效、到点自动撤销），并把发动描述填入输入框交 AI 叙述"
              className="px-3 py-1.5 border border-amber-400/50 text-amber-300 hover:bg-amber-400/10 rounded-lg text-sm font-mono transition-colors"
            >⚡ 发动</button>
          )}

          <div className="flex-1"/>

          {!isLoanItem(item) && <>
          {!bound && <>
          {/* 锁定 */}
          <button
            aria-label={item.locked ? '解锁' : '锁定'} aria-pressed={!!item.locked} onClick={() => updateItem(item.id, { locked: !item.locked })}
            className={`p-1.5 rounded-lg transition-colors ${item.locked ? 'text-blue-400 bg-blue-900/20' : 'text-dim/40 hover:text-dim'}`}
            title={item.locked ? '解锁' : '锁定'}
          >
            <Ico d={item.locked ? ICO_LOCK_CLOSED : ICO_LOCK_OPEN} />
          </button>

          {!item.equipped && <>
            <button className="bp-control" onClick={()=>{
              try { moveStorage([item],item.tactical?'carry':'tactical'); onClose(); } catch (e) { alert((e as Error).message); }
            }}>{item.tactical ? '转为随身' : '设为战术'}</button>
            <button className="bp-control" disabled={vaultLocked()} onClick={()=>{
              try { moveStorage([item],'vault'); onClose(); } catch (e) { alert((e as Error).message); }
            }}>{vaultLocked() ? '专属箱封锁' : '存入专属箱'}</button>
          </>}
          {/* 放入/移出「不常用空间」（收纳·仅未装备物品；主背包列表将隐藏已收纳物品）*/}
          {!item.equipped && (!linked || item.archived) && (
            <button
              onClick={() => { updateItem(item.id, { archived: !item.archived, tactical: false }); onClose(); }}
              className={`flex items-center gap-1 px-3 py-1.5 border rounded-lg text-sm font-mono transition-colors ${
                item.archived ? 'border-amber-400/50 text-amber-300 bg-amber-400/10' : 'border-edge text-dim hover:border-amber-400/40 hover:text-amber-400'
              }`}
              title={item.archived ? '从不常用空间移回主背包' : '放入不常用空间：主背包列表将不再显示它，需点顶部「📦 不常用空间」才能看到'}
            >
              📦 {item.archived ? '移出不常用空间' : '放入不常用空间'}
            </button>
          )}

          {/* 存入领地仓库（领地已开辟、未装备未锁定时可用；整摞转入领地仓库并从背包移除）*/}
          {territoryUnlocked && !item.equipped && !linked && (
            <button
              onClick={depositToTerritory}
              className="flex items-center gap-1 px-3 py-1.5 border rounded-lg text-sm font-mono transition-colors border-edge text-dim hover:border-amber-400/40 hover:text-amber-400"
              title="把这件物品整摞存入领地仓库（从背包移出）"
            >
              🏯 存入领地
            </button>
          )}

          </>}
          {/* 编辑/保存 */}
          {!serial && !linked && <button
            data-item-action="primary" onClick={editing ? saveEdit : () => setEditing(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-sm font-mono transition-colors ${
              editing
                ? 'border-god/40 text-god bg-god/10 hover:bg-god/20'
                : 'border-edge text-dim hover:border-god/40 hover:text-god'
            }`}
          >
            <Ico d={editing ? ICO_SAVE : ICO_EDIT} size={15}/>
            {editing ? '保存' : '编辑物品'}
          </button>}

          </>}
          {/* 删除（装备中不可删除，需先卸下）*/}
          {!bound && !linked && canDiscard(item) && (
            <button
              onClick={() => { if (discardInventoryItem(item)) onClose(); }}
              className="p-1.5 rounded-lg text-dim/40 hover:text-blood transition-colors"
              data-item-action="danger" title="丢弃"
            >
              <Ico d={ICO_TRASH} />
            </button>
          )}
        </footer>}
      </ItemSurface>
    </div>
  );
}
