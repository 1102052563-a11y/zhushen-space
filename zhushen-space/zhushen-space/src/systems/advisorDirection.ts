import { useAdvisor } from '../store/advisorStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useWorldRecord, normWorldName, type WorldRecord } from '../store/worldRecordStore';
import { emptyStudio, pending, type Studio } from './advisorDraft';
import { requestsSettlement } from './settlementIntent';
import { avoidsDirection, relevantBeat } from './advisorIntent';

function key(name: string, world?: WorldRecord) {
  return world?.status === 'active' && normWorldName(world.name) === normWorldName(name)
    ? 'record:' + world.id : 'world:' + name;
}

export const studioKey = () => key(useMisc.getState().worldName, useWorldRecord.getState().getActive());
export const currentStudio = () => useAdvisor.getState().studios[studioKey()] ?? emptyStudio;

export function useStudio() {
  const id = key(useMisc(s => s.worldName), useWorldRecord(s => s.getActive()));
  return useAdvisor(s => s.studios[id] ?? emptyStudio);
}

export function isGuest() {
  const { status, role } = useMp.getState();
  return status === 'connected' && role !== 'host';
}

const paces = {
  slow: '节奏舒缓，留出观察、日常活动和停顿的时间。',
  natural: '节奏自然，允许本轮只处理眼前的事。',
  fast: '节奏紧凑，只加快正在发生的事，不能跳过玩家选择或提前触发其他事件。',
};

// 引导是正文的可选参考。不向正文暴露未来幕、推演记录或未采纳的大纲。
export function advisorDirection(input: string, studio: Studio = currentStudio()) {
  if (isGuest() || requestsSettlement(input) || avoidsDirection(input)) return [];
  const candidate = studio.active && studio.plan?.beats[pending(studio.plan)];
  const beat = candidate ? relevantBeat(input, candidate) : undefined;
  const direction = studio.guiding && studio.direction;
  if (!beat && !direction) return [];
  const data = JSON.stringify({
    意向: direction || undefined,
    当前幕: beat,
  }).replace(/[<>{}]/g, ch => ({ '<': '＜', '>': '＞', '{': '｛', '}': '｝' })[ch]!);
  return [{ role: 'system' as const, content: [
    '【参谋 · 本回合剧情引导】仅作创作参考。以下设想尚未发生，不能作为状态更新、任务结算或角色知情的依据。',
    '玩家行动与已确认的事实优先。只有玩家主动接近该走向、触发条件已由实际事件满足时才参考。否则完全忽略，允许长期离开这条线。',
    '照常写玩家选择的事，写到需要决定就停。不要制造巧遇、偷听、掉落、旁人催促或选项来牵回原路，不要让线索跟着玩家换地点。勿替玩家决定、复活死者或透露幕后设定。',
    paces[studio.pace], data,
  ].join('\n') }];
}
