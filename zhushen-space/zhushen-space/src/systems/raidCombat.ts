import { generationScope } from './generationDiagnostics';
import { useCharacters } from '../store/characterStore';
import { useArena } from '../store/arenaStore';
import { newLogId, useCombat, type BattleState, type CombatStatBlock, type RaidProgress, type RaidEncounter, type Side } from '../store/combatStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { effectiveTier as arenaEffectiveTier } from './arena';
import { deriveBattlefieldAffixes } from './battlefield';
import { assembleBattle, buildCombatant, clearMpCombatItems, setMpCombatItems } from './combatEngine';
import { resolveDerived } from './derivedStats';
import { equipmentPassive, mergePassive, normalizePassive } from './combatTags';
import { equipmentGradeNumber } from '../store/itemStore';
import { mpClient } from './mpClient';
import { battleWaitReason } from './mpCardStatus';
import { purgeMpCharacters } from './mpSnapshot';
import { resetCombatResources } from './playerVitals';
import { generateRaidBoss, generateBakalDungeon, generateAntonDungeon, generateVykasDungeon, type RaidBoss, type RaidDifficulty, type RaidDungeon } from './raidBoss';
import { createRaidRewards, type RaidVotes } from './raidCombatRewards';
import { applyRaidAffixes, createRaidRounds } from './raidCombatRounds';
import { lenientJsonParse } from './stateParser';

export type { RaidProgress, RaidEncounter };

type Ref<T> = { current: T };
export interface RaidCombatContext {
  raidRef: Ref<RaidProgress | null>;
  currentEncounterRef: Ref<RaidEncounter | null>;
  combatDrivingRef: Ref<boolean>;
  combatFinishingRef: Ref<boolean>;
  raidRollsRef: Ref<Record<string, Record<string, RaidVotes>>>;
  appliedRewardRef: Ref<Record<string, boolean>>;
  raidGenerationRef: Ref<number>;
  setGenError: (value: string | ((previous: string) => string)) => void;
  finishBattle: (victor: Side | null) => void;
}

function isHost() {
  const mp = useMp.getState();
  return mp.status === 'connected' && mp.role === 'host';
}

// 普通战斗和讨伐都要在计算瞬时参战者前注入技能、天赋，才能把被动与触发器计入初始统计块。
function addParty(blocks: Record<string, CombatStatBlock>) {
  if (!isHost()) return;
  purgeMpCharacters();
  clearMpCombatItems();
  const { seats, cards } = useMp.getState();
  for (const seat of seats) {
    const cid = `MP_${seat.seatId}`;
    if (blocks[cid]) continue;
    const card = cards.find(c => c.seatId === seat.seatId)?.snapshot;
    const skills = Array.isArray(card?.skills) ? card.skills : [];
    const traits = Array.isArray(card?.traits) ? card.traits : [];
    const titles = Array.isArray(card?.titles) ? card.titles : [];
    useCharacters.setState(s => ({ characters: { ...s.characters, [cid]: { id: cid, skills, traits, titles } } }));
    const block = buildCombatant(cid, 'player', { isTransient: true, name: card?.name || seat.name, attrs: card?.attrs,
      level: Number.isSafeInteger(card?.level) && card.level > 0 ? card.level : undefined,
      tier: card?.tier || '', maxHp: card?.maxHp, maxEp: card?.maxEp });
    // 新卡的攻防已含真实属性倍率、装备、套装及强化。旧卡按已发送的有效六维补算装备攻防。
    const d = card?.derived;
    let gearPassive = normalizePassive(card?.gearPassive);
    if (d && [d.patk, d.pdef, d.matk, d.mdef].every(n => Number.isSafeInteger(n) && n >= 0)) {
      Object.assign(block, { patk: d.patk, pdef: d.pdef, matk: d.matk, mdef: d.mdef });
    } else if (Array.isArray(card?.equipment)) {
      const gear = card.equipment.filter(Boolean).map((it: { category?: string; slot?: string; gradeDesc?: string; combatStat?: string; effect?: string }) => ({
        category: it.category || it.slot || '装备', grade: equipmentGradeNumber(it), combatStat: it.combatStat, effect: it.effect,
      }));
      Object.assign(block, resolveDerived(block.attrs, block.level, gear, [...skills, ...traits]).stats);
      if (card.gearPassive == null) gearPassive = equipmentPassive(gear);
    }
    block.passive = mergePassive(block.passive, gearPassive);
    blocks[cid] = block;
    setMpCombatItems(cid, card?.items || []);
  }
}

