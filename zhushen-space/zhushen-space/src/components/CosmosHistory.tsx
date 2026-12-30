import './CosmosHistory.css';
import { useMemo, useState } from 'react';
import { useCosmos, type CosmosEntity } from '../store/cosmosStore';
import { buildCosmosHistory, type HistoryNode } from '../systems/cosmosHistory';
import { AtlasEmpty } from './AtlasViews';
import GameGlyph from './GameGlyph';

type Actions = {
  showEntity: (entity: CosmosEntity) => void;
  showEvent: (id: string) => void;
  showEras: () => void;
};

const GROUPS = ['事件', '势力', '世界', '时代'] as const;
const SCOPES = ['相关记录', '全部历史', '我的委托', '时代裁决'] as const;
type Scope = typeof SCOPES[number];
const PAGE_SIZE = 4;
const ROWS = 10;

function Graph({ center, nodes, page, focus, detail }: {
  center: HistoryNode; nodes: Map<string, HistoryNode>; page: number;
  focus: (id: string) => void; detail?: () => void;
}) {
  const nearby = [...center.links].slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const label = <>
    <span>{[center.kind, center.state].filter(Boolean).join(' · ')}</span>
    <strong>{center.name}</strong>
    {detail && <span className="ch-detail">查看{center.kind === '事件' ? '事件' : center.kind === '时代' ? '时代' : '档案'} <GameGlyph name="down" size={13} /></span>}
  </>;
  return (
    <div className="ch-graph" role="group" aria-label={center.name + '的关系图'} data-count={nearby.length}>
      <svg className="ch-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {nearby.map(([id], i) => {
          const x = nearby.length === 1 || (nearby.length === 3 && i === 2) ? 50 : i % 2 ? 76 : 24;
          const y = i < 2 ? 12 : 88;
          const start = nearby.length < 3 ? 76 : 50;
          return <path key={id} vectorEffect="non-scaling-stroke" d={`M50 ${start} C50 ${y} ${x} ${start} ${x} ${y}`} />;
        })}
      </svg>
      {detail
        ? <button className="ch-center" data-kind={center.kind} onClick={detail}>{label}</button>
        : <div className="ch-center" data-kind={center.kind}>{label}</div>}
      {nearby.map(([id, relation]) => {
        const node = nodes.get(id)!;
        return (
          <button className="ch-node" key={id} data-kind={node.kind} onClick={() => focus(id)}
            aria-label={'聚焦' + node.kind + '「' + node.name + '」'} title={node.name + ' · ' + relation}>
            <span>{relation.endsWith(node.kind) ? relation : node.kind + ' · ' + relation}</span>
            <strong>{node.name}</strong>
          </button>
        );
      })}
      {!nearby.length && <p>档案中暂无直接关联</p>}
    </div>
  );
}

export default function CosmosHistory({ showEntity, showEvent, showEras }: Actions) {
  const entities = useCosmos(s => s.entities);
  const events = useCosmos(s => s.events);
  const news = useCosmos(s => s.news);
  const eras = useCosmos(s => s.eras);
  const eraHistory = useCosmos(s => s.eraHistory);
  const { nodes, rows, first } = useMemo(() => buildCosmosHistory({ entities, events, news, eras, eraHistory }),
    [entities, events, news, eras, eraHistory]);
  const [trail, setTrail] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [scope, setScope] = useState<Scope>('相关记录');
  const [limit, setLimit] = useState(ROWS);
  // 导航栈只存标识，所有内容从当前存档重取。回退后不存在的节点不会保留旧详情。
  const center = nodes.get(trail.at(-1) ?? '') ?? first;
  const previous = trail.length > 1 && nodes.has(trail[trail.length - 2]);
  const pages = Math.max(1, Math.ceil((center?.links.size ?? 0) / PAGE_SIZE));
  const page = Math.min(offset, pages - 1);
  const options = useMemo(() => GROUPS.map(kind => {
    const matches = [...nodes.values()].filter(n => n.kind === kind);
    return matches.length > 0 && <optgroup key={kind} label={kind}>
      {matches.map(n => <option key={n.id} value={n.id}>{kind} · {n.name}</option>)}
    </optgroup>;
  }), [nodes]);
  const shown = useMemo(() => rows.filter(r => {
    if (scope === '我的委托') return r.personal;
    if (scope === '时代裁决') return r.source === '时代裁决';
    if (scope === '相关记录' && center) return r.nodes.includes(center.id);
    return true;
  }), [center, rows, scope]);
  function choose(next: Scope) {
    setScope(next);
    setLimit(ROWS);
  }
  function focus(id: string) {
    if (id !== center?.id) setTrail(t => [...(t.length && nodes.has(t[t.length - 1]) ? t : center ? [center.id] : []), id].slice(-16));
    setOffset(0);
    choose('相关记录');
  }
  function action(node?: HistoryNode) {
    if (node?.entity) return () => showEntity(node.entity!);
    if (node?.eventId) return () => showEvent(node.eventId!);
    if (node?.kind === '时代') return showEras;
  }
  if (!center && !rows.length) return <AtlasEmpty id="cosmos" title="尚无历史记录">势力建立联系或大事件发生后，可在这里查看关系和历次变化。</AtlasEmpty>;

  return (
    <div className="ch-history">
      {center && <>
        <div className="ch-select">
          <select aria-label="选择图谱节点" value={center.id} onChange={e => focus(e.target.value)}>{options}</select>
          {previous && <button onClick={() => { setTrail(t => t.slice(0,-1)); setOffset(0); choose('相关记录'); }}>
            <GameGlyph name="back" size={15} />上个节点
          </button>}
        </div>
        <Graph center={center} nodes={nodes} page={page} focus={focus} detail={action(center)} />
        {pages > 1 && <div className="ch-pager">
          <button disabled={page === 0} onClick={() => setOffset(page - 1)}>上一组</button>
          <span>{center.links.size} 个关联 · {page + 1} / {pages}</span>
          <button disabled={page + 1 >= pages} onClick={() => setOffset(page + 1)}>下一组</button>
        </div>}
      </>}
      <nav className="ch-scopes" aria-label="历史筛选">
        {SCOPES.map(s => <button key={s} aria-pressed={scope === s} onClick={() => choose(s)}>{s}</button>)}
      </nav>
      <ol className="ch-timeline" aria-label="历史时间线">
        {shown.slice(0, limit).map((r, index) => {
          const open = action(nodes.get(r.nodes[0]));
          const time = [r.turn != null && '第 ' + r.turn + ' 回合', r.date].filter(Boolean).join(' · ');
          return (
            <li key={index} data-personal={!!r.personal}>
              <div><time>{time || '时间未记载'}</time><span>{r.source}</span>{r.world && <span>记录于 {r.world}</span>}</div>
              {open ? <button onClick={open} title="查看详情">{r.title}<GameGlyph name="down" size={14} /></button> : <strong>{r.title}</strong>}
              <p>{r.text}</p>
            </li>
          );
        })}
      </ol>
      {!shown.length && <p className="ch-none">{({
        相关记录: '尚无与此节点相关的记录', 全部历史: '暂无历史记录', 我的委托: '暂无委托记录', 时代裁决: '暂无时代裁决',
      })[scope]}</p>}
      {shown.length > limit && <button className="ch-more" onClick={() => setLimit(n => n + ROWS)}>查看更早的记录 · 还剩 {shown.length - limit} 条</button>}
    </div>
  );
}
