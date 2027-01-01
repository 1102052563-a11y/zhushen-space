import { captureBackground } from './backgroundTasks';
import { miefaReports } from './miefaCombat';
import { finishMiefaBattle } from './miefaRuntime';
import { molianReports } from './molianCombat';
import { applyMolianBattle } from './molianRuntime';
import { buildBattleReport } from './arenaReport';
import { combatFinalVitals, applyCombatVitals, buildCombatResultFallback, runBattleSummaryPhase } from './combatHelpers';
import { recordCombatTelemetry } from './combatTelemetry';
import { useCombat, type BattleState, type Side } from '../store/combatStore';
import { generateRaidLoot, generateRaidReward } from './raidLoot';
import type { RaidDungeon } from './raidBoss';
import { runStateTransaction } from './stateTransaction';
import { useComposer } from '../store/composerStore';
import { usePlayer } from '../store/playerStore';
import { type ChannelBattleReport } from '../store/channelStore';
import { useMp } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import { settleArena } from './arenaSettlement';
import { flushKey } from './compressedStorage';
import { onStateRollback, stageStateWrite } from './stateTransactionCore';
import type { RaidProgress, RaidEncounter } from './raidCombat';

type Ref<T> = { current: T };
import { alchemyReport } from './alchemyCombat';
import { recordAlchemyBattle } from './alchemy';
import { smithBattleFacts } from './smithCombat';
import { settleJewelBattle } from './jewelCombatSettlement';
import { settleMechanicBattle } from './mechanicCombatSettlement';
import { settleSealBattle } from './sealCombatSettlement';
import { settleRoamBattle } from './roamCombatRuntime';
import { settleEnchantBattle } from './enchantCombatSettlement';
import { recordSmithBattle } from './smith';
import { useItems } from '../store/itemStore';

export interface CombatSettlement {
  raidRef: Ref<RaidProgress | null>;
  currentEncounterRef: Ref<RaidEncounter | null>;
  combatSettledRef: Ref<ReturnType<typeof combatFinalVitals> | null>;
  applyRaidReward(reward: ReturnType<typeof generateRaidReward>): void;
  postBattleReportToChannel(kind: 'arena' | 'raid', report: ChannelBattleReport, rank?: number): void;
  currentTurn(): number;
  fail(error: unknown): void;
}

export function settleRaid(state: BattleState, victor: Side | null,
  ctx: Pick<CombatSettlement, 'raidRef' | 'currentEncounterRef' | 'applyRaidReward' | 'postBattleReportToChannel'>) {
  // 结算依据是已经结束的那一场。切房、解散、另开同名副本或重复完成时不能改动新进度。
  ctx.raidRef.current = null;
  ctx.currentEncounterRef.current = null;
  if (victor !== 'player' || !state.raid) return;
  const { progress, encounter: enc } = state.raid;
  const mp = useMp.getState();
  if (mp.role !== 'host' || mp.room?.roomId !== progress.roomId) return;

  if (!enc) {
    try { mpClient.relay('raid_loot', generateRaidLoot(progress.boss.rewardTier, progress.boss.name)); }
    catch (err) { console.warn('[Raid] 掉落生成失败', err); }
  } else {
    const dj: RaidDungeon | null = mp.raidDungeon;
    if (!dj || dj.id !== enc.dungeonId || dj.stage === 'failed') return;
    const target = dj.encounters.find(e => e.id === enc.encId && e.kind === enc.kind);
    if (!target || target.status === 'cleared' || (enc.kind === 'boss' && (dj.stage === 'cleared' || dj.bossId !== enc.encId))) return;
    const drop = enc.kind === 'side' ? 35 : enc.kind === 'dragon' ? 18 : 0;
    const dread = Math.max(0, (dj.dread || 0) - drop);
    const next: RaidDungeon = {
      ...dj, dread,
      encounters: dj.encounters.map(e => e === target ? { ...e, status: 'cleared' } : e),
      // 本体通关后仍允许清可选目标，不能因此撤销通关。
      stage: enc.kind === 'boss' || dj.stage === 'cleared' ? 'cleared' : 'ongoing',
    };
    mp._set({ raidDungeon: next });
    try { mpClient.relay('raid_dungeon', next); } catch (err) { console.warn('[Raid] 副本进度广播失败', err); }
    if (enc.kind !== 'boss') return;
    try {
      const max = dj.dreadMax || 100;
      const rw = generateRaidReward(dj.bossId, dj.difficulty, Math.max(0, (max - dread) / max), dj.difficultyLabel);
      ctx.applyRaidReward(rw); // 本地立即入账，回显依奖励编号去重。
      mpClient.relay('raid_reward', rw);
    } catch (err) { console.warn('[Raid] 豪华奖励生成或广播失败', err); }
  }

  try {
    const party = state.order.filter(id => state.initialState[id]?.side === 'player').map(id => state.initialState[id]?.name).filter(Boolean);
    ctx.postBattleReportToChannel('raid', buildBattleReport({
      arena: '组队讨伐', a: party.slice(0, 4).join('、') || '讨伐队', b: progress.boss.name || 'BOSS', victor, state, note: '讨伐成功',
    }));
  } catch (err) { console.warn('[Raid] 战报发帖失败:', err); }
}

