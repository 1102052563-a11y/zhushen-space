import { useState, useRef, useEffect } from 'react';
import { describeCombatAction } from './combatProse';
import { blockedSkill } from './miefaCombat';
import { getMiefaCombat } from './miefaRuntime';
import { checkDaomo } from './daomoCombatEffects';
import { MOLIAN_PREFIX, molianMoves, blockedMolianSkill } from './molianCombat';
import { MIEFA_PREFIX, miefaMoves } from './miefaCombatActions';
import { specialAction } from './combatSpecial';
import { useItems } from '../store/itemStore';
import { alchemyCommand, alchemyPlan } from './alchemyCombat';
import { isMechOrder, mechOrderIssue } from './mechanicCombat';
import { isSealOrder, sealOrderIssue } from './sealCombat';
import { ROAM_CMD, roamMoveFor } from './roamCombat';
import { roamCurrent } from './roamCombatRuntime';
import { isRoamSkill } from './roamTree';
import { SMITH_SKILL, smithAction, smithPrompt } from './smithCombat';
import { ENCHANT_HIT, ENCHANT_FEED, enchantOffer } from './enchantCombat';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { captureBackground } from './backgroundTasks';
import { pickEnemyAction } from './enemyAI';
import { useCombat, type BattleState, type Side, type CombatActionKind } from '../store/combatStore';
import {
  settleAction, advanceTurn, checkEnd, currentActorId, makeActionLog, playerControlled, enchantFeedSkill, hitRecipient,
  combatPower, localPowerBattle, combatVitals, syncCombatVitals,
} from './combatEngine';
import { preparedCombatHand } from './combatPower';
import { finishPowerAction } from './powerSystem';
import { applyCombatResourceGains } from './playerVitals';
import { runStateTransaction } from './stateTransaction';
import { useMp } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import { finishCombat, type CombatSettlement } from './combatSettlement';
import { useResource } from '../store/resourceStore';
import { takeCombatItem, combatEnergyUndo, restoreCombatHand, type CombatUndo } from './combatUndo';
import { createRaidCombat, type RaidCombatContext } from './raidCombat';

type Context = Omit<CombatSettlement, 'applyRaidReward' | 'fail'> & Omit<RaidCombatContext, 'finishBattle'>;
type Action = { kind: CombatActionKind; targetIds: string[]; skillId?: string; itemId?: string; line?: string };
type Failure = { battle: BattleState; message: string; retry(): void };