export function createRaidCombat(ctx: RaidCombatContext) {
  const { setGenError } = ctx;
  function reportError(message: string) {
    setGenError(message);
    setTimeout(() => setGenError(previous => previous === message ? '' : previous), 5000);
  }

  function canStartBattle() {
    const mp = useMp.getState();
    if (mp.status === 'connecting') { reportError('正在连接房间，请稍后再开战。'); return false; }
    if (mp.status !== 'connected') return true;
    if (mp.role !== 'host') { reportError('战斗由房主发起。'); return false; }
    const wait = battleWaitReason(mp);
    if (wait) { reportError('开战前请等待' + wait + '。'); return false; }
    return true;
  }

  // 同时发布本场战斗和初始 UI，防止旧的出手、撤销快照或副本关卡进入下一场。
  function begin(battle: BattleState) {
    resetCombatResources();
    ++ctx.raidGenerationRef.current;
    ctx.raidRef.current = battle.raid?.progress ?? null;
    ctx.currentEncounterRef.current = battle.raid?.encounter ?? null;
    ctx.combatDrivingRef.current = false;
    ctx.combatFinishingRef.current = false;
    useCombat.setState({
      battle, apiBusy: false, apiStatus: '', undoSnapshot: null,
      selectedAction: null, selectedSkillId: null, selectedItemId: null, selectedTargetIds: [], actionInput: '',
    });
  }

  function startCombatWithSelection(picks: { enemyIds: string[]; allyIds: string[] }) {
    const C = useCombat.getState();
    if (C.battle.active || picks.enemyIds.length === 0 || !canStartBattle()) return;
    const blocks: Record<string, CombatStatBlock> = { B1: buildCombatant('B1', 'player') };
    for (const id of picks.allyIds) if (id !== 'B1' && !blocks[id]) blocks[id] = buildCombatant(id, 'player');
    for (const id of picks.enemyIds) if (!blocks[id]) blocks[id] = buildCombatant(id, 'enemy');
    if (!isHost() && Object.values(blocks).some(b => (b.initHp ?? b.maxHp) <= 0)) {
      reportError('参战者中有人已倒下，请先治疗后再开战。'); return;
    }
    addParty(blocks);
    const npcs = useNpc.getState().npcs;
    const enemyNames = picks.enemyIds.map((id) => npcs[id]?.name || id).join('、');
    // 战场词缀（P1 环境入数值）：由当前天气+地点**确定性**推导（config.battlefieldOn 关=不推导；词缀烘焙进 battle 随存档走）
    const pending = useArena.getState().pendingChallenge;
    const arena = pending && picks.enemyIds.length === 1 && picks.enemyIds[0] === pending.opponentCid ? pending : null;
    // 排名挑战在独立场地举行，不能把上个场景的摊位、风雪或环境加成带进擂台。
    const bfAffixes = arena || C.config.battlefieldOn === false ? [] : deriveBattlefieldAffixes(useMisc.getState().weather, usePlayer.getState().profile.location);
    const battle = assembleBattle(blocks, {
      reason: arena ? `排名挑战 · 第${arena.targetRank}名 ${enemyNames}` : `与${enemyNames}交战`,
      location: arena ? arena.arenaName : usePlayer.getState().profile.location || '',
      endConditions: ['击败所有敌人'],
      rules: isHost() ? undefined : 'duel-v2',
      battlefieldAffixes: bfAffixes,
    }, C.config.manualAllyControl);
    if (arena) battle.context.arena = true;
    const opening = arena ? `${arena.arenaName} · 排名挑战。对手为第${arena.targetRank}名${enemyNames}。倒下判负，离场至少保留 1 点生命。` : `战斗开始——对手：${enemyNames}。`;
    battle.log = [{ id: newLogId(), round: 0, type: 'opening', text: '', narration: opening, timestamp: Date.now() }];
    if (bfAffixes.length) battle.log.push({ id: newLogId(), round: 0, type: 'context', text: '', narration: `🌦 战场环境：${bfAffixes.map((a) => `${a.emoji}${a.name}（${a.desc}）`).join('、')}`, timestamp: Date.now() });
    begin(battle);
  }

  // ── 组队副本：巴卡尔攻坚战（多场战斗串联，复用 startRaidCombat 打每一场） ──
  function startRaidDungeon(difficulty: string, kind: string = 'bakal') {
    const mp = useMp.getState();
    if (!isHost() || useCombat.getState().battle.active) return;
    ++ctx.raidGenerationRef.current;
    const pf = usePlayer.getState().profile;
    const partyTier = arenaEffectiveTier(pf.tier, pf.level || 1);   // 有效阶位，避免子目标被碾压秒杀
    const o = { partySize: (mp.seats.length || 0) + 1, partyTier };
    const dj = kind === 'anton' ? generateAntonDungeon(difficulty as RaidDifficulty, o) : kind === 'vykas' ? generateVykasDungeon(difficulty as RaidDifficulty, o) : generateBakalDungeon(difficulty as RaidDifficulty, o);
    mp._set({ raidDungeon: dj, raidBoss: null });
    try { mpClient.relay('raid_dungeon', dj); } catch (e) { console.warn('[Raid] 副本广播失败', e); }
  }
  function startDungeonEncounter(encId: string) {
    if (useCombat.getState().battle.active) return;
    const dj: RaidDungeon | null = useMp.getState().raidDungeon;
    if (!dj || dj.stage === 'failed') return;
    const enc = dj.encounters.find((e) => e.id === encId);
    if (!enc || enc.status === 'cleared') return;
    if (dj.linear) {   // 线性门：前序门未清不可开（比阿基斯）
      const idx = dj.encounters.findIndex((e) => e.id === encId);
      if (idx > 0 && dj.encounters.slice(0, idx).some((e) => e.status !== 'cleared')) return;
    }
    if (enc.kind === 'boss' && dj.encounters.some((e) => e.kind === 'dragon' && e.status !== 'cleared')) return;   // 血锁：子目标未清，本体不可打
    startRaidCombat(enc.boss, { encId: enc.id, kind: enc.kind, dungeonId: dj.id });
  }

  function startRaidCombat(boss: RaidBoss, encounter: RaidEncounter | null = null) {
    const C = useCombat.getState();
    if (!isHost() || C.battle.active || !canStartBattle()) return;
    // ⚠ 先种技能再 buildCombatant：transient 分支在建块时聚合 characters[id] 的技能被动/触发器（系统 C），
    //   种晚了聚合恒空（BOSS/来宾的技能被动此前从不生效——2026-08-14 修序）。enemyAI 选技池实时读 store 不受此影响。
    try { useCharacters.setState((s) => ({ characters: { ...s.characters, BOSS: { id: 'BOSS', skills: boss.skillsByPhase[0] || [], traits: [] } } })); } catch {}
    const blocks: Record<string, CombatStatBlock> = {
      BOSS: buildCombatant('BOSS', 'enemy', { isTransient: true, name: boss.name, attrs: boss.attrs, tier: boss.tier, maxHp: boss.maxHp, maxEp: boss.maxEp }),
      B1: buildCombatant('B1', 'player'),
    };
    addParty(blocks);
    const battle = assembleBattle(blocks, { reason: `讨伐 ${boss.name}`, location: '讨伐战场', endConditions: ['击败 BOSS'] }, C.config.manualAllyControl);
    const mp = useMp.getState();
    battle.raid = {
      progress: {
        boss, phase: 0, toughness: Math.round(boss.maxHp * 0.22), bossHpMark: boss.maxHp,
        roomId: mp.room?.roomId, dread: encounter ? mp.raidDungeon?.dread ?? 0 : undefined,
      },
      encounter,
    };
    if (boss.parts?.length || boss.breakArmor) battle.participants.BOSS.raidArmorDamage = 0;
    applyRaidAffixes(battle.initialState['BOSS'], battle.participants['BOSS'], boss.affixes);
    battle.log = [{ id: newLogId(), round: 0, type: 'opening', text: '', narration: boss.intro, timestamp: Date.now() }];
    begin(battle);
  }

  // 组队讨伐：AI 现生 BOSS（房主一次 API 出名/emoji/台词/词缀，套难度框架）
  async function genRaidBossAI(theme: string, difficulty: RaidDifficulty) {
    if (!isHost() || useCombat.getState().battle.active) return;
    const start = useMp.getState();
    const request = ++ctx.raidGenerationRef.current;
    // 连点、切房、开战、手动换 BOSS 或改打副本都使旧请求失效。
    function current() {
      const mp = useMp.getState();
      return request === ctx.raidGenerationRef.current && isHost() && mp.room === start.room &&
        mp.raidBoss === start.raidBoss && mp.raidDungeon === start.raidDungeon && !useCombat.getState().battle.active;
    }
    const { api: sharedApi, textApi, textUseSharedApi } = useSettings.getState();
    const api = textUseSharedApi ? sharedApi : textApi;
    const chain = resolveApiChain('text', api);
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { reportError('请先在「正文生成→API」配置接口'); return; }
    const sys = '你是「组队讨伐」BOSS 设定生成器。据主题生成一个强大的 BOSS。只输出 JSON：{"name":"名字(4~8字)","emoji":"单个emoji","intro":"登场威胁台词(一句)","affixes":["从 enrage shield regen tough bleed burn 里选若干,可空数组"]}。不要输出别的。';
    const user = `主题：${theme || '随机强敌'}；难度档：${difficulty}。`;
    const responseCheck = generationScope();
    try {
      const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }], { promptTask: 'raidBoss', timeoutMs: 30000 }));
      if (!current()) return;
      const j = lenientJsonParse(content) || {};
      const mp = useMp.getState();
      const partyTier = usePlayer.getState().profile?.tier;
      const boss = generateRaidBoss(difficulty, { partySize: mp.seats.length + 1, partyTier, name: j.name, emoji: j.emoji, intro: j.intro, affixes: Array.isArray(j.affixes) ? j.affixes : undefined });
      useMp.getState()._set({ raidBoss: boss });
      mpClient.relay('raid_boss', boss);
    } catch (e) {
      responseCheck.fail(e);
      if (current()) reportError('BOSS 生成失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return {
    startCombatWithSelection, startRaidCombat, startRaidDungeon, startDungeonEncounter, genRaidBossAI,
    ...createRaidRounds(ctx), ...createRaidRewards(ctx, reportError),
  };
}
