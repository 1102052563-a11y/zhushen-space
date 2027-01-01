import { reportGenerationFailure } from '../systems/generationDiagnostics';
import { TreeWorkspace } from './TreeWorkspace';
import { MIEFA_TREE_ID, MIEFA_LEGACY_ID, miefaHasLegacy } from '../systems/miefaTree';
import { MiefaPanel } from './MiefaPanel';
import { useVisibleSkillTrees } from './useVisibleSkillTrees';
import { MOLIAN_TREE_ID } from '../systems/molian';
import { ROAM_TREE_ID } from '../systems/roam';
import { RoamPanel } from './RoamPanel';
import { MolianPanel } from './MolianPanel';
import { useState } from 'react';
import { useSkillTree, learnMainEntry, mainEntryId, nodeEffectiveGrant, skillTreeProgress, type NodeGrants } from '../store/skillTreeStore';
import { openGrowthPanel, useGrowthFocus } from '../systems/growthLinks';
import { ATTR_KEYS, type AttrDelta } from '../systems/attrBonus';
import { useTreeWallet, TreeGoal, TreeTargetLink, LegacyNodes } from './TreeGrowth';
import { usePlayer } from '../store/playerStore';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { useItems } from '../store/itemStore';
import { resolveTreeApiChain } from '../store/settingsStore';
import { SKILL_TIER_CLS, RARITY_CLS, normSkillTier, useCharacters } from '../store/characterStore';
import {
  canRankUp, isUnlocked, attrDeltaText, treeProgressStats, effectiveTierName,
  nodeRank, nodeMaxRank, treeAttrDelta, SKILLTREE_TUNING, constellationStatus, coinPerPP,
  expressBranchIds, ownedNameSet, clampRanksToMaxRank, nodeCostFor, readConstellationReward,
} from '../systems/skillTree';
import { apiChatFallback } from '../systems/apiChat';
import { parseLastObjectReply } from '../systems/modelJson';
import { SKILL_UPGRADE_PROMPT, STARCORE_GEN_PROMPT, CONSTELLATION_AWAKEN_PROMPT } from '../promptRules';

/* 通用：调技能树路由的 AI，输入 system+user，回 JSON（联网搜索失败自动回退）*/
async function aiJson(promptTask: 'starAwaken' | 'starCore', systemPrompt: string, userMsg: string): Promise<any> {
  const chain = resolveTreeApiChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) throw new Error('请在「变量管理 → 技能树」选择共用接口，或配置正文接口。');
  const once = (extra: Record<string, unknown>) => apiChatFallback(chain, [
    { role: 'system', content: systemPrompt }, { role: 'user', content: userMsg },
  ], { promptTask, timeoutMs: 150000, extra });
  const base = { max_tokens: 80000 };   // 思考模型留够 思维链+正文 空间
  let content: string, traceId: number | undefined;
  try { ({ content, traceId } = await once({ ...base, tools: [{ google_search: {} }] })); }
  catch { ({ content, traceId } = await once(base)); }
  const result = parseLastObjectReply(content);
  if (promptTask === 'starAwaken') {
    const reward = readConstellationReward(result);
    if (!reward) reportGenerationFailure({ traceId, reply: content, error: '需要一份有名称的觉醒技能或天赋' });
    return reward;
  }
  const core = result?.core ?? result;
  if (!(core?.ptAttr || core?.name)) {
    reportGenerationFailure({ traceId, reply: content, error: '未收到有效的星核属性或名称' });
  }
  return result;
}

/* 玩家技能树面板（主角 B1）：选职业树 → 花潜能点逐点点节点(3豆子) → 灌进技能/天赋 + 六维加成。 */

