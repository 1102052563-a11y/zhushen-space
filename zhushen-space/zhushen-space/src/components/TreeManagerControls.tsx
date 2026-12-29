import { useState, type ReactNode } from 'react';
import type { TreeDef } from '../store/skillTreeStore';
import Icon from './SettingsIcon';
import './TreeManager.css';

interface TemplateProps {
  craft?: boolean;
  tree?: TreeDef;
  trees: TreeDef[];
  active?: string;
  onSelect: (id: string) => void;
  onTitle: (title: string) => void;
  onNew: () => void;
  onImport: () => void;
  onExport: () => void;
  onDelete: () => void;
  onValidate: () => void;
  onActivate?: () => void;
}

export function TreeTemplates({ craft, tree, trees, active, onSelect, onTitle, onNew, onImport, onExport,
  onDelete, onValidate, onActivate }: TemplateProps) {
  return <section className="tm-templates">
    <div className="tm-heading">
      <svg width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" aria-hidden="true">
        <path d="m18 4 14 14-14 14L4 18 18 4Z" opacity=".38" />
        <path d="M18 6v22m-9-12 9 8 9-8M9 16l9-4 9 4" strokeWidth="1.5" />
        <path d="m18 7 4 5-4 5-4-5Z" fill="currentColor" />
        <circle cx="9" cy="16" r="2.3" fill="currentColor" /><circle cx="27" cy="16" r="2.3" fill="currentColor" />
      </svg>
      <div>
        <h2>{craft ? '配方星图' : '职业技能树'}</h2>
        <p>{craft ? '在副职业面板学习配方，保留各门手艺的独立进度。' : '设置技能、天赋和属性奖励，选择主角使用的技能树。'}</p>
      </div>
      {tree && <span className="tm-count">{tree.branches.length} 流派 · {tree.nodes.length} 节点</span>}
    </div>
    <div className="tm-selector">
      <label>编辑模板
        <select disabled={!trees.length} value={tree?.id ?? ''} onChange={e => onSelect(e.target.value)}>
          {!trees.length && <option value="">暂无模板</option>}
          {trees.map(t => <option key={t.id} value={t.id}>{t.title || t.profession}{t.source === 'builtin' ? '（内置）' : ''}{t.id === active ? ' · 当前' : ''}</option>)}
        </select>
      </label>
      {tree && <label>显示标题<input value={tree.title ?? ''} placeholder={tree.profession}
        onChange={e => onTitle(e.target.value)} /></label>}
      {onActivate && tree && (tree.id === active
        ? <span className="tm-active">✓ 游戏中生效</span>
        : <button type="button" className="tm-primary" onClick={onActivate}>设为当前树</button>)}
    </div>
    <div className="tm-actions">
      <button type="button" onClick={onNew}>＋ 新建</button>
      <button type="button" onClick={onImport} title={craft ? '导入 .subtree.json' : '导入 .tree.json'}>导入</button>
      <button type="button" disabled={!tree} onClick={onExport}>导出</button>
      <button type="button" disabled={!tree} onClick={onValidate}>校验</button>
      <button type="button" disabled={!tree} onClick={onDelete} className="tm-danger">删除</button>
    </div>
  </section>;
}

interface GeneratorProps {
  craft?: boolean;
  empty: boolean;
  busy: boolean;
  onGenerate: () => void;
  profession: string;
  setProfession: (s: string) => void;
  branches: string;
  setBranches: (s: string) => void;
  source: string;
  setSource: (s: string) => void;
  description: string;
  setDescription: (s: string) => void;
  web: boolean;
  setWeb: (on: boolean) => void;
  children?: ReactNode;
}

export function TreeGeneration({ craft, empty, busy, onGenerate, profession, setProfession, branches, setBranches,
  source, setSource, description, setDescription, web, setWeb, children }: GeneratorProps) {
  const max = craft ? 10 : 12;
  const generate = craft ? '生成配方星图' : '生成技能树';
  return <details className="tm-generation" open={empty}>
    <summary><Icon name="pen" />AI {generate}<Icon name="right" size={15} /></summary>
    <form onSubmit={e => { e.preventDefault(); if (!busy) onGenerate(); }}>
      <div className="tm-fields">
        <label>{craft ? '副职业名' : '职业名'}
          <input value={profession} onChange={e => setProfession(e.target.value)} required
            placeholder={craft ? '炼金术、锻造、烹饪' : '枪械师、元素法师'} />
        </label>
        <label>流派数（2–{max}）
          <input type="number" inputMode="numeric" min={2} max={max} value={branches} onChange={e => setBranches(e.target.value)}
            onBlur={() => setBranches(String(Math.max(2, Math.min(max, parseInt(branches, 10) || (craft ? 3 : 4)))))} />
        </label>
        <label>风格参考（选填）<input value={source} onChange={e => setSource(e.target.value)} placeholder="作品、角色或世界观" /></label>
      </div>
      <label>{craft ? '手艺描述（选填）' : '职业描述（选填）'}
        <textarea rows={2} value={description} onChange={e => setDescription(e.target.value)}
          placeholder={craft ? '描述专精方向、常用材料和招牌产物' : '描述流派方向、招牌能力和战斗风格'} />
      </label>
      <div className="tm-switches">{children}
        <label><input type="checkbox" checked={web} onChange={e => setWeb(e.target.checked)} />
          <span>联网搜索<small>需要接口支持 Google 搜索</small></span>
        </label>
      </div>
      <div className="tm-run">
        <p>{craft ? '先规划流派，再分批补全材料与产物。生成后默认展示新星图。' : '先规划流派，再分批生成技能。完成后自动设为主角当前技能树。'}</p>
        <button type="submit" className="tm-primary" disabled={busy}>{busy ? '生成中…' : generate}</button>
      </div>
    </form>
  </details>;
}

