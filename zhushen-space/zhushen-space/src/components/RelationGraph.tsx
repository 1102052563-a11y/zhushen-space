import { useMemo, useState } from 'react';
import { useNpc, hasRealNpcName, type NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { isPetLike } from '../systems/petEvolution';
import { buildRelationGraph, egoSubgraph, PLAYER_NODE_ID, REL_COLOR, REL_LEGEND, type RelEdge, type RelNode } from '../systems/relationGraph';
import GameGlyph from './GameGlyph';
import { NpcGlyph } from './NpcVisuals';
import RelationAtlas, { edgeColor, nameOf } from './RelationAtlas';
import './RelationGraph.css';

export interface RelationGraphViewProps {
  centerId?: string;        // ego 图中心（缺省=全局图·主角居中）
  depth?: number;           // ego 跳数（默认 1）
  favorEdges?: boolean;     // 好感虚拟边（默认 true）
  showIsolated?: boolean;   // 显示零连线角色（默认 false）
  includePets?: boolean;    // 纳入宠物/召唤物（默认 false·它们只连主人，画进来全是毛刺）
  onlyOnScene?: boolean;    // 只看在场（大图降噪）
  includePlayer?: boolean;  // 纳入主角节点（默认 true）
  onSelect?: (id: string) => void;
  className?: string;
}


type Graph = ReturnType<typeof buildRelationGraph>;

function linksOf(graph: Graph, focus: RelNode) {
  const others = new Map<string, { node: RelNode; relation?: RelEdge; favor?: RelEdge }>();
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  for (const edge of graph.edges) {
    const id = edge.a === focus.id ? edge.b : edge.b === focus.id ? edge.a : '';
    const node = byId.get(id);
    if (!node) continue;
    const row = others.get(id) ?? { node };
    if (edge.favorEdge) row.favor = edge;
    else row.relation = edge;
    others.set(id, row);
  }
  return [...others.values()].sort((a, b) => Number(!!b.node.onScene) - Number(!!a.node.onScene));
}

function Connections({ graph, focus, locate, onSelect }: {
  graph: Graph; focus: RelNode; locate(id: string): void; onSelect?: (id: string) => void;
}) {
  const links = useMemo(() => linksOf(graph, focus), [graph, focus]);
  const status = focus.isPlayer ? '主角' : focus.ghost ? '未建档' : focus.isDead ? '已故' : focus.onScene ? '在场' : '离场';
  return <aside className="rg-inspector" aria-label="关系明细">
    <div className="rg-identity">
      <label>
        <NpcGlyph name="graph" size={16}/>
        <select aria-label="选择关系中心" value={focus.id} onChange={e => locate(e.target.value)}>
          {graph.nodes.map(n => <option key={n.id} value={n.id}>
            {nameOf(n)}{n.isPlayer ? '（你）' : n.ghost ? '（未建档）' : ''}
          </option>)}
        </select>
      </label>
      <span>{status}{focus.record && <> · 好感 {focus.favor ?? 0}</>}</span>
      {focus.record && onSelect && <button type="button" onClick={() => onSelect(focus.id)}>档案<NpcGlyph name="right" size={14}/></button>}
    </div>
    <div className="rg-list-title">直接关系 <b>{links.length}</b>{!!links.length && <span>点击切换中心</span>}</div>
    {!links.length ? <div className="rg-unlinked">尚未记录直接关系{graph.nodes.length > 1 && '，可切换人物查看'}</div> :
      <ul className="rg-links" key={focus.id}>{links.map(({ node, relation, favor }) => {
        const out = relation?.a === focus.id ? relation?.ab : relation?.ba;
        const back = relation?.a === focus.id ? relation?.ba : relation?.ab;
        const value = favor?.favorVal ?? 0;
        return <li key={node.id}>
          <button type="button" onClick={() => locate(node.id)} aria-label={'聚焦' + nameOf(node)}>
            <i style={{ color: edgeColor((relation ?? favor)!) }} aria-hidden="true" />
            <span><b>{nameOf(node)}</b>
              {node.ghost && <em>未建档</em>}
              {favor && <em style={{ color: edgeColor(favor) }}>好感 {value > 0 && '+'}{value}</em>}
              {out && <small>{out === back ? '彼此' : nameOf(focus) + '眼中'} · {out}</small>}
              {back && back !== out && <small>{nameOf(node)}眼中 · {back}</small>}
            </span><NpcGlyph name="right" size={14}/>
          </button>
        </li>;
      })}</ul>}
  </aside>;
}

export function RelationGraphView({
  centerId, depth = 1, favorEdges = true, showIsolated = false,
  includePets = false, onlyOnScene = false, includePlayer = true,
  onSelect, className,
}: RelationGraphViewProps) {
  const npcs = useNpc(s => s.npcs);
  const playerName = usePlayer(s => s.profile.name);
  const playerTier = usePlayer(s => s.profile.tier);
  const [chosen, choose] = useState('');
  const graph = useMemo(() => {
    const records = Object.values(npcs).filter(r => r && hasRealNpcName(r));
    // 先建图再筛选，避免把隐藏的档案误当成尚未建档的人物。
    const full = buildRelationGraph(records, { playerName, playerTier, favorEdges, showIsolated, centerId });
    const allowed = new Set(records.filter(r => r.id === centerId ||
      ((includePets || !isPetLike(r)) && (!onlyOnScene || (r.onScene && !r.archived)))).map(n => n.id));
    if (includePlayer) allowed.add(PLAYER_NODE_ID);
    const visibleTarget = (id: string) => allowed.has(id) || (!onlyOnScene && id.startsWith('ghost:'));
    const edges = full.edges.filter(e => visibleTarget(e.a) && visibleTarget(e.b));
    const linked = new Set(edges.flatMap(e => [e.a, e.b]));
    const nodes = full.nodes.filter(n => linked.has(n.id) || (allowed.has(n.id) &&
      (n.isPlayer || showIsolated || n.id === centerId)));
    const visible = { nodes, edges };
    return centerId ? egoSubgraph(visible, centerId, depth) : visible;
  }, [npcs, playerName, playerTier, favorEdges, showIsolated, includePets, onlyOnScene, includePlayer, centerId, depth]);
  const focus = graph.nodes.find(n => n.id === chosen) ?? graph.nodes.find(n => n.id === centerId) ?? graph.nodes[0];
  const lone = !focus || graph.nodes.length < 2;
  return <div className={'rg-view ' + (className ?? 'rg-default')}>
    <div className="rg-split">
      {lone ? <div className="rg-quiet">
        <NpcGlyph name="graph" size={38}/>
        <strong>{focus ? nameOf(focus) + ' · 暂无关系连线' : '暂无可绘制的关系连线'}</strong>
        <span>{centerId ? '这里会显示原著和当前剧情中的人物关系。' : onlyOnScene ? '关闭「只看在场」可查看其他人物的关系。' : '可开启「含独立角色」查看没有连线的档案。'}</span>
      </div> : <>
        <RelationAtlas key={focus.id + ':' + graph.nodes.length} graph={graph} focus={focus} onSelect={onSelect} locate={choose} />
        <Connections graph={graph} focus={focus} locate={choose} onSelect={onSelect} />
      </>}
    </div>
  </div>;
}

export function RelationLegend({ favorEdges }: { favorEdges?: boolean }) {
  return <div className="rg-key" aria-label="关系图例">
    {REL_LEGEND.map(l => <span key={l.kind}><i style={{ color: REL_COLOR[l.kind] }}/>{l.label}</span>)}
    {favorEdges && <span title="好感 ≥60 或 ≤-60"><i className="rg-dashed"/>|好感| ≥60</span>}
    <span title="未建档的人物也可以有原著关系"><i className="rg-ghost"/>未建档</span>
  </div>;
}

const filters = [
  ['favorEdges', '好感连线', '显示好感 ≥60 或 ≤-60 的虚线'],
  ['onlyOnScene', '只看在场', '只显示当前在场角色'],
  ['includePets', '含宠物', '纳入宠物和召唤物'],
  ['showIsolated', '含独立角色', '显示没有关系连线的角色'],
] as const;

export default function RelationGraphModal({ onClose, onSelect, initialCenterId }: {
  onClose: () => void; onSelect?: (id: string) => void; initialCenterId?: string;
}) {
  const [options, change] = useState({ favorEdges: true, onlyOnScene: false, includePets: false, showIsolated: false });
  const npcCount = useNpc(s => Object.keys(s.npcs).length);
  return <div className="nd-float rg-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
    <div className="rg-modal" role="dialog" aria-label="关系图谱" aria-modal="true">
      <header className="nr-header">
        <span className="nr-medallion"><NpcGlyph name="graph" size={23}/></span>
        <h2>关系图谱</h2><span className="rg-count">{npcCount} 份档案</span>
        <button type="button" onClick={onClose} className="nr-close" title="关闭关系图" aria-label="关闭关系图"><GameGlyph name="close"/></button>
      </header>
      <div className="rg-filters">
        {filters.map(([key, label, title]) =>
          <button type="button" key={key} aria-pressed={options[key]} title={title}
            onClick={() => change(prev => ({ ...prev, [key]: !prev[key] }))}><i/>{label}</button>)}
      </div>
      <RelationGraphView centerId={initialCenterId} depth={2} {...options} onSelect={onSelect} />
      <RelationLegend favorEdges={options.favorEdges} />
    </div>
  </div>;
}

export function RelationEgoGraph({ npc, onSelect }: { npc: NpcRecord; onSelect?: (id: string) => void }) {
  const [depth, setDepth] = useState(1);
  return <div className="rg-ego">
    <div className="rg-range">
      {[1, 2].map(d => <button type="button" key={d} onClick={() => setDepth(d)}
        aria-pressed={depth === d} title={'显示 ' + d + ' 跳以内的关系'}>{d} 跳</button>)}
      <span>{depth === 1 ? '直接关系' : '含间接关系'}</span>
    </div>
    <RelationGraphView key={npc.id} centerId={npc.id} depth={depth} includePets onSelect={onSelect}/>
    <RelationLegend favorEdges />
  </div>;
}
