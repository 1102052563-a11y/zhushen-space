import { reportGenerationFailure } from '../systems/generationDiagnostics';
import { TreeWorkspace } from './TreeWorkspace';
import { useEffect, useRef, useState } from 'react';
import { useSubProfTree, isRecipeNode, subProfMastery, subProfTreeProgress, learnedNodeRecipe } from '../store/subProfTreeStore';
import { openGrowthPanel, useGrowthFocus } from '../systems/growthLinks';
import { useTreeWallet, TreeGoal, TreeTargetLink, LegacyNodes } from './TreeGrowth';
import { RecipeActions } from './RecipeActions';
import { RecipeGenerator } from './RecipeGenerator';
import { learnedMode } from '../systems/craftLearned';
import { EnchantDesk } from './EnchantDesk';
import { JewelDesk } from './JewelDesk';
import { jewelActive } from '../systems/jewel';
import { SealDesk } from './SealDesk';
import { sealActive } from '../systems/seal';
import { MechanicDesk } from './MechanicDesk';
import { mechActive } from '../systems/mechanic';
import { SEAL_TREE, MECH_TREE, JEWEL_TREE, ENCHANT_TREE } from '../store/subProfTreeStore';
import { enchantActive } from '../systems/enchant';
import { SmithDesk } from './SmithDesk';
import { AlchemyDesk } from './AlchemyDesk';
import { pendingSubProfEntry, enterSubProf } from '../systems/subProfEntry';
import { useCombat } from '../store/combatStore';
import { ALCHEMY_TREE } from '../systems/alchemyStudy';
import { SMITH_TREE } from '../systems/smith';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useCharacters, sameProf, type SubProfession, type Recipe } from '../store/characterStore';
import { resolveTreeApiChain } from '../store/settingsStore';
import { apiChatFallback } from '../systems/apiChat';
import { parseLastObjectReply } from '../systems/modelJson';
import { SUBPROF_QUALIA_PROMPT } from '../promptRules';
import {
  canRankUp, treeProgressStats, effectiveTierName,
  nodeRank, nodeMaxRank, SKILLTREE_TUNING, coinPerPP,
} from '../systems/skillTree';

/* 副职业面板（主角 B1）：径向【配方星图】——花潜能点(与技能树共用一池)点亮节点；配方节点学/钻研质变【配方】(只进配方清单、不进技能/天赋栏)。
   副职业熟练度 = 在该副职业配方树上累计耗费的潜能点(阶梯档)，越高配方熟练度涨得越快；微星=纯花点(磨练手艺)。
   顶部切「⭐配方星图 / 📋已学配方(可增删改)」两视图。 */

const TIER_CLS: Record<string, string> = {
  新手: 'text-slate-400 border-slate-500/50', 熟练: 'text-emerald-300 border-emerald-600/50',
  专家: 'text-sky-300 border-sky-600/50', 大师: 'text-violet-300 border-violet-600/50', 宗师: 'text-amber-300 border-amber-500/50',
};
const BAR_CLS: Record<string, string> = { 新手: 'bg-slate-400', 熟练: 'bg-emerald-400', 专家: 'bg-sky-400', 大师: 'bg-violet-400', 宗师: 'bg-amber-400' };
const inputCls = 'w-full bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 outline-none focus:border-god/50';

