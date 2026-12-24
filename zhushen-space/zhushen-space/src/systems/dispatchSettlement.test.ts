import { expect, it, vi } from 'vitest';
import { useTeam } from '../store/adventureTeamStore';
import { useItems } from '../store/itemStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useToasts } from '../store/toastStore';
import { checkpointNotices, peekFacilityGranted, peekSceneNotices } from './allocNotice';
import { runDispatchTick } from './dispatchEngine';
import { itemCoreRestore, itemCoreSnapshot } from './ledger/itemCore';
import { walletRestore, walletSnapshot } from './ledger/walletCore';
import { runStateTransaction, StateTransactionError } from './stateTransaction';

it('派遣到期时货币写入后抛错，撤回奖励、队员变更和通知，重试只结算一次', () => {
  const initial = [useTeam, useNpc, useItems, useToasts].map(store => {
    const snapshot = store.getState();
    return () => store.setState(snapshot as never, true);
  });
  const wallet = walletSnapshot();
  const inventory = itemCoreSnapshot();
  const restoreNotices = checkpointNotices();
  const toast = vi.fn();
  try {
    useToasts.setState({ push: toast });
    useNpc.setState({ npcs: { C1: {
      ...defaultNpcRecord('C1'), name: '守卫', realm: '五阶·Lv.42', bioStrength: 'T5', hp: 400, maxHp: 400,
    } } });
    useTeam.setState({
      established: true, name: '北境', rank: 'C', members: [{ id: 'C1' }],
      dispatchActive: {
        id: 'dr_1', memberIds: ['C1'], memberNames: ['守卫'], startTurn: 10, endTurn: 14,
        offer: {
          id: 'o1', title: '护送商队', world: '山城', tier: 1, turns: 4, slots: 1, minPower: 1, danger: 0.5,
          reward: { name: '雪晶', category: '材料', gradeDesc: '白色' },
        },
      },
    });
    const credit = useItems.getState().adjustCurrency;
    const team = useTeam.getState();
    const npcs = useNpc.getState();
    const notices = peekSceneNotices();
    const granted = peekFacilityGranted();
    useItems.setState({ adjustCurrency: (...args) => {
      credit(...args);
      // 确认在物品、成员、团队和钱包都已发生变更之后才制造故障。
      expect(useItems.getState().items.some(item => item.name === '雪晶')).toBe(true);
      expect(useItems.getState().currency.乐园币).toBeGreaterThan(items.currency.乐园币);
      expect(useNpc.getState().npcs.C1.hp).toBeLessThan(400);
      expect(useTeam.getState().teamExp).toBeGreaterThan(team.teamExp);
      throw new Error('委托钱包写入失败');
    } });
    const items = useItems.getState();
    const tick = () => runStateTransaction('派遣结算', () => runDispatchTick(14));
    expect(tick).toThrow(expect.objectContaining({ name: StateTransactionError.name, message: expect.stringContaining('委托钱包写入失败') }));
    expect(useTeam.getState()).toBe(team);
    expect(useNpc.getState()).toBe(npcs);
    expect(useItems.getState()).toBe(items);
    expect(walletSnapshot()).toEqual(wallet);
    expect(itemCoreSnapshot()).toEqual(inventory);
    expect(peekSceneNotices()).toEqual(notices);
    expect(peekFacilityGranted()).toEqual(granted);
    expect(toast).not.toHaveBeenCalled();

    useItems.setState({ adjustCurrency: credit });
    const ledger = tick().sealed!.ledger!;
    expect(tick().sealed).toBeNull();
    expect(useTeam.getState().dispatchActive).toBeNull();
    expect(useTeam.getState().dispatchHistory).toHaveLength(1);
    expect(useItems.getState().currency.乐园币).toBe(items.currency.乐园币 + ledger.currency.amount);
    expect(useItems.getState().items.filter(item => item.name === '雪晶')).toMatchObject([{ quantity: 1 }]);
    expect(toast).toHaveBeenCalledOnce();
  } finally {
    initial.forEach(restore => restore());
    walletRestore(wallet);
    itemCoreRestore(inventory);
    restoreNotices();
  }
});
