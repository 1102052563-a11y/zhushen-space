import { useState, type ReactNode } from 'react';
import { runStateTransaction } from '../systems/stateTransaction';
import { isLoanItem } from '../systems/mpExchangeGuard';
import { isBoundScythe, SCYTHE_LOCK } from '../systems/molianBinding';
import { isBrokenDurability } from '../systems/mvu/itemLifecycle';
import { isEquippableCategory, pickEquipSlot, SLOT_DEFS, slotAcceptsCategory } from '../systems/equipSlots';
import { evolutionInterval } from '../systems/evolutionSchedule';
import { activeApiRoute, useSettings } from '../store/settingsStore';
import { useItems, generateId, ITEM_CATEGORIES, type InventoryItem, type ItemCategory, type CurrencyWallet } from '../store/itemStore';
import { CAT_CFG } from './ItemVisuals';
import { ItemIcon } from './itemEffects/ItemIcon';
import ApiRoutePicker from './ApiRoutePicker';
import GameGlyph from './GameGlyph';
import ItemEvolutionPreset from './ItemEvolutionPreset';
import './ItemManager.css';

const currencyTypes = ['乐园币', '灵魂钱币', '技能点', '黄金技能点'] as const;

function CurrencyPanel() {
  const wallet = useItems(s => s.currency);
  const adjust = useItems(s => s.adjustCurrency);
  const [edit, setEdit] = useState<keyof CurrencyWallet>();
  const apply = (type: keyof CurrencyWallet, delta: number) => adjust(type, delta, '手动调整（物品管理器）');

  return <section className="ie-panel">
    <header className="ie-heading">
      <h3><GameGlyph name="turn" />货币钱包</h3>
      <small>点按金额可直接修改</small>
    </header>
    <div className="ie-wallet">
      {currencyTypes.map(type => <div key={type}>
        <span>{type}</span>
        <div>
          <button aria-label={'减少' + type} disabled={!wallet[type]} onClick={() => apply(type, -1)}>−</button>
          {edit === type ? <input autoFocus aria-label={type + '数量'} type="number" min={0}
            defaultValue={wallet[type]} onFocus={e => e.currentTarget.select()}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = ''; }
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
            }} onBlur={e => {
              const value = e.target.valueAsNumber;
              if (Number.isSafeInteger(value) && value >= 0 && value !== wallet[type]) apply(type, value - wallet[type]);
              setEdit(undefined);
            }} /> :
            <button aria-label={'编辑' + type} onClick={() => setEdit(type)}>{wallet[type].toLocaleString()}</button>}
          <button aria-label={'增加' + type} onClick={() => apply(type, 1)}>+</button>
        </div>
      </div>)}
    </div>
  </section>;
}

