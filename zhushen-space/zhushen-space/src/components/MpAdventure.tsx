import { useState } from 'react';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { isReadyCard } from '../systems/mpCardStatus';
import { checkSkills, previewMpCheck, type MpCheck } from '../systems/mpCheck';
import { mpClient } from '../systems/mpClient';
import { cluePrefix, publicClues } from '../systems/mpClues';
import type { RoomState } from '../systems/mpSession';
import { buildPlayerSnapshot } from '../systems/mpSnapshot';

const edgeName = { norm: '普通', adv: '优势', dis: '劣势' };
const bonus = (n: number) => n < 0 ? '− ' + Math.abs(n) : '+ ' + n;
type Controls = { st: RoomState; disabled: boolean };

function CheckForm({ st, disabled, close }: Controls & { close(): void }) {
  const [lead, setLead] = useState('HOST');
  const [action, setAction] = useState('');
  const [skill, setSkill] = useState('调查');
  const [dc, setDc] = useState('15');
  const candidates = [{ id: 'HOST', name: st.room!.hostName, card: buildPlayerSnapshot(), offline: false },
    ...st.seats.map(s => ({ id: s.seatId, name: s.name, offline: !!s.offlineUntil,
      card: st.cards.find(c => c.seatId === s.seatId)?.snapshot }))];
  const actor = candidates.find(c => c.id === lead && !c.offline);
  const preview = actor && isReadyCard(actor.card) && previewMpCheck(actor.card, skill, Number(dc));
  return <form className="mp-decision" onSubmit={e => {
    e.preventDefault();
    if (!preview || !actor || disabled || !action.trim()) return;
    const { modifier, edge, helpEdge } = preview;
    useMp.getState()._set({ error: null });
    if (mpClient.send({ type: 'open_check', turnId: st.turn?.turnId ?? 0, check: {
      id: crypto.randomUUID(), action: action.trim(), skill, dc: Number(dc),
      lead, leadName: actor.card.name, modifier, edge, helpEdge,
    } })) close();
  }}>
    <div className="mp-check-fields">
      <label>检定目标 · 全队可见
        <input aria-label="检定目标" value={action} placeholder="例如，辨认桥下的符文" maxLength={100} required onChange={e => setAction(e.target.value)} />
      </label>
      <label>主判角色<select aria-label="主判角色" value={lead} onChange={e => setLead(e.target.value)}>
        {candidates.map(c => <option key={c.id} value={c.id} disabled={c.offline || !isReadyCard(c.card)}>
          {c.card?.name || c.name}{c.offline ? ' · 离线' : !isReadyCard(c.card) ? ' · 待同步' : c.id === 'HOST' ? ' · 房主' : ''}
        </option>)}
      </select></label>
      <label>技能或属性<select aria-label="技能或属性" value={skill} onChange={e => setSkill(e.target.value)}>
        {checkSkills.map(s => <option key={s}>{s}</option>)}
      </select></label>
      <label>难度 DC<input aria-label="难度 DC" type="number" min="5" max="30" value={dc} required onChange={e => setDc(e.target.value)} /></label>
    </div>
    <div className="mp-note">{preview ? <>
      {preview.breakdown || '无额外加值'} · 成功率 {preview.chance}% · <b className="mp-tick">协助后 {preview.helpChance}%</b>
    </> : '请选在线且卡片完整的主判角色，难度填 5 到 30 的整数。'}</div>
    <div className="mp-actions">
      <button className="mp-light" disabled={!preview || disabled || !action.trim()}>邀请队友</button>
      <button type="button" onClick={close}>收起</button>
      <span className="mp-note">每轮一次。有人协助就有优势，多人协助不叠加。</span>
    </div>
  </form>;
}

function Result({ check }: { check: MpCheck }) {
  const r = check.result!;
  const outcome = r.chosen === 20 ? '自然 20 · 大成功' : r.chosen === 1 ? '自然 1 · 大失败' : r.success ? '成功' : '失败';
  return <div className="mp-check-result">
    <b className={r.success ? 'mp-tick' : 'mp-warning'}>{outcome}</b>
    <span>{edgeName[r.edge]} D20 [{r.dice.join('、')}] 取 {r.chosen} {bonus(check.modifier)} = <strong>{r.total}</strong> / DC {check.dc}</span>
    <span className="mp-note">{r.helpers.length ? r.helpers.join('、') + ' 协助' : '独自检定'}</span>
  </div>;
}

