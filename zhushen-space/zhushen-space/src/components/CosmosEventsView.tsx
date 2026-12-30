import { useState } from 'react';
import { COSMOS_EVENT_STEP, type CosmosEvent } from '../systems/cosmosEvents';
import { cleanCosmosName, cosmosNameEq, type CosmosEntity } from '../store/cosmosStore';
import { AtlasEmpty } from './AtlasViews';
import { CosmosTask } from './CosmosTask';
import GameGlyph from './GameGlyph';

type EventActions = {
  entities: CosmosEntity[];
  showEntity: (entity: CosmosEntity) => void;
  onClose: () => void;
};

export function criticalNotice(event?: CosmosEvent) {
  if (!event || event.stage !== '临界') return '';
  const left = Math.ceil((100 - event.progress) / COSMOS_EVENT_STEP);
  return left > 0 && left <= 2 ? '再推进 ' + left + ' 次，事件就会结束。' : '';
}

function EventCard({ event, entities, showEntity, onClose }: EventActions & { event: CosmosEvent }) {
  const ended = event.stage === '已结束';
  const notice = criticalNotice(event);
  const lead = event.paths[event.lead];
  const highRisk = event.danger === '高' || event.danger === '极高';
  const updated = Math.max(event.lastTurn, event.timeline.at(-1)?.turn ?? 0);
  return (
    <article className="cs-event" data-event-id={event.id} aria-label={event.name}>
      <div className="cs-line cs-meta">
        <b>{event.stage}</b>
        <span className={highRisk ? 'cs-risk' : undefined}>危险度 · {event.danger}</span>
        <span>第 {event.createdTurn} 回合起</span>
        <strong>{event.progress}%</strong>
      </div>
      <h4>{event.name}</h4>
      <div role="progressbar" aria-label={event.name} aria-valuenow={event.progress} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: event.progress + '%' }} />
      </div>
      {notice && <p className="cs-risk">{notice}{event.taskState === '进行中' && '请及时完成委托。'}</p>}
      {event.summary && <p>{event.summary}</p>}
      <div className="cs-facts">
        {event.factions.length > 0 && <div className="cs-involved">
          <span>关联势力</span>
          {event.factions.map((raw, i) => {
            const name = cleanCosmosName(raw);
            const match = entities.find(e => cosmosNameEq(e.name, name));
            return match
              ? <button className="cs-link" key={i} onClick={() => showEntity(match)} title="查看势力档案">{name}<GameGlyph name="down" size={14} /></button>
              : <span key={i}>{name}</span>;
          })}
        </div>}
        {event.worlds.length > 0 && <div><span>涉及世界</span>{event.worlds.join('、')}</div>}
        {event.origin && !event.worlds.includes(event.origin) && <div><span>首次记录于</span>{event.origin}</div>}
      </div>
      {ended ? (
        <div className="cs-ending">
          <div className="cs-line"><strong>事件结局 · {lead?.title}</strong>{event.influence && <span className="cs-relevant">你的行动推动了这一结局</span>}</div>
          {event.outcome && event.outcome !== event.consequence && <p>{event.outcome}</p>}
          {event.consequence && <p><b>跨世界后果</b>{event.consequence}</p>}
        </div>
      ) : lead && (
        <div className="cs-direction"><span>当前走向</span><strong>{lead.title}</strong></div>
      )}
      <CosmosTask event={event} onClose={onClose} />
      {event.timeline.length > 0 && (
        <details className="cs-nodes">
          <summary className="cs-line">事件脉络 · {event.timeline.length} 条<span>第 {updated} 回合更新</span><GameGlyph name="down" /></summary>
          <ol>
            {[...event.timeline].reverse().map((node, i) => (
              <li key={i}>
                <time>第 {node.turn} 回合{node.world && ' · ' + node.world}</time>
                <div>{node.text}</div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

export default function CosmosEventsView({ events, target, fromNews, back, backLabel = '返回快讯', showAll, ...actions }: EventActions & {
  events: CosmosEvent[]; target?: string; fromNews: boolean; back: () => void; backLabel?: string; showAll: () => void;
}) {
  const [pastCount, setPastCount] = useState(3);
  const focused = events.find(e => e.id === target);
  if (target) return (
    <>
      <div className="cs-event-nav">
        {fromNews && <button className="cs-link" onClick={back}><GameGlyph name="back" />{backLabel}</button>}
        <button className="cs-link" onClick={showAll}>全部大事件</button>
      </div>
      {focused ? <EventCard {...actions} event={focused} /> :
        <AtlasEmpty id="cosmos" title="这条事件已不在当前存档中">可查看其他虚空大事件。</AtlasEmpty>}
    </>
  );
  if (!events.length) return (
    <AtlasEmpty id="cosmos" title="暂无虚空大事件">跨世界的冲突出现后，可以在这里查看各方动向、接取委托和追踪结局。</AtlasEmpty>
  );
  const active = events.filter(e => e.stage !== '已结束');
  const past = events.filter(e => e.stage === '已结束').sort((a,b) => b.lastTurn - a.lastTurn);
  return (
    <>
      {active.length > 0 && <h3>演化中 · {active.length}</h3>}
      {active.map(event => <EventCard {...actions} event={event} key={event.id} />)}
      {past.length > 0 && <h3>已结束 · {past.length}</h3>}
      {past.slice(0, pastCount).map(event => <EventCard {...actions} event={event} key={event.id} />)}
      {past.length > pastCount && <button className="cs-link" onClick={() => setPastCount(n => n + 3)}>
        查看更早的结局（剩余 {past.length - pastCount} 条）<GameGlyph name="down" />
      </button>}
    </>
  );
}