export default function SkillTreePanel({ onClose }: { onClose: () => void }) {
  const { trees, source } = useVisibleSkillTrees();
  const current = useSkillTree((s) => s.progress.B1);
  const wallet = useTreeWallet();
  const focus = useGrowthFocus('skillTree');
  const [browse, setBrowse] = useState(focus?.treeId);
  const setActiveTree = useSkillTree((s) => s.setActiveTree);
  const profile = usePlayer((s) => s.profile);
  const parkCoin = useItems((s) => s.currency['乐园币'] ?? 0);
  const [selId, setSelId] = useState(focus?.nodeId);
  const [, force] = useState(0);   // 兑换后强制刷新
  const [upgradingId, setUpgradingId] = useState<string | undefined>(undefined);
  const [upMsg, setUpMsg] = useState('');
  const [confirmUpId, setConfirmUpId] = useState<string | undefined>(undefined);   // 升级二次确认（防误点烧 token）
  const [upReq, setUpReq] = useState('');   // 本次强化的手动提示词（选填·最高优先·如「精简成一条特效」）
  const [hlConst, setHlConst] = useState<string | undefined>(undefined);   // 高亮中的星座 id
  const [awakeningId, setAwakeningId] = useState<string | undefined>(undefined);   // 觉醒中的星座
  const [embeddingId, setEmbeddingId] = useState<string | undefined>(undefined);   // 炼核中的 socket
  const [socketPick, setSocketPick] = useState(false);   // 星核镶嵌的背包选物弹层

  const treeList = Object.values(trees).filter(t=>t.id!==MIEFA_LEGACY_ID || miefaHasLegacy(current));
  const active = current?.activeTreeId ? trees[current.activeTreeId] : undefined;
  const tree = (browse && trees[browse]) || active ||
    treeList.find(t => t.id !== MIEFA_TREE_ID && t.id !== MOLIAN_TREE_ID && t.id !== ROAM_TREE_ID && t.profession && t.profession === profile.profession) ||
    treeList.find(t => t.id !== MOLIAN_TREE_ID && t.id !== ROAM_TREE_ID) || treeList[0];
  const preview = !!tree && tree !== active;
  const prog = skillTreeProgress('B1', tree?.id);
  const busy = !!upgradingId || !!embeddingId || !!awakeningId;
  const selectNode = (id?: string) => {
    setSelId(id); setConfirmUpId(undefined); setUpReq(''); setSocketPick(false);
  };
  const browseTo = (id: string, nodeId?: string) => {
    if (busy || !trees[id]) return;
    setBrowse(id); setHlConst(undefined); setUpMsg(''); selectNode(nodeId);
  };

  // 传承·提前解锁：主角已通过其它途径拥有某路终极技能/天赋 → 该路提前解锁、每节点 1 潜能点
  const b1 = useCharacters((s) => s.characters['B1']);
  const expressBranches = expressBranchIds(tree, ownedNameSet(b1?.skills, b1?.traits));
  const ctx = { level: profile.level, tier: profile.tier, expressBranches, charId: 'B1' };   // 共享潜能池（与副职业树合计）
  const ranks = { ...prog?.ranks };
  for (const node of tree?.nodes ?? []) {
    if (node.socket && isUnlocked(prog, node.id)) ranks[node.id] = 1;
  }
  const availableIds = new Set(
    (tree?.nodes ?? []).filter((n) => canRankUp(tree, n.id, prog, ctx).ok).map((n) => n.id),
  );
  const avail = wallet.available;
  const stats = treeProgressStats(tree, prog);
  const effTier = effectiveTierName(profile.tier, profile.level);
  const treeDelta = treeAttrDelta(tree, prog);   // 当前技能树六维总加成（普通等值）
  const constStats = constellationStatus(tree, prog);   // 星座成型进度
  const prevDelta = treeAttrDelta(active, current);
  const diff: AttrDelta = {};
  for (const key of ATTR_KEYS) diff[key] = (treeDelta[key] ?? 0) - (prevDelta[key] ?? 0);
  const deltaLabel = attrDeltaText(diff) || '六维不变';
  const entryId = tree && mainEntryId(tree.id);
  const activate = (withEntry=false) => {
    if (!tree || !preview || busy || useSkillTree.getState().progress.B1 !== current) return;
    if(tree.id===ROAM_TREE_ID && !withEntry)return;
    if(active?.id===ROAM_TREE_ID && current?.roam?.busy){setUpMsg(current.roam.busy);return}
    const tip = [
      active?.id===ROAM_TREE_ID && '切走后暂停漫游猎人技能，实付和手记保留。',
      active?.id === MIEFA_TREE_ID && '切走后暂停灭法传承，选回可继续。',
      active?.id === MOLIAN_TREE_ID && '切走后暂停魔镰技能与试炼，已付代价保留。',
      tree.id === MIEFA_TREE_ID && (current?.miefa?.nodes.includes('A0') ? '将恢复灭法传承及绝魔限制。' : withEntry?'点亮传承初醒后，主修期间封存不兼容的主动法术。':'点亮「传承初醒」免费入门，主修期间封存不兼容的主动法术。'),
      tree.id === MOLIAN_TREE_ID && (current?.molian?.nodes.includes('A0') ? '将恢复已学的魔镰传承，请确认武器已装备。' : withEntry?'后续修行与战斗需装备指定镰。':'点亮「挂镰与回镰」免费入门，后续修行与战斗需装备指定镰。'),
    ].filter(Boolean).join('');
    if (active && !window.confirm('主修由「' + (active.title || active.profession) + '」切换到「' + (tree.title || tree.profession) + '」？\n' +
      deltaLabel + '。原树进度、已学技能和正式职业保留。星核与属性改按新主修生效。' + tip)) return;
    if(withEntry){
      try {
        if(learnMainEntry(tree.id,current)){
          setUpMsg('已设为主修并点亮「'+tree.nodes.find(n=>n.id===entryId)?.name+'」，消耗 0 潜能。');
        } else setUpMsg('未能入门，请在战斗结束后重试。漫游猎人需处于单机状态。');
      } catch(error){ setUpMsg(error instanceof Error?error.message:'入门失败，已保留原主修。'); }
      return;
    }
    setActiveTree('B1', tree.id);
    if (useSkillTree.getState().progress.B1?.activeTreeId !== tree.id) {
      setUpMsg('本次未切换主修，请结束战斗并核对当前进度。');
      return;
    }
    if(entryId && !nodeRank(prog,entryId)) selectNode(entryId);
    setUpMsg('主修已设为「' + tree.profession + '」，正式职业不变。' + tip);
  };

  // 乐园币兑换潜能点：阶位基础价 × 1.25^已兑换数（越买越贵，防囤点）
  const exBase = coinPerPP(profile.tier, profile.level);
  const exBought = current?.exchangedPP ?? 0;
  const exPrice = Math.max(1, Math.round(exBase * Math.pow(SKILLTREE_TUNING.ppCoinStep, exBought)));   // 下一点价格
  let exAffordable = 0, _exAcc = 0;   // 按递增价能买几点
  while (exAffordable < 999) {
    const p = Math.max(1, Math.round(exBase * Math.pow(SKILLTREE_TUNING.ppCoinStep, exBought + exAffordable)));
    if (_exAcc + p > parkCoin) break;
    _exAcc += p; exAffordable++;
  }

  const selNode = tree?.nodes.find((n) => n.id === selId);
  const selChk = selNode && tree ? canRankUp(tree, selNode.id, prog, ctx) : undefined;
  const selExpress = !!(selNode?.branch && expressBranches.has(selNode.branch));   // 传承提前解锁的路线 → 花费 1
  const selCost = selNode ? nodeCostFor(selNode, ctx, prog) : 0;
  const selRank = selNode ? nodeRank(prog, selNode.id) : 0;
  const isEntry = !!selNode && selNode.id===entryId && !selRank && selNode.cost===0 && !selNode.prereqs.length;
  const fighting = useCombat(s=>s.battle.active);
  const online = useMp(s=>s.status==='connected'||s.status==='connecting');
  const entryBlock = !isEntry ? '' : fighting ? '战斗结束后再入门。'
    : online && (tree.id===ROAM_TREE_ID || active?.id===ROAM_TREE_ID) ? '请先结束联机，再切换漫游猎人主修。'
    : preview && active?.id===ROAM_TREE_ID && current?.roam?.busy || '';
  const selMaxR = selNode ? nodeMaxRank(selNode, tree) : 0;
  const selGrant = selNode ? nodeEffectiveGrant(prog, selNode) : {};   // 生效中的技能/天赋（升级后覆盖）
  const selIsBig = !!(selGrant.skill || selGrant.trait);
  const missing = selRank > 0 && !!(selNode?.grants.skill || selNode?.grants.trait) && !selIsBig;
  const ability = selGrant.skill;
  const learnedSkill = selRank > 0 && ability ? b1?.skills?.find(s => s === ability || s.name === ability.name) : undefined;
  const learnedTrait = selRank > 0 && selGrant.trait ? b1?.traits?.find(t => t.name === selGrant.trait?.name) : undefined;
  const selIsUpgrade = selIsBig && selRank >= 1 && selRank < selMaxR;   // 大节点 rank≥1 且还有豆子=AI 升级（1 豆的树点满即止，不再提示升级）
  const items = useItems((s) => s.items);
  const socketCore = selNode?.socket ? prog?.sockets?.[selNode.id] : undefined;
  const socketActive = selNode?.socket ? (selNode.prereqs ?? []).every((p) => nodeRank(prog, p) >= 1) : false;

  // AI 升级当前技能/天赋（rank2/3）：输入当前信息 → 大幅强化版（联网搜索+特性，失败回退无搜索）
  const aiUpgrade = async (grant: NodeGrants, extraReq?: string): Promise<NodeGrants | null> => {
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) throw new Error('请在「变量管理 → 技能树」选择共用接口，或配置正文接口。');
    const isSkill = !!grant.skill;
    const cur: any = grant.skill ?? grant.trait;
    const reqLine = extraReq ? `\n\n【本次强化的额外要求（最高优先，务必严格遵守，覆盖默认）】：${extraReq}` : '';
    const userMsg = `当前${isSkill ? '技能' : '天赋'}（升级前·完整信息）：\n${JSON.stringify(cur)}\n\n请按【升级铁则】稳健强化它一档：**以打磨现有主特效 + 数值提升为主、保持精简、默认不新增效果、品级与阶位相称**，只输出升级后的 JSON。${reqLine}`;
    const once = (extra?: Record<string, unknown>) => apiChatFallback(chain, [
      { role: 'system', content: SKILL_UPGRADE_PROMPT }, { role: 'user', content: userMsg },
    ], { promptTask: 'skillTreeUpgrade', timeoutMs: 150000, extra });
    let content: string, traceId: number | undefined;
    try { ({ content, traceId } = await once({ tools: [{ google_search: {} }] })); }
    catch { ({ content, traceId } = await once(undefined)); }   // 接口不支持搜索→回退普通
    const raw: any = parseLastObjectReply(content);
    if (!raw || typeof raw !== 'object' || !(raw.name || cur.name)) {
      reportGenerationFailure({ traceId, reply: content, error: '未收到有效的技能升级内容' });
      return null;
    }
    raw.name = cur.name;   // 同名=同一技能的升级（防 AI 改名导致技能栏另建）
    return isSkill ? { skill: raw } : { trait: raw };
  };

  const doRankUp = async () => {
    if (!selNode || (preview && !isEntry) || entryBlock || busy || missing || useSkillTree.getState().progress.B1 !== current) return;
    setConfirmUpId(undefined);
    if (!canRankUp(tree, selNode.id, prog, ctx).ok) return;
    if (preview) { activate(true); return; }
    if (selIsUpgrade) {
      setUpgradingId(selNode.id); setUpMsg('技能正在升级中…');
      try {
        const upd = await aiUpgrade(selGrant, upReq.trim() || undefined);
        if (!tree || useSkillTree.getState().progress.B1 !== current || useSkillTree.getState().trees[tree.id] !== source[tree.id] ||
            useCharacters.getState().characters.B1 !== b1) throw Error('角色或技能树已变更，未扣除潜能点');
        if (upd && useSkillTree.getState().applyNodeUpgrade('B1', selNode.id, upd)) setUpMsg('✓ 升级完成！技能栏已同步');
        else setUpMsg('升级失败（未返回有效内容）');
      } catch (e: any) { setUpMsg('升级失败：' + (e?.message || String(e))); }
      finally { setUpgradingId(undefined); setTimeout(() => setUpMsg(''), 3000); }
    } else {
      try {
        if (!useSkillTree.getState().rankUpNode('B1', selNode.id)) setUpMsg(isEntry?'未能入门，请核对主修和旧档节点归属。':'未能点亮，请核对节点与潜能余额。');
        else setUpMsg('已点亮「' + selNode.name + '」，消耗 ' + selCost + ' 潜能。');
      }
      catch (error) { setUpMsg(error instanceof Error ? error.message : '技能树学习失败'); }
    }
    setSelId(selNode.id);
  };
  const doExchange = (count: number) => {
    const got = useSkillTree.getState().exchangePP('B1', count);
    if (got > 0) force((x) => x + 1);
  };
  // 「每节点可点次数(豆子数)」：n≥1 统一生效(1=点一次就点满)，0=默认(按节点自带)。
  // 调低会削平超上限的点数 → 先预演一遍给出确认；小节点退回潜能点，大节点同洗点规矩不退(技能/天赋保留)。
  const doSetMaxRank = (n: number) => {
    if (!tree || preview || busy || n === (tree.maxRankOverride ?? 0)) return;
    const label = n >= 1 ? `每个节点 ${n} 次` : `默认（${SKILLTREE_TUNING.maxRankDefault} 次·按节点自带）`;
    const pre = clampRanksToMaxRank(tree, prog?.ranks, n >= 1 ? n : undefined, prog);
    if (pre.clamped && !window.confirm(
      `把可点次数改为「${label}」？\n\n有 ${pre.clamped} 个已点节点超出新上限，点数将被削平；其中小节点退回 ${pre.refund} 潜能点（大节点与洗点同规矩：不退，已习得的技能/天赋保留）。`,
    )) return;
    const r = useSkillTree.getState().setMaxRankOverride(tree.id, n);
    setUpMsg(r.clamped ? `✓ 已设为${label}；削平 ${r.clamped} 个节点，退回 ${r.refund} 潜能点` : `✓ 已设为${label}`);
    setTimeout(() => setUpMsg(''), 4000);
    force((x) => x + 1);
  };
  const doRespec = () => {
    if (preview || busy) return;
    const cost = useSkillTree.getState().respecCoinCost('B1');
    if (cost <= 0) { setUpMsg('没有可洗的小节点（大节点不可洗）'); setTimeout(() => setUpMsg(''), 2500); return; }
    const have = useItems.getState().currency['乐园币'] || 0;
    if (have < cost) { window.alert(`洗点需 ${cost.toLocaleString()} 乐园币，当前只有 ${have.toLocaleString()}。`); return; }
    if (!window.confirm(`洗点：仅退还「小节点(星点)」的点数，「大节点(技能/天赋)」不可洗、予以保留。代价 ${cost.toLocaleString()} 乐园币。确定？`)) return;
    useSkillTree.getState().respec('B1');
    setSelId(undefined); force((x) => x + 1);
  };

  // 星座觉醒：AI 据星座炼成质变奖励（计费·二次确认）
  const doAwaken = async (cst: any) => {
    if (preview || busy) return;
    if (!window.confirm(`觉醒「${cst.name}」？将调用 AI（计费）炼成质变奖励，同步技能/天赋栏。`)) return;
    setAwakeningId(cst.id); setUpMsg(`「${cst.name}」觉醒中…`);
    try {
      const members = (cst.nodeIds || []).map((id: string) => tree!.nodes.find((n) => n.id === id)).filter(Boolean)
        .map((n: any) => { const g = nodeEffectiveGrant(prog, n); return `${n.name}${g.skill ? `(技能:${g.skill.name})` : g.trait ? `(天赋:${g.trait.name})` : ''}`; }).join('、');
      const reward = await aiJson('starAwaken', CONSTELLATION_AWAKEN_PROMPT, `星座：${cst.name}\n组成节点：${members}\n当前模板奖励：${JSON.stringify(cst.reward ?? {})}\n请炼成更强的觉醒奖励 JSON。`);
      if (reward) {
        if (!tree || useSkillTree.getState().progress.B1 !== current || useSkillTree.getState().trees[tree.id] !== source[tree.id] ||
            useCharacters.getState().characters.B1 !== b1) throw Error('角色或星座状态已变更，未写入奖励');
        setUpMsg(useSkillTree.getState().applyConstellationReward('B1', cst.id, reward) ? '✓ 觉醒完成！已入技能/天赋栏' : '觉醒失败');
      } else setUpMsg('觉醒失败（未返回有效内容）');
    } catch (e: any) { setUpMsg('觉醒失败：' + (e?.message || String(e))); }
    finally { setAwakeningId(undefined); setTimeout(() => setUpMsg(''), 3500); }
  };

  // 星核镶嵌：选背包物品 → AI 据物品炼成星核 + 终端大节点技能 → 嵌入并生成「脉络链」（计费）
  const doEmbed = async (item: any) => {
    if (!selNode?.socket || preview || busy) return;
    // 同一件物品重新装回 → 复用原脉络链、免 API、不丢已点点数
    const prev = prog?.sockets?.[selNode.id];
    if (prev?.itemName && prev.itemName === item.name && prev.chainNodeIds?.length) {
      useSkillTree.getState().reactivateSocket('B1', selNode.id);
      setSocketPick(false); force((x) => x + 1);
      setUpMsg(`✓ 已重新装回「${item.name}」（保留原脉络链）`); setTimeout(() => setUpMsg(''), 3000);
      return;
    }
    setEmbeddingId(selNode.id); setSocketPick(false); setUpMsg('星核炼成 + 脉络生成中…');
    try {
      const raw = await aiJson('starCore', STARCORE_GEN_PROMPT, `物品信息（品级越高，星核与终端技能越强；越低则越弱）：\n${JSON.stringify({ name: item.name, category: item.category, grade: item.gradeDesc, effect: item.effect, affix: item.affix, combatStat: item.combatStat, intro: item.intro })}\n请据此炼成星核 + 终端大节点技能 JSON（效果强度随该物品品级递增）。`);
      if (!tree || useSkillTree.getState().progress.B1 !== current || useSkillTree.getState().trees[tree.id] !== source[tree.id] ||
        useCharacters.getState().characters.B1 !== b1 || !useItems.getState().items.includes(item))
        throw Error('角色、星图或物品已变化，未嵌入星核');
      const c = (raw && typeof raw === 'object') ? (raw.core ?? raw) : null;   // 新格式 raw.core / 兼容旧顶层
      const terminal: NodeGrants = {};
      if (raw?.skill && typeof raw.skill === 'object') terminal.skill = raw.skill;
      if (raw?.trait && typeof raw.trait === 'object') terminal.trait = raw.trait;
      if (c && (c.ptAttr || c.name)) {
        const core = { itemId: item.id, itemName: item.name, name: c.name || item.name, effect: c.effect || '', ptAttr: c.ptAttr, radius: selNode.socketRadius };
        if (tree.id===ROAM_TREE_ID || tree.id===MIEFA_TREE_ID || tree.id===MOLIAN_TREE_ID) {
          useSkillTree.getState().embedSocket('B1', selNode.id, core);
          setUpMsg('星核已嵌入，强化范围内点亮的微星。');
        } else if (terminal.skill || terminal.trait) {
          useSkillTree.getState().embedSocketChain('B1', selNode.id, core, terminal);   // 嵌核 + 生成脉络链终端大节点
          setUpMsg('✓ 星核已嵌入，已生成脉络链（终端含大节点技能，可逐点解锁）');
        } else {
          useSkillTree.getState().embedSocket('B1', selNode.id, core);   // 兜底：仅嵌核（AI 没给技能）
          setUpMsg('✓ 星核已嵌入（未生成终端技能，可重试）');
        }
      } else setUpMsg('炼成失败（未返回有效内容）');
    } catch (e: any) { setUpMsg('炼成失败：' + (e?.message || String(e))); }
    finally { setEmbeddingId(undefined); setTimeout(() => setUpMsg(''), 4000); }
  };

  return (
    <TreeWorkspace trees={treeList} tree={tree} progress={stats}
      potential={avail} ranks={ranks} selectedId={selId} availableIds={availableIds} onClose={onClose}
      onTree={browseTo} onSelect={selectNode} busy={busy}
      status={(preview ? '预览' : '主修') + ' · ' + effTier} notice={upMsg} expressBranches={expressBranches} highlightConstId={hlConst}
      banner={<>
        {preview && tree?.id!==ROAM_TREE_ID && <div className="path-current">
          <span>预览 · {deltaLabel}，正式职业不变</span>
          <button type="button" onClick={()=>activate()}>设为主修</button>
        </div>}
        {tree?.id===MIEFA_TREE_ID && <MiefaPanel close={onClose} preview={preview} select={selectNode} selected={selId} />}
        {tree?.id===ROAM_TREE_ID && <RoamPanel preview={preview} select={selectNode} available={avail} />}
        {tree?.id===MOLIAN_TREE_ID && <MolianPanel preview={preview} close={onClose} select={selectNode} />}
        <TreeTargetLink close={onClose} jump={browseTo} />
      </>}
      controls={tree && <>
        <p>每升一级获得 {SKILLTREE_TUNING.ppPerLevel} 潜能点。核心和终极节点需点满直接前置。{tree.noTierGate && '本树不限阶位。'}
          {attrDeltaText(treeDelta) && '本树加成 · ' + attrDeltaText(treeDelta)}</p>
        <div className="path-action-row">
          <span>{wallet.detail} · 本树投入 {prog?.treeSpent ?? 0} · 主树累计兑换 {exBought} 点</span>
          <button onClick={() => doExchange(1)} disabled={exAffordable < 1}
            title={'每次兑换后价格递增，当前可兑 ' + exAffordable + ' 点'}>兑换 1 潜能 · {exPrice.toLocaleString()} 乐园币</button>
          <label className="flex items-center gap-1 text-[12px] font-mono text-dim/60"
            title="调整每个节点的可点次数。无尽端点和免费节点不受影响。调低上限会退回小节点超出的潜能点。">
            <span>可点次数</span>
            <select disabled={preview || busy} value={tree.maxRankOverride ?? 0} onChange={(e) => doSetMaxRank(Number(e.target.value))}
              className="bg-panel2 border border-edge rounded px-1.5 py-1 text-[12px] text-slate-200 outline-none focus:border-god/50">
              <option value={0}>默认（{SKILLTREE_TUNING.maxRankDefault} 次）</option>
              <option value={1}>1 次·一点点满</option>
              {tree.id!==ROAM_TREE_ID&&<>
              <option value={2}>2 次</option>
              <option value={3}>3 次</option>
              <option value={5}>5 次</option>
              <option value={10}>10 次</option></>}
            </select>
          </label>
          <button disabled={preview || busy} onClick={doRespec}>洗点</button>
        </div>
        <LegacyNodes count={Object.keys(current?.pendingLegacy?.ranks ?? {}).length}
          spent={current?.unassignedSpent ?? 0} tree={tree} resolve={() => useSkillTree.getState().resolveLegacy('B1', tree.id)} />
      </>}
      rewards={constStats.length > 0 ? <div className="path-rewards">
        {constStats.map(c => <div key={c.id}>
          <button aria-pressed={hlConst === c.id} onClick={() => setHlConst(x => x === c.id ? undefined : c.id)}
            title={String(c.displayReward?.skill?.effect || c.displayReward?.trait?.effect || c.desc || '')}>
            {c.complete ? '★' : '☆'} {c.name} · {c.lit}/{c.total}
            <small>{asText(c.displayReward?.skill?.name || c.displayReward?.trait?.name || c.desc)}</small>
          </button>
          {tree.id!==ROAM_TREE_ID && c.complete && <button onClick={() => doAwaken(c)} disabled={preview || busy}>
            {awakeningId === c.id ? '觉醒中…' : '觉醒'}</button>}
        </div>)}
      </div> : null}
    >
      {selNode && <>
        <div className="path-detail-summary">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-bold text-slate-100">{asText(selNode.name)}</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded border border-edge text-dim/70">
                {selNode.socket ? '星核镶嵌位' : selNode.sink ? '无尽' : selNode.kind === 'capstone' ? '终极' : selNode.kind === 'major' ? '核心' : selNode.kind === 'medium' ? '中型' : '普通'}
              </span>
              {!selNode.socket && (
              <span className="text-[11px] px-1.5 py-0.5 rounded border border-sky-600/50 text-sky-300 font-mono">
                点数 {selRank}{selNode.sink ? '/∞' : `/${selMaxR}`}
              </span>)}
              {!!selNode.spentGate && !selExpress && <span className="text-[11px] px-1.5 py-0.5 rounded border border-edge text-amber-300/80 font-mono">需累计 {selNode.spentGate} 点</span>}
              {selExpress && !isEntry && <span className="text-[11px] px-1.5 py-0.5 rounded border border-amber-400/60 text-amber-200 bg-amber-500/15 font-mono">传承·提前解锁（每点 1）</span>}
              {selNode.ptAttr && <span className="text-[11px] text-dim/70">每点 {attrDeltaText(selNode.ptAttr)}{selNode.realAttr ? '（真实属性）' : ''}</span>}
            </div>
            {selNode.desc && <p className="text-[13px] text-dim/70 mt-1 leading-relaxed">{asText(selNode.desc)}</p>}
          </div>
          {!selNode.socket && (
          <button
            onClick={() => { if (selIsUpgrade) setConfirmUpId(selNode.id); else doRankUp(); }}
            disabled={!selChk?.ok || (preview && !isEntry) || !!entryBlock || busy || missing}
            className={`shrink-0 px-4 py-1.5 rounded text-[13px] font-mono transition-colors ${(selChk?.ok && !entryBlock && !upgradingId)
              ? (selIsUpgrade ? 'border border-fuchsia-500/50 text-fuchsia-200 bg-fuchsia-500/10 hover:bg-fuchsia-500/20' : 'border border-lime-500/50 text-lime-300 bg-lime-500/10 hover:bg-lime-500/20')
              : 'border border-edge text-dim/40 cursor-not-allowed'}`}
          >{upgradingId === selNode.id ? '升级中…' : isEntry ? (preview?'设为主修并点亮':'加点入门') : selRank === 0 ? '解锁' : selIsUpgrade ? '⬆ 升级技能' : '＋点一次'} <span className={'text-[11px] opacity-70 whitespace-nowrap'+(preview && isEntry?' block':'')}>潜能 {selCost}{selExpress && !isEntry ? '·传承' : ''}</span></button>)}
        </div>
        <TreeGoal tree={tree} node={selNode} progress={prog} ctx={ctx} available={avail} select={selectNode} close={onClose} />
        {missing && <p className="path-warning">已投入此节点，角色当前没有对应能力。请核对遗忘记录或旧档来源。</p>}
        {(learnedSkill || learnedTrait) && <div className="path-action-row">
          <button type="button" onClick={() => { onClose(); openGrowthPanel('skillUpgrade', { skillId: learnedSkill?.id, traitName: learnedTrait?.name }); }}>
            {learnedSkill ? '技能升级' : '天赋升级'}
          </button>
          {learnedSkill && !/被动/.test(learnedSkill.skillType ?? '') && <button type="button" onClick={() => {
            onClose(); openGrowthPanel('combatSetup', { skillId: learnedSkill.id });
          }}>战斗配置</button>}
        </div>}
        {/* 星核镶嵌位 */}
        {selNode.socket && !preview && (
          <div className="mt-2 space-y-1.5">
            {!socketActive && <p className="text-[12px] text-amber-400/80">⚠ 需先点亮前置节点，星核位才可用。</p>}
            {socketCore ? (socketCore.active === false ? (
              // 已拆卸：保留脉络链，可装回同物品(免 API)或换新物品(替换链)
              <div className="rounded border border-edge bg-void/40 px-2.5 py-1.5">
                <div className="text-[13px] text-dim/70">💤 已拆卸：「{socketCore.name}」<span className="text-[11px] text-dim/50 ml-2">脉络链已保留</span></div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <button onClick={() => { useSkillTree.getState().reactivateSocket('B1', selNode.id); force((x) => x + 1); }}
                    className="text-[11px] font-mono text-fuchsia-200 border border-fuchsia-500/50 rounded px-2 py-0.5 hover:bg-fuchsia-500/15">↺ 装回「{socketCore.itemName}」</button>
                  <button onClick={() => setSocketPick(true)} disabled={!socketActive || !!embeddingId}
                    className="text-[11px] font-mono text-dim/70 border border-edge rounded px-2 py-0.5 hover:text-fuchsia-200 disabled:opacity-40">💠 换新物品</button>
                  <button onClick={() => { if (window.confirm('彻底移除星核 + 脉络链？(物品不返还、已点点数清空)')) { useSkillTree.getState().clearSocket('B1', selNode.id); force((x) => x + 1); } }}
                    className="text-[11px] font-mono text-dim/40 hover:text-blood ml-auto">彻底移除</button>
                </div>
              </div>
            ) : (
              // 已嵌入·激活
              <div className="rounded border border-fuchsia-600/40 bg-fuchsia-900/10 px-2.5 py-1.5">
                <div className="text-[13px] text-fuchsia-200 font-semibold">💠 {socketCore.name}<span className="text-[11px] text-dim/60 ml-2">炼自「{socketCore.itemName}」</span></div>
                {socketCore.effect && <div className="text-[12px] text-dim/80 mt-0.5">{socketCore.effect}</div>}
                {socketCore.ptAttr && <div className="text-[11px] text-sky-300 mt-0.5">半径内每颗已点亮微星 +{attrDeltaText(socketCore.ptAttr)}</div>}
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <button onClick={() => { useSkillTree.getState().detachSocket('B1', selNode.id); force((x) => x + 1); }}
                    className="text-[11px] font-mono text-dim/60 hover:text-amber-300 border border-edge rounded px-2 py-0.5">拆卸（保留脉络链）</button>
                  <button onClick={() => setSocketPick(true)} disabled={!!embeddingId}
                    className="text-[11px] font-mono text-dim/60 hover:text-fuchsia-200 border border-edge rounded px-2 py-0.5">💠 换物品</button>
                </div>
              </div>
            )) : (
              <button onClick={() => setSocketPick(true)} disabled={!socketActive || !!embeddingId}
                className="text-[12px] font-mono px-3 py-1 rounded border border-fuchsia-500/50 text-fuchsia-200 hover:bg-fuchsia-500/15 disabled:opacity-40">
                {embeddingId === selNode.id ? '星核炼成中…' : '💠 镶嵌星核（选背包物品·AI 炼成）'}
              </button>
            )}
            {/* 背包选物弹层 */}
            {socketPick && (
              <div className="mt-1 max-h-40 overflow-y-auto border border-edge rounded bg-void/60 divide-y divide-edge/40">
                {items.length === 0 && <div className="text-[12px] text-dim/40 p-2">背包没有物品。</div>}
                {items.map((it) => (
                  <button key={it.id} onClick={() => { if (window.confirm(`把「${it.name}」炼成星核嵌入？将调用 AI（计费）。`)) doEmbed(it); }}
                    className="w-full text-left px-2 py-1 text-[12px] text-slate-200 hover:bg-fuchsia-500/10">
                    {it.name} <span className="text-[10px] text-dim/50">{it.gradeDesc || it.category}</span>
                  </button>
                ))}
                <button onClick={() => setSocketPick(false)} className="w-full text-[11px] text-dim/50 py-1 hover:text-slate-300">取消</button>
              </div>
            )}
          </div>
        )}
        {/* 本次强化的手动提示词（选填·最高优先）——治「重复强化 AI 滥强/堆特效」*/}
        {selIsUpgrade && !preview && upgradingId !== selNode.id && (
          <div className="mt-2">
            <textarea rows={2} value={upReq} onChange={(e) => setUpReq(e.target.value)}
              placeholder="本次强化要求（选填·最高优先）：如「精简成一条特效」「只提数值，别加新效果」「偏向控制/防御」…留空＝默认稳健强化（不堆特效、品级与阶位相称）"
              className="w-full bg-void border border-edge rounded px-2 py-1 text-[12px] text-slate-200 outline-none focus:border-fuchsia-500/50 resize-y leading-snug" />
          </div>
        )}
        {/* 升级二次确认：将调用 AI（计费）*/}
        {confirmUpId === selNode.id && selIsUpgrade && upgradingId !== selNode.id && (
          <div className="flex items-center gap-2 mt-2 flex-wrap">
            <span className="text-[12px] text-fuchsia-300">确认升级此{selGrant.skill ? '技能' : '天赋'}？将调用 AI（计费）稳健强化{upReq.trim() ? '·按你的要求' : ''}。</span>
            <button onClick={doRankUp} className="px-3 py-1 rounded border border-fuchsia-500/60 text-fuchsia-200 bg-fuchsia-500/15 hover:bg-fuchsia-500/25 text-[12px] font-mono">确认升级（调用 AI）</button>
            <button onClick={() => setConfirmUpId(undefined)} className="px-2 py-1 rounded border border-edge text-dim text-[12px] font-mono">取消</button>
          </div>
        )}
        {selIsUpgrade && !preview && upgradingId !== selNode.id && confirmUpId !== selNode.id && !upMsg && (
          <p className="text-[12px] text-fuchsia-300/70 mt-1.5">再次升级需调用 AI。可填写强化要求，结果同步至技能栏。</p>
        )}
        {upgradingId === selNode.id && <p className="text-[12px] text-fuchsia-300 mt-1.5 animate-pulse">⚙ 技能正在升级中…（联网检索 + 据特性强化，约 10~40 秒）</p>}
        {upMsg && upgradingId !== selNode.id && <p className="text-[12px] text-fuchsia-300 mt-1.5">{upMsg}</p>}
        {entryBlock && <p className="path-warning">{entryBlock}</p>}
        {preview && !isEntry && selChk?.ok && <p className="path-warning">请先设为主修，再点亮后续节点。</p>}
        {!selChk?.ok && selChk?.reason && (
          <p className="text-[12px] text-amber-400/80 mt-1.5">⚠ {selChk.reason}</p>
        )}
        {/* 当前生效的技能/天赋（升级后同步显示）*/}
        <GrantPreview grant={selGrant} />
      </>}
    </TreeWorkspace>
  );
}

