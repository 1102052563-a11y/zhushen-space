import { reportGenerationRepair, validateGeneration, reportGenerationFailure } from './generationDiagnostics';
import {
  NARRATIVE_FIRST_RULE, FACTION_WORLD_RULE, FACTION_DETECT_RULE,
  FACTION_FULL_FORMAT_RULE, DIPLOMACY_RULE, FACTION_COT_RULE,
} from '../promptRules';
import { useFaction, type FactionRecord } from '../store/factionStore';
import { useFactionEvo, buildFactionSystemPrompt, buildFactionEntryPrompt } from '../store/factionEvoStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { isMvuMode } from '../store/variableMode';
import { getPrompt } from '../store/promptOverrideStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { bindEvolutionWorld, completeEvolutionCommands, parseEvolutionJson, type EvolutionContext, type EvolutionGuard } from './evolutionRequest';
import { reconcileNewFactions } from './factionNameGuard';
import { settleFactionEntries, settleFactionReplies } from './groupEvolutionSettlement';
import { trimNarrative } from './npcEvolutionHelpers';
import { StateTransactionError } from './stateTransaction';
import { isHomeWorld, sameWorld } from './worldScope';
import { factionLoreHint, factionLoreRule } from './mvu/factionLore';

interface FactionContext extends EvolutionContext {
  setFactionPhaseLog(message: string): void;
}

const FACTION_NAME_RULE = `
【势力命名】保留正式名称和通用英文缩写，大小写、空格、间点的差异不另建档。核对全称与所属层级，母组织和下属小队分别判断。不得用编号、泛称或自拟名字冒充正式名称。`;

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

const currentWorld = () => useMisc.getState().worldName.trim() || '轮回乐园';
const belongsHere = (f: FactionRecord) => f.worldName ? sameWorld(f.worldName, currentWorld()) : f.inCurrentWorld;

