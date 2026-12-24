import { reportGenerationRepair, validateGeneration, reportGenerationFailure } from './generationDiagnostics';
import {
  NARRATIVE_FIRST_RULE, FIRST_UPDATE_COMPLETE_RULE, FACTION_WORLD_RULE, FACTION_DETECT_RULE,
  FACTION_FULL_FORMAT_RULE, DIPLOMACY_RULE, FACTION_COT_RULE,
} from '../promptRules';
import { useFaction, type FactionRecord } from '../store/factionStore';
import { useFactionEvo, buildFactionSystemPrompt, buildFactionEntryPrompt } from '../store/factionEvoStore';
import { useMisc } from '../store/miscStore';
import { isMvuMode } from '../store/variableMode';
import { getPrompt } from '../store/promptOverrideStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { bindEvolutionWorld, completeEvolutionCommands, parseEvolutionJson, type EvolutionContext, type EvolutionGuard } from './evolutionRequest';
import { reconcileNewFactions } from './factionNameGuard';
import { settleFactionEntries, settleFactionReplies } from './groupEvolutionSettlement';
import { trimNarrative } from './npcEvolutionHelpers';
import { StateTransactionError } from './stateTransaction';

interface FactionContext extends EvolutionContext {
  setFactionPhaseLog(message: string): void;
}

const FACTION_NAME_RULE = `
【势力命名·铁则】势力 name 必须是**符合当前世界观、有具体含义的中文名称**（如「青云宗」「黑鸦佣兵团」「哥布林巢穴·血牙部族」「圣盾骑士团」）。**严禁**用势力ID（F1/F2…）、英文代号、或「未命名/某势力/势力一」这类无意义占位文字当名字。正文已出现该势力名号则照用；未命名时按其类型/规模/首领/所处世界自拟一个贴切中文名。**若某势力当前的名字仍是 ID/英文/无意义占位（如 F1），必须在本次演化中把它改成贴切的中文名。**`;

const FACTION_HOME_EXIT_RULE = `
【势力随世界进出·铁则】势力是**世界绑定**的：只有 worldName 与「当前世界」一致的势力才算"当前世界(inCurrentWorld)"。
- 当前世界为轮回乐园（主角已回归）时，**上一个任务世界（如哥布林杀手世界）的所有势力都必须放进 exits（移出当前世界）**，只保留轮回乐园本身的组织。
- 切换到新任务世界时，旧世界势力同样移出。判断 exits 时优先看势力的 worldName 是否等于当前世界。`;

function getFactionApi() {
  const fs = useFactionEvo.getState();
  if (fs.factionUseSharedApi) { const ss = useSettings.getState(); return ss.textUseSharedApi ? ss.api : ss.textApi; }
  return fs.factionApi;
}
async function factionChatCompletion(systemPrompt: string, userContent: string, signal?: AbortSignal, promptTask: 'faction' | 'factionEntry' = 'faction') {
  const chain = resolveApiChain('faction', getFactionApi());
  const cfg = useFactionEvo.getState().settings.scheduling;
  return apiChatFallback(
    chain,
    [{ role: 'system', content: systemPrompt }, { role: 'user', content: userContent }],
    { promptTask, timeoutMs: Math.max(30, cfg.requestTimeout || 90) * 1000, requireContent: true, signal },
  );
}

// 旧预设可以裸写 faction.F1.* 短指令。带标签的回复必须闭合，防止截断时执行半条命令。
function factionReply(content: string, traceId?: number) {
  const text = completeEvolutionCommands(content, '势力', true, notes => reportGenerationRepair(traceId, notes));
  if (!/<(?:state|upstore|edit)\b|\bfaction\.F\d+\.[a-z]+\s*[+-]?=|^无变化[。.]?$/i.test(text)) {
    throw Error('未收到有效的势力指令');
  }
  return text;
}