// 数值已落地，先展示可直接发送的本地战报。AI 润色只替换同一份尚未编辑的草稿。
function writeReport(state: BattleState, victor: Side | null, ctx: CombatSettlement, enchant:string, jewel:string, mechanical:string, sealed:string, roam:string) {
  const { postBattleReportToChannel } = ctx;
  const live = captureBackground();
  const turn = ctx.currentTurn();
  const original = useComposer.getState().value;
  let owned = useComposer.getState();
  let text = buildCombatResultFallback(state, victor);
  let note = '';
  const arena = state.context?.arena;
  const saved = ctx.combatSettledRef.current;
  const exit = arena ? `${state.context.location}排名挑战已结束，双方存活。主角离场 HP ${saved?.hp.B1}，EP ${saved?.ep.B1}。` : '';
  const career=miefaReports(state,victor).map(r=>[
    '【灭法实录】'+state.initialState[r.charId].name,'青钢影·'+r.mode,'燃能 '+r.burned,'实伤 '+r.damage,'斩杀 '+r.executions,
    r.soul&&'主核 '+r.soul,'魔灵 '+r.spirit,r.sleepDays&&'休眠 '+r.sleepDays+' 日',r.digestDays&&'消化 '+r.digestDays+' 日',
    r.corruption&&'刀魔化 '+r.corruption+'%',...r.events.filter(line=>/未斩杀|复活|抵消|未穿过/.test(line)).slice(-2),
    r.daomo&&['刀魔实战 '+r.daomo.start+'% → '+r.corruption+'%',r.daomo.crossed&&'亲自确认越线',
      r.daomo.stopped&&'临界主动回鞘',r.daomo.solo&&'已独守',
      r.daomo.protected?.length&&'实际挡下拦截 '+r.daomo.protected.join('、'),
      r.daomo.escaped&&'响应信号撤出',r.daomo.safe===false&&r.daomo.targetId&&'撤离者未确认安全',
      r.daomo.actions.slice(-6).map(v=>v.name+(v.success?'成功':'未生效')+(v.enemy?'@'+v.enemy:'')).join('、')
    ].filter(Boolean).join(' · '),
    '职业效果已结算，请勿重复扣费、发放能力或掉落',
  ].filter(Boolean).join(' · ')).join('\n');
  const scythe=molianReports(state,victor).map(r=>[
    '【魔镰实录】'+state.initialState[r.charId].name, ...r.marks,
    '实得回补 '+r.healed,'斩杀 '+r.executions,r.rescued&&'保护 '+r.rescued,r.tracked&&'追踪 '+r.tracked,
    r.sealed&&'临时封存 '+r.sealed,r.eradicated&&'永久根除 '+r.eradicated,r.severed&&'仅断联系，主体仍存活 '+r.severed,
    r.sourceLost&&'失去本源 '+r.sourceLost,r.refusal&&'罪目拒主',r.retreated&&'已撤离',
    '以上战果已结算，不得追加扣费或重复授予技能、经验、掉落',
  ].filter(Boolean).join(' · ')).join('\n');
  const facts=smithBattleFacts(state,useItems.getState().items);
  const smith=facts.length?'【锻造工艺实录】'+facts.slice(-8).map(f=>f.effect+' · '+f.detail).join('，')+
    '。仅为实际战果，不能重复结算或代替工坊交付。':'';
  const settledNote = `（系统：${exit}本场战斗的 HP/EP 已结算并写入面板，不要重复扣除战斗伤害或消耗。如果玩家另行要求战后治疗，才单独结算实际治疗及费用。若恢复数值，请在“状态与收益”写明主角战后恢复的 HP、EP 点数和前后值，并按本轮变量规则同步。仅包扎时说明未回血。）`;
  function update() {
    if (!live() || turn !== ctx.currentTurn() || useComposer.getState() !== owned) return;
    owned.setValue([original.trim() ? original : '', text + '\n' + settledNote, career, scythe, smith,
      roam&&'【漫游实录】'+roam+' 只承接在场见证，不代选职业、发奖或重复结算。',
      sealed&&'【封印实录】'+sealed+'。印材和委托进度已结算，勿重扣、代签或发物。', mechanical&&'【机械实录】'+mechanical+'。只承接观测范围内的事实，电量和机况已结算，不得再次扣费。', jewel&&'【宝石实录】'+jewel+'。已按孔位结算，勿重复扣料、加点或判定交货。', enchant&&'【附魔实录】'+enchant+'。本次耗用已结清，不得重复扣格或代为交付。', note].filter(Boolean).join('\n\n'));
    owned = useComposer.getState();
  }
  update();
  const request = new AbortController();
  const allowed = captureBackground(request.signal);
  const unsubscribe = useCombat.subscribe(s => {
    if (s.battle.battleId && s.battle !== state) request.abort();
  });
  void runBattleSummaryPhase(state, victor, allowed.signal).then(summary => {
    if (!summary || !allowed()) return;
    text = summary;
    update();
  }).catch(error => console.warn('[Combat] 已保留本地战报', error)).finally(unsubscribe);

  settleArena(state, victor, (arenaNote, arenaPending) => {
    note = arenaNote;
    update();
    try {
      postBattleReportToChannel('arena', buildBattleReport({
        arena: arenaPending.arenaName,
        a: (usePlayer.getState().profile.name || '主角').split('|')[0].trim(),
        b: `第${arenaPending.opponent.rank}名·${arenaPending.opponent.name}`,
        victor, state,
        note: arenaNote.replace(/^【竞技场】/, '').trim().slice(0, 60) || undefined,
      }), arenaPending.opponent.rank);
    } catch (e) { console.warn('[Arena] 战报发帖失败:', e); }
  }, ctx.fail);
}

