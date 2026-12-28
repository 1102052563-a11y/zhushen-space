import { generationScope } from './generationDiagnostics';
import { useArena } from '../store/arenaStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { useCharacters } from '../store/characterStore';
import { getPrompt } from '../store/promptOverrideStore';
import { ARENA_LADDER_RULE, ARENA_OPPONENT_RULE, EQUIP_CODEX } from '../promptRules';
import { ladderBadge, playerLadderEntry, effectiveTier as arenaEffectiveTier, type ArenaDef as ArenaDefType, type LadderEntry as ArenaLadderEntry } from './arena';
import { apiChatFallback } from './apiChat';
import { arenaChain } from './arenaSettlement';
import { normalizeTier, lvFromRealm } from './derivedStats';
import { generatedCombatStat } from './combatEquipment';
import { tierReference } from './combatTactics';
import { suxiaoEntryStats as canonSuxiaoEntryStats } from './canonRoute';
import { captureBackground } from './backgroundTasks';
import { runStateTransaction } from './stateTransaction';
import { flattenAiText } from './flattenAiText';
import { stripDeadWords } from './socialContacts';
import { parseEntryJson } from './evolutionRequest';
import { lenientJsonParse } from './stateParser';
import { inferArmorSlot, SLOT_DEFS } from './equipSlots';
import { parseArenaArray } from './parseArenaArray';

const arenaGradeForRank = (rank: number) => (rank <= 10 ? '淡金' : rank <= 50 ? '紫色' : rank <= 200 ? '蓝色' : '绿色');
const arenaSkillRarity = (rank: number) => (rank <= 10 ? '天阶' : rank <= 50 ? '地阶' : rank <= 200 ? '玄阶' : '黄阶');
const arenaTraitRarity = (rank: number) => (rank <= 10 ? 'SS' : rank <= 50 ? 'S' : rank <= 200 ? 'A' : 'B');

