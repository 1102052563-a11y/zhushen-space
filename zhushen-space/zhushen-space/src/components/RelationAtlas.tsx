import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { usePlayer } from '../store/playerStore';
import { fitRelationGraph, layoutRelationGraph, REL_COLOR, tierColor, type LayoutPoint, type RelEdge, type RelNode } from '../systems/relationGraph';
import { NpcGlyph } from './NpcVisuals';

type Graph = { nodes: RelNode[]; edges: RelEdge[] };
type Props = { graph: Graph; focus: RelNode; locate(id: string): void; onSelect?: (id: string) => void };
type Chart = ReturnType<typeof fitRelationGraph>;
export const nameOf = (n: RelNode) => (n.name || n.id).split('|')[0].trim() || n.id;
export const edgeColor = (e: RelEdge) => e.favorEdge && (e.favorVal ?? 0) < 0 ? '#62b7ff' : REL_COLOR[e.kind];
const shorten = (text: string, max: number) => {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max - 1).join('') + '…';
};
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(n, b));
const rounded = (p: LayoutPoint) => Math.round(p.x) + ' ' + Math.round(p.y);
const diamond = 'M0 -5 1.2 -1.2 5 0 1.2 1.2 0 5 -1.2 1.2 -5 0 -1.2 -1.2Z';

// 标签用碰撞检测挑选空位。没有合适位置时保留连线，关系词仍可从明细或提示中读取。
function routes(graph: Graph, chart: Chart, center: string) {
  const points = chart.points;
  const boxes = [...points.values()].map(p => ({ x: p.x, y: p.y + 9, w: 39, h: 39 }));
  const names = new Map(graph.nodes.map(n => [n.id, nameOf(n)]));
  const direct = (e: RelEdge) => e.a === center || e.b === center;
  const real = new Set(graph.edges.filter(e => !e.favorEdge).map(e => e.a + '|' + e.b));
  return [...graph.edges].sort((a,b) => Number(direct(b)) - Number(direct(a)) ||
    Number(!!a.favorEdge) - Number(!!b.favorEdge)).map(e => {
    const a = points.get(e.a)!, b = points.get(e.b)!;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const paired = e.favorEdge && real.has(e.a + '|' + e.b);
    const bend = paired ? 56 : direct(e) ? 0 : Math.min(60, len * .14);
    const mid = { x: (a.x + b.x) / 2 - dy / len * bend, y: (a.y + b.y) / 2 + dx / len * bend };
    const at = (t: number) => ({
      x: (1-t)**2 * a.x + 2*t*(1-t)*mid.x + t*t*b.x,
      y: (1-t)**2 * a.y + 2*t*(1-t)*mid.y + t*t*b.y,
    });
    const label = e.favorEdge ? (e.favorVal! > 0 ? '+' : '') + e.favorVal : shorten(e.ab || e.ba || '', 5);
    const title = e.favorEdge ? names.get(e.a) + ' ↔ ' + names.get(e.b) + ' · 好感 ' + label :
      [e.ab && names.get(e.a) + ' 视 ' + names.get(e.b) + ' 为「' + e.ab + '」',
        e.ba && names.get(e.b) + ' 视 ' + names.get(e.a) + ' 为「' + e.ba + '」'].filter(Boolean).join('\n');
    const w = (e.favorEdge ? 7 : 12) * Array.from(label).length / 2 + 8;
    let tag: LayoutPoint | undefined;
    if (label && !paired && (graph.nodes.length <= 16 || direct(e))) {
      for (const t of [.5, .4, .6, .32, .68]) {
        const p = at(t);
        if (p.x < w || p.x > chart.width - w || p.y < 13 || p.y > chart.height - 13 ||
          boxes.some(b => Math.abs(b.x - p.x) < b.w + w + 2 && Math.abs(b.y - p.y) < b.h + 13)) continue;
        tag = p;
        boxes.push({ ...p, w, h: 11 });
        break;
      }
    }
    return { edge: e, path: 'M' + rounded(a) + ' Q' + rounded(mid) + ' ' + rounded(b), tag, w, title, label };
  });
}