function ItemCard({ item, onEdit, onDelete }: { item: InventoryItem; onEdit(): void; onDelete(): void }) {
  const serial = item.mechanic?.uid || item.mechPart?.uid;
  const tied = item.mechMount || item.mechanic?.mount || item.mechanic?.stationed;
  const [deleting, setDeleting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const broken = isBrokenDurability(item.durability);
  return <article className="ie-card" data-equipped={item.equipped}>
    <div className="ie-meta">
      <ItemIcon item={item} size={32} fallback={<i className={CAT_CFG[item.category]?.dot ?? 'bg-dim'} />}/>
      <span>{item.category}</span>{item.equipped && <em>已装备</em>}<code>{item.id}</code>
    </div>
    <h4>{item.name}<span>× {item.quantity}</span></h4>
    {serial && <small>机械工号 {serial.slice(-8)} · 到机械工坊操作</small>}
    {tied && <small>{item.mechanic?.stationed ? '驻站中 · '+tied : '已挂载 · '+tied.slice(-8)}</small>}
    {item.gradeDesc && <small>{item.gradeDesc}</small>}
    {item.effect && <button className="ie-effect" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{item.effect}</button>}
    {!!item.tags?.length && <div className="ie-tags">{item.tags.map(t => <span key={t}>{t}</span>)}</div>}
    <div className="ie-actions">
      {item.seal || item.sealHold ? <small>封印工坊 · {item.seal?.hold?'保管中':'专用封具'}　{item.seal?.uid}</small> : deleting && !isBoundScythe(item) ? <>
        <span>删除此物品？</span>
        <button className="ie-btn" onClick={() => setDeleting(false)}>取消</button>
        <button className="ie-btn ie-remove" onClick={onDelete}>确认删除</button>
      </> : <>
        {item.quantity > 0 && !serial && !tied && !isLoanItem(item) && !isBoundScythe(item) && <button className="ie-btn"
          onClick={() => runStateTransaction('背包使用', () => useItems.getState().consumeItem(item.id, 1))}>使用 ×1</button>}
        {item.equipped ? <button className="ie-btn ie-accent" onClick={() => useItems.getState().unequipItem(item.id)}>卸下</button> :
          isEquippableCategory(item.category) && <button className="ie-btn ie-accent" disabled={broken}
            onClick={() => useItems.getState().equipItem(item.id, pickEquipSlot(item, useItems.getState().items))}>
            {broken ? '待修复' : '装备'}
          </button>}
        {isLoanItem(item) ? <span>本局借入</span> : isBoundScythe(item) ? <span>{SCYTHE_LOCK}</span> : tied ? <span>先卸挂或撤回</span> : <>
        {!serial&&<button className="ie-btn ie-push" onClick={onEdit}>编辑</button>}
        <button className="ie-btn ie-delete" title="删除" aria-label={'删除' + item.name} onClick={() => setDeleting(true)}><GameGlyph name="trash" /></button>
        </>}
      </>}
    </div>
  </article>;
}

function Inventory() {
  const items = useItems(s => s.items);
  const [editing, setEditing] = useState<string>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ItemCategory | ''>('');
  const counts = new Map<ItemCategory, number>();
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  const category = filter && counts.has(filter) ? filter : '';
  const query = search.trim().toLowerCase();
  const filtered = items.filter(item => (!category || item.category === category) && (!query ||
    [item.name, item.gradeDesc, item.effect, item.id, ...(item.tags ?? [])].some(field => field?.toLowerCase().includes(query))));
  const selected = items.find(item => item.id === editing);
  function save(form: Omit<InventoryItem, 'id' | 'addedAt'>) {
    const state = useItems.getState();
    if (selected) state.updateItem(selected.id, form);
    else if (form.equipSlot) {
      const id = generateId(state.items);
      state.addItem({ ...form, id });
      state.equipItem(id, form.equipSlot);
    } else state.addItem(form);
    if (selected && form.equipSlot) state.equipItem(selected.id, form.equipSlot);
    setEditing(undefined);
  }

  return <>
    <CurrencyPanel />
    <section className="ie-panel ie-list">
      <header className="ie-heading">
        <h3><GameGlyph name="bag" />背包物品</h3>
        <small>{items.length} 条 · 已装备 {items.filter(it => it.equipped).length} 件 · 共 {items.reduce((sum, it) => sum + it.quantity, 0)} 件</small>
      </header>
      <div className="ie-tools">
        <label className="ie-search"><GameGlyph name="search" />
          <input value={search} onChange={e => setSearch(e.target.value)} aria-label="搜索物品" type="search" placeholder="名称、品阶、效果或标签" />
        </label>
        <select aria-label="物品分类" value={category} onChange={e => setFilter(e.target.value as ItemCategory | '')}>
          <option value="">全部分类 ({items.length})</option>
          {ITEM_CATEGORIES.filter(c => counts.has(c)).map(c => <option key={c} value={c}>{c} ({counts.get(c)})</option>)}
        </select>
        <button className="ie-btn ie-accent" onClick={() => setEditing('new')}>＋ 新建物品</button>
      </div>
      {editing !== undefined && <ItemForm key={editing} initial={selected ?? null} onSave={save} onCancel={() => setEditing(undefined)} />}
      {filtered.length > 0 ? <div className="ie-cards">{filtered.map(item =>
        <ItemCard key={item.id} item={item} onEdit={() => setEditing(item.id)}
          onDelete={() => { useItems.getState().removeItem(item.id); if (editing === item.id) setEditing(undefined); }} />
      )}</div> : <div className="ie-empty">
        <GameGlyph name="bag" size={32} />
        {items.length ? <><h4>没有匹配的物品</h4>
          <button className="ie-btn" onClick={() => { setSearch(''); setFilter(''); }}>清除筛选</button></> :
          <><h4>背包空空如也</h4><small>可以手动新建，也可以在剧情中获得物品。</small></>}
      </div>}
    </section>
  </>;
}

/* ── 物品表单 ── */
const DEFAULT_ITEM: Omit<InventoryItem, 'id' | 'addedAt'> = {
  name: '', category: '其他物品', gradeDesc: '', effect: '', quantity: 1,
  equipped: false, tags: [], appearance: '', notes: '',
};

function ItemForm({ initial, onSave, onCancel }: {
  initial: InventoryItem | null;
  onSave: (item: Omit<InventoryItem, 'id' | 'addedAt'>) => void;
  onCancel: () => void;
}) {
  const isEdit = initial !== null;
  const bag = useItems(s => s.items);
  const [form, setForm] = useState<Omit<InventoryItem, 'id' | 'addedAt'>>(
    isEdit ? { ...initial!, tags: initial!.tags ?? [] } : { ...DEFAULT_ITEM }
  );
  const [tagInput, setTagInput] = useState('');

  function addTag() {
    const t = tagInput.trim();
    if (t && !form.tags.includes(t)) setForm({ ...form, tags: [...form.tags, t] });
    setTagInput('');
  }

  function handleSave() {
    if (!form.name.trim()) return;
    const equipSlot = form.equipped && form.equipSlot && slotAcceptsCategory(form.equipSlot,form.category) ? form.equipSlot : undefined;
    onSave({ ...form, name: form.name.trim(), equipped: !!equipSlot, equipSlot });
  }

  return (
    <div className="ie-form space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-god/80 font-mono">{isEdit ? `编辑 · ${initial!.name}` : '新建物品'}</span>
        <button aria-label="关闭物品编辑" onClick={onCancel} className="text-dim/50 hover:text-blood text-sm font-mono">✕</button>
      </div>

      <div className="ie-fields">
        <div className="col-span-2 space-y-1">
          <label className="text-[12px] font-mono text-dim">名称</label>
          <input aria-label="物品名称" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="物品名称" className="w-full bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 outline-none focus:border-god" />
        </div>
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">数量</label>
          <input aria-label="物品数量" type="number" min={0} value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: Math.max(0, parseInt(e.target.value) || 0) })}
            className="w-full bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 font-mono outline-none focus:border-god" />
        </div>
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">分类</label>
          <select aria-label="选择物品分类" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as ItemCategory, equipped: false, equipSlot: undefined })}
            className="w-full bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 outline-none focus:border-god">
            {ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="col-span-2 space-y-1">
          <label className="text-[12px] font-mono text-dim">品阶描述</label>
          <input aria-label="品阶描述" value={form.gradeDesc} onChange={(e) => setForm({ ...form, gradeDesc: e.target.value })}
            placeholder="如 紫色 · 精良" className="w-full bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 outline-none focus:border-god" />
        </div>
        <div className="col-span-3 space-y-1">
          <label className="text-[12px] font-mono text-dim">效果 / 描述</label>
          <textarea aria-label="物品效果" value={form.effect} onChange={(e) => setForm({ ...form, effect: e.target.value })}
            rows={2} placeholder="物品效果或描述…"
            className="w-full bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 outline-none focus:border-god resize-none" />
        </div>
        {/* Tags */}
        <div className="col-span-3 space-y-1">
          <label className="text-[12px] font-mono text-dim">用途标签</label>
          <div className="flex flex-wrap gap-1 mb-1.5">
            {form.tags.map((t) => (
              <span key={t} className="flex items-center gap-1 text-[12px] font-mono px-1.5 py-0.5 bg-god/10 text-god/80 border border-god/20 rounded">
                {t}
                <button onClick={() => setForm({ ...form, tags: form.tags.filter((x) => x !== t) })} className="opacity-60 hover:opacity-100">×</button>
              </span>
            ))}
          </div>
          <div className="flex gap-1">
            <input aria-label="用途标签" value={tagInput} onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
              placeholder="如 锻造素材、任务物品"
              className="flex-1 bg-panel border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-200 outline-none focus:border-god" />
            <button aria-label="添加标签" onClick={addTag} className="px-2 border border-edge text-dim hover:text-god rounded font-mono text-sm">+</button>
          </div>
        </div>
        {isEquippableCategory(form.category) && <label className="col-span-3 space-y-1">
          <span className="text-[12px] text-dim">保存位置</span>
          <select className="w-full bg-panel border border-edge rounded-lg px-3 py-2 text-sm" value={form.equipped ? form.equipSlot ?? '' : ''}
            onChange={e=>setForm({...form, equipped: !!e.target.value, equipSlot: e.target.value || undefined})}>
            <option value="">储存空间</option>
            {SLOT_DEFS.filter(s=>slotAcceptsCategory(s.key,form.category)).map(s=>{
              const old = bag.find(it=>it.id!==initial?.id && it.equipped && it.equipSlot===s.key);
              return <option key={s.key} value={s.key}>{s.label}{old ? ' · 替换'+old.name : ''}</option>;
            })}
          </select>
        </label>}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onCancel} className="px-4 py-1.5 text-sm border border-edge text-dim rounded-lg hover:border-blood/40 hover:text-blood transition-colors font-mono">取消</button>
        <button onClick={handleSave} disabled={!form.name.trim()}
          className="px-5 py-1.5 text-sm border border-god/50 text-god rounded-lg hover:bg-god/10 transition-colors font-mono disabled:opacity-40">
          {isEdit ? '保存' : '创建'}
        </button>
      </div>
    </div>
  );
}

