import { useCosmos, type CosmosSettings } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { isMvuMode, supportsVariableMode, useVariableMode } from '../store/variableMode';
import { persistWritesSuspended } from './compressedStorage';
import { hasInterruptedTurn } from './turnManager';
import type { CosmosEvent } from './cosmosEvents';

export function canCosmosInfluence(settings: CosmosSettings, turn: number, level: number) {
  const auto = settings.participationGate === 'auto' && (turn >= 50 || level >= 61);
  return settings.participationGate !== 'off' && (settings.participationUnlocked || auto);
}

export function cosmosRunning() {
  const s = useCosmos.getState().settings;
  return s.enabled && (!isMvuMode() || s.mvuEnabled === true);
}

export function useCosmosRunning() {
  const s = useCosmos(state => state.settings);
  const single = useMp(state => supportsVariableMode(state.status));
  const mvu = useVariableMode(state => state.mode === 'mvu') && single;
  return s.enabled && (!mvu || s.mvuEnabled === true);
}

/** 委托进度属于跨世界棋盘。只在正式回合之间允许变更选择。 */
export function chooseCosmosTask(id: string, index: number | null): boolean {
  if (!cosmosRunning() || hasInterruptedTurn() || persistWritesSuspended()) return false;
  const { events } = useCosmos.getState();
  const event = events.find(e => e.id === id);
  if (!event || event.stage === '已结束') return false;
  const { turnCount: turn, worldName: world } = useMisc.getState();
  let next: CosmosEvent;
  if (index == null) {
    if (event.taskState !== '进行中') return false;
    next = { ...event, taskState: '已放弃', finishedTurn: turn };
  } else {
    if (event.taskState !== '可接取' || !Number.isInteger(index) || !event.paths[index] ||
        events.some(e => e.taskState === '进行中')) return false;
    next = { ...event, selected: index, taskState: '进行中', acceptedTurn: turn };
  }
  const path = next.paths[next.selected!];
  next.timeline = [...event.timeline, { turn, world, personal: true, text: (index === null ? '已放弃' : '已接取') + '委托「' + path.title + '」' }];
  useCosmos.setState({ events: events.map(e => e === event ? next : e) });
  return true;
}
