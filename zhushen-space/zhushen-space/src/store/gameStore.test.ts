import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGame } from './gameStore';
import { loadSave } from '../utils/save';

const initial = useGame.getState();

afterEach(() => {
  vi.restoreAllMocks();
  useGame.setState(initial, true);
  localStorage.clear();
});

describe('主角状态独立保存', () => {
  it('单次修改生命值只写一次，同时保留已有存档字段', () => {
    useGame.setState({ enhanceLevels: { hp: 2 }, player: { ...initial.player, cleared: ['hospital'] } });
    const writes = vi.spyOn(localStorage, 'setItem');
    useGame.getState().setPlayerField('hp', 37);
    expect(writes.mock.calls.filter(([k]) => k === 'zhushen-save-v1')).toHaveLength(1);
    expect(loadSave()).toEqual({
      version: 1, enhanceLevels: { hp: 2 }, player: { ...initial.player, hp: 37, cleared: ['hospital'] },
    });
  });

  it('回满同时更新两项上限和当前值，且只提交完整结果一次', () => {
    const writes = vi.spyOn(localStorage, 'setItem');
    useGame.getState().refillPlayer(220, 44);
    expect(writes.mock.calls.filter(([k]) => k === 'zhushen-save-v1')).toHaveLength(1);
    expect(loadSave()?.player).toEqual({ ...initial.player, maxHp: 220, hp: 220, maxMp: 44, mp: 44 });
  });

  it('只改物品时不重写主角，重置后清空进度', () => {
    const writes = vi.spyOn(localStorage, 'setItem');
    const game = useGame.getState();
    game.addItem('钥匙');
    game.removeItem('钥匙');
    expect(writes).not.toHaveBeenCalled();
    game.setPlayerField('mp', 12);
    game.hardReset();
    expect(loadSave()).toEqual({ version: 1, player: initial.player, enhanceLevels: {} });
  });
});
