import { useState, type ReactNode } from 'react';
import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { openSettingsPage } from '../systems/navBus';
import type { TreeDef } from '../store/skillTreeStore';
import TreePaths from './TreePaths';
import './TreeWorkspace.css';

interface DeskProps {
  craft?: boolean;
  professionTools?: ReactNode;
  tree?: TreeDef;
  trees: TreeDef[];
  progress: { unlocked: number; total: number };
  potential: number;
  status: string;
  controls: ReactNode;
  banner?: ReactNode;
  initialBook?: boolean;
  busy?: boolean;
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

export function TreeWorkspace({
  craft = false, tree, trees, progress, potential, status, controls, notice, rewards, recipeBook, recipeCount,
  selectedId, ranks, availableIds, highlightConstId, expressBranches, onTree, onSelect, onClose, children, banner, initialBook, busy, professionTools,
}: DeskProps) {
  const [book, setBook] = useState(!!initialBook);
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
  const bounds = progress.total > 0 ? progress.unlocked / progress.total : 0;

  return <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div data-sheet={craft ? 'SubProfession' : 'SkillTree'} role="dialog" aria-modal="true" aria-label={title}
      className="forge-desk forge-tree path-desk" data-craft={craft}>
      <header data-sheet-head="" className="path-head">
        <PanelMark id={icon} />
        <h2>{title}</h2>
        <select aria-label={label} disabled={!trees.length || book || busy} value={tree?.id ?? ''}
          onChange={e => { onTree(e.target.value); onSelect(); show(undefined); }}>
          {!trees.length && <option value="">暂无{label}</option>}
          {trees.map(t => <option key={t.id} value={t.id}>{t.title || t.profession}</option>)}
        </select>
        <div className="path-stats">
          <span>{status}</span>
          <span>已点亮 <b>{progress.unlocked}</b> / {progress.total}</span>
          <i aria-hidden="true"><i style={{width: bounds*100+'%'}} /></i>
        </div>
        <button type="button" className="path-budget" aria-label="可用潜能及收支明细"
          aria-expanded={extra==='controls'} onClick={() => show(extra==='controls' ? undefined : 'controls')}>可用潜能 <b>{potential}</b></button>
        <button type="button" data-sheet-close="" title="关闭" aria-label="关闭" onClick={onClose}>✕</button>
      </header>
      {(tree || craft) && <div className="path-tools">
        <h3>{book ? '已学配方' : craft ? '配方星图' : '技能星图'}</h3>
        <div className="path-options">
          {professionTools}
          {craft && (book
            ? <button type="button" onClick={() => setBook(false)}>返回星图</button>
            : <button type="button" onClick={() => { show(undefined); onSelect(); setBook(true); }}>已学配方 <b>{recipeCount}</b></button>)}
          {rewards && <button type="button" aria-expanded={extra==='rewards'} onClick={() => show(extra==='rewards' ? undefined : 'rewards')}>星座奖励</button>}
          {tree && !book && <button type="button" aria-expanded={extra==='controls'} onClick={() => show(extra==='controls' ? undefined : 'controls')}>管理</button>}
        </div>
      </div>}
      {extra === 'controls' && <div className="path-settings">{controls}</div>}
      {!book && !extra && banner && <div className="path-banner">{banner}</div>}
      {extra === 'rewards' && rewards}
      {notice && !selected && <p className="path-notice" role="status">{notice}</p>}
      {book ? <div className="path-book">
        {recipeBook || <ForgeEmpty id="subProf" heading="还没有副职业">点亮配方节点即可习得副职业。
          <button className="forge-link" onClick={() => setBook(false)}>前往配方星图</button></ForgeEmpty>}
      </div> : !props ? <ForgeEmpty id={icon} heading={'还没有'+label}>
          创建或导入模板后，即可在这里分配潜能点。
          <button className="forge-link" onClick={() => openSettingsPage(craft ? 'subprof-manager' : 'skilltree-manager')}>打开{title}设置</button>
        </ForgeEmpty> : <div className="path-body">
        <TreePaths key={props.tree.id} {...props} craft={craft} />
        {selected && <aside key={tree?.id + '/' + selected.id} className="forge-node path-detail" aria-label="节点详情">
          <div className="path-detail-head"><span>{selected.prereqs?.length ? tree?.branches.find(b => b.id === selected.branch)?.name : '起点'} · 节点详情</span>
            <button type="button" className="forge-node-back" aria-label="收起节点详情" onClick={() => onSelect()}>收起详情</button>
          </div>
          {children}
          {!!parents.length && <div className="path-prereq"><p>前置节点</p>
            {parents.map(p => p && <button type="button" key={p.id} onClick={() => onSelect(p.id)}>
              {p.name} <span>{ranks[p.id] ? '已点亮' : '未点亮'} ›</span></button>)}
          </div>}
        </aside>}
      </div>}
    </div>
  </div>;
}
