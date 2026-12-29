import { useEffect, useRef, useState } from 'react';
import { useSubProfTree } from '../store/subProfTreeStore';
import { validateTree, autoLayout, defaultCost, treeBounds } from '../systems/skillTree';
import { resolveTreeApiChain } from '../store/settingsStore';
import { buildTreePlan, treePlanRequest, treeDetailRequest, type TreeRequest } from '../systems/treePlan';
import { apiChatFallback } from '../systems/apiChat';
import { generationScope, reportGenerationFailure } from '../systems/generationDiagnostics';
import { parseLastObjectReply } from '../systems/modelJson';
import { SUBPROFTREE_STRUCT_PROMPT, SUBPROFTREE_RECIPE_PROMPT, SUBPROFTREE_NODES_PROMPT } from '../promptRules';
import SharedFeatureApi from './SharedFeatureApi';
import { useTreeViewport } from './useTreeViewport';
import { TreeFeedback, TreeGeneration, TreeRewrite, TreeTemplates, TreeTools } from './TreeManagerControls';
import TreeCanvas from './TreeCanvas';

/* 副职业树编辑器（设置→变量管理→副职业设置）：可视化加点/连线/自定义配方 + AI 两阶段生成一棵「配方星图」。
   与技能树编辑器同构，区别：节点解锁的是【配方】(图纸/药方…)、全程无六维属性、与技能树共用生成接口。 */

const inputCls = 'w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-slate-200 outline-none focus:border-god/50';
const labelCls = 'text-[11px] font-mono text-dim/50';