// 对手物品：保证 ≥6 件且 ≥6 件已装备（AI 不足则确定性补足）
function ensureArenaItems(cid: string, raw: any[], entry: ArenaLadderEntry) {
  const npc = useNpc.getState();
  const grade = arenaGradeForRank(entry.rank);
  const tier = normalizeTier(npc.npcs[cid]?.realm) || entry.tier || '';
  const { standard } = tierReference({ tier, level: lvFromRealm(tier) });
  const bonus = (ratio: number) => Math.max(1, Math.round(standard * ratio));
  const list = raw.slice(0, 10).map((it: any) => ({
    name: flattenAiText(it.name).slice(0, 40), category: String(it.category || '特殊物品'),
    gradeDesc: flattenAiText(it.gradeDesc || it.grade) || grade, effect: flattenAiText(it.effect),
    score: flattenAiText(it.score) || undefined, equipped: !!it.equipped,
    combatStat: [it.combatStat, it.attack, it.defense].map(value => flattenAiText(value)).find(Boolean),
    appearance: flattenAiText(it.appearance) || undefined,
  })).filter((it) => it.name);
  const fillers = [
    { name: '竞技战甲', category: '防具', effect: '防御大幅提升、受伤减免' },
    { name: '契约者佩剑', category: '武器', effect: '攻击力显著加成' },
    { name: '强者护符', category: '饰品', effect: '全属性+10%' },
    { name: '乐园战靴', category: '防具', effect: '敏捷+' + bonus(.06) + '、闪避+8%' },
    { name: '竞技指环', category: '饰品', effect: '每回合回能、技能威力+15%' },
    { name: '淬体腰带', category: '防具', effect: '体质+' + bonus(.07) + '、受伤减免' },
  ];
  // 消耗品、同部位的备件仍留在背包，按实际穿上的件数补齐。
  const occupied = new Set<string>();
  const free = (group: 'weapon' | 'armor' | 'accessory') =>
    SLOT_DEFS.find(slot => slot.group === group && !occupied.has(slot.key))?.key;
  const extra = fillers.map(it => ({ ...it, gradeDesc: grade, equipped: false, appearance: undefined, combatStat: undefined, score: undefined }));
  let idx = 0;
  for (const it of [...list, ...extra]) {
    const isFiller = idx >= list.length;
    if (isFiller && occupied.size >= 6) break;
    let equipSlot: string | undefined;
    if (it.equipped || occupied.size < 6) {
      if (it.category === '饰品') equipSlot = free('accessory');
      else if (it.category === '防具') equipSlot = inferArmorSlot(it.name) ?? free('armor');
      else if (it.category === '武器') equipSlot = free('weapon');
      else if (it.category === '特殊物品') {
        if (/戒指|项链|护符|指环/.test(it.name)) equipSlot = free('accessory');
        else if (/剑|刀|枪|弓|杖/.test(it.name)) equipSlot = free('weapon');
        else equipSlot = inferArmorSlot(it.name) ?? undefined;
      }
      if (equipSlot && occupied.has(equipSlot)) equipSlot = undefined;
      if (equipSlot) occupied.add(equipSlot);
      else if (isFiller) continue;
    }
    npc.addNpcItem(cid, {
      id: `I_${cid}_${(idx + 1).toString().padStart(2, '0')}`, name: it.name, category: it.category,
      gradeDesc: it.gradeDesc, effect: it.effect, quantity: 1, equipped: !!equipSlot, equipSlot,
      score: it.score, combatStat: it.combatStat || generatedCombatStat(tier, it.category, it.gradeDesc, it.name + ' ' + it.effect, it.score),
      appearance: it.appearance, acquisition: '竞技对手初始装备', tags: ['竞技'], addedAt: Date.now(),
    });
    idx++;
  }
}
// 对手技能（≥4）
function ensureArenaSkills(cid: string, raw: any[], entry: ArenaLadderEntry) {
  const ch = useCharacters.getState();
  const list = raw.filter(x => x?.name).slice(0, 8).map((s: any) => ({
    name: flattenAiText(s.name).slice(0, 30), level: flattenAiText(s.level) || '精通·Lv.1',
    skillType: flattenAiText(s.skillType || s.type) || '主动', rarity: flattenAiText(s.rarity) || arenaSkillRarity(entry.rank),
    effect: flattenAiText(s.effect) || '造成可观伤害', desc: flattenAiText(s.desc) || '',
  })).filter((s) => s.name);
  const fillers = [
    { name: '裂空斩', skillType: '主动', effect: '对单体造成 180% 物理伤害' },
    { name: '秘能护盾', skillType: '主动', effect: '生成吸收 200 点伤害的护盾，持续2回合' },
    { name: '疾影突袭', skillType: '主动', effect: '位移并造成 140% 伤害，附眩晕1回合' },
    { name: '强者领域', skillType: '领域', effect: '展开领域，每回合对敌方造成 60 点伤害并降其10%攻击' },
  ];
  let fi = 0;
  while (list.length < 4 && fi < fillers.length) { const f = fillers[fi++]; if (!list.some((x) => x.name === f.name)) list.push({ name: f.name, level: '精通·Lv.1', skillType: f.skillType, rarity: arenaSkillRarity(entry.rank), effect: f.effect, desc: '' }); }
  list.slice(0, 8).forEach((s, idx) => ch.addSkill(cid, { id: `S_${cid}_${(idx + 1).toString().padStart(2, '0')}`, name: s.name, level: s.level, desc: s.desc, effect: s.effect, skillType: s.skillType, rarity: s.rarity }));
}
// 对手天赋（≥4）
function ensureArenaTraits(cid: string, raw: any[], entry: ArenaLadderEntry) {
  const ch = useCharacters.getState();
  const list = raw.filter(x => x?.name).slice(0, 8).map((t: any) => ({
    name: flattenAiText(t.name).slice(0, 30), rarity: flattenAiText(t.rarity) || arenaTraitRarity(entry.rank),
    effect: flattenAiText(t.effect) || '属性显著增强', desc: flattenAiText(t.desc) || '',
  })).filter((t) => t.name);
  const fillers = [
    { name: '力量之心', effect: '力量+25%' }, { name: '战斗直觉', effect: '闪避+12%、暴击+10%' },
    { name: '不灭体魄', effect: '体质+30%，受伤减免8%' }, { name: '能量亲和', effect: '技能消耗-20%，能量回复+15%' },
  ];
  let fi = 0;
  while (list.length < 4 && fi < fillers.length) { const f = fillers[fi++]; if (!list.some((x) => x.name === f.name)) list.push({ name: f.name, rarity: arenaTraitRarity(entry.rank), effect: f.effect, desc: '' }); }
  list.slice(0, 8).forEach((t) => ch.addTrait(cid, { name: t.name, rarity: t.rarity, effect: t.effect, desc: t.desc }));
}