/* 势力快照（重点演化注入） */
function serializeFactionSnapshot(r: FactionRecord): string {
  return [
    `势力ID: ${r.id}`, `名称: ${r.name}`, r.type && `类型: ${r.type}`,
    `所在: ${r.inCurrentWorld ? '当前世界' : '非当前世界'}${r.worldName ? `(${r.worldName})` : ''}`,
    r.scale && `规模: ${r.scale}`, r.powerLevel && `实力: ${r.powerLevel}`, r.territory && `地盘: ${r.territory}`,
    r.leader && `首领: ${r.leader}`, r.members && `核心成员: ${r.members}`, r.relations && `势力关系: ${r.relations}`,
    `对主角态度: ${r.favorToPlayer}`, r.goal && `当前目标: ${r.goal}`, r.resources && `资源: ${r.resources}`,
    `状态: ${r.status}`, r.assets && `产业: ${r.assets}`, r.background && `背景: ${r.background}`,
  ].filter(Boolean).join('\n');
}

/* 当前世界势力 + 非当前世界配额，计算 focus 列表 */
function computeFactionFocus(): FactionRecord[] {
  const { scheduling } = useFactionEvo.getState().settings;
  const { factions } = useFaction.getState();
  if (scheduling.targetMode === 'manual') {
    return [...new Set(scheduling.manualFocusIds)].map(id => factions[id]).filter(Boolean);
  }
  const all = Object.values(factions).filter(f => !f.isDestroyed);
  const cur = all.filter(f => f.inCurrentWorld);
  const off = all.filter((f) => !f.inCurrentWorld)
    .sort((a, b) => (b.lastSeenTurn ?? 0) - (a.lastSeenTurn ?? 0))
    .slice(0, Math.max(0, scheduling.offWorldQuota));
  let focus = [...cur, ...off];
  const lim = scheduling.modelPerTurnLimit;
  if (lim > 0) focus = focus.slice(0, lim);
  return focus;
}

/* 策略B 第一段：当前世界判断 */
async function runFactionWorldJudgment(narrative: string, guard: EvolutionGuard) {
  const { entries } = useFactionEvo.getState().settings;
  const sys = buildFactionEntryPrompt(entries) + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + FACTION_DETECT_RULE + '\n' + FACTION_HOME_EXIT_RULE + '\n' + FACTION_WORLD_RULE + '\n' + FACTION_FULL_FORMAT_RULE + '\n' + FACTION_NAME_RULE;
  const facStore = useFaction.getState();
  const list = Object.values(facStore.factions);
  // 已知势力清单带身份特征(类型/规模/首领/简介)，让登场判断按**特征**认出"换了名字的同一势力"，而非只比名字 → 防重复建档
  const known = list.map((f) => {
    const t = [f.type, f.scale, f.leader && '首领' + f.leader, (f.background || f.goal || '').replace(/\s+/g, '').slice(0, 12)].filter(Boolean).join('/');
    return `[${f.id}]${f.name}${t ? '(' + t + ')' : ''}${f.worldName ? '·' + f.worldName : ''}${f.inCurrentWorld ? '·当前世界' : '·非当前世界'}`;
  }).join('; ') || '（无）';
  const cNums = list.map((f) => f.id.match(/^F(\d+)$/)?.[1]).filter(Boolean).map(Number);
  const nextId = `F${cNums.length ? Math.max(...cNums) + 1 : 1}`;
  const M = useMisc.getState();
  const user = `# 本轮正文\n${trimNarrative(narrative)}\n\n当前世界: ${M.worldName || '轮回乐园'}\n已知势力: ${known}\n下一个可用势力ID: ${nextId}\n\n请把本轮正文里**出现、提到、暗示或主角遭遇的每一个势力都列出（宁多勿漏，可同时建/拉回多个）**：新势力建档(type:new)、已知势力重新活跃(type:reentry)、离开本世界(exits)。只输出 JSON：{"entries":[{"id":"F1","type":"new|reentry","name":"…","stateCommands":"faction.F1.type=\\"…\\""}],"exits":[{"id":"F2"}]}`;
  const reply = await factionChatCompletion(sys || '你判断当前世界有哪些势力。', user, guard.signal, 'factionEntry');
  if (!guard.current()) return;
  if (useFaction.getState().factions !== facStore.factions) throw new Error('势力档案已变化，已忽略旧判断');
  validateGeneration(reply, content => {
    const judgment = parseEvolutionJson(content, notes => reportGenerationRepair(reply.traceId, notes));
    if (/^\s*\[\s*\]\s*$/.test(content)) return;
    if (!judgment || typeof judgment !== 'object' ||
        (judgment.entries === undefined && judgment.exits === undefined) ||
        (judgment.entries !== undefined && !Array.isArray(judgment.entries)) ||
        (judgment.exits !== undefined && !Array.isArray(judgment.exits))) {
      throw new Error('未收到有效的势力出入场判断');
    }
    settleFactionEntries(guard, judgment);
  });
}

