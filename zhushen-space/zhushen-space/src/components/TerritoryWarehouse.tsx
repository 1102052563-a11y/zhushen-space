import { useState } from 'react';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useTerritory, type TerritoryItem } from '../store/territoryStore';
import { canStoreInTerritory, depositTerritory, withdrawTerritory } from '../systems/territoryWarehouse';
import './TerritoryWarehouse.css';
import { spendable } from '../systems/territoryIndustry';

function fromBag(item: InventoryItem): TerritoryItem {
  return { ...item, desc: item.notes, item };
}

function StockDetails({ row }: { row: TerritoryItem }) {
  const item = row.item;
  const details = [
    ['效果', row.effect || item?.effect], ['说明', item?.effectDetail], ['主动', item?.activeEffect],
    ['词缀', item?.affix], ['评分', item?.score], ['耐久', item?.durability], ['战斗', item?.combatStat],
    ['需求', item?.requirement], ['宝石', item?.gems?.map(g => g.name + ' · ' + g.statText).join('，')],
    ['产地', item?.origin], ['外观', row.appearance || item?.appearance], ['备注', row.desc || item?.intro],
  ].filter(([, value]) => value);
  return <dl className="tw-details">
    {details.length ? details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)
      : <div>暂无额外说明</div>}
    {item?.locked && <div>已锁定，可原样转移，不能删除或用于施工。</div>}
  </dl>;
}