// ① 排行榜：据 ranks 生成 50 人榜，主角行用真实身份覆盖；写入 store（缓存=记忆）
export async function runArenaLadderPhase(arenaId: string, def: ArenaDefType, ranks: number[], windowKey: string, signal?: AbortSignal): Promise<void> {
  const live = captureBackground(signal);
  if (!live() || !ranks.length || def.locked) return;
  const A = useArena.getState();
  const seeded = A.ensureLadder(arenaId, ranks[Math.floor(ranks.length / 2)] || 1000);
  const prof = usePlayer.getState().profile;
  const pTier = arenaEffectiveTier(prof.tier, prof.level);
  const playerRank = seeded.playerRank;
  const opponentRanks = ranks.filter(r => r !== playerRank);
  const kindText = def.kind === 'tree' ? '树之竞技场(跨乐园/虚空/超脱·七阶+)' : def.kind === 'championship' ? '强者争霸战(跨乐园顶级赛事)' : '乐园内部竞技场';
  const user = `# 竞技场信息\n名称：${def.name}\n类型：${kindText}\n主角阶位：${pTier}\n\n# 待生成名次列表\n${opponentRanks.join('、')}`;
  let entries: ArenaLadderEntry[] = [];
  const responseCheck = generationScope();
  try {
    const { content } = !opponentRanks.length ? { content: '[]' } : responseCheck.watch(await apiChatFallback(arenaChain(), [{ role: 'system', content: ARENA_LADDER_RULE }, { role: 'user', content: user }], { promptTask: 'arenaLadder', timeoutMs: 60000, signal: live.signal }));
    const arr = parseArenaArray(content);
    if (arr.length) {
      const byRank = new Map<number, any>();
      for (const x of arr) { const r = parseInt(String(x?.rank), 10); if (r > 0 && !byRank.has(r)) byRank.set(r, x); }
      entries = ranks.map((r) => {
        const x = byRank.get(r) || {};
        return {
          rank: r, name: flattenAiText(x.name).slice(0, 24) || `契约者#${r}`, tier: flattenAiText(x.tier).slice(0, 12) || pTier,
          job: flattenAiText(x.job).slice(0, 16), strength: flattenAiText(x.strength).slice(0, 16),
          persona: flattenAiText(x.persona).slice(0, 16) || undefined, badge: ladderBadge(def.kind, r),
        } as ArenaLadderEntry;
      });
    }
  } catch (e) {
    responseCheck.fail(e); if (live()) console.warn('[Arena] 榜单生成失败:', e); }
  // 挑战结算或切换角色后，不能用旧窗口覆盖刚取得的新名次。
  if (!live() || useArena.getState().ladders[arenaId] !== seeded || !useArena.getState().config.enabled) return;
  if (entries.length === 0) entries = ranks.map((r) => ({ rank: r, name: `契约者#${r}`, tier: prof.tier || '', job: '', strength: '', badge: ladderBadge(def.kind, r) }));
  entries = entries.map(e => e.rank === playerRank ? playerLadderEntry(e.rank, def.kind, usePlayer.getState().profile) : e);
  // 🛤 原著路线：白夜挂榜（同阶·乐园内部竞技场）——占最靠前的非主角名次，实力随站点查表；"他在你前头"的压迫感零成本常驻
  try {
    const CR = useCanonRoute.getState();
    if (CR.enabled && CR.suxiao.state !== 'dead' && def.kind !== 'championship' && def.kind !== 'tree') {
      const s = canonSuxiaoEntryStats(CR.stationIndex);
      if (normalizeTier(s.tier) === normalizeTier(pTier) && !entries.some((e) => e.name === '白夜')) {
        const spot = entries.filter((e) => !e.isPlayer).sort((a, b) => a.rank - b.rank)[0];
        if (spot) { spot.name = '白夜'; spot.tier = `${s.tier}·Lv.${s.lv}`; spot.job = CR.stationIndex >= 1 ? '灭法之影' : ''; spot.persona = '冷酷寡言·贪财务实'; spot.badge = ladderBadge(def.kind, spot.rank); }
      }
    }
  } catch { /* */ }
  runStateTransaction('竞技场排行榜', () => {
    A.setEntries(arenaId, entries, windowKey);
    if (playerRank <= 50 && windowKey === 'home') A.setTop50(arenaId, entries.filter((e) => e.rank <= 50));
    usePlayer.getState().setProfile({ arenaRank: `${def.name}·第${playerRank}名` });
  });
}