function useItemRoute() {
  const apiLibrary = useSettings(s => s.apiLibrary);
  const apiRoutes = useSettings(s => s.apiRoutes);
  const shared = useSettings(s => s.textUseSharedApi ? s.api : s.textApi);
  const share = useItems(s => s.itemUseSharedApi);
  const own = useItems(s => s.itemApi);
  const route = activeApiRoute({ apiLibrary, apiRoutes }, 'item');
  const fallback = share ? activeApiRoute({ apiLibrary, apiRoutes }, 'text')[0] ?? shared : own;
  const primary = route[0];
  if (primary) return {
    name: primary.name, model: primary.modelId, ready: true,
    source: route.length > 1 ? '另有 ' + (route.length - 1) + ' 个备用接口' : '物品专用路由',
  };
  if (fallback?.apiKey && fallback.baseUrl)
    return { name: share ? '共用正文接口' : '物品独立接口', model: fallback.modelId, ready: true, source: '未指定可用路由' };
  return { name: '尚未配置', model: '', ready: false, source: '选择接口后即可调用' };
}

function Frequency() {
  const frequency = useItems(s => s.settings.frequency) || 1;
  const set = useItems(s => s.setSettings);
  const schedule = useSettings(s => s.phaseSched?.item);
  const [interval, setIntervalValue] = useState(frequency > 1 ? frequency : 3);
  const [draft, setDraft] = useState<string>();
  const effective = evolutionInterval(schedule, frequency);
  function update(value: number) {
    const n = Math.max(2, Math.min(99, Math.floor(value) || 2));
    setDraft(undefined);
    setIntervalValue(n);
    set({ frequency: n });
  }
  return <section className="ie-panel ie-frequency">
    <h3><GameGlyph name="loop" />更新频率</h3>
    <div className="ie-options" role="group" aria-label="物品更新频率">
      <button aria-pressed={frequency === 1} onClick={() => set({ frequency: 1 })}>每回合</button>
      <div data-active={frequency > 1}>
        <button aria-pressed={frequency > 1} aria-label="自定义间隔" onClick={() => update(interval)}>自定义</button>
        <input aria-label="物品间隔回合数" type="number" inputMode="numeric" min={2} max={99}
          value={draft ?? (frequency > 1 ? frequency : interval)} onFocus={e => e.target.select()}
          onChange={e => {
            if (e.target.validity.valid && e.target.value) update(e.target.valueAsNumber);
            else setDraft(e.target.value);
          }}
          onBlur={() => draft ? update(Number(draft)) : setDraft(undefined)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <span>回合</span>
      </div>
    </div>
    <small>{effective > frequency ? '按全局间隔' : '调度间隔'} <b>{effective} 回合</b> · 读取最近 {schedule?.read || 1} 回合</small>
  </section>;
}

type ItemTab = 'settings' | 'inventory' | 'api';

function RouteSummary({ children }: { children?: ReactNode }) {
  const route = useItemRoute();
  return <section className="ie-panel ie-api">
    <div className="ie-heading"><h3><GameGlyph name="compass" />演化接口</h3>{children}</div>
    <strong><i data-ready={route.ready} />{route.name}</strong>
    <small>{route.model && route.model + ' · '}{route.source}</small>
    {!children && <div className="ie-picker">
      <ApiRoutePicker routeKey="item" />
    </div>}
  </section>;
}

export default function ItemManager() {
  const enabled = useItems(s => s.settings.enabled);
  const setSettings = useItems(s => s.setSettings);
  const count = useItems(s => s.items.length);
  const [tab, setTab] = useState<ItemTab>('settings');
  const tabs = [
    ['settings', 'tools', '演化设置'], ['inventory', 'bag', '背包'], ['api', 'compass', 'API 设置'],
  ] as const;
  return <div className="ie-manager">
    <header className="ie-banner">
      <svg aria-hidden="true" viewBox="0 0 72 72" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <circle cx="36" cy="36" r="32" opacity=".38" strokeDasharray="2 4" />
        <path d="m36 5 28 15v32L36 67 8 52V20Z" opacity=".4" />
        <path d="m36 14 20 11v22L36 58 16 47V25ZM16 25l20 11 20-11M36 36v22M26 20l20 11v10l-5 3V34L21 23" />
        <path stroke="none" fill="currentColor" d="m36 0 2 4 4 2-4 2-2 4-2-4-4-2 4-2ZM5 32l4 4-4 4-4-4Zm62 0 4 4-4 4-4-4Z" />
      </svg>
      <div>
        <h2>物品演化</h2>
        <p>常规变量模式下，按正文更新背包、装备与货币。</p>
      </div>
      <button type="button" className="ie-switch" role="switch" aria-label="物品更新" aria-checked={enabled}
        onClick={() => setSettings({ enabled: !enabled })}><span>{enabled ? '已启用' : '已停用'}</span><i /></button>
    </header>
    <div role="group" aria-label="物品管理栏目" className="ie-tabs">
      {tabs.map(([id, icon, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
        <GameGlyph name={icon} />{label}{id === 'inventory' && <small>{count}</small>}
      </button>)}
    </div>
    {tab === 'settings' && <>
      <div className="ie-overview">
        <Frequency />
        <RouteSummary><button className="ie-link" onClick={() => setTab('api')}>配置接口 ›</button></RouteSummary>
      </div>
      <ItemEvolutionPreset />
    </>}
    {tab === 'inventory' && <Inventory />}
    {tab === 'api' && <RouteSummary />}
  </div>;
}
