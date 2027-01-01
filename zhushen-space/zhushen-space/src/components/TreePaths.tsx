import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { nodeCostFor, nodeMaxRank } from '../systems/skillTree';
import { MIEFA_TREE_ID } from '../systems/miefaTree';
import { ROAM_TREE_ID } from '../systems/roam';
import { MOLIAN_TREE_ID } from '../systems/molian';
import { useSkillTree } from '../store/skillTreeStore';
import { treeRoutes, placeRoutes, precedingNodes, ROUTE_STEP } from '../systems/treeRoutes';
import type { TreeCanvasProps } from './TreeCanvas';

const marks = {
  scythe: 'M4 22 20 3M3 12Q7 2 21 4L18 8Q11 5 3 12Z',
  blood: 'M12 2Q3 13 5 17A7.5 7.5 0 0 0 19 17Q21 13 12 2ZM9 15q0 3 3 3',
  chain: 'M2 5Q9 4 8 9L4 21M22 5Q15 4 16 9l4 12M6 15q6 11 12 0',
  sword: 'M6 18 18 6l3-3-1 6L9 20M3 13l8 8M4 20l3-3',
  daomo: 'M4 21 9 16M6 13l5 5M8 14 21 2q-2 8-11 14M3 12l9-9M15 21l6-9',
  shield: 'M12 2 4 5v6q0 6 8 11 8-5 8-11V5ZM12 6v11m-4-7h8',
  moon: 'M20 15A9 9 0 1 1 9 3a8 8 0 0 0 11 12ZM16 3v7m-3-4h6',
  flame: 'M13 2C6 5 10 10 4 12q-2 9 8 10c8 0 10-8 6-14l-3 4c1-5 0-8-2-10Zm-1 11-3 5 3 3 3-3Z',
  herb: 'M4 19Q0 6 21 3q-1 16-14 15M3 21 16 8m-6 6V9m1 4h5',
  potion: 'M8 3h8m-6 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M7 15q3-2 5 0t5 0',
  anvil: 'M2 6h20v4h-3q-5 2-5 6l4 3H7l3-3v-3Q4 12 2 6Zm12 4h5',
  star: 'M12 1 15 9 22 12 15 15 12 23 9 15 2 12 9 9ZM4 4l2 2m12 12 2 2M20 4l-2 2M6 18l-2 2',
  gem: 'M12 2 20 8 12 22 4 8ZM4 8h16m-12 0 4 14 4-14L12 2Z',
  book: 'M12 6Q7 2 2 5v14q5-3 10 1 5-4 10-1V5q-5-3-10 1Zm0 0v14M5 9l4 1m-4 3 4 1m6-4 4-1m-4 5 4-1',
  crown: 'M3 6l5 5 4-8 4 8 5-5-2 11H5Zm3 15h12M12 12v2',
  infinite: 'M12 12C3-4-3 23 8 17l4-5C21-4 27 23 16 17Z',
  core: 'M12 1l3 8 7 3-7 3-3 8-3-8-7-3 7-3ZM5 7V4h3m8 0h3v3M5 17v3h3m8 0h3v-3',
};
function branchMark(label: string, i: number): keyof typeof marks {
  if (label === '汲血') return 'blood';
  if (label === '镰舞') return 'scythe';
  if (label === '追猎') return 'chain';
  if (label === '破空影') return 'star';
  if (label === '噬魔影') return 'flame';
  if (label === '极之影') return 'sword';
  if (label === '刀魔') return 'daomo';
  if (/盾|御甲|铁卫|防|护/.test(label)) return 'shield';
  if (/剑|刀|斩|刃|枪/.test(label)) return 'sword';
  if (/影|月|暗|夜|禁忌/.test(label)) return 'moon';
  if (/药剂|炼金|转化/.test(label)) return 'potion';
  if (/锻|铸|甲|匠/.test(label)) return 'anvil';
  if (/药|草|植|生|疗/.test(label)) return 'herb';
  return (['star','gem','flame','moon','book'] as const)[i % 5];
}
function Seal({ name }: { name: keyof typeof marks }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round"><path d={marks[name]} /></svg>;
}
const tint = (color?: string) => ({ '--path-tint': color || 'rgb(var(--c-god))' }) as CSSProperties;
const useViewportEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export default function TreePaths({ tree, ranks, selectedId, availableIds, expressBranches, onNodeClick, highlightConstId, craft }: TreeCanvasProps & { craft: boolean }) {
  const graph = useMemo(() => treeRoutes(tree), [tree]);
  const account = useSkillTree(s => tree.id === ROAM_TREE_ID || tree.id === MIEFA_TREE_ID || tree.id === MOLIAN_TREE_ID ? s.progress.B1 : undefined);
  const [filter, setFilter] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [compact, setCompact] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const active = selectedId && !graph.common.has(selectedId) ? graph.byId.get(selectedId)?.branch : undefined;
  const first = (tree.id===ROAM_TREE_ID ? account?.roam?.route : tree.id === MOLIAN_TREE_ID ? account?.molian?.route : account?.miefa?.route) ?? graph.routes[0]?.id ?? '';
  const branch = filter && !graph.routes.some(b => b.id === filter) ? '' : filter ?? (compact ? active ?? first : '');
  const layout = useMemo(() => placeRoutes(graph, branch), [graph, branch]);
  const trail = precedingNodes(graph, focus ?? selectedId);
  const highlight = tree.constellations?.find(c => c.id === highlightConstId);
  const routeById = new Map(graph.routes.map((route, i) => [route.id, { ...route, icon: branchMark(route.name, i) }]));
  const rank = (id: string) => Math.max(0, Math.floor(ranks?.[id] ?? 0));
  useViewportEffect(() => {
    const box = viewport.current;
    if (!box) return;
    const resize = () => setCompact(box.clientWidth < 480 || graph.routes.length >= 5 && box.clientWidth < graph.routes.length * 180);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    return () => observer.disconnect();
  }, [graph]);
  useViewportEffect(() => {
    if (active && branch && active !== branch && graph.routes.some(b => b.id === active)) setFilter(active);
  }, [active, branch, graph]);
  useViewportEffect(() => {
    const selected = selectedId ? refs.current.get(selectedId) : undefined;
    if (selected) selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // 收起详情后保留分支滚动位置。切换分支由 choose 主动回到顶部。
    tabs.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, branch]);
  const choose = (id: string) => {
    setFocus(undefined);
    if (id && active && active !== id) onNodeClick?.('');
    setFilter(id);
    viewport.current?.scrollTo(0, 0);
  };
  return <div className="path-view">
    {graph.routes.length > 1 && <div className="path-tabs" role="group" aria-label="查看分支" ref={tabs}>
      <button type="button" aria-pressed={!branch} onClick={() => choose('')}>全部</button>
      {Array.from(routeById.values()).map(route => {
        const parts = tree.nodes.filter(n => n.branch === route.id && !graph.common.has(n.id));
        return <button type="button" key={route.id} style={tint(route.color)} aria-pressed={branch === route.id}
          title={route.desc || route.name} onClick={() => choose(route.id)}>
          <Seal name={route.icon} /><span>{route.name}</span><small>{parts.filter(n => rank(n.id)).length}/{parts.length}</small>
        </button>;
      })}
    </div>}
    <div className="path-scroll" ref={viewport} tabIndex={0} aria-label="按前置关系排列的节点">
      <div className="path-map" style={{ minWidth: layout.minWidth, height: layout.height, maxWidth: Math.max(1, layout.lanes.length) * 520 }}>
        {layout.lanes.map((lane, i) => <div key={lane.id} className="path-lane" aria-hidden="true"
          style={{ ...tint(lane.color), width: 100/layout.lanes.length+'%', left: 100*i/layout.lanes.length+'%' }} />)}
        <svg className="path-wires" style={{height: layout.height}} viewBox={'0 0 1000 ' + layout.height} preserveAspectRatio="none" aria-hidden="true">
          {Array.from(layout.spots.values()).map(({node, x, y, lane}) => node.prereqs?.map(pid => {
            const p = layout.spots.get(pid);
            if (!p) return null;
            const lit = rank(node.id) && rank(pid);
            const strong = trail.has(node.id) && trail.has(pid);
            const start = p.y + 35, end = y - 38;
            const mid = (start + end) / 2;
            const from = p.x * 1000, to = x * 1000;
            // 跨层依赖从本列外侧绕行，避开中间的招式名。
            const detour = p.lane >= 0 && p.lane === lane && y - p.y > ROUTE_STEP;
            const side = (p.lane + (p.x * layout.lanes.length - p.lane < .5 ? .04 : .96)) * 1000 / Math.max(1, layout.lanes.length);
            const line = detour
              ? `M ${from} ${start} C ${from} ${start+26} ${side} ${start+12} ${side} ${start+36} V ${end-36} C ${side} ${end-12} ${to} ${end-26} ${to} ${end}`
              : `M ${from} ${start} C ${from} ${mid+12} ${to} ${mid-12} ${to} ${end}`;
            return <path key={JSON.stringify([pid,node.id])} style={tint(routeById.get(node.branch)?.color)}
              data-state={strong ? 'trail' : lit ? 'lit' : 'dim'} vectorEffect="non-scaling-stroke"
              d={line} />;
          }))}
        </svg>
        {Array.from(layout.spots.values()).map(({node, x, y, span, lane}) => {
          const route = lane < 0 ? undefined : routeById.get(node.branch);
          const current = rank(node.id);
          const max = nodeMaxRank(node,tree);
          const selected = selectedId === node.id;
          const ready = availableIds?.has(node.id);
          const cap = !node.sink && current >= max;
          const root = lane < 0 && !node.prereqs?.length;
          const major = node.kind === 'major' || node.kind === 'capstone';
          const mark = root ? 'core' : node.socket ? 'gem' : node.sink ? 'infinite' : node.kind === 'capstone' ? 'crown'
            : node.grants?.recipe ? 'book' : major ? 'star' : route?.icon ?? (craft ? 'anvil' : tree.id === MOLIAN_TREE_ID ? 'scythe' : 'sword');
          const cost = nodeCostFor(node, { level:1, expressBranches }, {
            activeTreeId: tree.id, ranks, miefa:account?.miefa, miefaCarry:account?.miefaCarry,
          });
          const state = node.socket ? current ? '已镶嵌' : '星核位' : cap ? '已点满' : ready
            ? current ? '可升级' : cost ? '可点亮' : '免费点亮' : current ? '已点亮' : '未点亮';
          const name = String(node.name || node.id);
          const displayName = node.socket && route && name.startsWith(route.name) ? route.name : name;
          const scar = tree.id === MIEFA_TREE_ID && node.id === 'D2' && account?.miefa?.daomo?.revealed;
          return <button type="button" key={node.id} data-node={node.id} className="path-node" aria-pressed={selected}
            data-kind={root ? 'root' : node.socket ? 'socket' : major ? 'major' : node.grants?.recipe ? 'recipe' : 'minor'}
            data-trail={trail.has(node.id)} data-highlight={highlight?.nodeIds.includes(node.id)}
            data-state={cap ? 'full' : ready && !node.socket ? 'ready' : current ? 'lit' : 'locked'}
            ref={el => { if (el) refs.current.set(node.id, el); else refs.current.delete(node.id); }}
            style={{ ...tint(route?.color), left: x*100+'%', top: y, width: 'calc(' + span*100 + '% - 8px)' }}
            onMouseEnter={() => setFocus(node.id)} onMouseLeave={() => setFocus(undefined)}
            onClick={() => onNodeClick?.(node.id)}
            title={name + ' · ' + state + (scar ? ' · 刀痕已显形' : '')} aria-label={name + '，' + state + (node.socket ? '' : '，消耗 ' + cost + ' 潜能') + (scar ? '，刀痕已显形' : '')}>
            <span className="path-seal"><Seal name={scar ? 'daomo' : mark} /></span>
            <strong>{displayName}</strong>
            <small>{node.socket || cap || (!cost && ready) ? state : <>{current}/{node.sink ? '∞' : max}<i />{cost} 潜能</>}</small>
          </button>;
        })}
        {!layout.spots.size && <p className="p-6 text-center text-dim">此树还没有节点</p>}
      </div>
    </div>
  </div>;
}