export function applyCombatHand(state: BattleState, actorId: string, action: Action, hand?: CombatUndo) {
  if (!canDriveBattle() || useCombat.getState().battle !== state || !state.active || state.retreat || currentActorId(state) !== actorId) return;
  const { kind, targetIds, skillId, line, itemId } = action;
  let isStatusCast=false;
  const actor=state.participants[actorId];
  const automatic=!!useCombat.getState().config.autoBattle;
  const roaming=skillId?.startsWith(ROAM_CMD);
  const roamMove=roaming&&!itemId&&roamCurrent(state)?roamMoveFor(state,actorId,kind,targetIds,skillId!,automatic):undefined;
  if(roaming&&!roamMove)return;
  if(roamMove)isStatusCast=!roamMove.power;
  if(smithPrompt(state))return;
  if(itemId===ENCHANT_HIT){
    if(automatic || kind!=='attack' || targetIds.length!==1 || !state.participants[targetIds[0]])return;
    const offer=enchantOffer(state,actor,state.participants[hitRecipient(state,targetIds[0],actorId)]);
    if(!offer||offer.reason)return;
  }
  if(itemId===ENCHANT_FEED){
    const skill=useCharacters.getState().characters[actorId]?.skills?.find(s=>s.id===skillId);
    if(automatic||kind!=='skill'||targetIds.length!==1||targetIds[0]!=='B1'||!enchantFeedSkill(state,actor,skill))return;
    isStatusCast=true;
  }
  const smith=kind==='skill' && !!skillId?.startsWith(SMITH_SKILL);
  if(smith){
    const choice=smithAction(state,actor,skillId!,targetIds);
    if(!choice||automatic)return;
    isStatusCast=!choice.attack;
  }
  const d=actor?.miefa?.daomo;
  const mechanical=isMechOrder(itemId);
  const sealing=isSealOrder(itemId);
  if(sealing){
    if(sealOrderIssue(state,actorId,kind,targetIds,itemId!,automatic))return;
    isStatusCast=true;
  }
  if(mechanical){
    if(mechOrderIssue(state,actorId,kind,targetIds,itemId!,automatic))return;
    isStatusCast=true;
  }
  const item=kind==='item'&&itemId&&actorId==='B1'?useItems.getState().items.find(it=>it.id===itemId):undefined;
  if(kind==='item' && itemId && !mechanical && !sealing){
    const items=actorId==='B1'?useItems.getState().items:useNpc.getState().npcs[actorId]?.items;
    const row=items?.find(i=>i.id===itemId)??items?.find(i=>i.name===itemId);
    if(row&&(('mechanic' in row&&row.mechanic)||('mechPart' in row&&row.mechPart)))return;
    if(row&&(('seal' in row&&row.seal)||('sealHold' in row&&row.sealHold)))return;
  }
  const alchemical=kind==='item'&&!!itemId&&(alchemyCommand(itemId)||!!item?.alchemy);
  if(alchemical && alchemyPlan(state,actorId,itemId!,targetIds[0],item,targetIds[1]).blocked)return;
  if(d && kind==='flee' && (d.trapped??0)>actor.miefa!.steps)return;
  if(kind==='skill' && !actor?.charging){
    if(skillId?.startsWith(MOLIAN_PREFIX)) {
      if(!actor?.molian || useCombat.getState().config.autoBattle || targetIds.length!==1)return;
      const option=molianMoves(state,actor,state.participants[targetIds[0]]).find(v=>MOLIAN_PREFIX+v.name===skillId);
      if(!option || option.locked)return;
      isStatusCast=!option.power;
    } else {
      const sk=useCharacters.getState().characters[actorId]?.skills?.find(s=>s.id===skillId||s.name===skillId);
      if(sk && (actorId==='B1'&&isRoamSkill(sk)||blockedMolianSkill(actor?.molian,sk)))return;
    }
  }
  if(actor?.miefa && kind==='skill' && !actor.charging && !actor.miefa.reseal){
    const kit=useCharacters.getState().characters[actorId]?.skills;
    const sk=kit?.find(s=>s.id===skillId || s.name===skillId);
    if(skillId?.startsWith(MIEFA_PREFIX)) {
      const move=miefaMoves(state,actor,state.participants[targetIds[0]]).find(v=>MIEFA_PREFIX+v.name===skillId);
      if(!move || move.locked)return;
      if(move.daomo){
        if(checkDaomo(state,actor,move.name,targetIds,itemId,automatic)?.reason)return;
        if(d?.weapon && !move.daomo.release && move.name!=='压影出刀'){
          const current=getMiefaCombat(actorId);
          if(!current?.bladeReady||current.state.weapon!==d.weapon||current.state.route!=='daomo')return;
        }
      }
      isStatusCast=!move.power;
    } else if(sk && blockedSkill(actor.miefa,sk))return;
  }
  // 在事务外拒绝无效的特殊操作，保留本次行动，不掷触发骰也不支付资源。
  if(state.rules && kind==='skill' && !state.participants[actorId].charging) {
    const skills = useCharacters.getState().characters[actorId]?.skills;
    const skill = skills?.find(s => s.id === skillId) ?? skills?.find(s => s.name === skillId);
    const plan = specialAction(state, actorId, skill, targetIds[0]);
    if (plan?.blocked || (plan && skill && actorId === 'B1' && combatPower(state)?.locked(skill.id))) return;
    isStatusCast ||= plan?.kind==='status';
  }
  const reverse = Array<() => void>();
  const victor = runStateTransaction('战斗行动', () => {
    const b1HpBefore = state.participants?.['B1']?.curHp;   // 自定义能量条·战斗累积：记 B1 出手前 HP（settleAction 克隆入参，不会被改）
    const beforeEnergy = useResource.getState();
    const out = settleAction({ state, actorId, kind, targetIds, skillId, itemId, automatic });
    if (out.consumedItem) {
      const reverseItem = takeCombatItem(actorId, out.consumedItem.id, out.consumedItem.qty);
      if (reverseItem) reverse.push(reverseItem);
    }
    const st = out.state;
    const logIndex = st.log.length;
    const equipment = actorId === 'B1' ? useItems.getState().items : useNpc.getState().npcs[actorId]?.items;
    const weapon = equipment?.find(item => item.equipped && item.category === '武器')?.name;
    const skillName = skillId?.startsWith(MIEFA_PREFIX) && actor?.miefa ? skillId.slice(MIEFA_PREFIX.length)
      : skillId?.startsWith(MOLIAN_PREFIX) && actor?.molian ? skillId.slice(MOLIAN_PREFIX.length)
      : roamMove ? roamMove.name
      : smith ? skillId!.slice(SMITH_SKILL.length)
      : skillId && useCharacters.getState().characters[actorId]?.skills?.find(s => s.id === skillId)?.name;
    // 只用本次出手的前后快照，避免把下一轮的持续伤害和形态维持费写成本招的伤害。
    const narration  = roaming || out.logLines.some(line=>line.startsWith('【漫游】')) || sealing || mechanical || out.logLines.some(line=>line.startsWith('【机械】')) || alchemical || smith || itemId===ENCHANT_FEED || itemId===ENCHANT_HIT ||
      (st.participants.B1?.jewel?.facts.length??0)>(state.participants.B1?.jewel?.facts.length??0) ||
      (st.participants.B1?.enchant?.facts.length??0)>(state.participants.B1?.enchant?.facts.length??0) || !!actor.smith?.yieldAttack || out.skipped && out.logLines.some(s => /专属形态已解除|技能已失效|没有可施展/.test(s))
      ? out.logLines.join(' ')
      : describeCombatAction(state, st, actorId, { kind, targetIds, weapon, skillName }, out.logLines);
    const won = checkEnd(st);
    const beforeTick = st.participants.B1?.curHp;
    const next = won || st.retreat ? st : advanceTurn(st, useCombat.getState().config.manualAllyControl);
    const killed = actorId === 'B1' ? out.defeated.filter(id => st.initialState[id]?.side === 'enemy').length : 0;
    const hpDelta = (beforeTick ?? b1HpBefore ?? 0) - (b1HpBefore ?? 0);
    // 献血代价不计作受击。有效辅助消耗本次行动，不能触发攻击类资源。
    const utility = isStatusCast || st.specialEvents?.some(e => e.actorId === actorId &&
      ['exchange', 'lock', 'undying', 'antiRevive', 'ignoreWard', 'healBlock', 'blocked'].includes(e.kind));
    const paidHp = actorId === 'B1' ? st.specialEvents?.find(e => e.kind === 'exchange' && e.actorId === actorId)?.hp ?? 0 : 0;
    const hurt = hpDelta + paidHp;
    if (!out.skipped || hurt < 0) {
      applyCombatResourceGains(out.skipped ? '__skip__' : actorId, utility ? 'support' : kind, hurt, killed);
    }
    const dot = (next.participants.B1?.curHp ?? 0) - (beforeTick ?? 0);
    if (dot < 0) applyCombatResourceGains('__dot__', 'dot', dot, 0);
    const playerActed = actorId === 'B1' && !out.skipped;
    if ((playerActed || hpDelta < 0 || dot < 0) && localPowerBattle(next)) {
      const vitals = combatVitals(next);
      const result = finishPowerAction(playerActed ? 'combat' : 'check', vitals);
      syncCombatVitals(next, vitals);
      if (result) out.logLines.push(result);
    }
    const details = out.logLines.join(' ');
    next.log.splice(logIndex, 0, makeActionLog(st.round, actorId, details, narration, line));
    const reverseEnergy = combatEnergyUndo(beforeEnergy);
    if (reverseEnergy) reverse.push(reverseEnergy);
    const C = useCombat.getState();
    if (hand && C.undoSnapshot !== hand.battle) C.setUndoSnapshot(hand.battle);
    C.setBattle(next);
    return won;
  });
  hand?.reverse.push(...reverse);
  return victor;
}

