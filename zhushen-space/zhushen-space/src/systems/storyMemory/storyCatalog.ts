import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { isMvuMode } from '../../store/variableMode';
import { importantDeeds } from '../mvu/heroDeeds';
import { isPetLike } from '../petEvolution';
import { playerItemFullLine, skillLine, subProfLines, talentLine } from '../structuredRecall';
import { textHash } from '../turnFingerprint';
import { activeNpcs } from '../worldScope';
import type { Catalog, Entry } from './storyIndex';
import type { PlotThread, StoryConfig, StorySummary } from './types';

function join(...parts: unknown[]) {
  return parts.filter(Boolean).join(' · ');
}

function summaryEntry(record: StorySummary, threads: Map<string, PlotThread>, parent?: string): Entry {
  const { id, title, world, characters, items, text, from, to } = record;
  const range = from && to ? `第${from}～${to}回合` : '';
  const links = [...characters, ...items, ...(record.legacyFact?.keywords ?? [])];
  const clues = record.threadIds.map(k => threads.get(k)?.text).filter(Boolean).join('；');
  return {
    id, parent, world, name: title, aliases: links,
    hint: join(world, range, links.slice(0, 5).join('、'), clues.slice(0, 30)),
    search: text + ' ' + clues,
    detail: () => `${join(title, world, range)}｜${text}`,
  };
}

/** 角色、物品和主角资料直接读取游戏状态。无编号的天赋等按种类和唯一名称定位，避免顺序变化指向另一条资料。 */
function playerEntries(mvu: boolean): Entry[] {
  const b1 = useCharacters.getState().characters.B1;
  const p = usePlayer.getState().profile;
  const records: Entry[] = [];
  function append(kind: string, name: string | undefined, info: string | undefined, render?: () => string) {
    if (!name?.trim()) return;
    const id = 'P' + textHash(kind + '|' + name);
    records.push({
      id, name, hint: join(kind, info?.slice(0, 34)), search: info,
      detail: () => `${kind}｜${render ? render().trim().replace(/^·\s*/, '') : join(name, info)}`,
    });
  }
  for (const s of b1?.skills ?? []) append('技能', s.name, join(s.effect, s.desc), () => skillLine(s));
  for (const t of b1?.traits ?? []) append('天赋', t.name, join(t.category, t.effect, t.desc), () => talentLine(t));
  for (const t of b1?.titles ?? []) append('称号', t.name, join(t.equipped ? '已佩戴' : '未佩戴', t.effect, t.bonusEffect, t.desc));
  if (!b1?.titles?.some(t => t.name === p.title)) append('称号', p.title, '当前称号');
  // MVU 在本轮实际用到时读取已解锁的副职业，索引不再把整份职业目录重复发给模型。
  if (!mvu) {
    for (const s of b1?.subProfessions ?? []) append('副职业', s.name, join(s.category, s.effect, s.desc),
      () => join(subProfLines([s])[0], s.effect, s.desc));
  }
  append('职业', p.profession, undefined);
  if (p.raceDetail) append('种族与血统', p.race || '种族', p.raceDetail);
  append('入园前职业', p.preParadiseJob, undefined);
  if (p.background) append('身世', '背景', p.background);
  if (p.personality || p.personalityDetail) append('性格', p.personality || '性格特征', p.personalityDetail);
  return records;
}

export function storyCatalog(cfg: StoryConfig): Catalog {
  const mvu = isMvuMode();
  const { storyMemory } = useMisc.getState();
  const result: Catalog = { largeSummaries: [], smallSummaries: [], characters: [], items: [], player: [] };
  if (cfg.maxLarge || cfg.maxSmall) {
    const threads = new Map(storyMemory.threads.filter(t => t.status !== 'done').map(t => [t.id, t]));
    const parents = new Map<string, string>();
    for (const s of [...storyMemory.large].reverse()) {
      if (s.stale) continue;
      for (const child of s.children ?? []) parents.set(child, s.id);
      if (cfg.maxLarge) result.largeSummaries.push(summaryEntry(s, threads));
    }
    if (cfg.maxSmall) for (const s of [...storyMemory.small].reverse()) {
      if (!s.stale) result.smallSummaries.push(summaryEntry(s, threads, parents.get(s.id)));
    }
  }
  if (cfg.maxNpcs) {
    // 未召唤宠物在 MVU 表中已有简档，不再从剧情记忆补回完整资料。
    result.characters = activeNpcs().filter(n => !n.archived && !n.isDead && (!mvu || n.onScene || !isPetLike(n))).map(n => ({
      id: n.id, name: n.name || n.id, world: n.worldName, onScene: n.onScene,
      hint: join(n.onScene ? '在场' : '离场', n.worldName, n.gender, n.npcTag, n.profession, n.relations?.slice(0, 26)),
      search: join(n.title, n.background, n.motiveNow, n.callPlayer, n.realm),
      detail: () => join(n.name, n.onScene ? '在场' : '离场', n.npcTag, n.worldName, n.gender, n.realm, n.profession, n.title,
        n.status, n.partyMember && '队员', n.callPlayer && '称呼主角为' + n.callPlayer,
        '好感' + n.favor, n.relations, n.personality, n.principles, n.motiveNow, n.shortGoal,
        n.baseAppearance || n.appearanceDetail || n.appearance5,
        (mvu ? importantDeeds(n.deedLog ?? [], 1) : n.deedLog)?.at(-1)?.description, n.background),
    }));
  }
  if (cfg.maxItems) {
    result.items = useItems.getState().items.filter(it => !it.archived && (it.quantity ?? 1) > 0).map(it => ({
      id: it.id, name: it.name, hint: join(it.category, it.equipped && '已装备', it.gradeDesc, Array.isArray(it.tags) && it.tags.join('、')),
      search: join(it.effect, it.activeEffect, it.origin, it.intro),
      detail: () => join('主角持有', playerItemFullLine(it).trim().replace(/^·\s*/, ''), it.activeEffect, it.durability, it.origin),
    }));
  }
  if (cfg.maxPlayer) result.player = playerEntries(mvu);
  return result;
}