function Invite({ st, disabled, check }: Controls & { check: MpCheck }) {
  const host = st.role === 'host';
  const me = host ? 'HOST' : st.mySeatId;
  const isLead = me === check.lead;
  const votes = check.choices;
  const members = [{ seatId: 'HOST', name: st.room!.hostName, offlineUntil: st.room!.hostOfflineUntil }, ...st.seats];
  const present = members.filter(m => !m.offlineUntil);
  const offline = !present.some(m => m.seatId === check.lead);
  const accepted = !offline && votes[check.lead] === 'lead';
  const helpers = present.filter(m => votes[m.seatId] === 'help').map(m => m.name);
  const command = { turnId: st.turn!.turnId, checkId: check.id };
  const choose = (choice: 'lead' | 'solo' | 'help') => mpClient.send({ type: 'choose_check', ...command, choice });
  return <>
    <div className="mp-note" aria-live="polite">
      <b className={accepted ? 'mp-tick' : 'mp-warning'}>{offline ? '主判离线' : accepted ? '主判已接受' :
        votes[check.lead] === 'solo' ? '主判选择独行，可取消后重新邀请' : '等待主判接受'}</b>
      {' · '}{helpers.length ? helpers.join('、') + ' 协助' : '暂无协助'} · {edgeName[helpers.length ? check.helpEdge : check.edge]} D20 {bonus(check.modifier)} / DC {check.dc}
    </div>
    <div className="mp-actions">
      {me && !(host && isLead) && <>
        <button disabled={disabled} aria-pressed={votes[me] === (isLead ? 'lead' : 'help')}
          onClick={() => choose(isLead ? 'lead' : 'help')}>{isLead ? '接受主判' : '协助'}</button>
        <button disabled={disabled} aria-pressed={votes[me] === 'solo'} onClick={() => choose('solo')}>自行行动</button>
      </>}
      {host && <>
        <button className="mp-light" disabled={!accepted || disabled}
          onClick={() => mpClient.send({ type: 'roll_check', ...command })}>掷骰</button>
        <button disabled={disabled} onClick={() => mpClient.send({ type: 'cancel_check', ...command })}>取消检定</button>
      </>}
      <span className="mp-note">{host ? '掷骰后本轮不能重投。' : '房主统一掷骰。'}仍需在主聊提交行动。</span>
    </div>
  </>;
}

function Clues({ st, disabled }: Controls) {
  const [draft, setDraft] = useState('');
  const clues = publicClues(st.comments);
  return <section className="mp-decision mp-clues">
    <div><strong>队伍线索</strong> <span className="mp-note">仅收录最近 50 条发言中的 6 条线索，供主控参考。</span></div>
    {clues.map(c => <div key={c.id}><b className="mp-tick">{c.name}</b>　{c.text}</div>)}
    {st.role !== 'spectator' && <form className="mp-actions" onSubmit={e => {
      e.preventDefault();
      if (!disabled && draft.trim() && mpClient.comment(cluePrefix + draft.trim())) setDraft('');
    }}>
      <input aria-label="共享线索" value={draft} placeholder="只写愿意让队友和旁观者知道的事" maxLength={180} onChange={e => setDraft(e.target.value)} />
      <button disabled={disabled || !draft.trim()}>公开线索</button>
    </form>}
    <div className="mp-note">分支正文各自接收。房主和房主的模型统筹全队行动。世界状态、检定、战斗和聊天公开。</div>
    {!!st.worldSnapshot?.publicSummary && <div className="mp-tick">{String(st.worldSnapshot.publicSummary)}</div>}
  </section>;
}

export function MpAdventure({ st }: { st: RoomState }) {
  const [editing, setEditing] = useState(false);
  const fighting = useCombat(s => s.battle.active);
  const check = st.turn?.check;
  const last = st.room?.lastCheck;
  const offline = st.status !== 'connected' || !!st.room?.hostOfflineUntil;
  const disabled = offline || fighting || (!!st.turn && st.turn.phase !== 'collecting');
  return <div className="mp-adventure">
    <div className="mp-head">
      <strong>联合检定 · D20</strong>
      {fighting ? <span className="mp-note">战斗结束后可检定</span> :
        !check && !editing && (st.role === 'host'
          ? <button className="mp-light" disabled={disabled} onClick={() => setEditing(true)}>发起检定</button>
          : <span className="mp-note">由房主发起，每轮一次</span>)}
    </div>
    {check ? <section className="mp-decision">
      <div><b>{check.action}</b>　{check.leadName} 主判 · {check.skill}</div>
      {check.result ? <Result check={check} /> : <Invite st={st} check={check} disabled={disabled} />}
    </section> : editing && st.role === 'host' && <CheckForm st={st} disabled={disabled} close={() => setEditing(false)} />}
    {last?.result && check?.id !== last.id && <details className="mp-check-history">
      <summary className="mp-note">上轮检定 · 第 {last.turnId} 回合 · {last.leadName} · {last.skill} · {last.action} · {last.result.success ? '成功' : '失败'}</summary>
      <Result check={last} />
    </details>}
    {st.room?.privatePov && <Clues st={st} disabled={offline} />}
  </div>;
}
