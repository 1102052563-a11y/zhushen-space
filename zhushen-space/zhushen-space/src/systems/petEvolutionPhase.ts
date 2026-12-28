import { PET_EVOLUTION_RULE } from '../promptRules';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { usePetEvo } from '../store/petEvoStore';
import { resolveApiChain } from '../store/settingsStore';
import { bindEvolutionWorld, completeEvolutionCommands, type EvolutionContext } from './evolutionRequest';
import { reportGenerationFailure } from './generationDiagnostics';
import { verifyNpcBlocks } from './npcScene';
import type { EvolutionContext as AutoEvolution } from './evolutionSchedule';
import { getPetApi, npcReplyCheck, petChatCompletion, serializeNpcSnapshot, trimNarrative } from './npcEvolutionHelpers';
import { buildGrowthGuardCtx, buildNpcPhaseSystemPrompt } from './npcEvolutionPrompts';
import { settleNpcReply } from './npcSettlement';
import { isPetLike, ownerOf, selectPetTargets } from './petEvolution';
import { autoGenMissingAttrs, ensureNpcLuck, ensureNpcVitalsCap } from './narrativeVitals';
import { StateTransactionError } from './stateTransaction';

function activePet(pet: NpcRecord) {
  return isPetLike(pet) && !pet.isDead && !pet.archived && pet.frozenAt == null;
}

export function sameLivingPet(pet: NpcRecord, current?: NpcRecord) {
  return !!current && activePet(current) && current.id === pet.id &&
    current.name === pet.name && current.npcTag === pet.npcTag && ownerOf(current) === ownerOf(pet);
}

export function petApiReady() {
  const [api] = resolveApiChain('pet', getPetApi());
  return !!api?.baseUrl && !!api.apiKey;
}

export function petEvolutionCommands(raw: string, label: '宠物演化' | '宠物培养', repair?: (notes: string[]) => void) {
  const text = completeEvolutionCommands(raw, label, false, repair);
  try { verifyNpcBlocks(text); }
  catch (error) {
    if (error instanceof Error) throw Error(error.message.replace(/^NPC/, label));
    throw error;
  }
  return text;
}

interface PetPhaseContext extends EvolutionContext {
  setPetPhaseRunning(running: boolean): void;
  setPetPhaseLog(message: string): void;
  applyNpcShortCommands(reply: string, inScope: (id: string) => boolean, narrative: string): number;
}

