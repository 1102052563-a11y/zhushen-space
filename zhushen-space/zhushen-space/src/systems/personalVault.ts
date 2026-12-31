import { useItems, markAccountedRemoval, logItemEvent, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useCombat } from '../store/combatStore';
import { isHomeWorld } from './worldScope';
import { isLoanItem } from './mpExchangeGuard';
import { isBoundScythe, SCYTHE_LOCK } from './molianBinding';
import { itemConsume, itemCreate } from './ledger/itemCore';
import { runStateTransaction } from './stateTransaction';
import { onStateCommit } from './stateTransactionCore';
import { savePanelChange } from './panelAutoSave';

export function vaultLocked(world = useMisc.getState().worldName, active = useCombat.getState().battle.active) {
  return active || (!!world?.trim() && !isHomeWorld(world));
}
export type StoragePosition = 'carry' | 'tactical' | 'vault';

// 只有随身与战术物品进入 items。封箱在同一存档内单独保存，交易、技能、演化与联机都取不到实物。
export function moveStorage(rows: readonly InventoryItem[], target: StoragePosition) {
  if (!rows.length) return;
  runStateTransaction('整理个人储存空间', () => {
    const state = useItems.getState();
    const ids = new Set(rows.map(row => row.id));
    const sealed = new Set(state.personalVault);
    const into = target === 'vault';
    if (rows.some(isBoundScythe)) throw Error(SCYTHE_LOCK);
    if (into || rows.some(row => sealed.has(row))) {
      if (vaultLocked()) throw Error('专属储藏箱已封锁，回到乐园后可存取。');
    }
    const all = [...state.items, ...state.personalVault];
    if (ids.size !== rows.length || all.filter(it => ids.has(it.id)).length !== rows.length ||
      rows.some(it => !all.includes(it) || it.equipped || !Number.isSafeInteger(it.quantity) ||
        it.quantity < 1 || isLoanItem(it) || (into && sealed.has(it)))) throw Error('物品已变更、已装备或为借用物品，请重新选择。');
    const moved = rows.map(it => ({ ...it, archived: false, tactical: target === 'tactical' }));
    for (const it of rows) {
      if (into) {
        itemConsume(it.name,it.gradeDesc,it.quantity);
        onStateCommit(() => markAccountedRemoval(it.id));
      } else if (sealed.has(it)) itemCreate(it.name,it.gradeDesc,it.quantity);
      logItemEvent(state.itemTurn,'整理',it.name,into ? '专属储藏箱' : target === 'tactical' ? '战术' : '随身');
    }
    const reassign = new Map(moved.map(row => [row.id,row]));
    const items = into ? state.items.filter(it => !ids.has(it.id)) :
      [...state.items.map(it => reassign.get(it.id) ?? it),...moved.filter((_,i)=>sealed.has(rows[i]))];
    useItems.setState({items,personalVault:into ? [...state.personalVault,...moved] : state.personalVault.filter(it=>!ids.has(it.id))});
    if (useItems.getState().items.length + useItems.getState().personalVault.length !== all.length)
      throw Error('储存数量核对失败，操作已撤销。');
    savePanelChange();
  });
}

export function vaultEntryWarning() {
  const sealed = useItems.getState().personalVault;
  if (!sealed.length) return '';
  const tasks = JSON.stringify(useMisc.getState().tasks);
  const needed = sealed.filter(it => it.category === '重要物品' || tasks.includes(it.name) || tasks.includes(it.id));
  if (!needed.length) return '';
  return '专属储藏箱中有 '+needed.slice(0,4).map(it => '「'+it.name+'」').join('')+
    (needed.length>4?' 等 '+needed.length+' 项':'')+'重要或任务相关物品。进入世界后将无法取用，仍要出发吗？';
}
