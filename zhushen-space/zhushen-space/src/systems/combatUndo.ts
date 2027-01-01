import { useCombat, type BattleState } from '../store/combatStore';
import { runStateTransaction } from './stateTransaction';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { itemCreate } from './ledger/itemCore';
import { useResource } from '../store/resourceStore';

// 出手准备、玩家行动和其后 NPC 连动组成一手。只撤销战斗自己改过的物品、能量与形态。
type Reverse = () => void;
export type CombatUndo = { battle: BattleState; reverse: Reverse[] };
export function takeCombatItem(actor: string, id: string, qty: number): Reverse | undefined {
  if (actor.startsWith('MP_')) return;
  if (actor === 'B1') {
    const inventory = useItems.getState();
    const at = inventory.items.findIndex(item => item.id === id);
    const item = inventory.items[at];
    if (!item || !(qty > 0 && item.quantity >= qty)) throw Error('战斗道具已不可用。');
    if(item.alchemy?.id==='龙之力'&&(item.alchemy.uses??0)>1){
      const uses=item.alchemy.uses!-1;
      inventory.updateItem(id,{alchemy:{...item.alchemy,uses}});
      const changed=useItems.getState().items.find(it=>it.id===id);
      if(changed?.alchemy?.uses!==uses)throw Error('龙之力用量未能写入。');
      return ()=>{
        const items=[...useItems.getState().items];
        const idx=items.findIndex(it=>it.id===id);
        if(items[idx]!==changed)throw Error('龙之力用量已改变，无法安全撤销。');
        items[idx]=item;
        useItems.setState({items});
      };
    }
    inventory.consumeItem(id, qty);
    const after = useItems.getState().items.find(it => it.id === id);
    if ((after?.quantity ?? 0) !== item.quantity - qty) throw Error('战斗道具未正确扣除。');
    return () => {
      const items = [...useItems.getState().items];
      const index = items.findIndex(it => it.id === id);
      if (items[index] !== after) throw Error('战斗道具已在其他地方改变，无法安全撤销。');
      if (after) items[index] = item;
      else items.splice(at, 0, item);
      useItems.setState({ items });
      itemCreate(item.name, item.gradeDesc, qty, { source: '战斗撤销' });
    };
  }
  const record = useNpc.getState().npcs[actor];
  const source = record?.items;
  const target = source?.find(it => it.id === id);
  if (!target || (target.quantity ?? 1) < qty) throw Error('角色的战斗道具已不可用。');
  const next = source.map(it => it === target ? { ...it, quantity: (it.quantity ?? 1) - qty } : it)
    .filter(it => (it.quantity ?? 1) > 0);
  useNpc.getState().upsertNpc(actor, { items: next });
  const after = useNpc.getState().npcs[actor]?.items;
  return () => {
    if (useNpc.getState().npcs[actor]?.items !== after) throw Error('角色背包已经改变，无法安全撤销。');
    useNpc.getState().upsertNpc(actor, { items: source });
  };
}

export function combatEnergyUndo(before: ReturnType<typeof useResource.getState>): Reverse | undefined {
  const after = useResource.getState();
  if (before === after) return;
  const powerChanged = before.power !== after.power;
  const changed = before.resources.filter(r => r.cur !== after.resources.find(x => x.id === r.id)?.cur);
  if (!changed.length && !powerChanged) return;
  return () => {
    const current = useResource.getState();
    if (powerChanged && current.power !== after.power) {
      throw Error('力量体系已在其他地方改变，无法安全撤销。');
    }
    const resources = [...current.resources];
    for (const r of changed) {
      const index = resources.findIndex(x => x.id === r.id);
      const expected = after.resources.find(x => x.id === r.id);
      if (!expected || index < 0 || resources[index].cur !== expected.cur) {
        throw Error('战斗能量已在其他地方改变，无法安全撤销。');
      }
      resources[index] = { ...resources[index], cur: r.cur };
    }
    useResource.setState({ ...(changed.length ? { resources } : {}), ...(powerChanged ? { power: before.power } : {}) });
  };
}

export function restoreCombatHand(undo?: CombatUndo) {
  const C = useCombat.getState();
  if (!undo || !C.battle.active || C.apiBusy || C.undoSnapshot !== undo.battle || C.battle.battleId !== undo.battle.battleId) return;
  return runStateTransaction('撤销战斗行动', () => {
    for (const reverse of [...undo.reverse].reverse()) reverse();
    C.setBattle(undo.battle);
    C.setUndoSnapshot(null);
    C.setSelectedTargetIds([]);
    return undo.battle;
  });
}