export default function TerritoryWarehouse({design,plan}:{design?:(name:string)=>void; plan?:(name:string)=>void}={}) {
  const storage = useTerritory(s => s.storageItems);
  const inventory = useItems(s => s.items);
  const [deposit, setDeposit] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [open, setOpen] = useState('');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const rows = deposit ? inventory.filter(canStoreInTerritory).map(fromBag) : storage;
  const categories = Array.from(new Set(rows.map(it => it.category || '其他物品')));
  const category = categories.includes(filter) ? filter : '';
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(it => (!category || (it.category || '其他物品') === category) &&
    [it.name, it.gradeDesc, it.effect, it.item?.affix, it.desc].join(' ').toLowerCase().includes(needle));
  const picked = shown.filter(it => selected.includes(it.id));
  const amount = (it: TerritoryItem) => deposit ? it.quantity : Number(amounts[it.id] ?? it.quantity);
  const valid = (it: TerritoryItem) => Number.isSafeInteger(amount(it)) && amount(it) > 0 && amount(it) <= it.quantity;
  const resetSelection = () => { setSelected([]); setOpen(''); setMessage(''); setAmounts({}); };
  const setMode = (next: boolean) => { setDeposit(next); setFilter(''); setQuery(''); resetSelection(); };
  const transfer = (list: TerritoryItem[]) => {
    try {
      if (deposit) depositTerritory(list.map(it => it.item!));
      else withdrawTerritory(list.map(row => ({ row, quantity: amount(row) })));
      const summary = list.length === 1 ? list[0].name + ' ×' + amount(list[0]) : list.length + ' 组物品';
      setSelected(ids => ids.filter(id => !list.some(it => it.id === id)));
      setAmounts(current => {
        const next = { ...current };
        list.forEach(it => { delete next[it.id]; });
        return next;
      });
      setFailed(false);
      setMessage(summary + (deposit ? ' 已存入领地' : ' 已取回背包'));
    } catch (e) {
      setFailed(true);
      setMessage(e instanceof Error ? e.message : '转移失败，请重新选择');
    }
  };
  const discard = (it: TerritoryItem) => {
    if (it.item?.locked || !confirm('永久删除「' + it.name + '」整组 ×' + it.quantity + '？物品不会转到背包。')) return;
    if (useTerritory.getState().storageItems.includes(it)) useTerritory.getState().takeItem(it.id);
    resetSelection();
  };
  const clear = () => {
    const count = storage.filter(it => !it.item?.locked).length;
    if (count && confirm('永久删除仓库中未锁定的 ' + count + ' 组物品？锁定物品会保留。')) {
      useTerritory.getState().clearStorage();
      resetSelection();
    }
  };

  return <section className="tw-vault" aria-label="领地仓库">
    <div className="tw-modes">
      <button aria-pressed={!deposit} onClick={() => setMode(false)}>仓库 · {storage.length}</button>
      <button aria-pressed={deposit} onClick={() => setMode(true)}>从背包存入</button>
    </div>
    <p className="tw-help">{deposit
      ? '可存入未装备的自有物品。每组整组存入，锁定状态随物品保留。'
      : '点名称查看详情。可修改数量后取出，也可勾选多组一起转回背包。'}</p>
    {rows.length > 0 && <>
      <div className="tw-filters">
        <input type="search" aria-label="搜索物品" placeholder="名称、品级、效果或词缀" value={query}
          onChange={e => { setQuery(e.target.value); resetSelection(); }} />
        <select value={category} aria-label="物品分类" onChange={e => { setFilter(e.target.value); resetSelection(); }}>
          <option value="">全部分类</option>
          {categories.map(c => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="tw-tools">
        <button disabled={!shown.length} onClick={() => setSelected(picked.length === shown.length ? [] : shown.map(it => it.id))}>
          {shown.length && picked.length === shown.length ? '取消全选' : '全选当前'} · {shown.length}
        </button>
        <button className="tw-prime" disabled={!picked.length || !picked.every(valid)} onClick={() => transfer(picked)}>
          {deposit ? '批量存入' : '批量取出'} · {picked.length}
        </button>
      </div>
    </>}
    {message && <p role="status" className={failed ? 'tw-error' : 'tw-receipt'}>{message}</p>}
    {!shown.length && <div className="tw-empty">
      {rows.length ? '没有匹配的物品' : deposit ? '背包里暂无可存入的物品' : '仓库空着，先从背包存入一些物资吧。'}
      {rows.length > 0 && <button onClick={() => setMode(deposit)}>重置筛选</button>}
    </div>}
    {shown.map(it => {
      const expanded = open === it.id;
      const chosen = selected.includes(it.id);
      return <article className="tw-row" key={it.id} data-selected={chosen}>
        <div className="tw-title">
          <label className="tw-select">
            <input type="checkbox" aria-label={'选择' + it.name} checked={chosen}
              onChange={() => setSelected(ids => chosen ? ids.filter(id => id !== it.id) : [...ids, it.id])} />
          </label>
          <button className="tw-detail-button" onClick={() => setOpen(expanded ? '' : it.id)} aria-expanded={expanded}>
            <strong>{it.name}{it.item?.enhanceLevel ? ' +' + it.item.enhanceLevel : ''}</strong>
            <small>{[it.gradeDesc, it.category || '其他物品', it.item?.locked && '已锁定', expanded ? '收起 ▴' : '详情 ▾'].filter(Boolean).join(' · ')}</small>
          </button>
          <span className="tw-stock">×{it.quantity}</span>
        </div>
        <div className="tw-actions">
          {!deposit && it.quantity > 1 && <label className="tw-quantity">数量
            <input type="text" inputMode="numeric" aria-label={it.name + '取出数量'} aria-invalid={!valid(it)}
              value={amounts[it.id] ?? String(it.quantity)} onFocus={e => e.target.select()}
              onChange={e => { const val = e.target.value; if (/^\d*$/.test(val)) setAmounts(a => ({ ...a, [it.id]: val })); }} />
          </label>}
          <button className="tw-prime" disabled={!valid(it)} onClick={() => transfer([it])}>{deposit ? '存入' : '取出'}</button>
        </div>
        {!valid(it) && <p className="tw-error">可取 1 至 {it.quantity} 件</p>}
        {expanded && <div className="tw-expanded">
          <StockDetails row={it} />
          {!deposit && !it.item?.locked && <div className="ld-actions">
            {design && spendable(it) && <button className="land-btn" onClick={()=>design(it.name)}>用作建材</button>}
            {plan && <button className="land-btn" onClick={()=>plan(it.name)}>以此规划建筑</button>}
          </div>}
          {!deposit && !it.item?.locked && <button className="tw-danger" onClick={() => discard(it)}>删除整组</button>}
        </div>}
      </article>;
    })}
    {!deposit && !query && !category && storage.some(it => !it.item?.locked) &&
      <details className="tw-manage"><summary>仓库管理</summary>
        <button className="tw-danger" onClick={clear}>清空未锁定物品</button>
      </details>}
  </section>;
}