export function validArenaEntry(def: ArenaDefType, entry: ArenaLadderEntry) {
  const A = useArena.getState();
  const ladder = A.ladders[def.id];
  return A.config.enabled && !def.locked && !entry.isPlayer && entry.rank !== ladder?.playerRank
    && !!ladder?.entries.includes(entry);
}

// 对手应在收到模型回复并再次确认详情页仍有效后一次性建档。取消时没有空白角色残留。
export async function scoutArenaOpponent(def: ArenaDefType, entry: ArenaLadderEntry, signal?: AbortSignal): Promise<string | null> {
  const live = captureBackground(signal);
  if (!live() || !validArenaEntry(def, entry)) return null;
  const route = useCanonRoute.getState();
  const original = route.suxiao.npcId;
  if (route.enabled && entry.name === '白夜' && original && useNpc.getState().npcs[original]) return original;
  const prof = usePlayer.getState().profile;
  const user = `# 对手信息\n名号：${entry.name}\n阶位：${entry.tier}\n职业：${entry.job || '—'}\n生物强度：${entry.strength || '—'}\n竞技场名次：第${entry.rank}名（${def.name}）\n\n# 主角阶位\n${arenaEffectiveTier(prof.tier, prof.level)}（主角名次 #${useArena.getState().ladders[def.id]?.playerRank ?? '—'}）`;
  let j: any = {};
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(arenaChain(), [{ role: 'system', content: getPrompt('ARENA_OPPONENT_RULE', ARENA_OPPONENT_RULE) + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX) }, { role: 'user', content: user }], { promptTask: 'arenaOpponent', timeoutMs: 75000, signal: live.signal }));
    j = parseEntryJson(content) || lenientJsonParse(content) || {};
  } catch (e) {
    responseCheck.fail(e); if (live()) console.warn('[Arena] 对手建档失败:', e); }
  if (!live() || !validArenaEntry(def, entry)) return null;
  return runStateTransaction('竞技对手建档', () => {
    const npc = useNpc.getState();
    const cid = npc.createArchivedContractor({ name: entry.name, tier: entry.tier, job: entry.job, persona: entry.persona, strength: entry.strength, tag: '竞技对手' });
    const a = (v: any, d = 30) => Math.max(1, Math.min(99, parseInt(String(v), 10) || d));
    const patch: any = { isDead: false, onScene: false, archived: false, npcTag: '竞技对手', arenaRank: `${def.name}·第${entry.rank}名` };
    patch.realm = stripDeadWords(flattenAiText(j.realm)).slice(0, 60) || `${entry.tier}|${entry.job || '竞技强者'}`;
    if (j.personality) patch.personality = flattenAiText(j.personality).slice(0, 300);
    if (j.appearance) patch.appearance5 = flattenAiText(j.appearance).slice(0, 300);
    patch.attrs = j.attrs && typeof j.attrs === 'object'
      ? { str: a(j.attrs.str), agi: a(j.attrs.agi), con: a(j.attrs.con), int: a(j.attrs.int), cha: a(j.attrs.cha), luck: a(j.attrs.luck) }
      : { str: 35, agi: 30, con: 40, int: 25, cha: 15, luck: 10 };
    npc.upsertNpc(cid, patch);
    ensureArenaItems(cid, Array.isArray(j.items) ? j.items.filter((it: any) => it && it.name) : [], entry);
    ensureArenaSkills(cid, Array.isArray(j.skills) ? j.skills : [], entry);
    ensureArenaTraits(cid, Array.isArray(j.traits) ? j.traits : [], entry);
    return cid;
  });
}
