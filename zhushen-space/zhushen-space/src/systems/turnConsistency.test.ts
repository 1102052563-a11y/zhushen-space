import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useSnapshots, type EvoSnapshot } from '../store/snapshotStore';
import { useLedger } from './ledger/ledgerStore';
import { runStateTransaction, StateTransactionError } from './stateTransaction';
import { enforceTurnConsistency } from './turnConsistency';

const initial = [usePlayer, useSnapshots, useLedger].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
function baseline(profession: string): EvoSnapshot {
  const value = JSON.stringify({ state: { profile: { profession } } });
  return { turn: 7, ts: Date.now(), stores: { 'drpg-player-evo': value } };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  usePlayer.getState().setProfile({ profession: '猎人' });
  useSnapshots.getState().push(baseline('其他分支'));
});
afterEach(() => {
  vi.restoreAllMocks();
  initial.forEach(reset => reset());
});

describe('收尾校验只使用本次演化绑定的基线', () => {
  it('同回合另一份快照不会覆盖本轮的职业', () => {
    enforceTurnConsistency('等待天亮。', baseline('木匠'));
    expect(usePlayer.getState().profile.profession).toBe('木匠');
  });

  it('采集失败时不取上次快照兜底，数值修正仍执行', () => {
    const attrs = { ...usePlayer.getState().profile.attrs, str: -2 };
    usePlayer.getState().setProfile({ attrs });
    enforceTurnConsistency('等待天亮。', undefined);
    expect(usePlayer.getState().profile).toMatchObject({ profession: '猎人', attrs: { str: 0 } });
  });

  it('正文明确转职时保留合法更新', () => {
    enforceTurnConsistency('转职为猎人。', baseline('木匠'));
    expect(usePlayer.getState().profile.profession).toBe('猎人');
  });

  it('收尾数值修正报错时不能当作成功存档，恢复到修正前的内存状态', () => {
    const { profile, setProfile } = usePlayer.getState();
    usePlayer.setState({
      profile: { ...profile, attrs: { ...profile.attrs, str: -2 } },
      setProfile(patch) { setProfile(patch); throw Error('属性写入中断'); },
    });
    const before = usePlayer.getState();
    expect(() => runStateTransaction('回合收尾', () => enforceTurnConsistency('', undefined))).toThrow(StateTransactionError);
    expect(usePlayer.getState()).toBe(before);
  });
});
