import { generationScope, reportGenerationFailure } from './generationDiagnostics';
import {
  NARRATIVE_FIRST_RULE, TERRITORY_EFFECT_RULE, TERRITORY_STABILITY_RULE, TERRITORY_DEDUP_RULE,
  TEAM_DEDUP_RULE, ERA_EVOLUTION_RULE, TERRITORY_COT_RULE, TERRITORY_WAREHOUSE_RULE, TEAM_COT_RULE, SUBPROF_EVO_PROMPT,
} from '../promptRules';
import { useTeam, buildTeamSystemPrompt, memberCap as teamMemberCap } from '../store/adventureTeamStore';
import { useCosmos } from '../store/cosmosStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { getPrompt } from '../store/promptOverrideStore';
import { resolveApiChain, resolveFeatureApiChain, resolveTreeApiChain, useSettings } from '../store/settingsStore';
import { useTerritory, buildTerritorySystemPrompt, buildingCap } from '../store/territoryStore';
import { apiChatFallback } from './apiChat';
import { apiLogFailure } from './apiLog';
import { prepareCosmosEvolution, settleCosmosEvolution } from './cosmosEvolution';
import { realmFromLevel } from './derivedStats';
import {
  bindEvolutionWorld, completeEvolutionCommands, parseEvolutionJson, type EvolutionContext, type EvolutionGuard,
} from './evolutionRequest';
import { settleTerritoryEvolution, settleTeamEvolution } from './groupEvolutionSettlement';
import { LEDGER_GUARD_HINT } from './ledgerCheck';
import { StateTransactionError } from './stateTransaction';
import { teamApiChain } from './teamApi';
import { prepareSubProfEvolution, settleSubProfEvolution } from './subProfEvolution';

type Notify = (message: string) => void;
interface GroupContext extends EvolutionContext {
  eventBook?(turn?: number): import('./turnSettlement').TurnSettlement;
  setTerritoryPhaseLog: Notify;
  setTeamPhaseLog: Notify;
  setCosmosPhaseLog: Notify;
}

function onscreenNpcs(command: string) {
  return Object.values(useNpc.getState().npcs)
    .filter(npc => !npc.isDead && npc.onScene)
    .map(npc => `[${npc.id}] ${npc.name}（${npc.realm || '阶位未知'}）`).join('\n')
    || `（无在场 NPC，${command} 只能用已建档的 C-id）`;
}

function serializeTerritorySnapshot(): string {
  const T = useTerritory.getState();
  if (!T.unlocked) return '（领地尚未开辟。若本回合正文中主角建立/获得了据点/基地/领地，用 unlockTerritory 开辟；name 取正文中该基地的既有称呼或主角为其起的名字，正文未命名则留空 name（待玩家自定义），**不要凭空编一个通用名如“轮回乐园基地/我的领地”**。）';
  const cap = buildingCap(T.level);
  const npcs = useNpc.getState().npcs;
  const lines: string[] = [
    `名称：${T.name || '（未命名）'}`,
    `等级：${realmFromLevel(T.level)}·Lv.${T.level}（建设进度 ${T.buildProgress}/100）`,
    `建筑：${T.buildings.length}/${cap} 栋${T.buildings.length ? '——' + T.buildings.map((b) => `${b.name}(Lv.${b.level})`).join('、') : '（无）'}`,
    `领地效果：${T.effects.length ? T.effects.map((e) => e.name).join('、') : '（无）'}`,
    // 成员标出 C-id↔NPC名：AI 关联只能用 C-id；已列出的 NPC 即已是成员，勿重复 addMember
    `成员（关联只用 C-id）：${T.members.length ? T.members.map((m) => { const nm = npcs[m.id]?.name; return `${m.id}${nm && nm !== m.id ? '·' + nm : ''}${m.role ? '(' + m.role + ')' : ''}`; }).join('、') : '（无）'}`,
    // 仓库列出现有全名+品级：入库已有物资须照抄全名使其累加，勿换写法另建
    `仓库（入库已有物资照抄全名）：${T.storageItems.length ? T.storageItems.map((i) => `${i.name}${i.gradeDesc ? '[' + i.gradeDesc + ']' : ''}×${i.quantity}`).slice(0, 20).join('、') : '（空）'}`,
    `外观：${T.appearance || '（未描写）'}`,
    `被动产出：${T.passiveOutput || '（无）'}`,
  ];
  return lines.join('\n');
}

