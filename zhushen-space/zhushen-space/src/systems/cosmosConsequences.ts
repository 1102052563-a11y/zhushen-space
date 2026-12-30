import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { normWorldName, useWorldRecord } from '../store/worldRecordStore';
import { isHomeWorld, sameWorld } from './worldScope';
import { canCosmosInfluence, cosmosRunning } from './cosmosActions';
import { latestCosmosDevelopment, type CosmosEvent } from './cosmosEvents';
import { cosmosQuestEvidence, cosmosQuestInstruction } from './cosmosQuest';
import { runStateTransaction } from './stateTransaction';
import { recordTurnNotice } from './turnChanges';

/** 逐楼核实，不受万族 API 间隔限制。先完成委托，再做本轮的事件裁决。 */
export function checkCosmosTask(turn: number, narrative: string, mvu: boolean) {
  const { settings, events } = useCosmos.getState();
  if (!settings.enabled || (mvu && !settings.mvuEnabled)) return;
  const current = events.find(e => e.taskState === '进行中' && e.stage !== '已结束');
  if (!current || current.selected == null || (current.acceptedTurn ?? turn) >= turn) return;
  const evidence = cosmosQuestEvidence(current, narrative);
  if (!evidence) return;
  const path = current.paths[current.selected];
  const influence = canCosmosInfluence(settings, turn, usePlayer.getState().profile.level ?? 1);
  const world = useMisc.getState().worldName;
  const text = '委托「' + path.title + '」已完成' + (influence ? '，本次行动将影响事件结局。' : '，已记录本次行动。');
  const completed: CosmosEvent = {
    ...current, taskState: '已完成', finishedTurn: turn, evidence, influence,
    timeline: [...current.timeline, { turn, world, text, personal: true }],
  };
  runStateTransaction('虚空委托验收', () => {
    useCosmos.setState({ events: events.map(e => e === current ? completed : e) });
    recordTurnNotice({ source: 'cosmos', turn, eventId: 'void:' + current.id, status: 'applied', reason: text, evidence });
  });
}

/** 世界名只做全名归一匹配，不因作品名有公共前缀就把结局带到另一部作品。 */
export function cosmosWorldLines(events: CosmosEvent[], world: string, worldType?: string, personal = true): string[] {
  const name = normWorldName(world);
  if (!name || worldType === '休闲世界') return [];
  return events.filter(e => e.worlds.some(w => normWorldName(w) === name))
    .sort((a, b) => Number(b.taskState === '进行中') - Number(a.taskState === '进行中') || b.lastTurn - a.lastTurn)
    .slice(0, 3).map(e => {
      const actual = e.stage === '已结束' ? e.consequence || e.outcome : latestCosmosDevelopment(e) || e.summary;
      const route = !personal || e.selected == null ? undefined : e.paths[e.selected];
      const mark = route && e.taskState === '已完成' ? ' 你曾完成「' + route.title + '」，相关势力记得这次协助。'
        : route && e.taskState === '进行中' ? ' 关联委托「' + route.title + '」。' : '';
      return '「' + e.name + '」' + e.stage + ' · ' + actual + mark;
    });
}

export function cosmosWorldContext(worlds: string[], worldType?: string) {
  if (!cosmosRunning()) return '';
  const { events } = useCosmos.getState();
  const matches = [...new Set(worlds)].flatMap(name => {
    // 入场消息也会广播给联机来宾，个人协助记录只展示在本地。
    const lines = cosmosWorldLines(events, name, worldType, false);
    return lines.length ? [{ name, lines }] : [];
  });
  if (!matches.length) return '';
  // 每个匹配世界至少保留一条完整事实，避免截断否定词或漏掉靠后的世界。
  const limit = Math.max(1, Math.floor(6 / matches.length));
  return '【虚空局势】仅在对应世界的环境、警告或支线线索中体现。保持切入点、身份、阶位和主线不变，不重复发奖。\n'
    + matches.map(m => m.name + '：' + m.lines.slice(0, limit).join(' / ')).join('\n');
}

export function inCosmosLeisureWorld(world: string) {
  const active = useWorldRecord.getState().getActive();
  return active?.cardSnapshot?.worldType === '休闲世界' && sameWorld(active.name, world);
}

export function cosmosStoryLines(events: CosmosEvent[], world: string, home: string) {
  if (inCosmosLeisureWorld(world)) return [];
  const lines = cosmosWorldLines(events, world);
  if (!lines.length && (!world || isHomeWorld(world) || sameWorld(world, home))) {
    // 返园仅展示近期发生的公开结果，不传入待定的分支。
    const latest = events.filter(e => e.stage === '已结束').sort((a, b) => b.lastTurn - a.lastTurn)[0];
    if (latest) lines.push('虚空近况 · 「' + latest.name + '」' + latest.outcome);
  }
  const current = events.find(e => e.taskState === '进行中');
  const result = lines.length ? ['【与此地有关的局势】' + lines.join(' / ')
    + ' 仅在场景相关时自然体现影响，不得把推演设想当作事实。'] : [];
  if (current) result.push(cosmosQuestInstruction(current));
  return result;
}