function download(name: string, data: string) {
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SubProfTreeManager() {
  const trees = useSubProfTree((s) => s.trees);
  const activeId = useSubProfTree(s => s.progress.B1?.activeTreeId);
  const st = useSubProfTree.getState();
  const treeList = Object.values(trees);

  const [editId, setEditId] = useState<string | undefined>(activeId && trees[activeId] ? activeId : treeList[0]?.id);
  const tree = editId ? trees[editId] : undefined;
  const [selId, setSelId] = useState<string | undefined>(undefined);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | undefined>(undefined);
  const [msg, setMsg] = useState('');
  const [valid, setValid] = useState<{ errors: string[]; warnings: string[] } | null>(null);
  const [genProf, setGenProf] = useState('');
  const [genRef, setGenRef] = useState('');
  const [genDesc, setGenDesc] = useState('');
  const [genBranches, setGenBranches] = useState('3');
  const [webSearch, setWebSearch] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [pickIds, setPickIds] = useState<Set<string>>(new Set());   // AI 单独/批量重写：选中的已生成配方节点 id
  const [nodeReq, setNodeReq] = useState('');                        // 对选中配方节点的重写要求
  const [nodeBusy, setNodeBusy] = useState(false);
  const { scrollRef, zoom, zoomAt, fit } = useTreeViewport(tree, selId);
  const fileRef = useRef<HTMLInputElement>(null);

  const panRef = useRef<{ cx: number; cy: number; sl: number; st: number; active: boolean } | null>(null);
  const didPanRef = useRef(false);
  const [grabbing, setGrabbing] = useState(false);

  useEffect(() => { if ((!editId || !trees[editId]) && treeList.length) setEditId(treeList[0].id); }, [treeList.length]); // eslint-disable-line

  // 生成过程中持续显示进度，完成后再计时，避免上一条提示提前清空新消息。
  const flash = setMsg;
  useEffect(() => {
    if (!msg || nodeBusy || genBusy) return;
    const id = setTimeout(() => setMsg(''), 6000);
    return () => clearTimeout(id);
  }, [msg, nodeBusy, genBusy]);
  useEffect(() => {
    setPickIds(new Set()); setNodeReq(''); setConnectMode(false); setConnectFrom(undefined);
  }, [editId]);
  const selNode = tree?.nodes.find((n) => n.id === selId);

  const newTree = () => {
    const t = autoLayout(validateTree({ profession: '新副职业', title: '新副职业·配方星图', recipeLabel: '配方', category: '制造', branches: [{ id: 'br_1', name: '流派一' }], nodes: [], source: 'manual' }).tree);
    setValid(null); st.upsertTree(t); setEditId(t.id); setSelId(undefined); flash('已新建空白副职业树');
  };
  const delTree = () => {
    if (!tree) return;
    if (!window.confirm(`删除副职业树「${tree.title || tree.profession}」？`)) return;
    setValid(null); st.removeTree(tree.id);
    const rest = Object.values(useSubProfTree.getState().trees);
    setEditId(rest[0]?.id); setSelId(undefined);
  };
  const exportTree = () => { if (tree) download(`${tree.profession || 'subtree'}.subtree.json`, JSON.stringify(tree, null, 2)); };
  const importTree = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const raw = JSON.parse(String(r.result));
        const v = validateTree(raw);
        if (!v.ok) { flash('导入失败：' + v.errors[0]); return; }
        const t = autoLayout(v.tree);
        st.upsertTree(t); setEditId(t.id); setSelId(undefined);
        flash(v.warnings.length ? `已导入（${v.warnings.length} 条提醒）` : '已导入模板');
        setValid({ errors: v.errors, warnings: v.warnings });
      } catch { flash('导入失败：JSON 解析错误'); }
    };
    r.readAsText(f); e.target.value = '';
  };
  const doValidate = () => { if (tree) { const v = validateTree(tree); setValid({ errors: v.errors, warnings: v.warnings }); flash(v.ok ? '校验通过' : `${v.errors.length} 个错误`); } };

  const aiGen = async () => {
    const prof = genProf.trim();
    if (!prof) { flash('先填一个副职业名'); return; }
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const error = '请先展开本页的共享接口设置，选择可用接口。';
      reportGenerationFailure({ label: '副职业 · 规划结构', stage: '配置', error });
      flash(error); return;
    }
    const ref = genRef.trim(); const desc = genDesc.trim();
    const nBr = Math.max(2, Math.min(10, parseInt(genBranches, 10) || 3));
    const searchExtra = webSearch ? { tools: [{ google_search: {} }] } : undefined;
    const GEN_MAX_TOKENS = 80000;
    const call = async (promptTask: 'recipeTreePlan' | 'recipeTreeFill', sys: string, user: string, useSearch: boolean) => {
      const base = { max_tokens: GEN_MAX_TOKENS };
      const withSearch = useSearch ? { ...base, ...searchExtra } : base;
      const once = (extra: Record<string, unknown>) => apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }], { promptTask, timeoutMs: 150000, extra });
      try { return await once(withSearch); }
      catch (e) { if (!useSearch) throw e; return await once(base); }
    };
    const normName = (x: any) => String(x ?? '').replace(/[\s·•・\-—_,，.。、|｜【】（）()]/g, '').toLowerCase();

    const planTrace = generationScope('副职业 · 规划结构');
    setGenBusy(true);
    try {
      flash('① 正在规划专精与配方路线…');
      const request: TreeRequest = { type: 'recipe', profession: prof, count: nBr, ref, desc };
      const { content: c1 } = planTrace.watch(await call('recipeTreePlan', SUBPROFTREE_STRUCT_PROMPT, treePlanRequest(request), !!webSearch));
      const structure = parseLastObjectReply(c1);
      if (structure === undefined) throw Error('未能解析结构 JSON，请检查返回是否完整');
      const raw1 = buildTreePlan(structure, request);
      const rawNodes = raw1.nodes;
      const recipeNodes = rawNodes.filter(n => n.kind !== 'minor' && !n.sink && !n.socket);
      if (!recipeNodes.length) planTrace.fail('结构中没有可详写的配方节点');
      const byId = new Map<string, any>(); const byName = new Map<string, any>();
      const BATCH = 12;
      const batches: (typeof rawNodes)[] = [];
      for (let i = 0; i < recipeNodes.length; i += BATCH) batches.push(recipeNodes.slice(i, i + BATCH));
      for (let bi = 0; bi < batches.length; bi++) {
        flash(`② 详写配方中… 第 ${bi + 1}/${batches.length} 批（共 ${recipeNodes.length} 张配方）`);
        const recipeMsg = treeDetailRequest(raw1, request, batches[bi]);
        const batchTrace = generationScope('副职业 · 详写配方 ' + (bi + 1) + '/' + batches.length);
        try {
          const { content: c2 } = batchTrace.watch(await call('recipeTreeFill', SUBPROFTREE_RECIPE_PROMPT, recipeMsg, !!webSearch));
          const raw2: any = parseLastObjectReply(c2);
          if (raw2 === undefined) throw Error('未能解析配方详写 JSON，请检查返回是否完整');
          const arr = Array.isArray(raw2?.recipes) ? raw2.recipes : (Array.isArray(raw2) ? raw2 : []);
          if (!arr.length) throw Error('未返回有效的 recipes 数组');
          for (const s of arr) {
            if (!s || typeof s !== 'object') continue;
            if (s.id) byId.set(String(s.id), s);
            const nm = s.recipe?.name ?? s.name;
            if (nm) byName.set(normName(nm), s);
          }
          const incomplete = batches[bi].filter(n => {
            const row = byId.get(n.id) || byName.get(normName(n.name));
            const recipe = row?.recipe ?? row;
            return !arr.includes(row) || !recipe?.materials || !recipe?.output;
          });
          if (incomplete.length) batchTrace.fail('未匹配到配方或缺少材料、产物：' + incomplete.map(n => n.name + '(' + n.id + ')').join('、'));
        } catch (error) {
          batchTrace.fail(error); // 保留已匹配的部分，继续后续批次。
        }
      }

      let mergedCnt = 0;
      const mergedNodes = rawNodes.map((n) => {
        if (n.kind === 'minor' || n.socket || n.sink) return n;
        const s = byId.get(String(n.id)) || byName.get(normName(n.name));
        const rec = s?.recipe ?? (s && (s.materials || s.output) ? s : undefined);
        if (rec && (rec.materials || rec.output || rec.name)) {
          mergedCnt++;
          const oneLiner = String(rec.output || rec.desc || '').trim();
          return { ...n, grants: { recipe: { name: n.name, tier: rec.tier, materials: rec.materials, output: rec.output, desc: rec.desc } }, desc: n.desc || (oneLiner ? oneLiner.slice(0, 60) : n.desc) };
        }
        return n;
      });
      const v = validateTree({ ...raw1, nodes: mergedNodes, source: 'ai' });
      if (!v.ok) {
        planTrace.fail('生成的树有误：' + v.errors.join('；'));
        setValid({ errors: v.errors, warnings: v.warnings }); flash('生成的树有误：' + v.errors[0]); return;
      }
      const t = autoLayout(v.tree);
      st.upsertTree(t);
      // 与技能树一致，打开副职业时直接查看刚生成的树，保留其余树的学习记录。
      st.setActiveTree('B1', t.id);
      setEditId(t.id); setSelId(undefined);
      const filled = t.nodes.filter((n) => n.grants?.recipe).length;
      const missing = recipeNodes.length - mergedCnt;
      const extra: string[] = [];
      if (t.branches.length !== nBr) extra.push(`流派数 ${t.branches.length}（要求 ${nBr}）`);
      if (extra.length) planTrace.fail(extra.join('；'));
      if (missing > 0) extra.push(`${missing}/${recipeNodes.length} 张配方未详写成功（可重新生成、或对该节点单独补）`);
      setValid({ errors: [], warnings: [...v.warnings, ...extra] });
      flash(`已生成（${t.nodes.length}节点 / ${t.branches.length}流派 / ${filled}张配方）${extra.length ? '·' + extra.join('；') : '，可继续编辑'}`);
    } catch (e: any) {
      planTrace.fail(e);
      flash('生成失败：' + (e?.message || String(e)));
    } finally { setGenBusy(false); }
  };

  // ── AI 单独/批量重写选中配方节点（与整树生成共用接口，独立提示词，只改选中节点）──
  const togglePick = (id: string) => setPickIds((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const callSubproftree = async (sys: string, user: string) => {
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const error = new Error('请先展开本页的共享接口设置，选择可用接口。');
      reportGenerationFailure({ label: '副职业 · 重写节点', stage: '配置', error });
      throw error;
    }
    const base = { max_tokens: 80000 };
    const searchExtra = webSearch ? { tools: [{ google_search: {} }] } : undefined;
    const once = (extra: Record<string, unknown>) => apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }], { promptTask: 'recipeTreeRewrite', timeoutMs: 150000, extra });
    try { return await once(webSearch ? { ...base, ...searchExtra } : base); }
    catch (e) { if (!webSearch) throw e; return await once(base); }
  };
  const aiGenNodes = async () => {
    if (!tree) return;
    const ids = [...pickIds].filter((id) => tree.nodes.some((n) => n.id === id));
    if (!ids.length) { flash('先选中要重写的节点，再点击「加入重写」'); return; }
    const req = nodeReq.trim();
    if (!req) { flash('先写一句对这些配方的要求'); return; }
    const rewriteTrace = generationScope('副职业 · 重写节点');
    setNodeBusy(true);
    try {
      flash(`正在重写选中的 ${ids.length} 个配方节点…`);
      const branchName = (bid: string) => tree.branches.find((b) => b.id === bid)?.name || bid;
      const picked = ids.map((id) => tree.nodes.find((n) => n.id === id)!);
      const payload = picked.map((n) => ({
        id: n.id, name: n.name, kind: n.kind, 流派: branchName(n.branch),
        当前配方: n.grants?.recipe ? n.grants.recipe : undefined,
        当前说明: n.desc,
      }));
      const ctx = JSON.stringify({ 副职业: tree.profession, 配方叫法: tree.recipeLabel || '配方', 流派: tree.branches.map((b) => ({ id: b.id, name: b.name })) });
      const userMsg = `副职业上下文：${ctx}\n\n主角的要求：${req}\n\n请【只重写】以下 ${picked.length} 个配方节点（按 id 一一对应、覆盖全部）：\n${JSON.stringify(payload)}`;
      const { content: c } = rewriteTrace.watch(await callSubproftree(SUBPROFTREE_NODES_PROMPT, userMsg));
      const raw: any = parseLastObjectReply(c);
      const arr: any[] = Array.isArray(raw?.nodes) ? raw.nodes : (Array.isArray(raw) ? raw : (Array.isArray(raw?.recipes) ? raw.recipes : []));
      if (!arr.length) {
        rewriteTrace.fail(raw === undefined ? '未能解析节点重写 JSON，请检查返回是否完整' : '未返回有效的 nodes 数组');
        flash('未返回有效节点，可重试'); return;
      }
      const norm = (x: any) => String(x ?? '').replace(/[\s·•・\-—_,，.。、|｜【】（）()]/g, '').toLowerCase();
      const byId = new Map<string, any>(); const byName = new Map<string, any>();
      for (const a of arr) { if (!a || typeof a !== 'object') continue; if (a.id) byId.set(String(a.id), a); const nm = a.name ?? a.recipe?.name; if (nm) byName.set(norm(nm), a); }
      let cnt = 0;
      const missing: string[] = [];
      const updated = tree.nodes.map((n) => {
        if (!pickIds.has(n.id)) return n;
        const a = byId.get(n.id) || byName.get(norm(n.name));
        if (!a || typeof a !== 'object') { missing.push(n.name + '(' + n.id + ')'); return n; }
        if (!(a.recipe || a.materials || a.output || a.kind || (typeof a.name === 'string' && a.name.trim()) || (typeof a.desc === 'string' && a.desc.trim()))) {
          missing.push(n.name + '(' + n.id + '，未给出重写内容)');
        }
        cnt++;
        const newKind = ['minor', 'medium', 'major', 'capstone'].includes(a.kind) ? a.kind : n.kind;
        const rec = a.recipe ?? ((a.materials || a.output) ? a : undefined);
        const grants = rec && (rec.materials || rec.output || rec.name)
          ? { recipe: { name: rec.name || n.name, tier: rec.tier, materials: rec.materials, output: rec.output, desc: rec.desc } }
          : n.grants;
        return {
          ...n,
          name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : n.name,
          kind: newKind,
          cost: newKind !== n.kind ? defaultCost(newKind) : n.cost,
          grants,
          desc: typeof a.desc === 'string' && a.desc.trim() ? a.desc.trim() : n.desc,
        };
      });
      if (missing.length) rewriteTrace.fail('返回的节点未匹配所选 id、名称或缺少重写内容：' + missing.join('、'));
      if (!cnt) { flash('返回的节点对不上所选 id/名称，可重试'); return; }
      const v = validateTree({ ...tree, nodes: updated, source: tree.source });   // 复用引擎规则；不重排版保留布局
      if (!v.ok) {
        rewriteTrace.fail('重写结果有误：' + v.errors.join('；'));
        setValid({ errors: v.errors, warnings: v.warnings }); flash('重写结果有误：' + v.errors[0]); return;
      }
      st.upsertTree(v.tree);
      setValid({ errors: [], warnings: v.warnings });
      flash(`已重写 ${cnt}/${ids.length} 个配方节点` + (cnt < ids.length ? '（部分未匹配，可重试）' : '，可继续编辑'));
    } catch (e: any) {
      rewriteTrace.fail(e);
      flash('重写失败：' + (e?.message || String(e)));
    } finally { setNodeBusy(false); }
  };

  const addNodeCenter = () => {
    if (!tree) return;
    const { w, h } = treeBounds(tree);
    const j = () => Math.round((Math.random() - 0.5) * 80);
    const id = st.addNode(tree.id, { x: Math.round(w / 2) + j(), y: Math.round(h / 2) + j(), name: '新节点', branch: tree.branches[0]?.id ?? '' });
    if (id) { setSelId(id); setConnectMode(false); setConnectFrom(undefined); }
  };
  const onBlankClick = (x: number, y: number) => {
    if (didPanRef.current) { didPanRef.current = false; return; }
    if (!tree || connectMode) return;
    const id = st.addNode(tree.id, { x, y, name: '新节点', branch: tree.branches[0]?.id ?? '' });
    if (id) setSelId(id);
  };
  const onCanvasPointerDown = (e: React.PointerEvent) => {
    didPanRef.current = false;
    if ((e.target as Element)?.closest?.('[data-node]')) return;
    const el = scrollRef.current; if (!el) return;
    panRef.current = { cx: e.clientX, cy: e.clientY, sl: el.scrollLeft, st: el.scrollTop, active: false };
  };
  const onCanvasPointerMove = (e: React.PointerEvent) => {
    const p = panRef.current, el = scrollRef.current;
    if (!p || !el) return;
    const dx = e.clientX - p.cx, dy = e.clientY - p.cy;
    if (!p.active) {
      if (Math.hypot(dx, dy) < 5) return;
      p.active = true; didPanRef.current = true; setGrabbing(true);
      try { el.setPointerCapture(e.pointerId); } catch { /* 合成事件忽略 */ }
    }
    el.scrollLeft = p.sl - dx; el.scrollTop = p.st - dy;
  };
  const endCanvasPan = (e: React.PointerEvent) => {
    const p = panRef.current; panRef.current = null;
    if (p?.active) { setGrabbing(false); try { scrollRef.current?.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ } }
  };
  const onNodeClick = (id: string) => {
    if (!tree) return;
    if (connectMode) {
      if (!connectFrom) { setConnectFrom(id); return; }
      if (id !== connectFrom) { const ok = st.addEdge(tree.id, connectFrom, id); flash(ok ? '已连线' : '连线失败（会成环或已存在）'); }
      setConnectFrom(undefined); return;
    }
    setSelId(id);
  };

  const patchNode = (patch: any) => { if (tree && selId) st.updateNode(tree.id, selId, patch); };
  const setRecipe = (patch: any) => {
    if (!selNode) return;
    const cur = selNode.grants?.recipe ?? { name: selNode.name };
    patchNode({ grants: { recipe: { ...cur, ...patch } } });
  };
  const clearRecipe = () => patchNode({ grants: {} });

  return (
    <div className="tm-manager" data-craft={true}>
      <TreeTemplates craft tree={tree} trees={treeList} active={activeId}
        onSelect={id => { setEditId(id); setSelId(undefined); setValid(null); setMsg(''); }}
        onTitle={title => tree && st.updateTreeMeta(tree.id, { title })}
        onNew={newTree} onImport={() => fileRef.current?.click()} onExport={exportTree}
        onDelete={delTree} onValidate={doValidate} />
      <input ref={fileRef} type="file" accept=".json,.subtree.json" className="hidden" onChange={importTree} />
      <SharedFeatureApi group="trees" />
      <TreeGeneration craft empty={!tree} busy={genBusy} onGenerate={aiGen}
        profession={genProf} setProfession={setGenProf} branches={genBranches} setBranches={setGenBranches}
        source={genRef} setSource={setGenRef} description={genDesc} setDescription={setGenDesc}
        web={webSearch} setWeb={setWebSearch} />
      <TreeFeedback message={msg} valid={valid} busy={genBusy || nodeBusy} />
      {!tree ? <p className="tm-empty">可新建空白模板，或导入 .subtree.json 文件。</p> : (
        <div className="tm-editor">
          <div className="tm-map">
            <TreeTools tree={tree} onAdd={addNodeCenter} onLayout={() => st.relayout(tree.id)}
              connect={connectMode} from={connectFrom} zoom={zoom} zoomAt={zoomAt} fit={fit}
              onConnect={() => { setConnectMode(v => !v); setConnectFrom(undefined); }} />
            <div ref={scrollRef}
              className="tm-canvas" data-grabbing={grabbing}
              onPointerDown={onCanvasPointerDown} onPointerMove={onCanvasPointerMove}
              onPointerUp={endCanvasPan} onPointerLeave={endCanvasPan} onPointerCancel={endCanvasPan}>
              <TreeCanvas tree={tree} ranks={EMPTY_RANKS} availableIds={EMPTY} mode="edit" selectedId={selId} connectFrom={connectFrom}
                onNodeClick={onNodeClick} onNodeMove={(id, x, y) => st.moveNode(tree.id, id, x, y)} onBlankClick={onBlankClick} zoom={zoom} />
            </div>
          </div>
          <div className="tm-side">
            <TreeRewrite craft key={tree.id} tree={tree} selected={selId} select={id => setSelId(id || undefined)}
              picks={pickIds} toggle={togglePick} clear={() => setPickIds(new Set())}
              request={nodeReq} setRequest={setNodeReq} busy={nodeBusy} onRewrite={aiGenNodes} />
            {selNode && (
              <div className="tm-node space-y-2">
                <div className="flex items-center justify-between">
                  <span className="tm-title">节点设置</span>
                  <button className="tm-danger" onClick={() => {
                    st.removeNode(tree.id, selNode.id);
                    setSelId(undefined);
                    if (pickIds.has(selNode.id)) togglePick(selNode.id);
                    if (connectFrom === selNode.id) setConnectFrom(undefined);
                  }}>删除节点</button>
                </div>
                <label className="block space-y-0.5"><span className={labelCls}>名称</span>
                  <input className={inputCls} value={selNode.name} onChange={(e) => patchNode({ name: e.target.value })} /></label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-0.5"><span className={labelCls}>流派</span>
                    <select className={inputCls} value={selNode.branch} onChange={(e) => patchNode({ branch: e.target.value })}>
                      {tree.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select></label>
                  <label className="block space-y-0.5"><span className={labelCls}>类型</span>
                    <select className={inputCls} value={selNode.kind} onChange={(e) => { const kind = e.target.value as any; patchNode({ kind, cost: defaultCost(kind) }); }}>
                      <option value="minor">微星（基本功）</option><option value="medium">配方·基础</option><option value="major">配方·招牌</option><option value="capstone">配方·宗师级</option>
                    </select></label>
                  <label className="block space-y-0.5"><span className={labelCls}>层</span>
                    <input type="number" min={1} className={inputCls} value={selNode.layer} onChange={(e) => patchNode({ layer: Math.max(1, Number(e.target.value) || 1) })} /></label>
                  <label className="block space-y-0.5"><span className={labelCls}>潜能点花费/点</span>
                    <input type="number" min={0} className={inputCls} value={selNode.cost} onChange={(e) => patchNode({ cost: Math.max(0, Number(e.target.value) || 0) })} /></label>
                  <label className="block space-y-0.5 col-span-2"><span className={labelCls}>累计点数门槛（0 表示不限）</span>
                    <input type="number" min={0} className={inputCls} value={selNode.spentGate ?? ''} placeholder="0=无" onChange={(e) => { const v = Math.max(0, Math.floor(Number(e.target.value) || 0)); patchNode({ spentGate: v || undefined }); }} /></label>
                  {/* 副职业树已取消阶位限制：不再有「阶位 gate」字段（任何阶位都可学配方） */}
                </div>
                <label className="block space-y-0.5"><span className={labelCls}>说明</span>
                  <textarea rows={2} className={inputCls + ' resize-y'} value={selNode.desc ?? ''} onChange={(e) => patchNode({ desc: e.target.value })} /></label>

                <div className="space-y-1">
                  <span className={labelCls}>前置依赖（连线模式添加）</span>
                  {(selNode.prereqs ?? []).length === 0 && <div className="text-[12px] text-dim/40">无（起点）</div>}
                  {(selNode.prereqs ?? []).map((pid) => (
                    <div key={pid} className="flex items-center justify-between text-[12px] bg-void rounded px-2 py-0.5">
                      <span className="text-slate-300">{tree.nodes.find((n) => n.id === pid)?.name ?? pid}</span>
                      <button onClick={() => st.removeEdge(tree.id, pid, selNode.id)} className="text-dim/40 hover:text-blood">✕</button>
                    </div>
                  ))}
                </div>

                {/* 配方编辑（medium/major/capstone 节点解锁的配方）*/}
                <div className="pt-1 border-t border-edge/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className={labelCls}>解锁配方（微星可留空）</span>
                    {selNode.grants?.recipe && <button onClick={clearRecipe} className="text-[11px] text-dim/40 hover:text-blood">清除</button>}
                  </div>
                  <input className={inputCls} placeholder="配方名" value={selNode.grants?.recipe?.name ?? ''} onChange={(e) => setRecipe({ name: e.target.value })} />
                  <div className="grid grid-cols-2 gap-2">
                    <input className={inputCls} placeholder="档位(新手/熟练/专家/大师/宗师)" value={selNode.grants?.recipe?.tier ?? ''} onChange={(e) => setRecipe({ tier: e.target.value })} />
                    <input className={inputCls} placeholder="材料" value={selNode.grants?.recipe?.materials ?? ''} onChange={(e) => setRecipe({ materials: e.target.value })} />
                  </div>
                  <textarea rows={2} className={inputCls + ' resize-y'} placeholder="产物：成品名 + 效果" value={selNode.grants?.recipe?.output ?? ''} onChange={(e) => setRecipe({ output: e.target.value })} />
                  <input className={inputCls} placeholder="点评/背景（选填）" value={selNode.grants?.recipe?.desc ?? ''} onChange={(e) => setRecipe({ desc: e.target.value })} />
                </div>
              </div>
            )}

            {/* 树信息 */}
            <div className="border border-edge rounded-xl p-3 space-y-2">
              <span className="text-[12px] font-mono text-god">模板设置</span>
              <label className="block space-y-0.5"><span className={labelCls}>副职业名（配方归属）</span>
                <input className={inputCls} value={tree.profession} onChange={(e) => st.updateTreeMeta(tree.id, { profession: e.target.value })} /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-0.5"><span className={labelCls}>配方叫法</span>
                  <input className={inputCls} placeholder="图纸/药方/锻造图…" value={tree.recipeLabel ?? ''} onChange={(e) => st.updateTreeMeta(tree.id, { recipeLabel: e.target.value })} /></label>
                <label className="block space-y-0.5"><span className={labelCls}>大类</span>
                  <input className={inputCls} placeholder="制造/医疗/生活…" value={tree.category ?? ''} onChange={(e) => st.updateTreeMeta(tree.id, { category: e.target.value })} /></label>
              </div>
            </div>

            {/* 流派 */}
            <div className="border border-edge rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-mono text-god">流派管理</span>
                <button onClick={() => st.addBranch(tree.id, '')} className="text-[11px] text-god hover:underline">＋ 加流派</button>
              </div>
              {tree.branches.map((b) => (
                <div key={b.id} className="flex items-center gap-2">
                  <input type="color" aria-label={b.name + '颜色'} value={b.color} onChange={(e) => st.updateBranch(tree.id, b.id, { color: e.target.value })} className="w-6 h-6 rounded bg-transparent border border-edge cursor-pointer shrink-0" />
                  <input className={inputCls} aria-label="流派名称" value={b.name} onChange={(e) => st.updateBranch(tree.id, b.id, { name: e.target.value })} />
                  <button aria-label={'删除流派' + b.name} onClick={() => st.removeBranch(tree.id, b.id)} disabled={tree.branches.length <= 1} className="text-dim/40 hover:text-blood disabled:opacity-30 shrink-0">✕</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const EMPTY = new Set<string>();
const EMPTY_RANKS: Record<string, number> = {};