function territoryPrompt(narrative: string, snapshot: string) {
  const T = useTerritory.getState();
  const playerName = usePlayer.getState().profile.name || '主角';

  // 主角背包清单：喂给领地阶段，明确"这些在主角背包里、别 storeItem 搬进领地仓库"（防"背包一个领地一个 + 领地白板"）
  const bag = useItems.getState().items;
  const bagText = bag.length > 0
    ? bag.slice(0, 80).map((it) => `${it.name}${it.gradeDesc ? '·' + it.gradeDesc : ''}`).join('、') + (bag.length > 80 ? ` …等 ${bag.length} 件` : '')
    : '（空）';

  return buildTerritorySystemPrompt(T.settings.entries)
    .replaceAll('${story_text}', narrative)
    .replaceAll('${territory_snapshot}', snapshot)
    .replaceAll('${onscreen_npcs}', onscreenNpcs('addMember'))
    .replaceAll('${player_name}', playerName)
    + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + TERRITORY_EFFECT_RULE + '\n' + TERRITORY_STABILITY_RULE + '\n' + TERRITORY_DEDUP_RULE + '\n' + TERRITORY_WAREHOUSE_RULE
    + '\n【主角背包物品（这些是主角随身的·绝不 storeItem 进领地仓库）】\n' + bagText
    + '\n' + getPrompt('TERRITORY_COT_RULE', TERRITORY_COT_RULE)
    // 📒 账本三护栏（systems/ledgerCheck）：领地有仓库进出与被动产出，正是这三条的适用面。
    //   治「产业在运转，AI 却因为正文没写成交就记 0 收入」。
    + '\n\n' + LEDGER_GUARD_HINT;
}

function serializeTeamSnapshot(): string {
  const T = useTeam.getState();
  if (!T.established) return '（主角尚未建立冒险团。仅当本回合正文明确写出主角"建立/正式组建永久冒险团"时，才用 establishTeam 建团；否则输出空指令、不要创建。）';
  const cap = teamMemberCap(T.rank);
  const a = T.assessment;
  const asLine = a.pending
    ? `考核中：${a.note || ''}（目标阶位 ${a.targetRank || '?'}，状态 ${a.status}）——进入考核世界后 startAssessment，出结果用 resolveAssessment(pass/fail/disband）`
    : (a.status !== 'none' ? `上次考核：${a.status}` : '无');
  const joined = !!T.leaderId && T.leaderId !== 'B1';   // 加入他人团：主角非团长
  const leaderLine = joined
    ? `团长(领导人)：${T.leaderId.startsWith('C') ? T.leaderId + (T.leaderName ? '·' + T.leaderName : '') : (T.leaderName || '某 NPC')}（**主角不是团长，只是成员，勿改成主角领导**）`
    : `团长(领导人)：主角(B1)`;
  return [
    `团名：${T.name || '（未命名）'}${T.disbanded ? '（已解散）' : ''}`,
    leaderLine,
    `阶位：${T.rank}　团队经验：${T.teamExp}/100　活跃度：${T.activity}/100（晋级需活跃度≥${60}）`,
    `成员：${T.members.length}/${cap}${T.members.length ? '——' + T.members.map((m) => `${m.id || m.name}${m.role ? '(' + m.role + ')' : ''}`).join('、') : (joined ? '（无）' : '（仅团长主角）')}`,
    `团队效果：${T.perks.length ? T.perks.map((p) => p.name + (p.desc ? '（' + String(p.desc).slice(0, 120) + '）' : '')).join('、') : '（无）'}`,
    `考核：${asLine}`,
    T.dispatchActive && `外派成员：${T.dispatchActive.memberIds.join('、')}（执行委托中，结果由前端结算）`,
    T.deeds.length && '近期已入档事件：' + T.deeds.slice(-4).map(d => String(d.description ?? '').slice(0, 120)).join('；'),
  ].filter(Boolean).join('\n');
}

function teamPrompt(narrative: string, snapshot: string) {
  const T = useTeam.getState();
  return buildTeamSystemPrompt(T.settings.entries)
    .replaceAll('${story_text}', narrative)
    .replaceAll('${team_snapshot}', snapshot)
    .replaceAll('${onscreen_npcs}', onscreenNpcs('addTeamMember'))
    .replaceAll('${player_name}', usePlayer.getState().profile.name || '主角')
    + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + TEAM_DEDUP_RULE + '\n' + getPrompt('TEAM_COT_RULE', TEAM_COT_RULE);
}

