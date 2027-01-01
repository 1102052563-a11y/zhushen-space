import { useState } from 'react';
import { gradeToNum, useItems } from '../store/itemStore';
import { useLocks } from '../store/lockStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { exchangeAtHome, freeMedals, redeemWorldOffer } from '../systems/worldExchange';
import { exchangeReturn, type WorldExchange, type WorldOffer } from '../systems/worldExchangeData';
import { captureBackground } from '../systems/backgroundTasks';
import './WorldExchange.css';

const count = (s:WorldExchange) => s.slots.filter(o => !o.redeemed).length;
const num = (n:number) => n.toLocaleString('zh-CN');
const kind = { local:'世界特产', deed:'行动解锁', realm:'乐园配给', medal:'勋章限定' };

// 战斗数值按物品品级保底。只在货架说明，不把第二组数字写入物品效果或剧情回复药量。
function combatNote(slot:WorldOffer) {
  const grade = gradeToNum(slot.gradeDesc);
  if (slot.id === 'medal') return '须占用饰品槽，属性仍受阶位上限约束。';
  if (slot.effect.includes('爆炸伤害')) return '战斗伤害按攻击力和品级保底，演练另算。';
  if (slot.effect.includes('中毒')) return '战斗中施加 ' + Math.min(15, Math.round(grade * 20 / 3)) + ' 层毒，每回合递减一层。';
  if (slot.effect.includes('护盾')) return '战斗中至少提供生命上限的 ' + (5 + grade * 1.5) + '%，与已有护盾取较高值。';
  if (slot.effect.includes('净化')) return '仅解除可驱散的负面状态，无目标状态时仍会消耗。';
  if (slot.effect.includes('强化力量')) return '战斗中获得 3 层力量，每层按攻击力的 10% 增伤。';
  if (slot.effect.includes('恢复')) return '战斗中按目标' + (slot.effect.includes('EP') ? '能量' : '生命') +
    '上限的 ' + (6 + grade * 2) + '% 保底，回复不超过上限。';
  return '';
}

