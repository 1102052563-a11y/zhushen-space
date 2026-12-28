import { useMemo, useState } from 'react';
import { useItems } from '../store/itemStore';
import { cancelExchange, exchangePlayer, quoteItem, submitExchange, useExchange } from '../systems/mpExchange';
import type { RoomState } from '../systems/mpSession';
import { ForgeMark } from './resonance/ForgeMark';

export function MpExchange({ st }: { st: RoomState }) {
  const { trade, note } = useExchange();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [selection, setSelection] = useState('');
  const inventory = useItems(s => s.items);
  const choices = useMemo(() => inventory.map(quoteItem).filter(i => !!i), [inventory]);
  const player = exchangePlayer(st);
  if (!st.room || !player || st.status !== 'connected') return null;
  const room = st.room;
  const peers = [
    { playerId: room.hostId, name: room.hostName, offlineUntil: room.hostOfflineUntil },
    ...st.seats,
  ].filter(s => s.playerId && s.playerId !== player && !s.offlineUntil);
  const to = peers.find(p => p.playerId === target) ?? (!target ? peers[0] : undefined);
  const selected = choices.find(i => i.id === selection) ?? (!selection ? choices[0] : undefined);
  const mine = trade?.parties.find(p => p.playerId === player);
  const counter = trade?.phase === 'offered' && trade.parties[1] === mine;
  const busy = st.turn?.phase === 'generating' || st.combatSnapshot?.battle?.active;
  const active = trade?.phase === 'active';
  const picking = !trade || counter;

  return <section className="mp-adventure mp-exchange" aria-label="装备互借">
    <div className="mp-head">
      <div className="mp-actions">
        <strong>装备互借</strong>
        <span className="mp-note">{active ? '互借中 · 仅本局有效' : trade?.phase === 'applying' ? '正在核对双方背包' :
          trade?.phase === 'review' ? '请核对双方报价' : counter ? '收到邀请' : trade ? '等待队友报价' : '本局穿戴 · 离线归还'}</span>
      </div>
      {!trade && <button className="mp-light" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起互借' : '发起互借'}</button>}
    </div>
    {!!note && <div className="mp-notice" role="status">{note}</div>}
    {(trade || open) && <div className="mp-decision">
      <div className="mp-note">整组互借未穿戴、未锁定且未镶嵌的武器、防具或饰品。借入装备只供本局穿戴，无法转赠。任一方归还或离线，双方取回原件。存房前请先归还。</div>
      {trade && <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,180px),1fr))' }}>
        {trade.parties.map(p => <div key={p.playerId} className="rounded-lg p-3 min-w-0" style={{ background: 'rgb(var(--c-god) / .06)' }}>
          <div className="mp-actions justify-between">
            <b>{p.name}{p === mine ? '（我）' : ''}</b>
            <span className={p.confirmed ? 'mp-tick' : 'mp-note'}>{p.confirmed ? '已确认' : p.item ? '待确认' : '待报价'}</span>
          </div>
          {p.item && <>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span>{p.item.name} × {p.item.quantity}</span>
              <ForgeMark item={p.item} compact/>
            </div>
            <div className="mp-note">{[p.item.gradeDesc, p.item.category, p.item.combatStat, p.item.durability].filter(Boolean).join(' · ')}</div>
            <div className="mp-note max-h-32 overflow-y-auto">{[p.item.effect, p.item.affix, p.item.activeEffect, p.item.requirement].filter(Boolean).join(' · ')}</div>
          </>}
        </div>)}
      </div>}
      {picking && <>
        {!trade && <label className="mp-note">互借队友
          <select aria-label="互借队友" value={to?.playerId || ''} onChange={e => setTarget(e.target.value)}>
            {!to && <option value="">{peers.length ? '请重新选择队友' : '暂无在线队友'}</option>}
            {peers.map(p => <option key={p.playerId} value={p.playerId}>{p.name}</option>)}
          </select>
        </label>}
        <label className="mp-note">我的报价
          <select aria-label="借出装备" value={selected?.id || ''} onChange={e => setSelection(e.target.value)}>
            {!selected && <option value="">{choices.length ? '请重新选择装备' : '暂无可借装备'}</option>}
            {choices.map(i => <option key={i.id} value={i.id}>{i.name} × {i.quantity} · {i.gradeDesc} {i.category}</option>)}
          </select>
        </label>
        {busy && <p className="mp-warning">请在战斗和推演结束后再互借。</p>}
      </>}
      <div className="mp-actions">
        {picking && <button className="mp-light" disabled={!selected || (!trade && !to) || busy}
          onClick={() => submitExchange(selected, to?.playerId)}>{counter ? '提交报价' : '发送邀请'}</button>}
        {trade?.phase === 'review' && <button className="mp-light" disabled={mine?.confirmed}
          onClick={() => submitExchange()}>{mine?.confirmed ? '等待对方确认' : '确认互借'}</button>}
        {trade && <button className="mp-leave" onClick={cancelExchange}>{active ? '归还装备' : counter ? '拒绝互借' : '取消互借'}</button>}
        {trade && !active && <span className="mp-note">报价 2 分钟内有效，超时自动取消</span>}
      </div>
    </div>}
  </section>;
}