function sharedApi() {
  const ss = useSettings.getState();
  return ss.textUseSharedApi ? ss.api : ss.textApi;
}

function phaseFailure(guard: EvolutionGuard, label: string, error: unknown, notify?: Notify) {
  if (guard.current() && !(error instanceof Error && error.name === 'AbortError')) {
    console.warn(label + '演化失败', apiLogFailure(error));
    notify?.(`⚠ ${label}更新失败：${(error instanceof Error ? error.message : String(error)).slice(0, 50)}`);
  }
  // 普通模型异常只影响本阶段。写入失败已经回滚，必须继续传给回合管理。
  if (error instanceof StateTransactionError) throw error;
}

function clearLater(guard: EvolutionGuard, notify: Notify) {
  setTimeout(() => { if (guard.latest()) notify(''); }, 8000);
}

const groups = {
  territory: {
    label: '领地', store: useTerritory, snapshot: serializeTerritorySnapshot,
    chain() {
      const state = useTerritory.getState();
      return resolveApiChain('territory', state.territoryUseSharedApi ? sharedApi() : state.territoryApi);
    },
    prompt: territoryPrompt, settle: settleTerritoryEvolution,
    instruction: '**先输出一个 <think>…</think> 思考块**，按「领地演化思维链」逐项自检（尤其：本轮没明确建立领地就绝不凭空造领地/建筑）；**随后**按【输出格式铁律】输出 <upstore> 指令块（必要时附 <state> 块），无变化输出空块。',
  },
  team: {
    label: '冒险团', store: useTeam, snapshot: serializeTeamSnapshot,
    chain: () => teamApiChain(useTeam.getState(), useSettings.getState()),
    prompt: teamPrompt, settle: settleTeamEvolution,
    instruction: '**先输出一个 <think>…</think> 思考块**，按「冒险团演化思维链」逐项自检（尤其：团队未建立且本轮未明确建团就绝不凭空建团）；**随后**按【输出格式铁律】输出 <upstore> 指令块（必要时附 <state> 块），无变化输出空块。',
  },
};

