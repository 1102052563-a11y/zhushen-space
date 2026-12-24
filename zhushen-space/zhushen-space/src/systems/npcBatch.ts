import type { NpcRecord } from '../store/npcStore';
import type { NpcScheduling } from '../store/npcEvoStore';
import { completeEvolutionCommands, evolutionReply } from './evolutionRequest';
import type { Presence } from './npcPresence';

/** 新档、离场自治和需要个人长文的目标继续单人处理。批次不能改变名额或跨角色写入。 */
export function npcFocusJobs(ids: string[], roster: Record<string, NpcRecord>, presence?: Presence) {
  const jobs = new Map<string, string[]>();
  let group: string[] = [];
  for (const id of ids) {
    const r = roster[id];
    const kind = presence?.get(id);
    const individual = r.background && (!r.selfNarration || !r.principles || !r.sampleLines || !r.lifeStory);
    if ((kind !== 'stay' && kind !== 'enter') || individual || !r.onScene || r.isDead) {
      jobs.set(id, [id]);
      group = [];
      continue;
    }
    if (!group.length || group.length === 4) {
      group = [];
      jobs.set(id, group);
    }
    group.push(id);
  }
  return jobs;
}

/** 只有正文名单已核对时才裁掉未参与的在场角色。保留好友轮换、离场自治与周期性检查。 */
export function activeNpcFocus(ids: string[], roster: Record<string, NpcRecord>, presence: Presence,
  sched: NpcScheduling, turn: number) {
  const force = sched.evoGateForceFullEvery ?? 4;
  const full = force > 0 && turn > 0 && turn % force === 0;
  return ids.filter(id => {
    const r = roster[id];
    if (!r.onScene) return true;
    const kind = presence.get(id);
    if (kind === 'enter') return true;
    if (turn - (r.lastEvolvedTurn ?? -Infinity) < Math.max(1, r.freqInterval ?? sched.defaultFreqInterval ?? 1)) return false;
    return full || kind === 'stay' || kind === 'remote' || !!r.isFriend || !!r.partyMember ||
      !!(r.status && !/^(?:正常|健康|无|良好)$/.test(r.status));
  }).sort((a, b) => Number(presence.has(b)) - Number(presence.has(a)));
}

/** 一人一段，所有目标都有完整回应后再提交。缺段、重号、名单外编号和末尾截断不能登记演化成功。 */
export function npcBatchBlocks(reply: string, ids: readonly string[]) {
  const text = evolutionReply(reply, 'NPC 合并演化');
  const blocks = new Map<string, string>();
  const re = /<npc\s+id\s*=\s*["']?([CG]\d+)["']?\s*>([\s\S]*?)<\/npc>/gi;
  let offset = 0;
  for (const match of text.matchAll(re)) {
    const [, id, body] = match;
    if (text.slice(offset, match.index).trim() || !ids.includes(id) || blocks.has(id) || /<\/?npc\b/i.test(body)) {
      throw Error('NPC 合并演化的角色分段不匹配');
    }
    blocks.set(id, completeEvolutionCommands(body, 'NPC ' + id));
    offset = match.index! + match[0].length;
  }
  if (text.slice(offset).trim() || blocks.size !== ids.length) throw Error('NPC 合并演化未完整返回所有角色');
  return blocks;
}