// 重连期间保留上次快照。来宾不会因连接状态短暂变化而在本地接管敌人或执行点名。
function canDriveBattle() {
  const mp = useMp.getState();
  return mp.status !== 'connecting' && (mp.status !== 'connected' || mp.role === 'host');
}

export function useCombatTurns(ctx: Context) {
  const battle = useCombat(s => s.battle);
  const combatApiBusy = useCombat(s => s.apiBusy);
  const combatAuto = useCombat(s => s.config.autoBattle);
  const combatHasUndo = useCombat(s => s.undoSnapshot !== null);
  const mpStatus = useMp(s => s.status);
  const mpRole = useMp(s => s.role);
  const [hostTakeover, setHostTakeover] = useState<string[]>([]);
  const [failure, showFailure] = useState<Failure>();
  const failed = useRef<Failure | undefined>(undefined);
  // Zustand 的战况通知可能先于 React 错误提示刷新。先同步关掉自动推进，防止它抢先重试。
  function setFailure(value?: Failure) {
    failed.current = value;
    showFailure(value);
  }
  const undo = useRef<CombatUndo | undefined>(undefined);
  const running = useRef<BattleState | undefined>(undefined);
  const { combatDrivingRef, combatFinishingRef, setGenError } = ctx;
  const raids = createRaidCombat({ ...ctx, finishBattle });
  const { checkRaidPhase, raidRoundTick } = raids;
  const fail = (error: unknown) => setGenError(String(error instanceof Error ? error.message : error));

  function attempt(state: BattleState, commit: () => void) {
    if (state !== useCombat.getState().battle || !state.active || !canDriveBattle()) return;
    setFailure(undefined);
    try { commit(); }
    catch (error) {
      // 失败的同步事务已经回滚，只重试失败的部分，不能重放已经结算过的攻击。
      if (useCombat.getState().battle !== state) { fail(error); return; }
      setFailure({ battle: state, message: String(error instanceof Error ? error.message : error), retry: () => attempt(state, commit) });
    }
  }
  function finishBattle(victor: Side | null) {
    if (combatFinishingRef.current) return;
    attempt(useCombat.getState().battle, () => {
      combatFinishingRef.current = true;
      try {
        finishCombat(victor, { ...ctx, applyRaidReward: raids.applyRaidReward, fail });
        undo.current = undefined;
      } finally { combatFinishingRef.current = false; }
    });
  }
  function resolve(state: BattleState, actor: string, action: Action, hand?: CombatUndo) {
    attempt(state, () => {
      const victor = applyCombatHand(state, actor, action, hand);
      if (hand && useCombat.getState().battle !== state) undo.current = hand;
      if (useCombat.getState().battle.retreat) finishBattle(null);
      else if (victor) finishBattle(victor);
    });
  }
  function submitCombatPlayerAction(kind: CombatActionKind, targetIds: string[], skillId?: string, itemId?: string) {
    const { battle: state, apiBusy } = useCombat.getState();
    const cur = currentActorId(state);
    if (!cur || apiBusy || state.stage !== 'awaiting_player' || failed.current?.battle === state || checkEnd(state)) return;
    resolve(state, cur, { kind, targetIds, skillId, itemId }, preparedCombatHand(state) ?? { battle: state, reverse: [] });
  }
  async function runNpcTurn(state: BattleState, actor: string) {
    const C = useCombat.getState();
    if (C.apiBusy || combatDrivingRef.current || C.battle !== state) return;
    const live = captureBackground();
    running.current = state;
    combatDrivingRef.current = true;
    C.setApiBusy(true);
    C.setApiStatus((state.initialState[actor]?.name ?? '对手') + ' 行动中…');
    try {
      const action = pickEnemyAction(state, actor);
      await new Promise(r => setTimeout(r, Math.round(320 / Math.max(1, C.config.combatSpeed || 1))));
      const next = useCombat.getState();
      if (running.current !== state || next.battle !== state || !live() || !canDriveBattle()) return;
      if (state.stage === 'awaiting_player' && !next.config.autoBattle) return;
      // 自动代打每次进入新的可操作回合都另起一手，避免停止自动后将整段战斗一起撤销。
      const hand = state.stage === 'awaiting_player'
        ? preparedCombatHand(state) ?? { battle: state, reverse: [] }
        : undo.current?.battle === next.undoSnapshot ? undo.current : undefined;
      resolve(state, actor, action, hand);
    } catch (error) {
      if (useCombat.getState().battle === state) setFailure({ battle: state, message: String(error), retry: () => setFailure(undefined) });
    } finally {
      if (running.current === state) {
        running.current = undefined;
        combatDrivingRef.current = false;
        const now = useCombat.getState();
        if (now.battle.battleId === state.battleId) { now.setApiBusy(false); now.setApiStatus(''); }
      }
    }
  }
  function undoCombatAction() {
    if (combatDrivingRef.current || !canDriveBattle()) return;
    const c = useCombat.getState();
    if (c.config.autoBattle || c.apiBusy || c.battle.stage !== 'awaiting_player') return;
    const prepared = preparedCombatHand(c.battle);
    if (prepared && !localPowerBattle(c.battle)) return;
    try {
      const snap = restoreCombatHand(prepared ?? undo.current);
      if (!snap) return;
      ctx.raidRef.current = snap.raid?.progress ?? null;
      ctx.currentEncounterRef.current = snap.raid?.encounter ?? null;
      undo.current = undefined;
    } catch (error) { fail(error); }
  }

  useEffect(() => () => {
    if (!running.current) return;
    const C = useCombat.getState();
    if (C.battle === running.current) { C.setApiBusy(false); C.setApiStatus(''); }
    running.current = undefined;
    combatDrivingRef.current = false;
  }, [combatDrivingRef]);

  useEffect(() => {
    if (!battle.active) {
      setHostTakeover(p => p.length ? [] : p);
      undo.current = undefined;
      return;
    }
    if (battle !== useCombat.getState().battle || failed.current?.battle === battle || !canDriveBattle()) return;
    const C = useCombat.getState();
    const b = C.battle;
    if (C.apiBusy || combatDrivingRef.current || combatFinishingRef.current) return;
    if (b.retreat) { finishBattle(null); return; }
    if (checkRaidPhase()) return;   // 组队讨伐：boss 血量跨阶段 → 换招+词缀+台词，本轮让位给重渲染
    if (raidRoundTick()) return;    // 组队讨伐：每回合机制（燃域群伤/点名重击），本轮让位给重渲染
    const victor = checkEnd(b);
    if (victor) { void finishBattle(victor); return; }
    if(smithPrompt(b)){
      if(C.config.autoBattle)C.setConfig({autoBattle:false});
      return;
    }
    const cur = currentActorId(b);
    if (!cur) return;
    const curSide = b.participants[cur]?.side ?? 'enemy';
    const isPC = playerControlled(cur, curSide, C.config.manualAllyControl);
    if (b.stage === 'awaiting_npc') {
      if (isPC) return;                                          // 保险：被玩家控的不自动
      void runNpcTurn(b, cur);                                       // NPC / AI 托管队友回合
    } else if (b.stage === 'awaiting_player' && C.config.autoBattle && isPC && !cur.startsWith('MP_')) {
      const m=b.participants[cur]?.miefa;
      if(m?.daomo && (m.report.corruption>=60 || m.daomo.warning || m.daomo.residual)){
        C.setConfig({autoBattle:false});return;
      }
      void runNpcTurn(b, cur);                                       // 自动战斗：本地玩家回合也由本地 AI 代打
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle, combatApiBusy, combatAuto, mpStatus, mpRole, failure]);

  // 联机·房主：战斗每步把 battle 广播给全房（来宾观战，只读渲染）
  useEffect(() => {
    const mp = useMp.getState();
    if (mp.status !== 'connected' || mp.role !== 'host') return;
    if (battle.raid && battle.raid.progress.roomId !== mp.room?.roomId) return;
    if (useCombat.getState().battle === battle) mpClient.publishCombat({ battle });
  }, [battle, mpStatus, mpRole]);

  // 联机·房主：来宾(MP_)战斗角色 AFK 接管。每回合开局先收回该角色的接管标记（来宾回归即自动夺回控制权）；
  // 45s 无操作 → 解锁「房主接手该角色」（CombatPanel 显示其操作面板，房主可亲自出手）；再 45s 仍无人操作 → 自动防御兜底防卡死。
  useEffect(() => {
    if (!(mpStatus === 'connected' && mpRole === 'host')) { setHostTakeover((p) => (p.length ? [] : p)); return; }
    const b0 = useCombat.getState().battle;
    if (!b0.active || b0.stage !== 'awaiting_player') return;
    const cur = b0.order[b0.turn];
    if (!cur || !cur.startsWith('MP_')) return;   // 仅托管来宾(MP_)的回合
    setHostTakeover((prev) => (prev.includes(cur) ? prev.filter((id) => id !== cur) : prev));   // 新回合：先收回，给来宾一个出手窗口
    let t2: ReturnType<typeof setTimeout> | undefined;
    const t1 = setTimeout(() => {
      const cc = useCombat.getState();
      if (cc.battle !== b0 || !(cc.battle.active && cc.battle.stage === 'awaiting_player' && cc.battle.order[cc.battle.turn] === cur && !cc.apiBusy)) return;
      setHostTakeover((prev) => (prev.includes(cur) ? prev : [...prev, cur]));   // 解锁接管：房主 CombatPanel 显示该来宾角色的操作面板
      t2 = setTimeout(() => {
        const c2 = useCombat.getState();
        if (c2.battle === b0 && c2.battle.active && c2.battle.stage === 'awaiting_player' && c2.battle.order[c2.battle.turn] === cur && !c2.apiBusy) {
          void submitCombatPlayerAction('defend', []);   // 房主也未接手 → 自动防御兜底，防 AFK 卡死全场
        }
      }, 45000);
    }, 45000);
    return () => { clearTimeout(t1); if (t2) clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mpStatus, mpRole, battle]);

  return { ...raids, combatActive: battle.active, combatStage: battle.stage, combatApiBusy, combatHasUndo,
    submitCombatPlayerAction, undoCombatAction, hostTakeover, combatFailure: failure?.battle === battle ? failure : undefined };
}
