import { useEffect, useRef, useState } from 'react';
import { useSkillTree, type NodeGrants } from '../store/skillTreeStore';
import { ROAM_TREE_ID } from '../systems/roam';
import { MOLIAN_TREE_ID } from '../systems/molian';
import { MIEFA_TREE_ID } from '../systems/miefaTree';
import { useVisibleSkillTrees } from './useVisibleSkillTrees';
import { useCharacters } from '../store/characterStore';   // 读主角技能/天赋栏 → 挂到节点
import { validateTree, autoLayout, defaultCost, attrDeltaText, treeBounds, SKILLTREE_TUNING, clampRanksToMaxRank } from '../systems/skillTree';
import { TIERS } from '../systems/derivedStats';
import { ATTR_KEYS, ATTR_LABEL } from '../systems/attrBonus';
import { resolveTreeApiChain } from '../store/settingsStore';
import { buildTreePlan, treePlanRequest, treeDetailRequest, treeRewriteRequest, type TreeRequest } from '../systems/treePlan';
import { apiChatFallback } from '../systems/apiChat';
import { generationScope, reportGenerationFailure } from '../systems/generationDiagnostics';
import { parseLastObjectReply } from '../systems/modelJson';
import { SKILLTREE_STRUCT_PROMPT, SKILLTREE_SKILLS_PROMPT, SKILLTREE_NODES_PROMPT } from '../promptRules';
import { SkillEditForm, TraitEditForm } from './CharEditForms';
import SharedFeatureApi from './SharedFeatureApi';
import { useTreeViewport } from './useTreeViewport';
import { TreeFeedback, TreeGeneration, TreeRewrite, TreeTemplates, TreeTools } from './TreeManagerControls';
import TreeCanvas from './TreeCanvas';

/* 技能树编辑器（设置→变量管理→技能树）：可视化加点/连线/自定义技能，单棵树可导出分享。 */

const inputCls = 'w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-slate-200 outline-none focus:border-god/50';
const labelCls = 'text-[11px] font-mono text-dim/50';

/* 从主角技能/天赋栏拷一条挂到节点：去掉实例字段(id/addedAt)，只留模板字段 */
function stripInstance(o: any): any { if (!o || typeof o !== 'object') return o; const { id, addedAt, ...rest } = o; return rest; }

