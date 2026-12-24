import { useState, type ReactNode } from 'react';
import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { usePinchPanZoom } from '../systems/usePinchPanZoom';
import { openSettingsPage } from '../systems/navBus';
import type { TreeDef } from '../store/skillTreeStore';
import TreeCanvas, { TreeNodeList, type TreeCanvasProps } from './TreeCanvas';
import TreePaths from './TreePaths';
import './TreeWorkspace.css';

interface DeskProps {
  craft?: boolean;
  tree?: TreeDef;
  trees: TreeDef[];
  progress: { unlocked: number; total: number };
  potential: number;
  status: string;
  controls: ReactNode;
  notice: string;
  rewards?: ReactNode;
  recipeBook?: ReactNode;
  recipeCount?: number;
  selectedId?: string;
  ranks: Record<string, number>;
  availableIds: Set<string>;
  highlightConstId?: string;
  expressBranches?: Set<string>;
  onTree: (id: string) => void;
  onSelect: (id?: string) => void;
  onClose: () => void;
  children: ReactNode;
}

function OriginalMap(props: TreeCanvasProps) {
  const { scrollRef, zoom, grabbing, bind, zoomBy, reset } = usePinchPanZoom();
  return <div className="path-original">
    <div className="forge-atlas touch-none" ref={scrollRef} {...bind} style={{cursor: grabbing ? 'grabbing' : 'grab'}}>
      <TreeCanvas {...props} zoom={zoom} heightVh={64} />
    </div>
    <div className="path-zoom">
      <button type="button" aria-label="缩小" onClick={() => zoomBy(-0.2)}>−</button>
      <button type="button" aria-label="重置缩放" onClick={reset}>{Math.round(zoom*100)}%</button>
      <button type="button" aria-label="放大" onClick={() => zoomBy(0.2)}>＋</button>
    </div>
  </div>;
}

export function TreeWorkspace({
  craft = false, tree, trees, progress, potential, status, controls, notice, rewards, recipeBook, recipeCount,
  selectedId, ranks, availableIds, highlightConstId, expressBranches, onTree, onSelect, onClose, children,
}: DeskProps) {
  const [mode, change] = useState<'chart' | 'list' | 'original' | 'book'>('chart');
  const [extra, show] = useState<'controls' | 'rewards'>();
  const title = craft ? '副职业' : '技能树';
  const label = craft ? '副职业树' : '职业树';
  const icon = craft ? 'subProf' : 'skillTree';
  const selected = tree?.nodes.find(n => n.id === selectedId);
  const parents = selected?.prereqs?.map(pid => tree?.nodes.find(n => n.id === pid)) ?? [];
  const props = tree ? {
    tree, ranks, availableIds, selectedId, expressBranches, highlightConstId: extra === 'rewards' ? highlightConstId : undefined,
    onNodeClick: (id: string) => { onSelect(!id || selectedId === id ? undefined : id); if (extra === 'controls') show(undefined); },
  } : undefined;
  const book = mode === 'book';
  const switchMode = (next: typeof mode) => {
    if (next === 'book') { show(undefined); onSelect(); }
    change(next);
  };
  const bounds = progress.total > 0 ? progress.unlocked / progress.total : 0;

  return <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div data-sheet={craft ? 'SubProfession' : 'SkillTree'} role="dialog" aria-modal="true" aria-label={title}
      className="forge-desk forge-tree path-desk" data-craft={craft}>
      <header data-sheet-head="" className="path-head">
        <PanelMark id={icon} />
        <h2>{title}</h2>
        <select aria-label={label} disabled={!trees.length || book} value={tree?.id ?? ''}
          onChange={e => { onTree(e.target.value); onSelect(); show(undefined); }}>
          {!trees.length && <option value="">暂无{label}</option>}
          {trees.map(t => <option key={t.id} value={t.id}>{t.title || t.profession}</option>)}
        </select>
        <div className="path-stats">
          <span>{status}</span>
          <span>已点亮 <b>{progress.unlocked}</b> / {progress.total}</span>
          <i aria-hidden="true"><i style={{width: bounds*100+'%'}} /></i>
        </div>
        <div className="path-budget">可用潜能 <b>{potential}</b></div>
        <button type="button" data-sheet-close="" title="关闭" aria-label="关闭" onClick={onClose}>✕</button>
      </header>
      <div className="path-tools">
        <div className="forge-tree-view" role="group" aria-label="浏览方式">
          <button type="button" aria-pressed={mode==='chart'} onClick={() => switchMode('chart')}>
            <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 2l4 4-4 4-4-4ZM8 8l-4 5m8-5 4 5M2 13h4v4H2zm12 0h4v4h-4z"/></svg>星图</button>
          <button type="button" aria-pressed={mode==='list'} onClick={() => switchMode('list')}>
            <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M2 5h2m3 0h11M2 10h2m3 0h11M2 15h2m3 0h11"/></svg>列表</button>
          <button type="button" title="查看原始星图坐标，可平移缩放" aria-pressed={mode==='original'} onClick={() => switchMode('original')}>全景</button>
        </div>
        <div className="path-options">
          {craft && <button type="button" aria-pressed={book} onClick={() => switchMode(book ? 'chart' : 'book')}>已学配方 <b>{recipeCount}</b></button>}
          {rewards && <button type="button" aria-expanded={extra==='rewards'} onClick={() => show(extra==='rewards' ? undefined : 'rewards')}>星座奖励</button>}
          {tree && !book && <button type="button" aria-expanded={extra==='controls'} onClick={() => show(extra==='controls' ? undefined : 'controls')}>管理</button>}
        </div>
      </div>
      {extra === 'controls' && <div className="path-settings">{controls}</div>}
      {extra === 'rewards' && rewards}
      {notice && !selected && <p className="path-notice" role="status">{notice}</p>}
      {book ? <div className="path-book">
        {recipeBook || <ForgeEmpty id="subProf" heading="还没有副职业">点亮配方节点即可习得副职业。
          <button className="forge-link" onClick={() => change('chart')}>前往配方星图</button></ForgeEmpty>}
      </div> : !props ? <ForgeEmpty id={icon} heading={'还没有'+label}>
          创建或导入模板后，即可在这里分配潜能点。
          <button className="forge-link" onClick={() => openSettingsPage(craft ? 'subprof-manager' : 'skilltree-manager')}>打开{title}设置</button>
        </ForgeEmpty> : <div className="path-body">
        {mode === 'chart' ? <TreePaths key={props.tree.id} {...props} craft={craft} /> :
          mode === 'list' ? <TreeNodeList key={props.tree.id} {...props} /> : <OriginalMap key={props.tree.id} {...props} />}
        {selected && <aside key={selected.id} className="forge-node path-detail" aria-label="节点详情">
          <div className="path-detail-head"><span>{selected.prereqs?.length ? tree?.branches.find(b => b.id === selected.branch)?.name : '起点'} · 节点详情</span>
            <button type="button" className="forge-node-back" aria-label="收起节点详情" onClick={() => onSelect()}>收起详情</button>
          </div>
          {children}
          {!!parents.length && <div className="path-prereq"><p>前置节点</p>
            {parents.map(p => p && <button type="button" key={p.id} onClick={() => { onSelect(p.id); switchMode('chart'); }}>
              {p.name} <span>{ranks[p.id] ? '已点亮' : '未点亮'} ›</span></button>)}
          </div>}
        </aside>}
      </div>}
    </div>
  </div>;
}