/* 策略B 第二段：逐势力重点演化 */
async function runFactionFocusEvolution(narrative: string, guard: EvolutionGuard) {
  const focus = computeFactionFocus();
  if (focus.length === 0) return;
  const { entries, scheduling } = useFactionEvo.getState().settings;
  const sysBase = buildFactionSystemPrompt(entries) + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + FACTION_WORLD_RULE + '\n' + FIRST_UPDATE_COMPLETE_RULE + '\n' + FACTION_FULL_FORMAT_RULE + '\n' + FACTION_NAME_RULE + '\n' + getPrompt('DIPLOMACY_RULE', DIPLOMACY_RULE) + '\n' + getPrompt('FACTION_COT_RULE', FACTION_COT_RULE);
  const trimmed = trimNarrative(narrative);
  const conc = Math.max(1, Math.floor(scheduling.concurrency || 2));
  const replies: Parameters<typeof settleFactionReplies>[1] = [];
  const failed: string[] = [];
  for (let i = 0; i < focus.length; i += conc) {
    if (!guard.current()) return;
    const batch = focus.slice(i, i + conc);
    const results = await Promise.allSettled(batch.map(async rec => {
      // 排队时就绑定原档案。前一批等待期间同编号可能已被替换。
      const { id } = rec;
      if (!guard.current() || useFaction.getState().factions[id] !== rec) return;
      const sys = `${sysBase}\n\n【目标势力当前档案（只补全+增量更新，勿重造）】\n${serializeFactionSnapshot(rec)}`;
      // 该势力名字仍是占位ID（如 F1）→ 本回合必须借正文/大事记把它正式命名，这不算"无变化"
      const unnamed = !rec.name || rec.name === rec.id || /^F\d+$/i.test(rec.name);
      const recoverHint = unnamed
        ? `\n\n⚠【该势力尚未正式命名】当前名称仍是占位ID「${rec.id}」。请**务必**结合本轮正文${(rec.deeds?.length ?? 0) > 0 ? `及其大事记（${rec.deeds!.slice(-3).map((d) => d.description).join('；')}）` : ''}，本回合就用 addFaction("${id}",{name:"…",…}) 为它起一个符合世界观、有具体含义的中文名并补全其余字段——这**不算**"无变化"，必须输出。`
        : '';
      const user = `# 本轮正文\n${trimmed}\n\n**先输出一个 <think>…</think> 思考块**，按「势力演化思维链」对势力 ${id}(${rec.name}) 逐项自检；**随后**只为势力 ${id} 输出 <upstore> 的 addFaction("${id}",{…}) 或 <state> 的 faction.${id}.* 短指令，无变化输出空。${recoverHint}`;
      const raw = await factionChatCompletion(sys, user, guard.signal);
      if (guard.current()) return { target: rec, raw: validateGeneration(raw, content => factionReply(content, raw.traceId)) };
    }));
    if (!guard.current()) return;
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') {
        failed.push(batch[index].id);
        console.warn(`[Faction] ${batch[index].id} 演化失败:`, result.reason);
      } else if (result.value) replies.push(result.value);
    }
  }
  settleFactionReplies(guard, replies);
  if (failed.length) throw new Error(`以下势力未能更新：${failed.join('、')}`);
}