function Compass({ chart }: { chart: Chart }) {
  const { width: w, height: h } = chart;
  const r = Math.min(w,h) * .41;
  return <g aria-hidden="true" pointerEvents="none" className="rg-compass" transform={'translate(' + w/2 + ' ' + (h/2 - 9) + ')'}>
    <g fill="none" stroke="currentColor">
      <circle r={r} opacity=".21" strokeDasharray="2 6"/>
      <circle r={r*.96} opacity=".15"/>
      <circle r={r*.58} opacity=".13"/>
      <circle r={r*.55} opacity=".09" strokeDasharray="7 5"/>
      <path d={'M-' + r + ' 0 H' + r + 'M0 -' + r + ' V' + r} opacity=".13"/>
      <ellipse rx={w*.445} ry={h*.32} transform="rotate(-11)" opacity=".13"/>
      {Array.from({length: 72}, (_, i) =>
        <path key={i} transform={'rotate(' + i*5 + ')'} opacity={i % 6 ? .18 : .4}
          d={'M0 ' + -r*.96 + ' v' + (i % 6 ? 4 : 10)}/>)}
    </g>
    {[0,90,180,270].map(a => <path key={a} transform={'rotate(' + a + ') translate(0 ' + -r + ')'} d={diamond} fill="currentColor" opacity=".65"/>)}
    {Array.from({length: 55}, (_, i) =>
      <circle key={i} cx={w * (((i * 89 + 3) % 103)/103 - .5)} cy={h * (((i * i * 13 + 51) % 107)/107 - .5)}
        r={i % 5 ? .8 : 1.45} fill="currentColor" opacity={i % 5 ? .32 : .6}/>)}
  </g>;
}

function Medal({ node, main, avatar, spacious }: { node: RelNode; main: boolean; avatar?: string; spacious: boolean }) {
  const id = 'seal' + useId().replace(/:/g, '');
  const [failed, setFailed] = useState('');
  const r = (main ? 28 : node.ghost ? 16 : 21) + (spacious ? 5 : 0);
  const name = nameOf(node);
  const stroke = main || node.isPlayer ? 'var(--nr-accent)' : node.ghost ? 'var(--nr-dim)' : tierColor(node.tierIdx);
  const picture = avatar && avatar !== failed;
  return <>
    <circle r={Math.max(25, r + 5)} fill="transparent" />
    {main && <g className="rg-crown" fill="none" stroke="currentColor">
      <circle r={r+9} strokeDasharray="1 4" strokeOpacity=".7"/>
      <path d={'M-' + (r+6) + ' 0 0 -' + (r+6) + ' ' + (r+6) + ' 0 0 ' + (r+6) + 'Z'}
        transform="rotate(45)" strokeOpacity=".58"/>
      {[-90, 0, 90].map(a => <path key={a} d={diamond} fill="currentColor" transform={'rotate(' + a + ') translate(0 -' + (r+6) + ')'} />)}
    </g>}
    <circle r={r+3.5} className="rg-halo" fill="var(--rg-back)" stroke={stroke} strokeWidth={main ? 1.6 : 1} strokeOpacity=".55"
      strokeDasharray={node.ghost ? '3 4' : undefined}/>
    <circle r={r} stroke={stroke} fill="var(--nr-paper)" strokeWidth="1.35"/>
    <circle r={r-1} fill={stroke} fillOpacity={main ? .16 : .09}/>
    {picture ? <>
      <clipPath id={id}><circle r={r-1}/></clipPath>
      <image href={avatar} clipPath={'url(#' + id + ')'} x={1-r} y={1-r} width={r*2-2} height={r*2-2}
        onError={() => setFailed(avatar)} preserveAspectRatio="xMidYMid slice"/>
    </> : <>
      <path d={'M-' + r*.8 + ' 0 0 -' + r*.8 + ' ' + r*.8 + ' 0 0 ' + r*.8 + 'Z'} stroke={stroke} fill="none" opacity=".21"/>
      <text fontSize={r * .88} fill={main ? 'var(--nr-accent)' : 'var(--nr-ink)'} className="rg-letter">{Array.from(name)[0]}</text>
    </>}
    {node.isDead ? <path transform={'translate(' + r*.76 + ' -' + r*.76 + ')'} stroke="var(--nr-ink)" strokeWidth="1.8" d="M-4 -4L4 4M-4 4L4 -4"/> :
      node.onScene && <circle cx={r * .8} cy={-r * .8} r="4.4" fill="#49dca5" stroke="var(--rg-back)" strokeWidth="2"/>}
    <text className="rg-name" y={r + (main ? 18 : 16)} fontSize={main ? 15 : 13}
      fill={node.ghost ? 'var(--nr-dim)' : main ? 'var(--nr-accent)' : 'var(--nr-ink)'}>{shorten(name,5)}</text>
  </>;
}

