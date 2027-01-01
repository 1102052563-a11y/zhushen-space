import type { NpcRecord } from '../../store/npcStore';
import type { StorySummary } from '../storyMemory/types';
import type { Evidence, Scene } from './types';

type Person = Pick<NpcRecord, 'id' | 'name' | 'relations' | 'callPlayer' | 'onScene' |
  'worldName' | 'isBond' | 'isFriend' | 'partyMember' | 'archived' | 'isDead' | 'frozenAt'>;
export const past = /曾经|想起|回忆|回想|回顾|复盘|追忆|上次|当初|从前|当时|旧事|当年|那次|那笔|以前|先前|来龙去脉|还记得|后来|旧账|过去的/;
export const turningPoint = /约定|答应|承诺|救命|诀别|牺牲|身亡|死亡|结仇|背叛|反目|谈崩|和解|拒绝|决裂|兑现|核销|划名|作废|解除|传承|拜师|觉醒|誓言|认亲|托付/;

export function currentRecord(row: StorySummary, turn: number) {
  return !row.stale && (!turn || !row.to || row.to <= turn);
}

// A relationship belongs to a specific branch and person. Don't copy relations with other NPCs.
function relationToHero(relations: string) {
  // Old saves mix character IDs and written names. A semicolon without a new
  // addressee is still part of the same relationship (e.g. an offer to renegotiate).
  const parts = (relations || '').split(/[;；\n]+(?=\s*[\p{L}\p{N}·._-]{1,32}\s*[:：])/u);
  const hero = parts.find(p => /^\s*(?:B1|主角|玩家)\s*[:：]/i.test(p));
  if (hero) return hero.replace(/^\s*(?:B1|主角|玩家)\s*[:：]\s*/i,'').trim();
  const first = parts[0] || '';
  return /^\s*[\p{L}\p{N}·._-]{1,32}\s*[:：]/u.test(first) ? '' : first.trim();
}

export function peopleEvidence(scene: Scene, people: Person[], linked: Set<string>, max: number) {
  if (!max) return [];
  const candidates: Evidence[] = [];
  const direct = scene.input;
  const unique = new Map<string, number>();
  const current = people.filter(p => p.name && !p.archived && !p.frozenAt &&
    (!p.worldName || p.worldName === scene.world || p.isBond || p.partyMember));
  for (const p of current) unique.set(p.name, (unique.get(p.name) ?? 0) + 1);
  for (const p of current) {
    const byId = new RegExp('(?:^|[^A-Za-z0-9])' + p.id.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9])').test(direct);
    if (unique.get(p.name)! > 1 && !byId) continue;
    const name = p.name;
    const exact = direct.includes(name) || byId;
    const relevant = exact || linked.has(name) || scene.recent.includes(name);
    const important = p.isFriend || p.isBond || p.partyMember;
    if (!relevant && !(important && p.onScene)) continue;
    if (scene.fighting && !exact && !p.onScene) continue;
    const relation = relationToHero(p.relations);
    const status = p.isDead ? '已死亡，不可当作在场' : p.onScene ? '在场' : '离场';
    if (!relation && !p.callPlayer && !p.isDead && !important) continue;
    const info = [name + '（' + status + '）', relation, p.callPlayer && !p.isDead ? '称呼主角为' + p.callPlayer : ''].filter(Boolean);
    candidates.push({scope:'core', source:p.id, key:'actor/' + p.id, names:[name],
      score: p.isDead || exact ? 100 : relevant && (important || turningPoint.test(relation)) ? 93 : relevant ? 82 : 65,
      text:info.join(' · ')});
  }
  return candidates.sort((a,b)=> b.score - a.score).slice(0, Math.min(max, scene.fighting ? 1 : 3));
}

// Pinned source summaries stay in the save even when not selected. Edits, unpinning or a
// rollback take effect immediately. No shadow copy and no new write from a model reply.
export function markCore(rows: StorySummary[], id: string, pinned: boolean) {
  return rows.map(row => row.id === id && !(row.stale && pinned) ? { ...row, pinned } : row);
}