function asText(v: any): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join('、');
  if (typeof v === 'object') return Object.values(v).map(asText).filter(Boolean).join('、');
  return String(v);
}
function Bar({ value, cls }: { value: number; cls: string }) {
  return (
    <div className="h-1.5 bg-void rounded-full overflow-hidden border border-edge/40">
      <div className={`h-full ${cls} transition-all`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export default function SubProfessionPanel({ onClose }: { onClose: () => void }) {
  const [seal,setSeal] = useState(false);
  const [mechanic,setMechanic] = useState(false);
  const [jewel,setJewel] = useState(false);
  const [enchant, setEnchant] = useState(false);
  const [smith, setSmith] = useState(false);
  const [lab, setLab] = useState(false);
  const trees = useSubProfTree((s) => s.trees);
  const current = useSubProfTree((s) => s.progress.B1);
  const wallet = useTreeWallet();
  const focus = useGrowthFocus('subProf');
  const [browse, setBrowse] = useState(focus?.treeId);
  const setActiveTree = useSubProfTree((s) => s.setActiveTree);
  const profile = usePlayer((s) => s.profile);
  const parkCoin = useItems((s) => s.currency['乐园币'] ?? 0);
  const subProfs = useCharacters((s) => s.characters.B1?.subProfessions) ?? [];

  const [selId, setSelId] = useState(focus?.nodeId);
  const [, force] = useState(0);
  const [msg, setMsg] = useState('');
  const [qualiaBusy, setQualiaBusy] = useState<string | undefined>(undefined);   // 正在质变的节点 id
  const [confirmQid, setConfirmQid] = useState<string | undefined>(undefined);

  const fighting = useCombat(s => s.battle.active);
  const treeList = Object.values(trees);
  const activeId = current?.activeTreeId;
  const tree = (browse && trees[browse]) || treeList.find(t => focus?.profession && sameProf(t.profession, focus.profession)) ||
    (activeId && trees[activeId]) || treeList.find(t => subProfs.some(sp => sameProf(sp.name, t.profession))) || treeList[0];
  const prog = subProfTreeProgress('B1', tree?.id);
  const known = subProfs.find(sp => sameProf(sp.name, tree?.profession));
  const selectNode = (id?: string) => { setSelId(id); setConfirmQid(undefined); setMsg(''); };
  const browseTo = (id: string, nodeId?: string) => {
    if (!trees[id] || qualiaBusy) return;
    setBrowse(id); selectNode(nodeId);
  };

  const ctx = { level: profile.level, tier: profile.tier, charId: 'B1', ignoreTierGate: true };   // 副职业树取消阶位限制
  const ranks = prog?.ranks ?? {};
  const availableIds = new Set((tree?.nodes ?? []).filter((n) => canRankUp(tree, n.id, prog, ctx).ok).map((n) => n.id));
  const entry = tree && pendingSubProfEntry(tree.id);
  // 旧版炼金或锻造星图可以已点满起点，但尚未开通对应研习。补选沿用原点数。
  if (entry && nodeRank(prog, entry.id) && !fighting) availableIds.add(entry.id);
  const avail = wallet.available;
  const stats = treeProgressStats(tree, prog);
  const effTier = effectiveTierName(profile.tier, profile.level);
  const recipeLabel = tree?.recipeLabel || '配方';
  const technique = recipeLabel === '技法';
  const mastery = tree ? subProfMastery(tree.profession, 'B1') : undefined;   // 当前副职业熟练度档

  const exBase = coinPerPP(profile.tier, profile.level);
  const exBought = current?.exchangedPP ?? 0;
  const exPrice = Math.max(1, Math.round(exBase * Math.pow(SKILLTREE_TUNING.ppCoinStep, exBought)));
  let exAffordable = 0, _acc = 0;
  while (exAffordable < 999) {
    const p = Math.max(1, Math.round(exBase * Math.pow(SKILLTREE_TUNING.ppCoinStep, exBought + exAffordable)));
    if (_acc + p > parkCoin) break;
    _acc += p; exAffordable++;
  }

  const selNode = tree?.nodes.find((n) => n.id === selId);
  const selChk = selNode && tree ? canRankUp(tree, selNode.id, prog, ctx) : undefined;
  const selRank = selNode ? nodeRank(prog, selNode.id) : 0;
  const entering = !!entry && entry.id === selNode?.id;
  const freeRoot = selNode && selNode.cost === 0 && !selNode.prereqs.length && !selNode.grants?.recipe;
  const selMaxR = selNode ? nodeMaxRank(selNode, tree) : 0;
  const selIsRecipe = isRecipeNode(selNode);
  const learned = tree && selNode && selRank > 0 ? learnedNodeRecipe(prog, tree, selNode) : undefined;
  const selRecipe = selRank > 0 ? learned : selNode?.grants?.recipe;
  const missing = selIsRecipe && selRank > 0 && !learned;
  const et = tree?.id === ENCHANT_TREE;
  const etLocked = et && (!enchantActive() || current?.enchant?.pause);
  const jw = tree?.id === JEWEL_TREE;
  const jwLocked = jw && (!jewelActive() || current?.jewel?.pause);
  const se = tree?.id === SEAL_TREE;
  const seLocked = se && (!sealActive() || current?.seal?.pause);
  const mc = tree?.id === MECH_TREE;
  const mcLocked = mc && (!mechActive() || current?.mechanic?.pause);
  const courseLocked = !!(seLocked || mcLocked || jwLocked || etLocked);
  const blocked = entering ? fighting || (!selRank && !selChk?.ok)
    : courseLocked || !selChk?.ok || (se && fighting);
  const selIsQualia = !se && !mc && !jw && !et && !!learned && selRank < selMaxR;

  // AI 质变当前配方（rank≥1 再投点）：输入当前配方 → 升级版（提产出/品质/效果/加新效果）
  const aiQualia = async () => {
    if (!tree || !selNode || !learned || qualiaBusy || !selChk?.ok) return;
    const owner = useCharacters.getState().characters.B1;
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { setMsg('请在「变量管理 → 副职业设置」选择共用接口，或配置正文接口。'); setTimeout(() => setMsg(''), 3000); return; }
    const cur = learned;
    setConfirmQid(undefined); setQualiaBusy(selNode.id); setMsg(recipeLabel + '质变中…');
    try {
      const once = (extra?: Record<string, unknown>) => apiChatFallback(chain, [
        { role: 'system', content: SUBPROF_QUALIA_PROMPT + (technique
          ? '\n本次为行动技法。materials 是使用条件，output 是生效范围和限制。只精进技法，不得生成实物或保证检定成功。' : '') },
        { role: 'user', content: `当前配方（质变前·完整信息）：\n${JSON.stringify({ name: cur.name, tier: cur.tier, materials: cur.materials, output: cur.output, desc: cur.desc })}\n\n请据【质变铁则】把它质变升级，只输出升级后的 JSON。` },
      ], { promptTask: 'recipeQualia', timeoutMs: 150000, extra });
      let content: string, traceId: number | undefined;
      try { ({ content, traceId } = await once({ tools: [{ google_search: {} }] })); } catch { ({ content, traceId } = await once(undefined)); }
      const raw: any = parseLastObjectReply(content);
      if (!tree || useSubProfTree.getState().trees[tree.id] !== tree || useSubProfTree.getState().progress.B1 !== current ||
          useCharacters.getState().characters.B1 !== owner) throw Error('角色或配方树已变更，未扣除潜能点');
      if (raw && typeof raw === 'object' && (raw.output || raw.tier || raw.materials)) {
        if (activeId !== tree.id) setActiveTree('B1', tree.id);
        const ok = useSubProfTree.getState().applyRecipeUpgrade('B1', selNode.id, { tier: raw.tier, materials: raw.materials, output: raw.output, desc: raw.desc });
        if (!ok) reportGenerationFailure({ traceId, reply: content, stage: '写入', error: '配方升级未能写入当前副职业' });
        setMsg(ok ? '已完成「' + cur.name + '」的钻研。' : '质变失败');
      } else {
        reportGenerationFailure({ traceId, reply: content, error: '配方缺少产出、品质或材料信息' });
        setMsg('质变失败（未返回有效内容）');
      }
    } catch (e: any) { setMsg('质变失败：' + (e?.message || String(e))); }
    finally { setQualiaBusy(undefined); setTimeout(() => setMsg(''), 3500); }
  };

  const doRankUp = () => {
    if (!tree || !selNode || missing || qualiaBusy || useSubProfTree.getState().progress.B1 !== current) return;
    if (entering) {
      if (blocked) return;
      try { setMsg(enterSubProf(tree.id, selNode.id)); }
      catch (error) { setMsg(error instanceof Error ? error.message : '入门未完成，请核对副职业记录'); }
      return;
    }
    if (seLocked) { setSeal(true); return; }
    if (mcLocked) { setMechanic(true); return; }
    if (jwLocked) { setJewel(true); return; }
    if (etLocked) { setEnchant(true); return; }
    if (selIsQualia) { setConfirmQid(selNode.id); return; }   // 质变需二次确认（调 AI·计费）
    if (!canRankUp(tree, selNode.id, prog, ctx).ok) return;
    try {
      if (activeId !== tree.id) setActiveTree('B1', tree.id);
      const ok = useSubProfTree.getState().rankUpNode('B1', selNode.id);
      if (ok) { setMsg(selIsRecipe ? `已学会「${selRecipe?.name ?? selNode.name}」` : '已研习「' + selNode.name + '」'); setTimeout(() => setMsg(''), 2800); }
      else setMsg('未能学习，请核对节点与潜能余额。');
    } catch (error) { setMsg(error instanceof Error ? error.message : '副职业学习失败'); }
    setSelId(selNode.id);
  };
  const doExchange = (n: number) => { if (useSubProfTree.getState().exchangePP('B1', n) > 0) force((x) => x + 1); };
  const totalRecipes = subProfs.reduce((a, sp) => a + (sp.recipes?.length ?? 0), 0);
  if (seal) return <SealDesk back={() => {setSeal(false);browseTo(SEAL_TREE)}} close={onClose} />;
  if (mechanic) return <MechanicDesk back={() => {setMechanic(false);browseTo(MECH_TREE)}} close={onClose} />;
  if (jewel) return <JewelDesk back={() => {setJewel(false);browseTo(JEWEL_TREE)}} close={onClose} />;
  if (enchant) return <EnchantDesk back={() => {setEnchant(false);browseTo(ENCHANT_TREE)}} close={onClose} />;
  if (smith) return <SmithDesk back={() => {setSmith(false);browseTo(SMITH_TREE)}} close={onClose} />;
  if (lab) return <AlchemyDesk back={() => {setLab(false);browseTo(ALCHEMY_TREE)}} close={onClose} />;

  return (
    <TreeWorkspace key={focus?.recipeId ?? ''} craft trees={treeList} tree={tree} progress={stats}
      potential={avail} ranks={ranks} selectedId={selId} availableIds={availableIds} onClose={onClose}
      onTree={browseTo} onSelect={selectNode} busy={!!qualiaBusy}
      banner={<TreeTargetLink craft close={onClose} jump={browseTo} />}
      professionTools={<><button type="button" disabled={!!qualiaBusy} onClick={() => setLab(true)}>炼金原典</button>
        <button type="button" disabled={!!qualiaBusy} onClick={() => setSmith(true)}>锻造师</button>
        <button type="button" disabled={!!qualiaBusy} onClick={() => setEnchant(true)}>附魔师</button>
        <button type="button" disabled={!!qualiaBusy} onClick={() => setJewel(true)}>宝石师</button>
        <button type="button" disabled={!!qualiaBusy} onClick={() => setMechanic(true)}>机械师</button>
        <button type="button" disabled={!!qualiaBusy} onClick={() => setSeal(true)}>封印师</button></>}
      initialBook={!!focus?.recipeId}
      notice={msg} status={entry ? (known ? '可补选' : '未入门') : known && mastery ? mastery.tier + ' · ' + mastery.spent + ' 点' : tree ? '未入门' : effTier} recipeCount={totalRecipes}
      recipeBook={subProfs.length ? subProfs.map(sp => <SubProfCard key={sp.name} sp={sp} mastery={subProfMastery(sp.name, 'B1')}
        close={onClose} focusRecipe={sameProf(sp.name, focus?.profession) ? focus?.recipeId : undefined} />) : null}
      controls={<>
        <p>点亮起点即可入门，与技能树共用潜能。{se||mc||jw||et?'星图提供图纸研究权和批注，验收后才能制作。':'初次点亮可学习'+recipeLabel+'，再次钻研需确认调用 AI。基本功会提高熟练度。'}</p>
        <div className="path-action-row">
          <span>{wallet.detail} · 本树投入 {prog?.treeSpent ?? 0} · 副职业累计兑换 {exBought} 点</span>
          {mastery && known && <span className="flex items-center gap-2 flex-wrap">
            {mastery.tier} <span className="w-24"><Bar value={mastery.pct} cls={BAR_CLS[mastery.tier] ?? BAR_CLS['新手']} /></span>
            {mastery.spent}{mastery.nextMin != null ? '/' + mastery.nextMin : ' · 满'} · 成长 ×{mastery.growthMul}{mastery.legacy ? ' · 含旧档熟练度' : ''}
          </span>}
          {known && <button type="button" onClick={() => { onClose(); openGrowthPanel('skillUpgrade', { profession: known.name }); }}>副职业进修</button>}
          <button onClick={() => doExchange(1)} disabled={exAffordable < 1}>兑换 1 潜能 · {exPrice.toLocaleString()} 乐园币</button>
        </div>
        {tree && <LegacyNodes count={Object.keys(current?.pendingLegacy?.ranks ?? {}).length}
          spent={current?.unassignedSpent ?? 0} tree={tree} resolve={() => useSubProfTree.getState().resolveLegacy('B1', tree.id)} />}
      </>}
    >
      {courseLocked && !entry && <p className="path-warning">研习已暂停，请先在对应课程中恢复。</p>}
      {se && fighting && !entering && <p className="path-warning">战斗结束后再研习封印术。</p>}
      {entry && !entering && <button type="button" className="text-xs text-lime-300" onClick={()=>selectNode(entry.id)}>前往起点「{entry.name}」免费入门</button>}
      {se && <button className="text-xs text-teal-200" onClick={()=>setSeal(true)}>{seLocked?'查看封印师课程或恢复研习':'进入封印工坊 · 留一道活扣'}</button>}
      {mc && <button className="text-xs text-amber-200" onClick={()=>setMechanic(true)}>{mcLocked?'查看机械师课程或恢复研习':'进入机械工坊 · 机心百工'}</button>}
      {jw && <button className="text-xs text-teal-200" onClick={()=>setJewel(true)}>{jwLocked?'查看宝石师课程或恢复研习':'进入宝石工坊 · 研图与加工'}</button>}
      {et && <button className="text-xs text-teal-200" onClick={()=>setEnchant(true)}>{etLocked?'查看附魔师课程或恢复研习':'进入附魔工坊 · 试刻验收'}</button>}
      {selNode && <>
        <div className="path-detail-summary">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-slate-100">{asText(selNode.name)}</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded border border-edge text-dim/70">
                {selIsRecipe ? (selNode.kind === 'capstone' ? `宗师级${recipeLabel}` : selNode.kind === 'major' ? `招牌${recipeLabel}` : `${recipeLabel}`) : '基本功'}
              </span>
              <span className="text-[11px] px-1.5 py-0.5 rounded border border-sky-600/50 text-sky-300 font-mono">点数 {selRank}/{selMaxR}</span>

              {!!selNode.spentGate && <span className="text-[11px] px-1.5 py-0.5 rounded border border-edge text-amber-300/80 font-mono">需累计 {selNode.spentGate} 点</span>}
            </div>
            {entering ? <p className="text-[13px] text-lime-200 mt-1">{fighting ? '战斗结束后再入门。' : '点亮即开启' + tree.profession + '研习和专属委托，无需正文或材料，保留已有点数与配方。'}</p>
              : selNode.desc && <p className="text-[13px] text-dim/70 mt-1 leading-relaxed">{asText(selNode.desc)}</p>}
          </div>
          <button onClick={doRankUp} disabled={blocked || missing || !!qualiaBusy}
            className={`shrink-0 px-4 py-1.5 rounded text-[13px] font-mono transition-colors ${(!blocked && !qualiaBusy)
              ? (selIsQualia ? 'border border-fuchsia-500/50 text-fuchsia-200 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'border border-lime-500/50 text-lime-300 bg-lime-500/10 hover:bg-lime-500/20')
              : 'border border-edge text-dim/40 cursor-not-allowed'}`}>
            {qualiaBusy === selNode.id ? '质变中…' : entering ? (selRank || known ? '补选入门' : '加点入门') : selRank >= selMaxR ? '已点满' : freeRoot ? '加点入门' : selIsQualia ? '钻研·质变' : (se || mc || jw || et) && selIsRecipe ? (selRank?'研习批注':'领取研究权') : selIsRecipe ? `学会${recipeLabel}` : selRank === 0 ? '研习' : '＋练一次'} <span className="text-[11px] opacity-70">潜能 {selNode.cost}</span>
          </button>
        </div>
        {!freeRoot && <TreeGoal craft tree={tree} node={selNode} progress={prog} ctx={ctx} available={avail} select={selectNode} close={onClose} />}
        {missing && <p className="path-warning">节点已投入，角色档案缺少这项配方。请核对旧档或删除记录。</p>}
        {!(entering && selRank) && !selChk?.ok && selChk?.reason && <p className="text-[12px] text-amber-400/80 mt-1.5">⚠ {selChk.reason}</p>}
        {confirmQid === selNode.id && selIsQualia && qualiaBusy !== selNode.id && (
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <span className="text-[12px] text-fuchsia-300">确认钻研这项{recipeLabel}？将调用 AI（计费）精进效果。</span>
            <button onClick={aiQualia} className="px-3 py-1 rounded border border-fuchsia-500/60 text-fuchsia-200 bg-fuchsia-500/15 hover:bg-fuchsia-500/25 text-[12px] font-mono">确认（调用 AI）</button>
            <button onClick={() => setConfirmQid(undefined)} className="px-2 py-1 rounded border border-edge text-dim text-[12px] font-mono">取消</button>
          </div>
        )}
        {selIsQualia && confirmQid !== selNode.id && qualiaBusy !== selNode.id && !msg && (
          <p className="text-[12px] text-fuchsia-300/70 mt-1.5">已学会这项{recipeLabel}。再次钻研会调用 AI，精进{technique ? '技法' : '产物'}效果。</p>
        )}
        {msg && <p className="text-[12px] text-fuchsia-300 mt-1.5">{msg}</p>}
        {selRecipe && (
          <div className="mt-3 rounded-lg border border-emerald-700/40 bg-emerald-950/15 px-3 py-2 space-y-1">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="font-semibold text-emerald-200">📜 {asText(selRecipe.name)}</span>
              {selRecipe.tier && <span className="text-[11px] px-1.5 py-0.5 rounded border border-emerald-600/40 text-emerald-300/90">{asText(selRecipe.tier)}</span>}
            </div>
            {selRecipe.materials && <div className="text-[12px] text-slate-300/85"><span className="text-dim/45">{technique ? '条件' : '材料'} · </span>{asText(selRecipe.materials)}</div>}
            {selRecipe.output && <div className="text-[12px] text-slate-300/85"><span className="text-dim/45">{technique ? '效果' : '产物'} · </span>{asText(selRecipe.output)}</div>}
            {selRecipe.desc && <div className="text-[12px] text-dim/55 italic">{asText(selRecipe.desc)}</div>}
            {learned && known && <>
              <div>{technique ? '技法' : '配方'}熟练度 {learned.progress ?? 0}/100</div>
              {learned.sealId ? <button type="button" onClick={()=>setSeal(true)}>封印师 · 验图与试印</button> : learned.mechanicId ? <button type="button" onClick={()=>setMechanic(true)}>机械师 · 图纸验收与加工</button> :
                <RecipeActions profession={known.name} recipe={learned} close={onClose} treeId={tree.id} nodeId={selNode.id} />}
            </>}
          </div>
        )}
      </>}
    </TreeWorkspace>
  );
}

function SubProfCard({ sp, mastery, close, focusRecipe }: { sp: SubProfession; mastery: ReturnType<typeof subProfMastery>; close: () => void; focusRecipe?: string }) {
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const addRecipe = useCharacters((s) => s.addRecipe);
  const removeRecipe = useCharacters((s) => s.removeRecipe);
  const tcls = TIER_CLS[mastery.tier] ?? TIER_CLS['新手'];
  const bcls = BAR_CLS[mastery.tier] ?? BAR_CLS['新手'];
  const recipes = sp.recipes ?? [];
  const label = sp.recipeLabel || '配方';
  return (
    <div className={`rounded-xl border p-3 space-y-2 bg-panel ${tcls}`}>
      <div className="flex items-center gap-2">
        <span className="flex-1 font-semibold text-sm text-slate-100 truncate">{sp.name}</span>
        {sp.category && <span className="text-[11px] font-mono text-dim/50">{sp.category}</span>}
        <span className={`text-[12px] font-mono font-bold ${tcls.split(' ')[0]}`}>{mastery.tier}</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-mono text-dim/50 shrink-0">副职业熟练度</span>
        <div className="flex-1"><Bar value={mastery.pct} cls={bcls} /></div>
        <span className="text-[11px] font-mono text-dim/60 shrink-0 w-16 text-right">{mastery.spent}{mastery.nextMin != null ? `/${mastery.nextMin}` : '·满'}点</span>
      </div>
      <div className="path-action-row">
        <span>本档 {mastery.pct}% · {label}成长 ×{mastery.growthMul}{mastery.nextMin ? ' · 距升档 ' + (mastery.nextMin - mastery.spent) + ' 点' : ''}{mastery.legacy ? ' · 含旧档熟练度' : ''}</span>
        {mastery.nextMin && <button type="button" onClick={() => { close(); openGrowthPanel('skillUpgrade', { profession: sp.name }); }}>进修</button>}
      </div>

      <div className="flex items-center justify-between pt-0.5">
        <button onClick={() => setOpen((o) => !o)} className="text-[12px] font-mono text-god/70 hover:text-god transition-colors">{open ? '收起' : `${label}（${recipes.length}）▾`}</button>
        <button onClick={() => setAdding((a) => !a)} className="text-[11px] font-mono text-emerald-300/80 hover:text-emerald-200">＋ 手动加{label}</button>
      </div>

      {adding && <RecipeForm label={label} onCancel={() => setAdding(false)} onSubmit={(r) => { addRecipe('B1', sp.name, { id: `RM_${Date.now()}_${Math.floor(Math.random() * 1000)}`, ...r }); setAdding(false); }} />}

      {label !== '技法' && learnedMode(sp.name) && <RecipeGenerator professions={[sp.name]} onSave={() => setOpen(true)} />}
      {open && recipes.length > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-edge/40">
          {recipes.map((r) => <RecipeRow key={r.id || r.name} r={r} label={label}
            profession={sp.name} focused={r.id === focusRecipe} close={close}
            onSave={(patch) => addRecipe('B1', sp.name, { id: r.id, name: patch.name ?? r.name, tier: patch.tier, materials: patch.materials, output: patch.output, desc: patch.desc, progress: r.progress })}
            onDelete={() => removeRecipe('B1', sp.name, r.name)} />)}
        </div>
      )}
      {open && recipes.length === 0 && !adding && <div className="text-[12px] text-dim/40 pt-1 border-t border-edge/40">暂无{label}（去配方星图点亮，或点上方「手动加{label}」）</div>}
    </div>
  );
}

function RecipeRow({ r, label, onSave, onDelete, profession, focused, close }: {
  r: Recipe; label: string; onSave: (patch: Partial<Recipe>) => void; onDelete: () => void;
  profession: string; focused: boolean; close: () => void;
}) {
  const [open, setOpen] = useState(focused);
  const anchor = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (focused) anchor.current?.scrollIntoView({ block: 'start' }); }, [focused]);
  const [editing, setEditing] = useState(false);
  if (editing) return <div className="rounded-lg border border-fuchsia-600/40 bg-void/40 px-2.5 py-2"><RecipeForm label={label} init={r} onCancel={() => setEditing(false)} onSubmit={(patch) => { onSave(patch); setEditing(false); }} /></div>;
  return (
    <div className="rounded-lg border border-edge/50 bg-void/40 px-2.5 py-1.5">
      <button type="button" ref={anchor} aria-expanded={open} className="flex w-full text-left items-center gap-2 min-h-9" onClick={() => setOpen((o) => !o)}>
        <span className="flex-1 text-[13px] text-slate-200 truncate">{r.name}</span>
        {r.tier && <span className="text-[11px] font-mono text-dim/50">{r.tier}</span>}
        <span className="text-[11px] font-mono text-dim/60 w-9 text-right">{r.progress ?? 0}%</span>
      </button>
      <div className="mt-1"><Bar value={r.progress ?? 0} cls="bg-god/70" /></div>
      {open && (
        <div className="mt-1.5 space-y-0.5 text-[12px] text-dim/70 leading-relaxed">
          {r.materials && <div><span className="text-dim/45">{label === '技法' ? '条件' : '材料'} · </span>{r.materials}</div>}
          {r.output && <div><span className="text-dim/45">{label === '技法' ? '效果' : '产物'} · </span>{r.output}</div>}
          {r.desc && <div className="italic text-dim/55">{r.desc}</div>}
          {r.sealId?<div className="text-teal-200">封印师 → 图册 · 验收后按图施印</div>:r.mechanicId?<div className="text-amber-200">机械师 → 图册 · 验收后按图制造</div>:r.jewelId?<div className="text-teal-200">宝石师 → 图谱 · 按编号加工</div>:r.enchantId?<div className="text-teal-200">附魔师 → 图谱与工坊 · 按编号选本体</div>:<RecipeActions profession={profession} recipe={r} close={close} />}
          {!r.alchemyId && !r.smithId && !r.enchantId && !r.jewelId && !r.sealId && !r.mechanicId && <div className="flex justify-end gap-3 pt-0.5">
            <button onClick={() => setEditing(true)} className="text-[11px] text-god/70 hover:text-god">编辑</button>
            <button onClick={onDelete} className="text-[11px] text-blood/50 hover:text-blood">删除</button>
          </div>}
        </div>
      )}
    </div>
  );
}