/* 策略A：单次合并 */
async function runFactionStrategyA(narrative: string, guard: EvolutionGuard) {
  const { entries } = useFactionEvo.getState().settings;
  const sysBase = entries.filter((e) => e.enabled).map((e) => e.content).join('\n\n');
  if (!sysBase) return;
  const sys = sysBase + '\n\n' + FACTION_DETECT_RULE + '\n' + FACTION_FULL_FORMAT_RULE + '\n' + FACTION_NAME_RULE + '\n' + getPrompt('FACTION_COT_RULE', FACTION_COT_RULE);
  const { factions } = useFaction.getState();
  const list = Object.values(factions);
  const beforeFactionIds = new Set(list.map((f) => f.id));   // 演化前已存在的势力 id（名字守卫据此识别本回合新建的）
  const known = list.map((f) => `${f.id}(${f.name})${f.inCurrentWorld ? '·当前世界' : '·非'}`).join(', ') || '（无）';
  const user = `# 本轮正文\n${trimNarrative(narrative)}\n已知势力: ${known}\n**先输出一个 <think>…</think> 思考块**，按「势力演化思维链」逐项自检；**随后**把本轮正文里**出现/提到/遭遇的每一个势力都处理（宁多勿漏）**：新势力 addFaction() 建档、已变化的势力 faction.* 增量更新、覆灭的 deFaction()。无任何相关势力才输出空。`;
  const rawReply = await factionChatCompletion(sys, user, guard.signal);
  if (!guard.current()) return;
  if (useFaction.getState().factions !== factions) throw new Error('势力档案已变化，已忽略旧回复');
  if (validateGeneration(rawReply, content => settleFactionReplies(guard, [{ raw: factionReply(content, rawReply.traceId) }]))) {
    // 名字守卫（约束生成·动态 enum）：本回合新冒出的势力裁决是否某现有势力的别名/错名，是则并入现有档
    try {
      const known2 = list.filter((f) => f.name && f.name !== f.id && !/^F\d+$/i.test(f.name)).map((f) => f.name);
      const merged = await reconcileNewFactions(resolveApiChain('faction', getFactionApi()), beforeFactionIds, known2, trimNarrative(narrative).slice(-800), guard.current);
      if (merged) console.log(`[势力名字守卫] 本回合并入 ${merged} 个别名/ghost`);
    } catch (error) {
      if (error instanceof StateTransactionError) throw error;
      console.warn('[势力名字守卫] 跳过', error);
    }
  }
}

/** 常规回合与手动重算共用规则。策略 A 由频率控制，策略 B 每轮先判断出入场再逐个更新。 */
export function createFactionEvolution({ currentTurn, evolutionTurn, setFactionPhaseLog }: FactionContext) {
  return async function runFactionEvolutionPhase(narrative: string, force = false) {
    // MVU 的势力与正文同时结算。手动重算及模式切换前发出的旧请求也不能二次写档。
    if (isMvuMode()) return;
    const bound = bindEvolutionWorld(evolutionTurn(currentTurn(), 'faction'));
    const guard = { ...bound, current: () => !isMvuMode() && bound.current() };
    if (!guard.current()) return;
    setFactionPhaseLog('');
    const { settings } = useFactionEvo.getState();
    if (!settings.enabled || (settings.strategy === 'A' && !force && guard.turn % (settings.frequency || 1) !== 0)) return;
    // 用接口路由链判断（中心 API 接口库选了势力路由也算已配置），而不是只看势力自己的单配置
    const chain = resolveApiChain('faction', getFactionApi());
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { reportGenerationFailure({ label: '势力演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Faction] API 未配置（设置→势力演化→API，或综合设置→API 接口库选路由）'); return; }
    setFactionPhaseLog('势力演化中…');
    try {
      if (settings.strategy === 'B') {
        await runFactionWorldJudgment(narrative, guard);
        if (guard.current()) await runFactionFocusEvolution(narrative, guard);
      } else await runFactionStrategyA(narrative, guard);
      if (guard.current()) setFactionPhaseLog('✓ 势力演化完成');
    } catch (error) {
      if (guard.current() && !(error instanceof Error && error.name === 'AbortError')) {
        setFactionPhaseLog(`⚠ 势力更新失败：${(error instanceof Error ? error.message : String(error)).slice(0, 50)}`);
      }
      if (error instanceof StateTransactionError) throw error;
    } finally { setTimeout(() => { if (guard.latest()) setFactionPhaseLog(''); }, 8000); }
  };
}