export function finishCombat(victor: Side | null, ctx: CombatSettlement) {
  const C = useCombat.getState();
  if (!C.battle.active || C.battle.stage === 'ended') return;
  const outcome = C.battle.retreat ? '成功撤离' : victor === 'player' ? '战斗胜利' : victor === 'enemy' ? '战斗失败' : '战斗结束';
  if (C.battle.training) {
    C.endBattle(victor, outcome);
    return;
  }
  const vitals = combatFinalVitals(C.battle);
  let enchant='',jewel='',mechanical='',roam='',sealed='';
  runStateTransaction('战斗结算', () => {
    applyCombatVitals(vitals);
    const alchemyNotes=alchemyReport(C.battle);
    if(alchemyNotes.length)recordAlchemyBattle(alchemyNotes);
    enchant=settleEnchantBattle(C.battle);
    jewel=settleJewelBattle(C.battle);
    mechanical=settleMechanicBattle(C.battle);
    sealed=settleSealBattle(C.battle,victor);
    roam=settleRoamBattle(C.battle,victor);
    const smithFacts=smithBattleFacts(C.battle,useItems.getState().items);
    if(smithFacts.length)recordSmithBattle('B1',C.battle.battleId,smithFacts);
    for (const report of miefaReports(C.battle,victor)) finishMiefaBattle(report);
    for (const report of molianReports(C.battle,victor)) applyMolianBattle(report);
    // NPC 档案平时合并写入。让这批 HP/EP 在战斗结束标记之前落盘，失败时一并补偿。
    if (Object.keys(vitals.hp).some(id => id !== 'B1')) {
      let delivered = false;
      onStateRollback(() => { if (delivered) flushKey('drpg-npc'); });
      stageStateWrite('combat:flush:npc', () => {
        delivered = true;
        flushKey('drpg-npc');
      });
    }
    C.endBattle(victor, outcome);
  });
  ctx.combatSettledRef.current = vitals;
  const state = useCombat.getState().battle;   // 已 ended 的快照（保留完整 log/participants/initialState 供总结与写回）
  try {   // 战斗遥测（P5·本地环形 50 条）：真实对局的回合数/胜负/阶位分布，喂未来调参（CombatManager「近期战斗」可看）
    const eTiers = state.order.filter((id) => state.initialState[id]?.side === 'enemy').map((id) => state.initialState[id]?.tier || '?');
    recordCombatTelemetry({ at: Date.now(), rounds: state.round, victor: victor ?? 'none', playerTier: state.initialState['B1']?.tier || '?', enemyTier: eTiers.join('/') || '?', reason: state.context?.reason });
  } catch {}
  settleRaid(state, victor, ctx);
  writeReport(state, victor, ctx, enchant,jewel,mechanical,sealed,roam);
}