const blank = { x: 0, y: 0, zoom: 1 };
function changeZoom(cam: typeof blank, factor: number, x = 0, y = 0) {
  const zoom = clamp(cam.zoom * factor, .7, 8);
  return { zoom, x: x - (x - cam.x) * zoom / cam.zoom, y: y - (y - cam.y) * zoom / cam.zoom };
}

export default function RelationAtlas({ graph, focus, onSelect, locate }: Props) {
  const playerAvatar = usePlayer(s => s.profile.avatar);
  const board = useRef<SVGSVGElement>(null);
  const [size, resize] = useState({ w: 560, h: 380 });
  const [hover, setHover] = useState('');
  const [cam, move] = useState(blank);
  const pointers = useRef(new Map<number, LayoutPoint>());
  const dragged = useRef(false);
  useLayoutEffect(() => {
    const svg = board.current!;
    const measure = () => resize({ w: svg.clientWidth || 560, h: svg.clientHeight || 380 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const svg = board.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = svg.getBoundingClientRect();
      move(v => changeZoom(v, event.deltaY > 0 ? 1 / 1.14 : 1.14,
        event.clientX - box.left - box.width/2, event.clientY - box.top - box.height/2));
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, []);
  const seed = useMemo(() => graph.nodes.length > 160 ? {} :
    layoutRelationGraph(graph.nodes, graph.edges, 900, focus.id), [graph, focus.id]);
  const chart = useMemo(() => fitRelationGraph(graph.nodes, seed, size.w, size.h, focus.id), [graph, seed, size, focus.id]);
  const lines = useMemo(() => routes(graph, chart, focus.id), [chart, graph, focus.id]);
  const near = useMemo(() => {
    const ids = new Set([hover]);
    for (const e of graph.edges) {
      if (hover === e.a) ids.add(e.b);
      if (hover === e.b) ids.add(e.a);
    }
    return ids;
  }, [graph, hover]);
  const ratio = Math.min(size.w / chart.width, size.h / chart.height) * cam.zoom;
  const frame = 'translate(' + (size.w/2 + cam.x) + ' ' + (size.h/2 + cam.y) + ') scale(' + ratio + ') translate(' +
    -chart.width/2 + ' ' + -chart.height/2 + ')';
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const input = pointers.current;
    dragged.current = input.size > 0;
    input.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const hit = (e.target as Element).closest('[data-rg-node]') ?? e.currentTarget;
    hit.setPointerCapture(e.pointerId);
  };
  const drag = (e: PointerEvent<SVGSVGElement>) => {
    const input = pointers.current, old = input.get(e.pointerId);
    if (!old) return;
    const dx = e.clientX - old.x, dy = e.clientY - old.y;
    if (!dragged.current && Math.hypot(dx,dy) < 5) return;
    input.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged.current = true;
    setHover('');
    const second = [...input].find(([id]) => id !== e.pointerId)?.[1];
    const dist = second && Math.hypot(old.x - second.x, old.y - second.y);
    if (second && dist) {
      const rect = e.currentTarget.getBoundingClientRect();
      const factor = Math.hypot(e.clientX - second.x, e.clientY - second.y) / dist;
      move(v => changeZoom(v, factor, second.x - rect.left - rect.width/2, second.y - rect.top - rect.height/2));
    } else move(v => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const release = (e: PointerEvent<SVGSVGElement>) => { pointers.current.delete(e.pointerId); };
  const roomy = graph.nodes.length < 9 && Math.min(size.w, size.h) >= 365;
  return <div className="rg-main">
    <div className="rg-bar">
      <span>{graph.nodes.length} 人 <i/> {graph.edges.length} 条连线</span>
      <div role="group" aria-label="关系图缩放">
        <button type="button" aria-label="缩小关系图" onClick={() => move(v => changeZoom(v, .8))} disabled={cam.zoom <= .7}>−</button>
        <button type="button" title="重置视图" aria-label="重置视图" onClick={() => move(blank)}>
          <NpcGlyph name="restore" size={14}/>{Math.round(cam.zoom * 100)}%
        </button>
        <button type="button" aria-label="放大关系图" onClick={() => move(v => changeZoom(v, 1.25))} disabled={cam.zoom >= 8}>＋</button>
      </div>
    </div>
    <div className="rg-field">
      <svg ref={board} role="group" aria-label="人物关系网络" className="rg-canvas"
        onPointerDown={down} onPointerMove={drag} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
        <g transform={frame}>
          <Compass chart={chart}/>
          {lines.map(({ edge, path, title }, i) => {
            const active = hover === edge.a || hover === edge.b;
            const key = focus.id === edge.a || focus.id === edge.b;
            return <path key={i} d={path} fill="none" stroke={edgeColor(edge)} strokeWidth={active ? 2.6 : key ? 1.8 : 1.4}
              strokeOpacity={active ? 1 : hover ? .1 : key ? .8 : .54}
              strokeDasharray={edge.favorEdge ? '4 5' : undefined} strokeLinecap="round">
              <title>{title}</title>
            </path>;
          })}
          {lines.map(({ tag, edge, label, title, w }, i) => !tag || ratio < .65 ? null :
            <g key={i} transform={'translate(' + rounded(tag) + ')'} opacity={hover && edge.a !== hover && edge.b !== hover ? .23 : 1}>
              <title>{title}</title>
              <rect x={-w} y="-10" width={2*w} height="20" rx="6" fill="var(--rg-back)" stroke={edgeColor(edge)} strokeOpacity=".35" />
              <text fontSize="12" fill={edgeColor(edge)} className="rg-tag">{label}</text>
            </g>)}
          {graph.nodes.map(node => {
            const p = chart.points.get(node.id)!;
            const title = nameOf(node) + (node.isPlayer ? '（你）' : node.ghost ? '（仅被提及）'
              : (node.isDead ? ' · 已故' : node.onScene ? ' · 在场' : ' · 离场') + ' · 好感 ' + (node.favor ?? 0))
              + (node.record?.realm ? '\n' + node.record.realm : '');
            const open = !!node.record && !!onSelect;
            const activate = () => open ? onSelect(node.id) : locate(node.id);
            return <g data-rg-node={node.id} key={node.id} className="rg-node" transform={'translate(' + rounded(p) + ')'}
              role="button" tabIndex={0} aria-label={open ? '查看' + nameOf(node) + '的档案' : '以' + nameOf(node) + '为中心'}
              opacity={hover && !near.has(node.id) ? .27 : node.isDead ? .66 : 1}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } }}
              onFocus={() => setHover(node.id)} onBlur={() => setHover('')}
              onMouseEnter={() => setHover(node.id)} onMouseLeave={() => setHover('')}
              onClick={() => { if (!dragged.current) activate(); }}>
              <title>{title}</title>
              <Medal node={node} main={focus.id === node.id} avatar={node.isPlayer ? playerAvatar : node.record?.avatar} spacious={roomy}/>
            </g>;
          })}
        </g>
      </svg>
    </div>
  </div>;
}