function RecipeForm({ label, init, onCancel, onSubmit }: { label: string; init?: Recipe; onCancel: () => void; onSubmit: (r: { name: string; tier?: string; materials?: string; output?: string; desc?: string }) => void }) {
  const [name, setName] = useState(init?.name ?? '');
  const [tier, setTier] = useState(init?.tier ?? '');
  const [materials, setMaterials] = useState(init?.materials ?? '');
  const [output, setOutput] = useState(init?.output ?? '');
  const [desc, setDesc] = useState(init?.desc ?? '');
  return (
    <div className="space-y-1.5 pt-1">
      <input className={inputCls} placeholder={`${label}名`} value={name} onChange={(e) => setName(e.target.value)} />
      <div className="grid grid-cols-2 gap-1.5">
        <input className={inputCls} placeholder="档位(新手/熟练/专家/大师/宗师)" value={tier} onChange={(e) => setTier(e.target.value)} />
        <input className={inputCls} placeholder={label === '技法' ? '使用条件' : '材料'} value={materials} onChange={(e) => setMaterials(e.target.value)} />
      </div>
      <textarea rows={2} className={inputCls + ' resize-y'} placeholder={label === '技法' ? '技法效果和限制' : '成品名称和效果'} value={output} onChange={(e) => setOutput(e.target.value)} />
      <input className={inputCls} placeholder="点评/背景（选填）" value={desc} onChange={(e) => setDesc(e.target.value)} />
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="px-2 py-1 rounded border border-edge text-dim text-[11px] font-mono">取消</button>
        <button onClick={() => { if (name.trim()) onSubmit({ name: name.trim(), tier: tier.trim() || undefined, materials: materials.trim() || undefined, output: output.trim() || undefined, desc: desc.trim() || undefined }); }}
          className="px-3 py-1 rounded border border-emerald-500/50 text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-mono">保存</button>
      </div>
    </div>
  );
}