function Shelf({ shelf }: { shelf:WorldExchange }) {
  const coins = useItems(s => s.currency);
  const items = useItems(s => s.items);
  useLocks(s => s.locks);
  const medals = freeMedals(items).reduce((total, it) => total + it.quantity, 0);
  const home = usePlayer(s => s.profile.homeParadise);
  const world = useMisc(s => s.worldName);
  const active = useWorldRecord(s => s.activeId);
  const inHub = exchangeAtHome(world, active, home);
  const [selection, select] = useState<{ shelf: WorldExchange; slot:WorldOffer; valid: () => boolean }>();
  const [message, report] = useState('');
  const coin = shelf.slots.find(s => s.currency !== '通关勋章')?.currency;
  const limited = shelf.slots.some(s => s.id === 'medal');
  const ready = selection?.shelf === shelf && selection.valid() && inHub ? selection.slot : undefined;

  function redeem(slot:WorldOffer) {
    if (!selection || ready !== slot || !selection.valid()) return;
    select(undefined);
    try {
      const item = redeemWorldOffer(shelf, slot.id);
      report('已兑换「' + item.name + '」×1，已存入背包。');
    } catch (e) {
      report(e instanceof Error ? e.message : '兑换未完成，请检查库存。');
    }
  }

  return <section className="wx-goods" aria-label={shelf.world + '专属兑换'}>
    <div className="wx-wallet">
      <strong>{shelf.home} · {shelf.grade}</strong>
      {coin && coin !== '通关勋章' && <span>{coin} <b>{num(coins[coin])}</b></span>}
      {limited && <span>通关勋章 <b>{num(medals)}</b></span>}
    </div>
    <p className="wx-note">{inHub ? '每件限兑一次，货架随存档保留。' : '当前仅可查看，回到乐园后可兑换。'}</p>
    <p className="wx-note">系统商店按实付币种七折回收，向下取整，最低 1。{limited && '勋章限定品不回收。'}</p>
    {shelf.realmCheck && <aside className="wx-audit" data-match={shelf.realmCheck.matched}>
      <div><strong>{shelf.realmCheck.specialty}</strong>
        <span>{shelf.realmCheck.matched
          ? <>配给优惠 <s>{num(shelf.realmCheck.regularPrice)}</s> → {num(shelf.realmCheck.price)} {shelf.realmCheck.currency}</>
          : '配给原价'}</span></div>
      <p>{shelf.realmCheck.evidence}</p>
    </aside>}
    {shelf.slots.map(s => {
      const balance = s.currency === '通关勋章' ? medals : coins[s.currency];
      const resale = exchangeReturn(s);
      const available = !s.redeemed && inHub && balance >= s.price;
      const label = s.redeemed ? '已兑换' : !inHub ? '回归后可兑' : balance < s.price ? '余额不足' : '兑换';
      return <article key={s.id} data-kind={s.id} className={s.redeemed ? 'wx-sold' : undefined}>
        <div className="wx-copy">
          <div className="wx-class">{kind[s.id]} <span>{s.gradeDesc} · {s.category}</span></div>
          <strong>{s.name}</strong>
          <p>{s.category === '饰品' && '佩戴时'}{s.effect}</p>
          <small>{combatNote(s)}</small>
          {!(s.id === 'realm' && shelf.realmCheck) && <small>{s.reason}</small>}
        </div>
        <div className="wx-pay">
          <b>{num(s.price)} {s.currency}</b>
          {!s.redeemed && resale && <small>回收 {num(resale.price)} {resale.currency}</small>}
          {ready === s && available ? <div className="wx-buttons">
            <button type="button" onClick={() => select(undefined)}>取消</button>
            <button type="button" className="wx-confirm" onClick={() => redeem(s)}>确认兑换</button>
          </div> : <button type="button" disabled={!available} aria-label={label + ' ' + s.name}
            onClick={() => { report(''); select({ shelf, slot:s, valid:captureBackground() }); }}>{label}</button>}
        </div>
        {ready === s && available && <p className="wx-review">
          确认后扣除 {num(s.price)} {s.currency}，剩余 {num(balance - s.price)}。
        </p>}
        {!s.redeemed && inHub && balance < s.price && <p className="wx-review">
          {s.currency === '通关勋章' ? '需一枚未锁定、可用的通关勋章。' : '还差 ' + num(s.price - balance) + ' ' + s.currency}
        </p>}
      </article>;
    })}
    {message && <p className="wx-result" role="status">{message}</p>}
  </section>;
}

export function SettlementExchange({ exchangeId }: { exchangeId:string }) {
  const shelf = useWorldRecord(s => s.exchanges?.find(e => e.id === exchangeId));
  if (!shelf) return null;
  return <details className="ws-fold wx-fold">
    <summary>世界专属兑换 <small>可兑 {count(shelf)} / {shelf.slots.length}</small></summary>
    <Shelf shelf={shelf} key={exchangeId} />
    <p className="wx-back">可在系统商店的「世界兑换」重看本次清单。</p>
  </details>;
}

/** 历史货架与清算楼层共用同一份库存，不能从已过期的聊天快照重建。 */
export function ExchangeArchive({ expanded = false }: { expanded?:boolean }) {
  const exchanges = useWorldRecord(s => s.exchanges);
  const [id, pick] = useState(() => exchanges?.find(s => count(s) > 0)?.id ?? '');
  const shelf = exchanges?.find(e => e.id === id) ?? exchanges?.[0];
  const content = shelf ? <>
    <label className="wx-world">
      <span>通关记录</span>
      <select value={shelf.id} onChange={e => pick(e.target.value)}>
        {exchanges.map(s => <option key={s.id} value={s.id}>
          {s.world} · 第{s.turn}回合 · {s.grade} · 余{count(s)}件
        </option>)}
      </select>
    </label>
    <Shelf shelf={shelf} key={shelf.id} />
  </> : <div className="wx-empty">
    <strong>还没有世界兑换清单</strong>
    <p>完成主线并领取标准通关奖励后，可在这里兑换当地特产与乐园配给。S+ 及以上另有勋章限定品。</p>
    <p>强制回归、转化世界之种和旧版已结算的记录不会生成货架。</p>
  </div>;
  return expanded ? <div className="wx-archive">{content}</div>
    : <details className="wx-archive"><summary>世界专属兑换</summary>{content}</details>;
}