/* 把 AI 生成的任意字段安全转成可渲染文本（防对象/数组直接当 React child 导致整页崩溃）*/
function asText(v: any): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join('、');
  if (typeof v === 'object') { const ad = attrDeltaText(v); return ad || Object.entries(v).map(([k, val]) => `${k}:${asText(val)}`).join('、'); }
  return String(v);
}
/* tags 容错：数组→规整；字符串→按分隔符拆；其它→空 */
function asTags(v: any): string[] {
  if (Array.isArray(v)) return v.map(asText).filter(Boolean);
  if (typeof v === 'string') return v.split(/[,，、/|]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function GrantPreview({ grant }: { grant: NodeGrants }) {
  const g = grant ?? {};
  if (!g.skill && !g.trait && !g.attr) return null;
  return (
    <div className="mt-3 space-y-2">
      <div className="text-[11px] font-mono text-dim/50">技能与天赋</div>
      {g.skill && (
        <div className={`rounded border px-2.5 py-1.5 ${SKILL_TIER_CLS[normSkillTier(asText(g.skill.rarity))] ?? 'border-edge text-slate-300'}`}>
          <div className="flex items-center gap-2 text-[13px] flex-wrap">
            <span className="font-semibold">⚡ {asText(g.skill.name)}</span>
            {g.skill.level && <span className="text-[11px] opacity-70">{asText(g.skill.level)}</span>}
            {g.skill.skillType && <span className="text-[11px] opacity-70">{asText(g.skill.skillType)}</span>}
            {g.skill.rarity && <span className="text-[11px] opacity-80">{asText(g.skill.rarity)}</span>}
          </div>
          <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap text-[11px] opacity-70 mt-0.5">
            {g.skill.cost && <span>消耗:{asText(g.skill.cost)}</span>}
            {g.skill.cooldown && <span>冷却:{asText(g.skill.cooldown)}</span>}
            {g.skill.target && <span>目标:{asText(g.skill.target)}</span>}
            {g.skill.damage && <span>伤害:{asText(g.skill.damage)}</span>}
          </div>
          {g.skill.effect && <div className="text-[12px] opacity-80 mt-0.5">{asText(g.skill.effect)}</div>}
          {g.skill.attrBonus && <div className="text-[11px] opacity-70 mt-0.5">加成：{asText(g.skill.attrBonus)}</div>}
          {asTags(g.skill.tags).length > 0 && (
            <div className="flex gap-1 flex-wrap mt-1">
              {asTags(g.skill.tags).map((t, i) => <span key={i} className="text-[10px] px-1 rounded bg-black/30 border border-current/20 opacity-70">{t}</span>)}
            </div>
          )}
        </div>
      )}
      {g.trait && (
        <div className={`rounded border px-2.5 py-1.5 ${RARITY_CLS[asText(g.trait.rarity)] ?? 'border-edge text-slate-300'}`}>
          <div className="flex items-center gap-2 text-[13px]">
            <span className="font-semibold">✦ {asText(g.trait.name)}</span>
            {g.trait.category && <span className="text-[11px] opacity-70">{asText(g.trait.category)}</span>}
            {g.trait.rarity && <span className="text-[11px] opacity-80">{asText(g.trait.rarity)}级</span>}
          </div>
          {g.trait.effect && <div className="text-[12px] opacity-80 mt-0.5">{asText(g.trait.effect)}</div>}
          {g.trait.attrBonus && <div className="text-[11px] opacity-70 mt-0.5">加成：{asText(g.trait.attrBonus)}</div>}
        </div>
      )}
      {g.attr && Object.keys(g.attr).length > 0 && (
        <div className="rounded border border-sky-700/40 text-sky-300 px-2.5 py-1.5 text-[13px]">
          📊 属性加成：{attrDeltaText(g.attr)}
        </div>
      )}
    </div>
  );
}
