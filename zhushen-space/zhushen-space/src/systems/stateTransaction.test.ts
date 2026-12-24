import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../store/gameStore';
import { useItems, logItemEvent, getItemLog, clearItemLog } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useVariables } from '../store/variableStore';
import { drainSceneNotices, noteCurrencyChange, pushSceneNotice } from './allocNotice';
import { flushPersistWrites } from './compressedStorage';
import { coreKvPut } from './ledger/coreKv';
import { itemCoreSnapshot, itemCreate, itemCollapseLog, commitItems } from './ledger/itemCore';
import { walletAdjust, walletSnapshot } from './ledger/walletCore';
import { npcRegister, npcCoreSnapshot } from './ledger/npcCore';
import { isStateTransactionActive, rethrowInStateTransaction } from './stateTransactionCore';
import { runStateTransaction, StateTransactionError, onStateCommit, onStateRollback } from './stateTransaction';

vi.mock('./ledger/coreKv', () => ({ coreKvPut: vi.fn(), coreKvGet: vi.fn(), coreKvDel: vi.fn() }));

beforeEach(() => {
  useItems.setState({ currency: { 乐园币: 100, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 } });
  useGame.getState().setPlayerField('hp', 90);
  usePlayer.getState().setProfile({ location: '营地' });
  useVariables.setState({ variables: [] });
  flushPersistWrites();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  flushPersistWrites();
  clearItemLog();
  drainSceneNotices();
  expect(isStateTransactionActive()).toBe(false);
});

describe('游戏状态同步事务', () => {
  it('嵌套写入只提交最终版本。成功通知在写盘排程之后，恢复原来的适配器', () => {
    const original = usePlayer.persist.getOptions().storage;
    const calls = vi.spyOn(localStorage, 'setItem');
    const observe = vi.fn(() => JSON.parse(localStorage.getItem('zhushen-save-v1')!).player.hp);
    const n = runStateTransaction('正文', () => {
      useGame.getState().setPlayerField('hp', 70);
      useItems.getState().adjustCurrency('乐园币', -10);
      onStateCommit(observe);
      return runStateTransaction('状态', () => {
        useGame.getState().setPlayerField('hp', 50);
        useItems.getState().adjustCurrency('乐园币', -8);
        expect(observe).not.toHaveBeenCalled();
        expect(coreKvPut).not.toHaveBeenCalled();
        expect(calls).not.toHaveBeenCalled();
        return useItems.getState().currency.乐园币;
      });
    });
    expect(n).toBe(82);
    expect(observe).toHaveReturnedWith(50);
    expect(calls.mock.calls.filter(([k]) => k === 'zhushen-save-v1')).toHaveLength(1);
    expect(coreKvPut).toHaveBeenCalledTimes(1);
    expect(usePlayer.persist.getOptions().storage).toBe(original);
    flushPersistWrites();
    expect(JSON.parse(localStorage.getItem('drpg-items')!).state.currency.乐园币).toBe(82);
  });

  it('外层捕获了内层异常仍然撤销，按逆序恢复收据且看见的是还原后的游戏状态', () => {
    const steps: number[] = [];
    const notice = vi.fn();
    expect(() => runStateTransaction('正文', () => {
      onStateRollback(() => steps.push(useGame.getState().player.hp));
      useGame.getState().setPlayerField('hp', 11);
      try {
        runStateTransaction('内层', () => {
          onStateCommit(notice);
          onStateRollback(() => steps.push(1));
          throw Error('中途失败');
        });
      } catch { /* 模拟旧代码 */ }
    })).toThrow('中途失败');
    expect(steps).toEqual([1, 90]);
    expect(notice).not.toHaveBeenCalled();
    expect(() => runStateTransaction('失败', () => {
      try { rethrowInStateTransaction(Error('写入中断')); } catch { /* 模拟旧代码 */ }
    })).toThrow('写入中断');
    expect(() => rethrowInStateTransaction(Error('旧路径'))).not.toThrow();
  });

  it('提交到第二个存储键时失败，恢复先前提交和排队的数据，下一次重试可以成功', () => {
    const before = useItems.getState();
    const original = localStorage.setItem.bind(localStorage);
    let inject = true;
    vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
      if (inject && name === 'drpg-variables') { inject = false; throw Error('模拟空间不足'); }
      original(name, value);
    });
    const pay = () => runStateTransaction('扣款', () => {
      useGame.getState().setPlayerField('hp', 77);
      useItems.getState().adjustCurrency('乐园币', -37);
      useVariables.setState({ variables: [{ key: 'txnProbe', label: '探针', value: 73, type: 'number', showInStatusBar: false }] });
    });
    expect(pay).toThrow('模拟空间不足');
    flushPersistWrites();
    expect(useItems.getState()).toBe(before);
    expect(JSON.parse(localStorage.getItem('drpg-items')!).state.currency.乐园币).toBe(100);
    expect(JSON.parse(localStorage.getItem('zhushen-save-v1')!).player.hp).toBe(90);
    expect(useVariables.getState().variables).toEqual([]);
    expect(coreKvPut).not.toHaveBeenCalled();
    pay();
    expect(useItems.getState().currency.乐园币).toBe(63);
    expect(useGame.getState().player.hp).toBe(77);
  });

  it('保留先前排队的写入、通报与扣款凭据，回滚事件序列和去重索引', () => {
    useItems.getState().adjustCurrency('乐园币', -3, '原价');
    const snapshots = () => [walletSnapshot(), itemCoreSnapshot(), npcCoreSnapshot(), [...itemCollapseLog()]];
    const before = snapshots();
    vi.mocked(coreKvPut).mockClear();
    expect(() => runStateTransaction('账本', () => {
      walletAdjust('乐园币', 3, { id: 'test-transaction' });
      walletAdjust('乐园币', -7);
      itemCreate('长剑', '蓝', 1);
      npcRegister('校验员', 'C010');
      commitItems([{ id: 'r', name: '甲' }, { id: 'r', name: '乙' }], 'test');
      useItems.getState().adjustCurrency('乐园币', -15);
      noteCurrencyChange('乐园币', 1, '旧轮');
      pushSceneNotice('不应播报');
      logItemEvent(1, '丢弃', '旧物');
      throw Error('失败');
    })).toThrow(StateTransactionError);
    expect(snapshots()).toEqual(before);
    expect(coreKvPut).not.toHaveBeenCalled();
    expect(getItemLog()).toEqual([]);
    const notice = drainSceneNotices().join('');
    expect(notice).toContain('原价');
    expect(notice).not.toMatch(/旧轮|不应播报/);
    flushPersistWrites();
    expect(JSON.parse(localStorage.getItem('drpg-items')!).state.currency.乐园币).toBe(97);
    expect(walletAdjust('乐园币', 3, { id: 'test-transaction' }).applied).toBe(1);
  });

  it('恢复逻辑报错仍还原其他域，给出不完整警告，下一批次可以正常执行', () => {
    const restored = vi.fn();
    expect(() => runStateTransaction('重算', () => {
      onStateRollback(restored);
      onStateRollback(() => { throw Error('次要恢复失败'); });
      useGame.getState().setPlayerField('hp', 0);
      throw Error('主错误');
    })).toThrow(/恢复不完整.*主错误/);
    expect(restored).toHaveBeenCalledOnce();
    expect(runStateTransaction('后续', () => useGame.getState().player.hp)).toBe(90);
  });

  it('不接受跨异步边界的回调', () => {
    const invalid = (() => Promise.resolve(1)) as unknown as () => number;
    expect(() => runStateTransaction('请求', invalid)).toThrow('同步写入');
  });
});
