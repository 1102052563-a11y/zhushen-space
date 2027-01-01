import { useCombat, type BattleState } from '../store/combatStore';
import { useResource } from '../store/resourceStore';
import { checkEnd, combatPower, combatVitals, currentActorId, makeActionLog, syncCombatVitals } from './combatEngine';
import { combatEnergyUndo, type CombatUndo } from './combatUndo';
import { changePowerForm } from './powerSystem';
import { runStateTransaction } from './stateTransaction';

// 形态切换只是一手的准备动作。用战况对象关联尚未出手的记录，读档、切局或战况变化后不会误用。
const prepared = new WeakMap<BattleState, CombatUndo>();
export function preparedCombatHand(state: BattleState) {
  const hand = prepared.get(state);
  const c = useCombat.getState();
  return hand && c.battle === state && c.undoSnapshot === hand.battle ? hand : undefined;
}

// 魔镰是零成本的行前计划。更换快照时保留本手已切换的通用形态及其撤销链。
export function prepareMolianPlan(state:BattleState,actorId:string,patch:Partial<import('./molianCombat').MolianPlan>) {
  const c=useCombat.getState(), actor=state.participants[actorId], m=actor?.molian;
  if(!m || c.battle!==state || !state.active || state.stage!=='awaiting_player' || currentActorId(state)!==actorId ||
    c.config.autoBattle || c.apiBusy || actorId.startsWith('MP_') || actor.curHp<=0 || actor.left || checkEnd(state))return;
  const previous=preparedCombatHand(state);
  const next={...state,participants:{...state.participants,[actorId]:{...actor,molian:{...m,plan:{...m.plan,...patch}}}}};
  if(previous)prepared.set(next,previous);
  c.setBattle(next);
}

// 青钢影是零成本的行前计划。更换快照时保留本手已切换的通用形态及其撤销链。
export function prepareMiefaPlan(state:BattleState,actorId:string,patch:Partial<import('./miefaCombat').MiefaPlan>) {
  const c=useCombat.getState(), actor=state.participants[actorId], m=actor?.miefa;
  if(!m || c.battle!==state || !state.active || state.stage!=='awaiting_player' || currentActorId(state)!==actorId ||
    c.config.autoBattle || c.apiBusy || actorId.startsWith('MP_') || actor.curHp<=0 || actor.left || checkEnd(state))return;
  const previous=preparedCombatHand(state);
  const next={...state,participants:{...state.participants,[actorId]:{...actor,miefa:{...m,plan:{...m.plan,...patch}}}}};
  if(m.daomo?.obsession && patch.escort && patch.escort!==m.daomo.obsession){
    next.participants[actorId].miefa!.daomo={...m.daomo,obsession:patch.escort,target:'',layers:0,
      defense:undefined,repeated:false,keepOnly:false,warning:'执念改守他人，斩势中断。'};
  }
  if(previous)prepared.set(next,previous);
  c.setBattle(next);
}

export function switchCombatForm(state: BattleState, id: string): string {
  const c = useCombat.getState();
  const actor = state.participants.B1;
  if (c.battle !== state || !state.active || state.stage !== 'awaiting_player' || currentActorId(state) !== 'B1' ||
      c.config.autoBattle || c.apiBusy || !actor || actor.curHp <= 0 || actor.left || actor.charging ||
      actor.status.some(s => s.combat?.cannotAct) || checkEnd(state)) return '只能在主角可操作的回合切换形态。';
  const power = combatPower(state);
  if (!power) return '联机战斗暂不支持形态。';
  if (power.activeId && id) return '请先解除当前形态。';
  if (!power.activeId && !id) return '当前没有开启形态。';
  const form = power.forms.find(f => f.id === (id || power.activeId));
  if (id && !form) return '该形态不存在。';
  if (id && form?.reason) return form.reason;
  const previous = preparedCombatHand(state);
  try {
    const { next, hand } = runStateTransaction('战斗切换形态', () => {
      const before = useResource.getState();
      const vitals = combatVitals(state);
      const reason = changePowerForm(id, vitals);
      if (reason) throw Error(reason);
      const reverse = combatEnergyUndo(before);
      if (!reverse) throw Error('形态未发生变化。');
      const hand = { battle: previous?.battle ?? state, reverse: [...(previous?.reverse ?? []), reverse] };
      const next = { ...state };
      syncCombatVitals(next, vitals);
      const updated = next.participants.B1;
      const change = updated.curHp !== actor.curHp ? ' · HP ' + actor.curHp + '→' + updated.curHp
        : updated.curEp !== actor.curEp ? ' · EP ' + actor.curEp + '→' + updated.curEp : '';
      const text = (id ? '开启' : '解除') + (form ? '「' + form.name + '」' : '当前形态') + change + '。';
      next.log = [...state.log, makeActionLog(state.round, 'B1', text, text)];
      c.setUndoSnapshot(hand.battle);
      c.setBattle(next);
      return { next, hand };
    });
    prepared.set(next, hand);
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
