import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import * as dice from '../systems/autoDice';
import { parseCheckTags } from '../systems/autoDiceDetect';
import { prepareChoices, selectedChoices } from './timelineChoices';

afterEach(() => { vi.restoreAllMocks(); });

describe('对话楼层展开选项', () => {
  it('100 次普通键入期间选中状态不变，八条选项只对两种检定各算一次胜率', () => {
    const settings = useDice.getState();
    vi.spyOn(useDice, 'getState').mockReturnValue({ ...settings, settings: { ...settings.settings, enabled: true, autoMode: true } });
    let reads = 0;
    const item: InventoryItem = {
      id: 'I1', name: '材料', category: '材料', gradeDesc: '白', effect: '', quantity: 1, tags: [], addedAt: 1,
      get equipped() { reads++; return false; },
    };
    vi.spyOn(useItems, 'getState').mockReturnValue({ ...useItems.getState(), items: Array<InventoryItem>(1000).fill(item) });
    const odds = vi.spyOn(dice, 'checkOddsPct');
    const options = Array.from({ length: 8 }, (_, n) => '选项' + n + (n % 2 ? '🎲[敏捷·普通]' : '🎲[力量·困难]'));
    // 对照原来每次输入都调用 checkOddsPct 的开销，真实读取背包和属性，未替换胜率公式。
    for (let key = 0; key < 100; key++) for (const option of options) {
      const tag = parseCheckTags(option)[0];
      dice.checkOddsPct(tag.attrKey, tag.difficulty);
    }
    expect(odds).toHaveBeenCalledTimes(800);
    const previousReads = reads;
    expect(previousReads).toBeGreaterThanOrEqual(800_000);
    reads = 0;
    odds.mockClear();
    const choices = prepareChoices(options, true);
    const initial = selectedChoices(choices, '');
    for (let key = 1; key <= 100; key++) expect(selectedChoices(choices, '行动'.repeat(key))).toBe(initial);
    expect(odds).toHaveBeenCalledTimes(2);
    expect(choices.every(choice => typeof choice.odds === 'number')).toBe(true);
    expect(reads * 400).toBe(previousReads);
    expect(selectedChoices(choices, options[0] + '，' + options[6])).toBe('10000010');
    expect(selectedChoices(choices, options[6])).toBe('00000010');
  });

  it('开启时保留原检定标签，关闭或当前面板无法计算时插入净文本，换面板后不复用旧胜率', () => {
    const options = [' 前进 🎲【力量·困难】 ', '观察', '🎲[无效]'];
    const odds = vi.spyOn(dice, 'checkOddsPct').mockReturnValueOnce(65).mockReturnValueOnce(80).mockReturnValueOnce(null);
    const off = prepareChoices(options, false);
    expect(odds).not.toHaveBeenCalled();
    expect(off[0]).toMatchObject({ disp: '前进', ins: '前进', odds: null });
    expect(off[2].disp).toBe(options[2]);
    const on = prepareChoices(options, true);
    expect(on[0]).toMatchObject({ disp: '前进', ins: '前进 🎲【力量·困难】', odds: 65 });
    expect(selectedChoices(on, '前进，观察')).toBe('010');
    expect(selectedChoices(off, '前进，观察')).toBe('110');
    expect(prepareChoices(options, true)[0].odds).toBe(80);
    expect(prepareChoices(options, true)[0].ins).toBe('前进');
  });
});