export function createPetEvolution(ctx: PetPhaseContext) {
  const { setPetPhaseRunning, setPetPhaseLog, applyNpcShortCommands, currentTurn, evolutionTurn } = ctx;
  // 限定同一批目标用于宏、档案与最终写入。手动单宠不受自动调度和预算限制。
  async function runPetEvolutionPhaseCore(narrative: string, manualId?: string, schedule?: AutoEvolution) {
    const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), 'pet'));
    const { settings } = usePetEvo.getState();
    const eligible = Object.values(useNpc.getState().npcs).filter(
      (r) => (!manualId || manualId === r.id) && activePet(r) && r.name && r.name !== r.id && (r.onScene || r.isBond || r.isFriend),
    );
    const petRecs = schedule?.smart && schedule.plan
      ? selectPetTargets(eligible, schedule.latest, schedule.raw)
      : eligible;
    if (!petRecs.length) {
      const reason = eligible.length ? '本轮未发现宠物活动或状态变化' : '本轮无在场或羁绊宠物';
      if (eligible.length) schedule?.skip('pet', reason);
      setPetPhaseRunning(false);
      setPetPhaseLog(manualId ? '⚠ 该宠物不在本次演化范围内' : '✓ 宠物演化：' + reason);
      setTimeout(() => { if (guard.latest()) setPetPhaseLog(''); }, 5000);
      return false;
    }
    if (!petApiReady()) {
      reportGenerationFailure({ label: '宠物演化', stage: '配置', error: '宠物演化接口未配置，请在 API 接口库中选择 pet 路由或启用共享接口。' });
      setPetPhaseRunning(false);
      setPetPhaseLog('⚠ 宠物演化：API 未配置');
      setTimeout(() => { if (guard.latest()) setPetPhaseLog(''); }, 5000);
      return false;
    }

    const check = npcReplyCheck('宠物演化');
    setPetPhaseRunning(true);
    setPetPhaseLog(`宠物演化中 · 本轮核对 ${petRecs.length} 只`);
    try {
      const trimmed = trimNarrative(narrative);
      const rule = PET_EVOLUTION_RULE + '\n只更新以下档案中的宠物。主人消耗由主角和物品结算处理，禁止再次扣除或替主人生成任何指令。';
      const systemPrompt = buildNpcPhaseSystemPrompt(settings.entries, trimmed, undefined, undefined, rule, petRecs);
      const snapBlock = `# 当前宠物/召唤物的完整现有档案（据此**查漏补缺 / 修正错误 / 去重**；只更新真有变化的字段，其余原样保留·勿凭空重建；**数值默认冻结，除非本轮正文写明"主人的投入"**）\n${petRecs.map(serializeNpcSnapshot).join('\n\n')}\n\n`;
      const userContent  = `${snapBlock}# 本轮正文\n${trimmed}\n\n---\n**先输出一个 <think>…</think> 思考块**，逐项自检（尤其"是否有主人投入才允许动数值"）；**随后**为正文中出现/相关的宠物/召唤物输出 <state> 与 <upstore> 指令（无变化时输出空标签）。禁止输出正文；除 <think> / <state> / <upstore> 外不要有其它文字。`;
      if (schedule && !schedule.take('pet', `核对 ${petRecs.length} 只宠物或召唤物`)) {
        setPetPhaseLog('宠物演化待核对，本回合辅助请求额度已用完');
        return false;
      }
      const response = check.watch(await petChatCompletion(systemPrompt, userContent, 'petEvolution', guard.signal, check.onTrace));
      if (!guard.current()) return;
      const reply = petEvolutionCommands(response, '宠物演化', check.repairs);
      // 只更新本次送出的、返回时仍健在的宠物。档案、技能、短指令及限时状态共用同一范围。
      const live = useNpc.getState().npcs;
      const petIds = new Set(petRecs.filter(pet => sameLivingPet(pet, live[pet.id])).map(pet => pet.id));
      if (!petIds.size) return false;
      const inScope = (id: string) => petIds.has(id);
      const { total, profiles, skills, shorts } = settleNpcReply({
        kind: 'pet', turn: guard.turn, reply, inScope, observed: Object.fromEntries(petRecs.map(n => [n.id, n])),
        growth: buildGrowthGuardCtx(reply, narrative), shortCommands: applyNpcShortCommands,
        refresh: () => { autoGenMissingAttrs(inScope); ensureNpcLuck(inScope); ensureNpcVitalsCap(inScope); },
      });
      if (petIds.size === petRecs.length && guard.current()) schedule?.applied('pet');
      setPetPhaseLog(total > 0
        ? `✓ 宠物演化完成：${profiles} 条档案更新，${skills} 条技能/天赋指令，${shorts} 条短指令`
        : '✓ 宠物演化完成：本轮无变化');
      return true;
    } catch (e) {
      if (guard.current()) check.fail(e, e instanceof StateTransactionError ? '写入' : '校验');
      if (e instanceof StateTransactionError) {
        if (guard.current()) setPetPhaseLog('⚠ ' + e.message);
        throw e;
      }
      if (!guard.current() || (e instanceof Error && e.name === 'AbortError')) return;
      const msg = e instanceof Error ? e.message : '未知错误';
      console.error('[宠物] 演化阶段失败:', msg);
      setPetPhaseLog(`⚠ 宠物演化失败：${msg.slice(0, 60)}`);
    } finally {
      if (guard.latest()) {
        setPetPhaseRunning(false);
        setTimeout(() => { if (guard.latest()) setPetPhaseLog(''); }, 8000);
      }
    }
  }

  async function runPetEvolutionPhase(narrative: string, force = false, schedule?: AutoEvolution) {
    const { settings } = usePetEvo.getState();
    if (!settings.enabled) { return; }
    const freq = settings.frequency || 1;
    if (!force && !schedule && currentTurn() % freq !== 0) {
      console.log(`[宠物] 回合 ${currentTurn()} 不触发（每 ${freq} 回合一次）`);
      return;
    }
    return runPetEvolutionPhaseCore(narrative, undefined, force ? undefined : schedule);
  }
  return { runPetEvolutionPhase, runPetEvolutionPhaseCore };
}