function download(name: string, data: string) {
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SkillTreeManager() {
  const { trees } = useVisibleSkillTrees();
  const activeId = useSkillTree((s) => s.progress['B1']?.activeTreeId);   // 主角当前生效的技能树 id（订阅→切换即刷新徽标）
  const b1Skills = useCharacters((s) => s.characters['B1']?.skills ?? []);   // 主角技能栏（供节点「从主角技能选」）
  const b1Traits = useCharacters((s) => s.characters['B1']?.traits ?? []);   // 主角天赋栏
  const st = useSkillTree.getState();
  const treeList = Object.values(trees).filter(t=>t.id!==ROAM_TREE_ID);

  const [editId, setEditId] = useState<string | undefined>(activeId && activeId!==ROAM_TREE_ID && trees[activeId] ? activeId : treeList[0]?.id);
  const tree = editId ? trees[editId] : undefined;
  const [selId, setSelId] = useState<string | undefined>(undefined);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFrom, setConnectFrom] = useState<string | undefined>(undefined);
  const [grantForm, setGrantForm] = useState<'skill' | 'trait' | null>(null);
  const [cstFormId, setCstFormId] = useState<string | null>(null);   // 正在编辑奖励的星座 id
  const [msg, setMsg] = useState('');
  const [valid, setValid] = useState<{ errors: string[]; warnings: string[] } | null>(null);
  const [genProf, setGenProf] = useState('');
  const [genRef, setGenRef] = useState('');
  const [genDesc, setGenDesc] = useState('');   // 主角对该职业的描述（喂给 AI 定调）
  const [genBranches, setGenBranches] = useState('4');   // 流派数量（字符串态·允许自由输入；用时再 clamp 到 2~12）
  const [genTierGate, setGenTierGate] = useState(true);  // 生成时是否给节点加阶位限制（关=任意阶位都可点·像副职业树）
  const [genTrunk, setGenTrunk] = useState(false);       // 主干式：先一条通用主干往上，再从主干顶端分出各流派（树状）
  const [webSearch, setWebSearch] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [pickIds, setPickIds] = useState<Set<string>>(new Set());   // AI 单独/批量重写：选中的已生成节点 id
  const [nodeReq, setNodeReq] = useState('');                        // 对选中节点的重写要求
  const [nodeBusy, setNodeBusy] = useState(false);
  const { scrollRef, zoom, zoomAt, fit } = useTreeViewport(tree, selId);
  const fileRef = useRef<HTMLInputElement>(null);

  // 画布平移/缩放（同玩家面板）：拖空白处平移、滚轮以光标为锚缩放；编辑模式用阈值区分「拖动平移」与「空白点击加节点」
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
    setGrantForm(null); setCstFormId(null);
  }, [editId]);

  const selNode = tree?.nodes.find((n) => n.id === selId);

  // ── 树级操作 ──
  const newTree = () => {
    const t = autoLayout(validateTree({
      profession: '新职业', title: '新职业·技能树',
      branches: [{ id: 'br_1', name: '流派一' }],
      nodes: [], source: 'manual',
    }).tree);
    setValid(null); st.upsertTree(t); setEditId(t.id); setSelId(undefined); flash('已新建空白树');
  };
  const delTree = () => {
    if (!tree) return;
    if (!window.confirm(`删除技能树「${tree.title || tree.profession}」？`)) return;
    setValid(null); st.removeTree(tree.id);
    const rest = Object.values(useSkillTree.getState().trees);
    setEditId(rest[0]?.id); setSelId(undefined);
  };
  const exportTree = () => {
    if (!tree) return;
    download(`${tree.profession || 'tree'}.tree.json`, JSON.stringify(tree, null, 2));
  };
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
    r.readAsText(f);
    e.target.value = '';
  };
  const doValidate = () => { if (tree) { const v = validateTree(tree); setValid({ errors: v.errors, warnings: v.warnings }); flash(v.ok ? '校验通过' : `${v.errors.length} 个错误`); } };
  const setActive = () => {
    if (!tree || tree.id === MOLIAN_TREE_ID || tree.id === MIEFA_TREE_ID) return;
    const v = validateTree(tree);
    if (!v.ok) { setValid({ errors: v.errors, warnings: v.warnings }); flash('有错误，无法启用：' + v.errors[0]); return; }
    st.setActiveTree('B1', tree.id); flash(`已设为主角当前技能树：${tree.title || tree.profession}`);
  };
  const aiGen = async () => {
    const prof = genProf.trim();
    if (!prof) { flash('先填一个职业名'); return; }
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const error = '请先展开本页的共享接口设置，选择可用接口。';
      reportGenerationFailure({ label: '技能树 · 规划结构', stage: '配置', error });
      flash(error); return;
    }
    const ref = genRef.trim();
    const desc = genDesc.trim();
    const nBr = Math.max(2, Math.min(12, parseInt(genBranches, 10) || 4));
    const searchExtra = webSearch ? { tools: [{ google_search: {} }] } : undefined;
    // 调一次 AI；统一给足 max_tokens（思考模型要留够 思维链 + 正文输出的空间，否则只思考不出答案）；可选联网搜索(失败回退无搜索)
    const GEN_MAX_TOKENS = 80000;
    const call = async (promptTask: 'skillTreePlan' | 'skillTreeFill', sys: string, user: string, useSearch: boolean) => {
      const base = { max_tokens: GEN_MAX_TOKENS };
      const withSearch = useSearch ? { ...base, ...searchExtra } : base;
      const once = (extra: Record<string, unknown>) => apiChatFallback(chain, [
        { role: 'system', content: sys }, { role: 'user', content: user },
      ], { promptTask, timeoutMs: 150000, extra });
      try { return await once(withSearch); }
      catch (e) { if (!useSearch) throw e; return await once(base); }   // 搜索被拒→退回无搜索(仍带 max_tokens)
    };

    const planTrace = generationScope('技能树 · 规划结构');
    setGenBusy(true);
    try {
      // ── 第一阶段：结构骨架（短·不会被截断）──
      flash('① 生成结构骨架中…（约 10~30 秒）');
      const request: TreeRequest = { type: 'skill', profession: prof, count: nBr, trunk: genTrunk, ref, desc };
      const { content: c1 } = planTrace.watch(await call('skillTreePlan', SKILLTREE_STRUCT_PROMPT, treePlanRequest(request), !!webSearch));
      const structure = parseLastObjectReply(c1);
      if (structure === undefined) throw Error('未能解析结构 JSON，请检查返回是否完整');
      const raw1 = buildTreePlan(structure, request);
      const rawNodes = raw1.nodes;
      const skillNodes = rawNodes.filter(n => n.kind !== 'minor' && !n.sink && !n.socket);
      if (!skillNodes.length) planTrace.fail('结构中没有可详写的技能节点');
      const skillsById = new Map<string, any>();
      const skillsByName = new Map<string, any>();   // 技能名兜底匹配（AI 常不照抄 id）
      const normName = (x: any) => String(x ?? '').replace(/[\s·•・\-—_,，.。、|｜【】（）()]/g, '').toLowerCase();
      const BATCH = 14;
      const batches: (typeof rawNodes)[] = [];
      for (let i = 0; i < skillNodes.length; i += BATCH) batches.push(skillNodes.slice(i, i + BATCH));
      for (let bi = 0; bi < batches.length; bi++) {
        flash(`② 详写技能中… 第 ${bi + 1}/${batches.length} 批（共 ${skillNodes.length} 个技能）`);
        const skillMsg = treeDetailRequest(raw1, request, batches[bi]);
        const batchTrace = generationScope('技能树 · 详写技能 ' + (bi + 1) + '/' + batches.length);
        try {
          const { content: c2 } = batchTrace.watch(await call('skillTreeFill', SKILLTREE_SKILLS_PROMPT, skillMsg, !!webSearch));   // 详写也走联网搜索(还原真实技能)
          const raw2: any = parseLastObjectReply(c2);
          if (raw2 === undefined) throw Error('未能解析技能详写 JSON，请检查返回是否完整');
          // 兼容 {skills:[...]} 或直接 [...] 或 {nodeId:{skill}} 等形态
          const arr = Array.isArray(raw2?.skills) ? raw2.skills : (Array.isArray(raw2) ? raw2 : []);
          if (!arr.length) throw Error('未返回有效的 skills 数组');
          for (const s of arr) {
            if (!s || typeof s !== 'object') continue;
            if (s.id) skillsById.set(String(s.id), s);
            const nm = s.skill?.name ?? s.trait?.name ?? s.name;
            if (nm) skillsByName.set(normName(nm), s);
          }
          const incomplete = batches[bi].filter(n => {
            const row = skillsById.get(n.id) || skillsByName.get(normName(n.name));
            const ability = row?.skill || row?.trait;
            return !arr.includes(row) || !(ability?.effect || ability?.desc);
          });
          if (incomplete.length) batchTrace.fail('未匹配到技能或缺少效果与说明：' + incomplete.map(n => n.name + '(' + n.id + ')').join('、'));
        } catch (error) {
          batchTrace.fail(error); // 保留已匹配的部分，继续后续批次。
        }
      }

      // ── 合并 grants（id 优先、技能名兜底）→ 节点说明取技能简述 → 校验 → 落树 ──
      let mergedCnt = 0;
      const mergedNodes = rawNodes.map((n) => {
        if (n.kind === 'minor' || n.socket || n.sink) return n;
        const s = skillsById.get(String(n.id)) || skillsByName.get(normName(n.name));
        if (s && (s.skill || s.trait)) {
          mergedCnt++;
          const grant = s.skill ? { skill: { ...s.skill, name: n.name } } : { trait: { ...s.trait, name: n.name } };
          const oneLiner = String(s.skill?.desc || s.skill?.effect || s.trait?.desc || s.trait?.effect || '').trim();
          return { ...n, grants: grant, desc: n.desc || (oneLiner ? oneLiner.slice(0, 60) : n.desc) };   // 节点「说明」= 技能简述(若空)
        }
        return n;
      });
      const v = validateTree({ ...raw1, nodes: mergedNodes, source: 'ai', noTierGate: !genTierGate, layout: genTrunk ? 'trunk' : undefined });
      if (!v.ok) {
        planTrace.fail('生成的树有误：' + v.errors.join('；'));
        setValid({ errors: v.errors, warnings: v.warnings }); flash('生成的树有误：' + v.errors[0]); return;
      }
      const t = autoLayout(v.tree);
      if (t.id===ROAM_TREE_ID) throw new Error('漫游猎人使用内置编号，请在技能树中试走。');
      if (t.id === MOLIAN_TREE_ID) throw new Error('魔镰传承使用内置编号，请在技能树界面选择主修。');
      st.upsertTree(t); setEditId(t.id); setSelId(undefined); setPickIds(new Set());
      // 同名自建树只保存模板。生成或浏览不能替玩家选定魔镰。
      if (prof !== '漫游猎人' && t.profession !== '漫游猎人' && prof !== '魔镰' && t.profession !== '魔镰' && t.id !== MIEFA_TREE_ID) st.setActiveTree('B1', t.id);
      const activated = useSkillTree.getState().progress.B1?.activeTreeId === t.id;
      const filled = t.nodes.filter((n) => n.grants?.skill || n.grants?.trait).length;
      const missing = skillNodes.length - mergedCnt;
      const extra: string[] = [];
      const expectBr = genTrunk ? nBr + 1 : nBr;   // 主干式多 1 条通用主干
      if (t.branches.length !== expectBr) extra.push(`流派数 ${t.branches.length}（要求 ${expectBr}${genTrunk ? '·含通用主干' : ''}）`);
      if (extra.length) planTrace.fail(extra.join('；'));
      if (missing > 0) extra.push(`${missing}/${skillNodes.length} 个技能未详写成功（多半是详写阶段被接口截断/报错，可重新生成、或对该节点单独补）`);
      setValid({ errors: [], warnings: [...v.warnings, ...extra] });
      flash(`${activated ? '已生成并设为当前生效树' : '模板已保存，请在技能树界面手动选择'}（${t.nodes.length}节点 / ${t.branches.length}流派 / ${filled}个技能）${extra.length ? '·' + extra.join('；') : '，可继续编辑'}`);
    } catch (e: any) {
      planTrace.fail(e);
      flash('生成失败：' + (e?.message || String(e)));
    } finally { setGenBusy(false); }
  };

  // ── AI 单独/批量重写选中节点（与整树生成共用接口，独立提示词，只改选中节点）──
  const togglePick = (id: string) => setPickIds((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const callSkilltree = async (sys: string, user: string) => {
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const error = new Error('请先展开本页的共享接口设置，选择可用接口。');
      reportGenerationFailure({ label: '技能树 · 重写节点', stage: '配置', error });
      throw error;
    }
    const base = { max_tokens: 80000 };
    const searchExtra = webSearch ? { tools: [{ google_search: {} }] } : undefined;
    const once = (extra: Record<string, unknown>) => apiChatFallback(chain, [
      { role: 'system', content: sys }, { role: 'user', content: user },
    ], { promptTask: 'skillTreeRewrite', timeoutMs: 150000, extra });
    try { return await once(webSearch ? { ...base, ...searchExtra } : base); }
    catch (e) { if (!webSearch) throw e; return await once(base); }   // 搜索被拒→退回无搜索
  };
  const aiGenNodes = async () => {
    if (!tree) return;
    const ids = [...pickIds].filter((id) => tree.nodes.some((n) => n.id === id));
    if (!ids.length) { flash('先选中要重写的节点，再点击「加入重写」'); return; }
    const req = nodeReq.trim();
    if (!req) { flash('先写一句对这些节点的要求'); return; }
    const rewriteTrace = generationScope('技能树 · 重写节点');
    setNodeBusy(true);
    try {
      flash(`正在重写选中的 ${ids.length} 个节点…`);
      const picked = ids.map((id) => tree.nodes.find((n) => n.id === id)!);
      const userMsg = treeRewriteRequest(tree, 'skill', picked, req);
      const { content: c } = rewriteTrace.watch(await callSkilltree(SKILLTREE_NODES_PROMPT, userMsg));
      const raw: any = parseLastObjectReply(c);
      const arr: any[] = Array.isArray(raw?.nodes) ? raw.nodes : (Array.isArray(raw) ? raw : (Array.isArray(raw?.skills) ? raw.skills : []));
      if (!arr.length) {
        rewriteTrace.fail(raw === undefined ? '未能解析节点重写 JSON，请检查返回是否完整' : '未返回有效的 nodes 数组');
        flash('未返回有效节点，可重试'); return;
      }
      const norm = (x: any) => String(x ?? '').replace(/[\s·•・\-—_,，.。、|｜【】（）()]/g, '').toLowerCase();
      const byId = new Map<string, any>(); const byName = new Map<string, any>();
      for (const a of arr) { if (!a || typeof a !== 'object') continue; if (a.id) byId.set(String(a.id), a); const nm = a.name ?? a.skill?.name ?? a.trait?.name; if (nm) byName.set(norm(nm), a); }
      let cnt = 0;
      const missing: string[] = [];
      const updated = tree.nodes.map((n) => {
        if (!pickIds.has(n.id)) return n;
        const a = byId.get(n.id) || byName.get(norm(n.name));
        if (!a || typeof a !== 'object') { missing.push(n.name + '(' + n.id + ')'); return n; }
        if (!(a.skill || a.trait || a.grants || a.ptAttr || a.kind || (typeof a.name === 'string' && a.name.trim()) || (typeof a.desc === 'string' && a.desc.trim()))) {
          missing.push(n.name + '(' + n.id + '，未给出重写内容)');
        }
        cnt++;
        const newKind = ['minor', 'medium', 'major', 'capstone'].includes(a.kind) ? a.kind : n.kind;
        const grant = a.skill ? { skill: a.skill } : (a.trait ? { trait: a.trait } : (a.grants ?? n.grants));
        return {
          ...n,
          name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : n.name,
          kind: newKind,
          cost: newKind !== n.kind ? defaultCost(newKind) : n.cost,
          grants: grant,
          ptAttr: a.ptAttr ?? n.ptAttr,
          desc: typeof a.desc === 'string' && a.desc.trim() ? a.desc.trim() : n.desc,
        };
      });
      if (missing.length) rewriteTrace.fail('返回的节点未匹配所选 id、名称或缺少重写内容：' + missing.join('、'));
      if (!cnt) { flash('返回的节点对不上所选 id/名称，可重试'); return; }
      const v = validateTree({ ...tree, nodes: updated, source: tree.source });   // 复用引擎规则(属性收口/阶位)；不重排版保留布局
      if (!v.ok) {
        rewriteTrace.fail('重写结果有误：' + v.errors.join('；'));
        setValid({ errors: v.errors, warnings: v.warnings }); flash('重写结果有误：' + v.errors[0]); return;
      }
      st.upsertTree(v.tree);
      setValid({ errors: [], warnings: v.warnings });
      flash(`已重写 ${cnt}/${ids.length} 个节点` + (cnt < ids.length ? '（部分未匹配，可重试）' : '，可继续编辑'));
    } catch (e: any) {
      rewriteTrace.fail(e);
      flash('重写失败：' + (e?.message || String(e)));
    } finally { setNodeBusy(false); }
  };

  // ── 画布交互 ──
  const addNodeCenter = () => {
    if (!tree) return;
    const { w, h } = treeBounds(tree);
    const j = () => Math.round((Math.random() - 0.5) * 80);
    const id = st.addNode(tree.id, { x: Math.round(w / 2) + j(), y: Math.round(h / 2) + j(), name: '新节点', branch: tree.branches[0]?.id ?? '' });
    if (id) { setSelId(id); setConnectMode(false); setConnectFrom(undefined); }
  };
  const onBlankClick = (x: number, y: number) => {
    if (didPanRef.current) { didPanRef.current = false; return; }   // 刚才是拖动平移，不在空白加节点
    if (!tree || connectMode) return;
    const id = st.addNode(tree.id, { x, y, name: '新节点', branch: tree.branches[0]?.id ?? '' });
    if (id) setSelId(id);
  };
  // 画布平移：点到节点→交给 TreeCanvas 拖节点；空白处拖动超阈值→平移，未超→当作点击(空白加节点)
  const onCanvasPointerDown = (e: React.PointerEvent) => {
    didPanRef.current = false;
    if ((e.target as Element)?.closest?.('[data-node]')) return;   // 节点交互不平移
    const el = scrollRef.current;
    if (!el) return;
    panRef.current = { cx: e.clientX, cy: e.clientY, sl: el.scrollLeft, st: el.scrollTop, active: false };
  };
  const onCanvasPointerMove = (e: React.PointerEvent) => {
    const p = panRef.current, el = scrollRef.current;
    if (!p || !el) return;
    const dx = e.clientX - p.cx, dy = e.clientY - p.cy;
    if (!p.active) {
      if (Math.hypot(dx, dy) < 5) return;   // 阈值：<5px 视为点击，留给空白加节点
      p.active = true; didPanRef.current = true; setGrabbing(true);
      try { el.setPointerCapture(e.pointerId); } catch { /* 合成事件忽略 */ }
    }
    el.scrollLeft = p.sl - dx;
    el.scrollTop = p.st - dy;
  };
  const endCanvasPan = (e: React.PointerEvent) => {
    const p = panRef.current; panRef.current = null;
    if (p?.active) { setGrabbing(false); try { scrollRef.current?.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ } }
  };
  const onNodeClick = (id: string) => {
    if (!tree) return;
    if (connectMode) {
      if (!connectFrom) { setConnectFrom(id); return; }
      if (id !== connectFrom) {
        const ok = st.addEdge(tree.id, connectFrom, id);
        flash(ok ? '已连线' : '连线失败（会成环或已存在）');
      }
      setConnectFrom(undefined);
      return;
    }
    setSelId(id);
  };

  // ── 节点字段/grants 编辑 ──
  const patchNode = (patch: any) => { if (tree && selId) st.updateNode(tree.id, selId, patch); };
  const setGrant = (g: Partial<NodeGrants>) => { if (selNode) patchNode({ grants: { ...selNode.grants, ...g } }); };
  const setAttr = (k: typeof ATTR_KEYS[number], v: number) => {
    if (!selNode) return;
    const attr = { ...(selNode.ptAttr ?? {}) };
    if (v) (attr as any)[k] = v; else delete (attr as any)[k];
    patchNode({ ptAttr: Object.keys(attr).length ? attr : undefined });
  };

  return (
    <div className="tm-manager" data-craft={false}>
      <TreeTemplates tree={tree} trees={treeList} active={activeId}
        onSelect={id => { setEditId(id); setSelId(undefined); setValid(null); setMsg(''); }}
        onTitle={title => tree && st.updateTreeMeta(tree.id, { title })}
        onNew={newTree} onImport={() => fileRef.current?.click()} onExport={exportTree}
        onDelete={delTree} onValidate={doValidate} onActivate={tree?.id === MOLIAN_TREE_ID || tree?.id === MIEFA_TREE_ID ? undefined : setActive} />
      {tree?.id === MIEFA_TREE_ID && <p className="tm-empty">此处仅编辑模板。请在游戏的技能树界面设为主修，再进入「灭法传承」确认初醒和主道。</p>}
      {tree?.id === MOLIAN_TREE_ID && <p className="tm-empty">此处只编辑模板。请在游戏的技能树界面设为主修，完成井底引导并确认初醒后，魔镰传承才会生效。</p>}
      <input ref={fileRef} type="file" accept=".json,.tree.json" className="hidden" onChange={importTree} />
      <SharedFeatureApi group="trees" />
      <TreeGeneration empty={!tree} busy={genBusy} onGenerate={aiGen}
        profession={genProf} setProfession={setGenProf} branches={genBranches} setBranches={setGenBranches}
        source={genRef} setSource={setGenRef} description={genDesc} setDescription={setGenDesc}
        web={webSearch} setWeb={setWebSearch}>
        <label><input type="checkbox" checked={genTierGate} onChange={e => setGenTierGate(e.target.checked)} />
          <span>阶位限制<small>越往后要求越高，最高七阶</small></span>
        </label>
        <label><input type="checkbox" checked={genTrunk} onChange={e => setGenTrunk(e.target.checked)} />
          <span>主干式<small>{genTrunk ? '先学通用技能，再分流派' : '当前从起点向各流派放射'}</small></span>
        </label>
      </TreeGeneration>
      <TreeFeedback message={msg} valid={valid} busy={genBusy || nodeBusy} />
      {!tree ? <p className="tm-empty">可新建空白模板，或导入 .tree.json 文件。</p> : (
        <div className="tm-editor">
          <div className="tm-map">
            <TreeTools tree={tree} onAdd={addNodeCenter} onLayout={() => st.relayout(tree.id)}
              connect={connectMode} from={connectFrom} zoom={zoom} zoomAt={zoomAt} fit={fit}
              onConnect={() => { setConnectMode(v => !v); setConnectFrom(undefined); }} />
            <div
              ref={scrollRef}
              className="tm-canvas" data-grabbing={grabbing}
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={endCanvasPan}
              onPointerLeave={endCanvasPan}
              onPointerCancel={endCanvasPan}
            >
              <TreeCanvas
                tree={tree}
                ranks={EMPTY_RANKS}
                availableIds={EMPTY}
                mode="edit"
                selectedId={selId}
                connectFrom={connectFrom}
                onNodeClick={onNodeClick}
                onNodeMove={(id, x, y) => st.moveNode(tree.id, id, x, y)}
                onBlankClick={onBlankClick}
                zoom={zoom}
              />
            </div>
          </div>
          <div className="tm-side">
            <TreeRewrite key={tree.id} tree={tree} selected={selId} select={id => setSelId(id || undefined)}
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
                    <select className={inputCls} value={selNode.kind}
                      onChange={(e) => { const kind = e.target.value as any; patchNode({ kind, cost: defaultCost(kind) }); }}>
                      <option value="minor">微星（属性）</option><option value="medium">中型（子技能）</option><option value="major">核心</option><option value="capstone">终极</option>
                    </select></label>
                  <label className="block space-y-0.5"><span className={labelCls}>层</span>
                    <input type="number" min={1} className={inputCls} value={selNode.layer} onChange={(e) => patchNode({ layer: Math.max(1, Number(e.target.value) || 1) })} /></label>
                  <label className="block space-y-0.5"><span className={labelCls}>潜能点花费/点</span>
                    <input type="number" min={0} className={inputCls} value={selNode.cost} onChange={(e) => patchNode({ cost: Math.max(0, Number(e.target.value) || 0) })} /></label>
                  <label className="block space-y-0.5"><span className={labelCls}>可点次数</span>
                    <input type="number" min={1} className={inputCls} value={selNode.maxRank ?? ''} placeholder={`默认${SKILLTREE_TUNING.maxRankDefault}`}
                      title={tree.maxRankOverride ? `本树已统一设为每节点 ${tree.maxRankOverride} 次，这里的单节点设置暂不生效` : '只改这一个节点的豆子数；留空=默认'}
                      onChange={(e) => { const v = Math.floor(Number(e.target.value) || 0); patchNode({ maxRank: v >= 1 ? v : undefined }); }} /></label>
                  <label className="block space-y-0.5"><span className={labelCls}>累计点数门槛</span>
                    <input type="number" min={0} className={inputCls} value={selNode.spentGate ?? ''} placeholder="0=无" onChange={(e) => { const v = Math.max(0, Math.floor(Number(e.target.value) || 0)); patchNode({ spentGate: v || undefined }); }} /></label>
                  <label className="block space-y-0.5 col-span-2"><span className={labelCls}>所需阶位{tree.noTierGate ? '（本树已关闭限制）' : ''}</span>
                    <select className={inputCls} value={selNode.tierGate} onChange={(e) => patchNode({ tierGate: e.target.value })}>
                      <option value="">不限</option>
                      {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select></label>
                </div>
                <label className="block space-y-0.5"><span className={labelCls}>说明</span>
                  <textarea rows={2} className={inputCls + ' resize-y'} value={selNode.desc ?? ''} onChange={(e) => patchNode({ desc: e.target.value })} /></label>

                {/* 前置 */}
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

                {/* grants */}
                <div className="pt-1 border-t border-edge/50 space-y-2">
                  <span className={labelCls}>解锁获得</span>
                  {/* 技能 */}
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-dim/70">技能</span>
                    <span className="text-slate-300 truncate flex-1">{selNode.grants.skill?.name ?? '（无）'}</span>
                    <button onClick={() => setGrantForm(grantForm === 'skill' ? null : 'skill')} className="text-god hover:underline">{selNode.grants.skill ? '编辑' : '添加'}</button>
                    {selNode.grants.skill && <button onClick={() => setGrant({ skill: undefined })} className="text-dim/40 hover:text-blood">清除</button>}
                  </div>
                  {/* 从主角技能栏挑一个已有技能挂上（拷贝作模板，可再「编辑」改） */}
                  {b1Skills.length > 0 && (
                    <select value="" onChange={(e) => { const s = b1Skills[Number(e.target.value)]; if (s) { setGrant({ skill: stripInstance(s) }); setGrantForm(null); } }}
                      title="把主角技能栏里已有的技能挂到本节点（会拷一份作模板，可再点「编辑」修改）"
                      className="w-full bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 outline-none focus:border-god/50">
                      <option value="">＋ 从主角技能栏选…（{b1Skills.length}）</option>
                      {b1Skills.map((s: any, i: number) => <option key={i} value={i}>{s.name}{s.rarity ? `·${s.rarity}` : ''}{s.level ? `·${s.level}` : ''}</option>)}
                    </select>
                  )}
                  {/* 技能详情内联预览（不必点编辑就能看到 AI 写的完整效果）*/}
                  {selNode.grants.skill && grantForm !== 'skill' && (
                    <div className="text-[11px] bg-void/50 rounded px-2 py-1 space-y-0.5 -mt-1">
                      <div className="flex gap-x-2 gap-y-0.5 flex-wrap text-dim/50">
                        {selNode.grants.skill.skillType && <span>{String(selNode.grants.skill.skillType)}</span>}
                        {selNode.grants.skill.rarity && <span className="text-amber-300/70">{String(selNode.grants.skill.rarity)}</span>}
                        {selNode.grants.skill.cost && <span>消耗:{String(selNode.grants.skill.cost)}</span>}
                        {selNode.grants.skill.cooldown && <span>冷却:{String(selNode.grants.skill.cooldown)}</span>}
                        {selNode.grants.skill.damage && <span>伤害:{String(selNode.grants.skill.damage)}</span>}
                      </div>
                      {selNode.grants.skill.effect && <div className="text-slate-300/75 leading-snug whitespace-pre-wrap">{String(selNode.grants.skill.effect)}</div>}
                      {selNode.grants.skill.desc && <div className="text-dim/45 italic">{String(selNode.grants.skill.desc)}</div>}
                    </div>
                  )}
                  {grantForm === 'skill' && (
                    <SkillEditForm skill={selNode.grants.skill as any} onClose={() => setGrantForm(null)}
                      onSubmit={(f) => setGrant({ skill: f })} />
                  )}
                  {/* 天赋 */}
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-dim/70">天赋</span>
                    <span className="text-slate-300 truncate flex-1">{selNode.grants.trait?.name ?? '（无）'}</span>
                    <button onClick={() => setGrantForm(grantForm === 'trait' ? null : 'trait')} className="text-god hover:underline">{selNode.grants.trait ? '编辑' : '添加'}</button>
                    {selNode.grants.trait && <button onClick={() => setGrant({ trait: undefined })} className="text-dim/40 hover:text-blood">清除</button>}
                  </div>
                  {/* 从主角天赋栏挑一个已有天赋挂上 */}
                  {b1Traits.length > 0 && (
                    <select value="" onChange={(e) => { const t = b1Traits[Number(e.target.value)]; if (t) { setGrant({ trait: stripInstance(t) }); setGrantForm(null); } }}
                      title="把主角天赋栏里已有的天赋挂到本节点（会拷一份作模板，可再点「编辑」修改）"
                      className="w-full bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 outline-none focus:border-god/50">
                      <option value="">＋ 从主角天赋栏选…（{b1Traits.length}）</option>
                      {b1Traits.map((t: any, i: number) => <option key={i} value={i}>{t.name}{t.rarity ? `·${t.rarity}级` : ''}</option>)}
                    </select>
                  )}
                  {selNode.grants.trait && grantForm !== 'trait' && (selNode.grants.trait.effect || selNode.grants.trait.rarity) && (
                    <div className="text-[11px] bg-void/50 rounded px-2 py-1 space-y-0.5 -mt-1">
                      {selNode.grants.trait.rarity && <span className="text-amber-300/70">{String(selNode.grants.trait.rarity)}级</span>}
                      {selNode.grants.trait.effect && <div className="text-slate-300/75 leading-snug whitespace-pre-wrap">{String(selNode.grants.trait.effect)}</div>}
                    </div>
                  )}
                  {grantForm === 'trait' && (
                    <TraitEditForm trait={selNode.grants.trait as any} onClose={() => setGrantForm(null)}
                      onSubmit={(f) => setGrant({ trait: f })} />
                  )}
                  {/* 每点属性加成（ptAttr，线性等差；普通节点=普通点，sink=真实点） */}
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-dim/70 mb-1">
                      <span>每点属性 {selNode.ptAttr ? <span className="text-sky-300">{attrDeltaText(selNode.ptAttr)}</span> : ''}</span>
                      <label className="flex items-center gap-1 ml-auto text-[11px]">
                        <input type="checkbox" checked={!!selNode.realAttr} onChange={(e) => patchNode({ realAttr: e.target.checked })} className="accent-sky-500" />真实属性
                      </label>
                      <label className="flex items-center gap-1 text-[11px]">
                        <input type="checkbox" checked={!!selNode.sink} onChange={(e) => patchNode({ sink: e.target.checked, maxRank: e.target.checked ? 999 : undefined })} className="accent-fuchsia-500" />无上限
                      </label>
                      <label className="flex items-center gap-1 text-[11px]">
                        <input type="checkbox" checked={!!selNode.socket} onChange={(e) => patchNode({ socket: e.target.checked || undefined })} className="accent-fuchsia-500" />星核位
                      </label>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {ATTR_KEYS.map((k) => (
                        <label key={k} className="flex items-center gap-1 text-[11px] text-dim/60">
                          <span className="w-6">{ATTR_LABEL[k]}</span>
                          <input type="number" className="w-full bg-void border border-edge rounded px-1 py-0.5 text-[12px] text-slate-200"
                            value={selNode.ptAttr?.[k] ?? ''} onChange={(e) => setAttr(k, Math.trunc(Number(e.target.value) || 0))} />
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 树信息 */}
            <div className="border border-edge rounded-xl p-3 space-y-2">
              <span className="text-[12px] font-mono text-god">模板设置</span>
              <label className="block space-y-0.5"><span className={labelCls}>职业名（匹配主角职业）</span>
                <input className={inputCls} value={tree.profession} onChange={(e) => st.updateTreeMeta(tree.id, { profession: e.target.value })} /></label>
              {/* 每节点可点次数（豆子数）：统一覆盖各节点的 maxRank；1=点一次就点满 */}
              <label className="block space-y-0.5"><span className={labelCls}>统一可点次数</span>
                <select className={inputCls} value={tree.maxRankOverride ?? 0}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    const prog = st.progress.B1?.activeTreeId === tree.id ? st.progress.B1 : undefined;
                    const pre = clampRanksToMaxRank(tree, prog?.ranks, v >= 1 ? v : undefined, prog);
                    if (pre.clamped && !window.confirm(`有 ${pre.clamped} 个已点节点超出新上限，点数将被削平；小节点退回 ${pre.refund} 潜能点（大节点不退，技能/天赋保留）。确定？`)) return;
                    st.setMaxRankOverride(tree.id, v);
                  }}>
                  <option value={0}>默认（{SKILLTREE_TUNING.maxRankDefault} 次·按节点自带）</option>
                  <option value={1}>1 次（点亮即满）</option>
                  <option value={2}>2 次</option><option value={3}>3 次</option>
                  <option value={5}>5 次</option><option value={10}>10 次</option>
                </select></label>
              <p className="text-[10px] text-dim/35 leading-snug">统一次数优先于单个节点的设置。无尽端点、免费中心和星核位不受影响。</p>
            </div>

            {/* 流派 */}
            <div className="border border-edge rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-mono text-god">流派管理</span>
                <button onClick={() => st.addBranch(tree.id, '')} className="text-[11px] text-god hover:underline">＋ 加流派</button>
              </div>
              {tree.branches.map((b) => (
                <div key={b.id} className="flex items-center gap-2">
                  <input type="color" aria-label={b.name + '颜色'} value={b.color} onChange={(e) => st.updateBranch(tree.id, b.id, { color: e.target.value })}
                    className="w-6 h-6 rounded bg-transparent border border-edge cursor-pointer shrink-0" />
                  <input className={inputCls} aria-label="流派名称" value={b.name} onChange={(e) => st.updateBranch(tree.id, b.id, { name: e.target.value })} />
                  <button aria-label={'删除流派' + b.name} onClick={() => st.removeBranch(tree.id, b.id)} disabled={tree.branches.length <= 1}
                    className="text-dim/40 hover:text-blood disabled:opacity-30 shrink-0">✕</button>
                </div>
              ))}
            </div>

            {/* 星座编辑 */}
            <div className="border border-edge rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-mono text-amber-300">星座奖励</span>
                <button onClick={() => st.addConstellation(tree.id, { id: `cst_${Date.now().toString(36)}`, name: '新星座', nodeIds: [], reward: { trait: { name: '新觉醒', rarity: 'SS', category: '特殊异能类', effect: '', attrBonus: '' } as any } })}
                  className="text-[11px] text-amber-300 hover:underline">＋ 新建</button>
              </div>
              {(tree.constellations ?? []).length === 0 && <div className="text-[11px] text-dim/40">还没有星座。新建后「加入选中节点」组成图案。</div>}
              {(tree.constellations ?? []).map((c) => (
                <div key={c.id} className="border border-edge/50 rounded p-2 space-y-1">
                  <div className="flex items-center gap-2">
                    <input className={inputCls} value={c.name} onChange={(e) => st.updateConstellation(tree.id, c.id, { name: e.target.value })} />
                    <button onClick={() => st.removeConstellation(tree.id, c.id)} className="text-dim/40 hover:text-blood shrink-0">✕</button>
                  </div>
                  <div className="flex flex-wrap gap-1 items-center">
                    {c.nodeIds.map((id) => (
                      <span key={id} className="text-[10px] bg-void rounded px-1 border border-edge/50 text-slate-300">
                        {tree.nodes.find((n) => n.id === id)?.name ?? id}
                        <button onClick={() => st.updateConstellation(tree.id, c.id, { nodeIds: c.nodeIds.filter((x) => x !== id) })} className="ml-1 text-dim/40 hover:text-blood">×</button>
                      </span>
                    ))}
                    <button disabled={!selId || c.nodeIds.includes(selId)} onClick={() => selId && st.updateConstellation(tree.id, c.id, { nodeIds: [...c.nodeIds, selId] })}
                      className="text-[10px] text-amber-300/80 hover:underline disabled:opacity-30">＋加入选中节点</button>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-dim/60">奖励：{c.reward?.trait?.name || c.reward?.skill?.name || '（无）'}</span>
                    <button onClick={() => setCstFormId(cstFormId === c.id ? null : c.id)} className="text-god hover:underline">编辑天赋奖励</button>
                  </div>
                  {cstFormId === c.id && (
                    <TraitEditForm trait={c.reward?.trait as any} onClose={() => setCstFormId(null)}
                      onSubmit={(f) => st.updateConstellation(tree.id, c.id, { reward: { trait: f } })} />
                  )}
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
