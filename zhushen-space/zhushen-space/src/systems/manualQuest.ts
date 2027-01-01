import { isMvuMode } from '../store/variableMode';
import { generationScope } from './generationDiagnostics';
import { useCharacters } from '../store/characterStore';
import { isMainQuest, useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { missionGuide, newMissionPenalty } from './paradiseMission';
import { renderPrompt } from '../store/promptOverrideStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { completeEvolutionCommands, type EvolutionContext } from './evolutionRequest';
import { taskFromCols } from './miscParser';
import { QUEST_KILL_TIER_RULE, QUEST_PLANNING_RULE, TASK_CANON_RULE, TASK_SYSTEM_ROLE } from './questEvolution';
import { isTerminalTaskStatus } from './questGuard';
import { parseQuestCommand } from './questCommands';
import { runStateTransaction, StateTransactionError } from './stateTransaction';
import { isHomeWorld, sameWorld } from './worldScope';

// 手动重规划只能新建一条主线。不能把附带的时间、结算、删任务等命令交给通用杂项解析器。
function parseMainQuest(reply: string, newId: string, repair: (notes: string[]) => void) {
  const text = completeEvolutionCommands(reply, '任务', false, repair).replace(/^`{3}\w*\s*|\s*`{3}$/g, '');
  const body = /^<upstore\s*>\s*([\s\S]+?)\s*;?\s*<\/upstore\s*>$/i.exec(text)?.[1];
  const command = body && parseQuestCommand(body);
  if (!command || command.op !== 'set' || command.id !== newId ||
      typeof command.data['1'] !== 'string' || !command.data['1'].trim()) return;
  const task = taskFromCols(command.data);
  if (isTerminalTaskStatus(task.status) || task.kind === '支线' || !task.rings?.length) return;
  return task;
}

/** 与杂项共用同回合请求保护。网络等待期间换档、换世界或任务被编辑时，保留现状。 */
export function createManualQuest({ currentTurn, evolutionTurn, setMiscPhaseLog }: EvolutionContext & {
  setMiscPhaseLog(message: string): void;
}) {
  return async function manualGenTask(tendency: string): Promise<{ ok: boolean; msg: string }> {
    if (isMvuMode()) return { ok: false, msg: '当前使用 MVU。请在正文中说明想接取的任务，或切换到常规演化后手动生成主线。' };
    const M = useMisc.getState();
    if (!M.worldName?.trim() || isHomeWorld(M.worldName)) return { ok: false, msg: '当前在乐园枢纽。请先进入一个衍生世界，再手动生成主线。' };
    const ss = useSettings.getState();
    const legacyApi = M.miscUseSharedApi ? (ss.textUseSharedApi ? ss.api : ss.textApi) : M.miscApi;
    const chain = resolveApiChain('misc', legacyApi);
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { ok: false, msg: '杂项 API 未配置（变量管理 → 杂项演化 → API 设置），无法生成。' };
    const guard = evolutionTurn(currentTurn(), 'misc');
    const _pp = usePlayer.getState().profile;
    const stale = { ok: false, msg: '回合、世界或任务已变化，本次生成已取消。' };
    const current = () => {
      const live = useMisc.getState();
      return !isMvuMode() && guard.current() && usePlayer.getState().profile.homeParadise === _pp.homeParadise &&
        live.worldName === M.worldName && live.lastWorldSettleAt === M.lastWorldSettleAt &&
        live.tasks === M.tasks && live.archivedTasks === M.archivedTasks && live.frozenTasks === M.frozenTasks;
    };
    if (!current()) return stale;
    setMiscPhaseLog('');
    const fanficOn = ss.fanficMode;
    const situation = [_pp.name, _pp.tier && `${_pp.tier}·Lv${_pp.level ?? 1}`, _pp.identity && `身份:${_pp.identity}`, _pp.location && `位置:${_pp.location}`].filter(Boolean).join('｜');
    const _b1g = useCharacters.getState().characters['B1'];
    const _skG = _b1g?.skills ?? [];
    const professionInfo = [
      _pp.profession && `职业:${_pp.profession}`,
      _skG.length && `技能:${_skG.slice(0, 10).map((s) => `${String(s.name || '').split('|')[0].trim()}${s.skillType ? `(${s.skillType})` : ''}`).filter(Boolean).join('、')}`,
      (_b1g?.traits?.length ?? 0) > 0 && `天赋:${(_b1g!.traits).slice(0, 6).map((t) => String(t.name || '').split('|')[0].trim()).filter(Boolean).join('、')}`,
      (_b1g?.subProfessions?.length ?? 0) > 0 && `副职业:${(_b1g!.subProfessions!).slice(0, 6).map((sp) => String(sp.name || '').split('|')[0].trim()).filter(Boolean).join('、')}`,
    ].filter(Boolean).join('｜');
    const wTier = M.worldTier || _pp.tier || '';
    const newId = M.nextTaskId();
    const sys = [
      TASK_SYSTEM_ROLE, missionGuide(_pp.homeParadise, true),
      '现在据下述规则、当前世界与【玩家任务倾向】，为当前任务世界生成【一条主线任务】的建表命令——务必目标具体清楚、扎根本世界、贴合玩家倾向。',
      renderPrompt(QUEST_PLANNING_RULE), TASK_CANON_RULE, QUEST_KILL_TIER_RULE,
      `【当前世界】：${M.worldName}`,
      wTier ? `【本世界难度·锁定】：${wTier}（敌人/难度/击杀目标阶位上限按此，不随主角升级变化）` : '',
      `【主角当前处境】：${situation || '（未建档）'}`,
      `【主角职业与专长（据此让职业所长有用武之地·别不看职业千篇一律塞战斗）】：${professionInfo || '（未建职业/技能）'}`,
      `【同人增强】：${fanficOn ? '开——若为已知作品，先按【同人世界·任务接地】锚定主角所处的具体时间线/事件的真实反派与冲突，别乱拉不相干强敌' : '关'}`,
      `【输出铁则·最高优先】只输出**一条** \`set({...})\` 命令、且放进 <upstore>…</upstore> 内：任务 id 用 "${newId}"、\`kind:"主线"\`、带 \`finale\`、\`currentRing:1\`、\`rings\` 一次写满全部环（通常 6~12 环，按玩家指定的短篇可用 3 环·第1环 \`status:"active"\` 其余 \`"planned"\`·各环给全 goal/reward(六选三)/penalty(按本园与已公示条款)），**首环的 goal 写清可行动的对象、验收凭证及交接对象，绝不把任何环标 done/达成**。除 <upstore> 块外不要任何解释、正文或多余文字。`,
    ].filter(Boolean).join('\n\n');
    const user = `【玩家任务倾向】：${tendency.trim() || '（无特别倾向，按世界核心目标常规生成）'}\n\n请**紧贴该倾向**为当前世界【${M.worldName}】生成一条主线：若倾向是"不想战斗/偏潜入/偏经营/偏解谜/偏社交"等，就把主线目标与各环设计成对应风格、尽量少正面硬战（但仍要有张力与阶段递进）；只输出 <upstore> 里那一条 set(...)。`;
    const responseCheck = generationScope();
    try {
      const { content } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: sys }, { role: 'user', content: user },
      ], { promptTask: 'manualQuest', timeoutMs: 120000, label: '手动生成主线', signal: guard.signal, requireContent: true }));
      if (!current()) return stale;
      const task = parseMainQuest(content, newId, responseCheck.repairs);
      if (!task) { responseCheck.fail('未收到符合本次编号的有效主线，原任务已保留，请重试。'); return { ok: false, msg: '未收到符合本次编号的有效主线，原任务已保留，请重试。' }; }
      const boundary = M.lastWorldSettleAt || 0;
      const oldMains = M.tasks.filter(t => isMainQuest(t) && (!t.worldName || sameWorld(t.worldName, M.worldName))
        && (boundary <= 0 || (t.addedAt || 0) > boundary));
      runStateTransaction('手动生成主线', () => {
        const replacement = { ...task, kind: '主线' as const, status: '进行中', addedAt: Math.max(Date.now(), boundary + 1) };
        newMissionPenalty(replacement, M.worldName);
        M.upsertTask(replacement);
        // 新任务在已有主线时会自动降级。确认新主线已成功写入后，再替换本世界正在进行的主线。
        M.editTask(newId, { kind: '主线' });
        if (!useMisc.getState().tasks.some(t => t.id === newId && isMainQuest(t))) throw Error('新主线未写入');
        for (const t of oldMains) M.removeTask(t.id);
      });
      return { ok: true, msg: `已按你的倾向生成新主线${oldMains.length ? `，替换了原有 ${oldMains.length} 条主线` : ''}。` };
    } catch (error) {
      responseCheck.fail(error);
      if (error instanceof StateTransactionError) throw error;
      if (!current() || (error instanceof Error && error.name === 'AbortError')) return stale;
      return { ok: false, msg: '生成失败：' + (error instanceof Error ? error.message : String(error)) };
    }
  };
}
