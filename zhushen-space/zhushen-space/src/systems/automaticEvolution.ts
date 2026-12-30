import { useTeam } from '../store/adventureTeamStore';
import { useCosmos } from '../store/cosmosStore';
import { useFactionEvo } from '../store/factionEvoStore';
import { useItems } from '../store/itemStore';
import { useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { useTerritory } from '../store/territoryStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useVariables } from '../store/variableStore';
import { createEvolutionBudget, evolutionInterval, evolutionNames, type EvolutionContext, type EvolutionKey } from './evolutionSchedule';
import type { ChatMessage } from './chatMessage';
import { landEvidence } from './landContext';
import { pendingNarratives } from './recentNarrative';
import type { EvolutionRunners, PostNarrativeInput } from './postNarrativePhases';
import { recordTurnNotice } from './turnChanges';
import { presenceSignal } from './turnPlan';
import type { TurnSettlement } from './turnSettlement';

/** 只给自动流程提供本轮上下文。保留手动、重算和访客入口原有的调用契约。 */
export function prepareAutomaticEvolution(book: TurnSettlement, narrative: string, run: EvolutionRunners,
  current: () => boolean, inCombat: boolean, connected: boolean, assistantMsgId?: number,
  rows?: () => readonly ChatMessage[]) {
  const { phaseSched, smartEvolution, evolutionCallLimit } = useSettings.getState();
  const { variables } = useVariables.getState();
  const npc = useNpcEvo.getState().settings;
  const faction = useFactionEvo.getState().settings;
  const team = useTeam.getState();
  const cosmos = useCosmos.getState().settings;
  const turn = book.turn;
  const previous = useTurnInsight.getState().snapshots.at(-1);
  const { controls, report } = createEvolutionBudget(turn, evolutionCallLimit, (key, reason, status) => {
    recordTurnNotice({ turn, source: key, status, eventId: 'schedule:' + (assistantMsgId ?? turn) + ':' + key + ':' + status,
      reason: evolutionNames[key] + ' · ' + reason });
  }, current, previous?.turn === turn - 1 ? previous.evolution : undefined);

  // B 策略的单人间隔由各自的目标筛选器判断，不把策略 A 的间隔叠到 B 上。
  const frequencies = {
    item: useItems.getState().settings.frequency, player: usePlayer.getState().settings.frequency,
    pet: usePetEvo.getState().settings.frequency, npc: npc.strategy === 'B' ? 1 : npc.frequency,
    faction: faction.strategy === 'A' ? faction.frequency : 1, territory: useTerritory.getState().settings.frequency,
    team: team.settings.frequency, cosmos: cosmos.frequency || 3,
  };
  const schedule: NonNullable<PostNarrativeInput['phaseSched']> = { ...phaseSched };
  for (const key of Object.keys(frequencies) as (keyof typeof frequencies)[]) {
    schedule[key] = { ...schedule[key], every: evolutionInterval(schedule[key], frequencies[key]) };
  }

  const raw = book.rawNarrative || narrative;
  const reliable = smartEvolution && !connected && !inCombat && !book.needsReview && !!book.plan &&
    !variables.some(v => v.key === 'evolve');
  const single = (key: EvolutionKey) =>
    reliable && schedule[key]?.every === 1 && (schedule[key]?.read ?? 1) === 1;
  const presence = single('npc') && npc.enabled && npc.strategy === 'B' && npc.scheduling.targetMode === 'auto' &&
    !variables.some(v => v.key === 'presence')
    ? presenceSignal(raw) : undefined;
  function context(key: EvolutionKey): EvolutionContext {
    const smart = single(key);
    const read = schedule[key]?.read ?? 1;
    const pending = read > 1 && (key === 'item' || key === 'player')
      ? pendingNarratives(rows?.() ?? [], narrative, assistantMsgId, turn, read, schedule[key]?.every ?? 1, report.lastAppliedTurn[key])
      : undefined;
    return { ...controls, raw, latest: narrative, smart, plan: smart ? book.plan : undefined, presence, pending };
  }
  const runners: EvolutionRunners = {
    ...run,
    item: text => run.item(text, context('item')),
    player: text => run.player(text, false, context('player')),
    npc: text => run.npc(text, false, context('npc')),
    pet: text => run.pet(text, false, context('pet')),
    // 这四个处理器的第二参数只跳过内部频率门。模块自身的启用开关仍然生效。
    faction: text => run.faction(text, true),
    territory: () => run.territory(landEvidence(rows?.() ?? [], narrative, assistantMsgId, turn,
      schedule.territory?.every ?? 1, schedule.territory?.read ?? 1), true, true),
    team: text => run.team(text, true), cosmos: text => run.cosmos(text, true),
  };
  const independentTerritory = useTerritory.getState().settings.enabled && !connected && !book.replayLand &&
    !book.replayTeam && !book.mvu?.reroll && !book.mvu?.pending;
  const independentTeam = team.settings.enabled && !team.teamUseSharedApi && !book.replayTeam;
  // 万族按独立开关运行，接口可沿用正文路由。旧档没有此开关时不增加请求。
  const cosmosEnabled = cosmos.enabled === true && (!(book.mvu || book.mvuMode) || cosmos.mvuEnabled === true);
  return { runners, report, controls, presence,
    routing: { phaseSched: schedule, variables, smartEvolution, inCombat, connected, independentTeam, independentTerritory, cosmosEnabled } };
}