export function createGroupEvolution(ctx: GroupContext) {
  const { currentTurn, evolutionTurn, setCosmosPhaseLog } = ctx;
  function groupPhase(key: keyof typeof groups, notify: Notify) {
    const group = groups[key];
    return async (narrative: string, force = false) => {
      const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), key));
      if (!guard.current()) return;
      notify('');
      const { settings } = group.store.getState();
      if (!settings.enabled || (!force && guard.turn % (settings.frequency || 1) !== 0)) return;
      const teamBook = key === 'team' ? ctx.eventBook?.(guard.turn) : undefined;
      if (teamBook?.mvu && (teamBook.replayTeam || teamBook.mvu.reroll || useTeam.getState().teamUseSharedApi)) return;
      const chain = group.chain();
      const configurationError = !chain[0]?.baseUrl || !chain[0]?.apiKey
        ? '请在 API 设置中核对接口地址、密钥和模型。'
        : !settings.entries?.some(e => e.enabled) ? '请至少启用一条演化预设。' : '';
      if (configurationError) {
        reportGenerationFailure({ label: group.label + '演化', stage: '配置', error: configurationError });
        notify('⚠ ' + group.label + '更新失败：' + configurationError);
        clearLater(guard, notify);
        return;
      }
      notify(group.label + '演化中…');
      const responseCheck = generationScope();
      try {
        const snapshot = group.snapshot();
        const { content } = responseCheck.watch(await apiChatFallback(chain, [
          { role: 'system', content: group.prompt(narrative, snapshot) },
          { role: 'user', content: group.instruction },
        ], { promptTask: key, timeoutMs: 120000, signal: guard.signal, requireContent: true }));
        if (!guard.current()) return;
        if (snapshot !== group.snapshot()) throw Error('等待期间档案已变化，请重新演化');
        const reply = completeEvolutionCommands(content, group.label, false, responseCheck.repairs);
        const applied = group.settle(guard, reply);
        // 重 Roll 从行动前快照恢复，只重放已提交的团队指令，不存接口配置或推理过程。
        if (teamBook?.mvu && applied) teamBook.teamReply = reply;
        if (applied != null && guard.current()) notify('✓ ' + group.label + '演化完成');
      } catch (error) {
        responseCheck.fail(error);
        phaseFailure(guard, group.label, error, notify);
      } finally { clearLater(guard, notify); }
    };
  }

  // 副职业只结算配方熟练度和质变，职业本体与升级仍由配方树管理。
  async function runSubProfEvolutionPhase(narrative: string) {
    const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), 'subprof'));
    if (!guard.current()) return;
    const plan = prepareSubProfEvolution(narrative);
    const panel = ctx.eventBook?.(guard.turn).panelGuard(narrative);
    if (!plan) return;
    const chain = resolveTreeApiChain();
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { reportGenerationFailure({ label: '副职业演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[SubProf] API 未配置，跳过副职业演化'); return; }

    const responseCheck = generationScope();
    try {
      const { content: rawReply } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: SUBPROF_EVO_PROMPT },
        { role: 'user', content: plan.userContent },
      ], { promptTask: 'professionProgress', timeoutMs: 120000, signal: guard.signal, requireContent: true }));
      if (!guard.current()) return;
      settleSubProfEvolution(guard, plan, completeEvolutionCommands(rawReply, '副职业', false, responseCheck.repairs), panel);
    } catch (error) {
      responseCheck.fail(error);
      phaseFailure(guard, '副职业', error);
    }
  }

  async function runCosmosEvolutionPhase(narrative: string, force = false) {
    const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), 'cosmos'));
    if (!guard.current()) return;
    setCosmosPhaseLog('');
    const C = useCosmos.getState();
    if (!C.settings.enabled || (!force && guard.turn % (C.settings.frequency || 3) !== 0)) return;
    const book = ctx.eventBook?.(guard.turn);
    const mvu = !!(book?.mvuMode || book?.mvu);
    if (mvu && (!C.settings.mvuEnabled || !book?.mvu || book.mvu.pending || book.mvu.reroll || book.replayTeam)) return;
    const chain = resolveFeatureApiChain('cosmos', C.cosmosUseSharedApi, C.cosmosApi);
    const responseCheck = generationScope();
    try {
      const systemPrompt = prepareCosmosEvolution(guard, narrative, getPrompt('ERA_EVOLUTION_RULE', ERA_EVOLUTION_RULE),
        !!chain[0]?.baseUrl && !!chain[0]?.apiKey);
      if (!systemPrompt || !guard.current()) return;
      const board = useCosmos.getState();
      setCosmosPhaseLog('万族演化中…');
      const { content: reply } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: '只输出一个 JSON 对象 {"entities":[...],"eras":[...],"events":[...],"digest":"..."}，不要任何多余文字。各数组无变化时给空数组。' },
      ], { promptTask: 'cosmosEvolution', timeoutMs: 90000, signal: guard.signal, requireContent: true }));
      if (!guard.current()) return;
      const live = useCosmos.getState();
      if (!live.settings.enabled || (mvu && !live.settings.mvuEnabled)) return;
      if (live.settings.seedMode !== board.settings.seedMode) throw Error('等待期间已切换宇宙种子，请重新演化');
      if (live.entities !== board.entities || live.eras !== board.eras || live.events !== board.events) throw Error('等待期间棋盘已变化，请重新演化');
      const data = parseEvolutionJson(reply, responseCheck.repairs);
      if (!data || (!Array.isArray(data.entities) && !Array.isArray(data.eras) && !Array.isArray(data.events)) ||
          (data.events !== undefined && !Array.isArray(data.events)) ||
          (data.entities !== undefined && !Array.isArray(data.entities)) ||
          (data.eras !== undefined && !Array.isArray(data.eras))) throw Error('未收到有效的万族推演结果');
      const result = settleCosmosEvolution(guard, data, narrative);
      if (!result || !guard.current()) return;
      const { n, digest } = result;
      setCosmosPhaseLog(digest ? `✓ 万族演化：${digest.slice(0, 40)}` : `✓ 万族演化完成（${n} 项变更）`);
    } catch (error) {
      responseCheck.fail(error);
      phaseFailure(guard, '万族', error, setCosmosPhaseLog);
    } finally { clearLater(guard, setCosmosPhaseLog); }
  }

  return {
    runTerritoryEvolutionPhase: groupPhase('territory', ctx.setTerritoryPhaseLog),
    runTeamEvolutionPhase: groupPhase('team', ctx.setTeamPhaseLog),
    runSubProfEvolutionPhase, runCosmosEvolutionPhase,
  };
}