// 资料仅帮助核实本轮相关组织的静态档案，不能独自触发出入场或把当前事件带进异界。
function factionReference(story: string, target?: FactionRecord) {
  if (target && (!target.inCurrentWorld || !belongsHere(target))) {
    return '非当前世界的目标只按其原档核对。不得套用当前世界的剧情、资料或时间，不改变所属世界。';
  }
  const world = currentWorld();
  const time = useMisc.getState().worldTime;
  const location = usePlayer.getState().profile.location;
  const hint = isHomeWorld(world) ? '' : factionLoreHint(world, [target?.name, time, location, story].filter(Boolean).join('\n'));
  return [`当前世界: ${world}`, time && `世界时间: ${time}`, location && `当前位置: ${location}`,
    factionLoreRule, hint].filter(Boolean).join('\n');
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
  const story = trimNarrative(narrative);
  const sys = [buildFactionEntryPrompt(entries), NARRATIVE_FIRST_RULE, FACTION_DETECT_RULE, FACTION_HOME_EXIT_RULE,
    FACTION_WORLD_RULE, FACTION_NAME_RULE, factionReference(story),
    '本阶段只判定出入场。新组织可在 stateCommands 用 faction.编号.type、leader、territory 等短指令写入已核实的字段，成员与背景由后续重点演化补录。仅返回出入场 JSON。'].join('\n');
  const facStore = useFaction.getState();
  const list = Object.values(facStore.factions);
  // 已知势力清单带身份特征(类型/规模/首领/简介)，让登场判断按**特征**认出"换了名字的同一势力"，而非只比名字 → 防重复建档
  const known = list.map((f) => {
    if (!belongsHere(f)) return `[${f.id}]异界组织，${f.inCurrentWorld ? '需移出' : '已移出'}`;
    const t = [f.type, f.scale, f.leader && '首领' + f.leader, (f.background || f.goal || '').replace(/\s+/g, '').slice(0, 12)].filter(Boolean).join('/');
    return `[${f.id}]${f.name}${t ? '(' + t + ')' : ''}${f.worldName ? '·' + f.worldName : ''}${f.inCurrentWorld ? '·当前世界' : '·非当前世界'}`;
  }).join('; ') || '（无）';
  const cNums = list.map((f) => f.id.match(/^F(\d+)$/)?.[1]).filter(Boolean).map(Number);
  const nextId = `F${cNums.length ? Math.max(...cNums) + 1 : 1}`;
  const user = `# 本轮正文\n${story}\n\n已知势力: ${known}\n下一个可用势力ID: ${nextId}\n\n请逐一核对本轮正文中能确认身份的势力。新势力建档(type:new)、已知势力重新活跃(type:reentry)、离开本世界(exits)。只输出 JSON：{"entries":[{"id":"F1","type":"new|reentry","name":"…","stateCommands":"faction.F1.type=\\"…\\""}],"exits":[{"id":"F2"}]}`;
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
  const sysBase = [buildFactionSystemPrompt(entries), NARRATIVE_FIRST_RULE, FACTION_WORLD_RULE, FACTION_FULL_FORMAT_RULE,
    FACTION_NAME_RULE, getPrompt('DIPLOMACY_RULE', DIPLOMACY_RULE), getPrompt('FACTION_COT_RULE', FACTION_COT_RULE)].join('\n');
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
      const story = rec.inCurrentWorld && belongsHere(rec) ? trimmed : '';
      const sys = `${sysBase}\n${factionReference(story, rec)}\n\n【目标势力当前档案（只补全+增量更新，勿重造）】\n${serializeFactionSnapshot(rec)}`;
      const unnamed = !rec.name || rec.name === rec.id || /^F\d+$/i.test(rec.name);
      const recoverHint = unnamed
        ? `\n当前名称为占位编号。仅当正文或本组织大事记可确认正式名时，沿用原编号补写 name。大事记：${(rec.deeds ?? []).slice(-3).map(d => d.description).join('；')}`
        : '';
      const user = `# 本轮正文\n${story}\n\n只为势力 ${id}（${rec.name}）补录缺项与本轮变化。资料补录用 <upstore> 内的 addFaction("${id}",{…})，仅提交补充或变动字段。无可补录和变动时输出 <upstore></upstore>。${recoverHint}`;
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
  const story = trimNarrative(narrative);
  const sys = [sysBase, FACTION_DETECT_RULE, FACTION_WORLD_RULE, FACTION_FULL_FORMAT_RULE, FACTION_NAME_RULE,
    getPrompt('FACTION_COT_RULE', FACTION_COT_RULE), factionReference(story)].join('\n');
  const { factions } = useFaction.getState();
  const list = Object.values(factions);
  const beforeFactionIds = new Set(list.map((f) => f.id));   // 演化前已存在的势力 id（名字守卫据此识别本回合新建的）
  const known = list.map(f => {
    if (!belongsHere(f)) return `${f.id}·异界编号已占用`;
    const missing = (['type', 'leader', 'members', 'territory', 'background', 'goal'] as const).filter(k => !f[k]?.trim());
    return `${f.id}(${f.name})${f.inCurrentWorld ? '·当前世界' : '·离场'}${missing.length ? '·缺 ' + missing.join('/') : ''}`;
  }).join(', ') || '（无）';
  const user = `# 本轮正文\n${story}\n已知势力: ${known}\n逐个核对本轮涉及的组织。新建、补录和增量更新用 <upstore> 的 addFaction，明确覆灭才用 deFaction。无可补录和变动时输出 <upstore></upstore>。`;
  const rawReply = await factionChatCompletion(sys, user, guard.signal);
  if (!guard.current()) return;
  if (useFaction.getState().factions !== factions) throw new Error('势力档案已变化，已忽略旧回复');
  if (validateGeneration(rawReply, content => settleFactionReplies(guard, [{ raw: factionReply(content, rawReply.traceId) }]))) {
    // 名字守卫（约束生成·动态 enum）：本回合新冒出的势力裁决是否某现有势力的别名/错名，是则并入现有档
    try {
      const known2 = list.filter((f) => belongsHere(f) && f.name && f.name !== f.id && !/^F\d+$/i.test(f.name)).map((f) => f.name);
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