export function TreeFeedback({ message, valid, busy }: {
  message: string;
  valid: { errors: string[]; warnings: string[] } | null;
  busy: boolean;
}) {
  const issues = valid && (valid.errors.length || valid.warnings.length);
  return <>
    {message && <p className="tm-message" role="status" data-busy={busy}>{message}</p>}
    {!!issues && valid && <details className="tm-issues" open={!!valid.errors.length}>
      <summary>校验结果 · {valid.errors.length} 项错误，{valid.warnings.length} 条提醒</summary>
      {valid.errors.map((e, i) => <p className="tm-error" key={'e' + i}>{e}</p>)}
      {valid.warnings.map((w, i) => <p key={'w' + i}>{w}</p>)}
    </details>}
  </>;
}

interface CanvasProps {
  tree: TreeDef;
  onAdd: () => void;
  onConnect: () => void;
  onLayout: () => void;
  connect: boolean;
  from?: string;
  zoom: number;
  zoomAt: (value: number) => void;
  fit: () => void;
}

export function TreeTools({ tree, onAdd, onConnect, onLayout, connect, from, zoom, zoomAt, fit }: CanvasProps) {
  return <>
    <div className="tm-tools">
      <button type="button" onClick={onAdd}>＋ 加节点</button>
      <button type="button" aria-pressed={connect} onClick={onConnect}>连线模式</button>
      <button type="button" onClick={onLayout}>整理布局</button>
      <div className="tm-zoom">
        <button type="button" aria-label="缩小" disabled={zoom <= .1} onClick={() => zoomAt(Math.max(.1, +(zoom - .2).toFixed(2)))}>−</button>
        <button type="button" title="重置缩放" onClick={() => zoomAt(1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" aria-label="放大" disabled={zoom >= 3} onClick={() => zoomAt(Math.min(3, +(zoom + .2).toFixed(2)))}>＋</button>
        <button type="button" onClick={fit}>全图</button>
      </div>
    </div>
    <p className="tm-guide" data-connect={connect}>
      {connect ? from ? '已选「' + tree.nodes.find(n => n.id === from)?.name + '」，再选一个后续节点。' : '先点前置节点，再点后续节点。再次点「连线模式」退出。'
        : '点空白处添加节点，拖动节点调整位置，拖动画布平移。'}
    </p>
  </>;
}

interface RewriteProps {
  tree: TreeDef;
  selected?: string;
  select: (id: string) => void;
  picks: Set<string>;
  toggle: (id: string) => void;
  clear: () => void;
  request: string;
  setRequest: (s: string) => void;
  busy: boolean;
  onRewrite: () => void;
  craft?: boolean;
}

export function TreeRewrite({ tree, selected, select, picks, toggle, clear, request, setRequest, busy, onRewrite, craft }: RewriteProps) {
  const [expanded, setExpanded] = useState(false);
  return <section className="tm-rewrite">
    <label>节点检视
      <select disabled={!tree.nodes.length} value={selected ?? ''} onChange={e => select(e.target.value)}>
        <option value="">{tree.nodes.length ? '选择节点或点击星图' : '请先添加节点'}</option>
        {tree.nodes.map(n => <option key={n.id} value={n.id}>{n.name} · {tree.branches.find(b => b.id === n.branch)?.name}</option>)}
      </select>
    </label>
    <div className="tm-actions">
      {selected && <button type="button" aria-pressed={picks.has(selected)}
        onClick={() => { toggle(selected); setExpanded(true); }}>
        {picks.has(selected) ? '✓ 已加入重写' : '加入重写'}</button>}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        AI 重写{craft ? '配方' : '节点'}（{picks.size}）
      </button>
    </div>
    {expanded && <>
      {!picks.size ? <p>选中节点后点击「加入重写」，可连续添加多个节点。</p>
        : <div className="tm-picks">
          {[...picks].map(id => <button type="button" key={id} onClick={() => toggle(id)}>
            {tree.nodes.find(n => n.id === id)?.name ?? id} ×
          </button>)}
          <button type="button" onClick={clear}>清空</button>
        </div>}
      <label>重写要求
        <textarea rows={2} value={request} onChange={e => setRequest(e.target.value)}
          placeholder={craft ? '例如，改为群体治疗药剂' : '例如，改为火属性爆发技能'} />
      </label>
      <button type="button" className="tm-primary" disabled={busy || !picks.size || !request.trim()} onClick={onRewrite}>
        {busy ? '重写中…' : '重写选中的 ' + picks.size + ' 个节点'}
      </button>
    </>}
  </section>;
}
