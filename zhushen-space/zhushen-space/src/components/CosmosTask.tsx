import { useState } from 'react';
import { useComposer } from '../store/composerStore';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { canCosmosInfluence, chooseCosmosTask, useCosmosRunning } from '../systems/cosmosActions';
import { COSMOS_EVENT_STEP, type CosmosEvent } from '../systems/cosmosEvents';
import { cosmosQuestDraft } from '../systems/cosmosQuest';
import './CosmosTask.css';

type Props = { event: CosmosEvent; onClose: () => void };

/** 任务和万族使用同一份事件状态。行动只追加草稿，提交、验收仍走正式正文。 */
export function CosmosTask({ event, onClose }: Props) {
  const running = useCosmosRunning();
  const canInfluence = canCosmosInfluence(useCosmos(s => s.settings), useMisc(s => s.turnCount), usePlayer(s => s.profile.level));
  const other = useCosmos(s => s.events.find(e => e.id !== event.id && e.stage !== '已结束' && e.taskState === '进行中')?.name);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const active = event.stage !== '已结束' && event.taskState === '进行中';
  const available = event.stage !== '已结束' && event.taskState === '可接取';
  const chosen = event.selected == null ? undefined : event.paths[event.selected];
  const blocked = available && !!other;
  function change(index: number | null) {
    setConfirm(false);
    setError(chooseCosmosTask(event.id, index) ? '' : '当前无法变更委托，请等回合结算完成再试。');
  }
  function act() {
    const current = useCosmos.getState().events.find(e => e.id === event.id);
    const draft = current && cosmosQuestDraft(current);
    if (!running || !draft) return;
    useComposer.getState().appendOnce(draft);
    onClose();
  }
  return <section className="void-task" aria-label="虚空委托">
    <div className="vt-line">
      <strong>虚空委托</strong>
      <span className="vt-state">{event.taskState}</span>
      {event.finishedTurn != null ? <span>第 {event.finishedTurn} 回合</span>
        : event.acceptedTurn != null && <span>第 {event.acceptedTurn} 回合接取</span>}
    </div>
    {available && <>
      <p>两条路线只能接取一条，放弃后无法重接。</p>
      {event.paths.map((path, i) => <div key={i} className="vt-route">
        <div className="vt-line">
          <b>{path.title}</b>
          <button type="button" className="vt-main" disabled={blocked || !running}
            aria-label={'接取「' + path.title + '」'} onClick={() => change(i)}>接取</button>
        </div>
        <div>{path.goal}</div>
        <p>可能走向 · {path.outcome}</p>
      </div>)}
    </>}
    {chosen && !available && <div className="vt-route">
      <b>{chosen.title}</b><div>{chosen.goal}</div>
      {active && <p>可能走向 · {chosen.outcome}</p>}
      {event.evidence && <p>完成记录 · {event.evidence}</p>}
    </div>}
    {(available || active) && <p className="vt-note">{!running ? '万族演化已暂停，恢复后可继续委托。'
      : blocked ? `正在跟进「${other}」，请先完成或放弃该委托。`
      : canInfluence ? '完成委托能影响事件走向。' : '当前尚不能影响大局，完成委托会留下个人行动记录和线索。'}</p>}
    {active && chosen && (confirm ? <>
      <p role="status">放弃后不可重接，也不能改选另一条路线。</p>
      <div className="vt-actions">
        <button type="button" onClick={() => setConfirm(false)}>取消</button>
        <button type="button" disabled={!running} onClick={() => change(null)}>确认放弃</button>
      </div>
    </> : <div className="vt-actions">
      <button type="button" className="vt-main" onClick={act} disabled={!running}>填入行动</button>
      <button type="button" disabled={!running} onClick={() => setConfirm(true)}>放弃委托</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function TaskRecord({ event, onClose }: Props) {
  const [open, setOpen] = useState(event.taskState === '进行中');
  const left = Math.ceil((100 - event.progress) / COSMOS_EVENT_STEP);
  return <details className="vt-record" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>
      <b>{event.name}</b>
      <span>{event.taskState} · {event.stage === '已结束' ? '事件已结束' : `剩余 ${left} 次推进`}</span>
    </summary>
    {open && <div className="vt-body">
      <p>{event.summary}</p>
      <CosmosTask event={event} onClose={onClose} />
    </div>}
  </details>;
}

export function CosmosTaskGroup({ events, onClose }: { events: CosmosEvent[]; onClose: () => void }) {
  const current = events.filter(e => e.taskState === '进行中' && e.stage !== '已结束');
  const offers = events.filter(e => e.taskState === '可接取' && e.stage !== '已结束');
  const past = events.filter(e => e.selected != null && !current.includes(e))
    .sort((a, b) => (b.finishedTurn ?? b.lastTurn) - (a.finishedTurn ?? a.lastTurn));
  if (!current.length && !offers.length && !past.length) return null;
  const record = (e: CosmosEvent) => <TaskRecord key={e.id + e.taskState} event={e} onClose={onClose} />;
  return <section className="vt-group" aria-label="跨世界委托">
    <h3>虚空委托 <span>跨世界{offers.length ? ` · 可接取 ${offers.length}` : ''}</span></h3>
    {current.map(record)}
    {offers.map(record)}
    {!!past.length && <details className="vt-past">
      <summary>委托记录 · {past.length}</summary>
      {past.map(record)}
    </details>}
  </section>;
}
