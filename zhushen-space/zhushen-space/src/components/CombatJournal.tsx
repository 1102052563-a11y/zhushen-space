import { useLayoutEffect, useRef, useState } from 'react';
import type { BattleState } from '../store/combatStore';

// 仅在读到末尾时跟随战况。回看旧回合、展开明细时保留滚动位置。
export function CombatJournal({ battle }: { battle: BattleState }) {
  const [numbers, setNumbers] = useState(false);
  const [paused, setPaused] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const { log } = battle;
  const latestId = log[log.length - 1]?.id;
  useLayoutEffect(() => {
    if (paused || !scroller.current) return;
    const list = scroller.current;
    const follow = () => { list.scrollTop = list.scrollHeight; };
    follow();
    const resize = new ResizeObserver(follow);
    resize.observe(list);
    return () => resize.disconnect();
  }, [latestId, numbers, paused]);

  return (
    <section className="cb-journal" aria-label="战斗日志">
      <div className="cb-switch">
        <button type="button" aria-pressed={!numbers} onClick={() => setNumbers(false)}>战斗叙事</button>
        <button type="button" aria-pressed={numbers} onClick={() => setNumbers(true)}>数值明细</button>
        {paused && <button type="button" className="cb-latest" onClick={() => setPaused(false)}>回到最新 ↓</button>}
      </div>
      <div className="cb-scroll" ref={scroller} role="log" aria-live="polite" tabIndex={0}
        onScroll={e => {
          const list = e.currentTarget;
          setPaused(list.scrollHeight - list.clientHeight - list.scrollTop > 18);
        }}>
        {log.length === 0 && <div>战斗开始…</div>}
        {log.map(e => {
          const actor = e.actorId ? battle.initialState[e.actorId] : undefined;
          const detail = !!e.narration && !!e.text && e.text !== e.narration;
          const main = numbers ? e.text || e.narration : e.narration || e.text;
          const startsWithActor = actor?.name && main?.startsWith(actor.name);
          return (
            <article key={e.id} data-side={actor?.side}>
              <span className="cb-turn">{e.round > 0 ? '第 ' + e.round + ' 回合' : '开场'}</span>
              <div>
                {actor && <b className="cb-speaker">{actor.name}{!startsWithActor && '出手 '}</b>}
                {actor && startsWithActor ? main!.slice(actor.name.length).trimStart() : main}
                {e.dialogue && <p className="cb-dialogue">「{e.dialogue}」</p>}
                {detail && !numbers && <details>
                  <summary>结算明细</summary>
                  <p>{e.text}</p>
                </details>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
