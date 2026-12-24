import { beforeEach, describe, expect, it } from 'vitest';
import { ITEM_GRADES, useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { applyItemCommands } from './stateParser';
import { useLedger } from './ledger/ledgerStore';
import { effectiveCombatStat } from './enhanceEngine';
import { parseCombatStat } from './derivedStats';
import { weaponBudget, armorBudget } from './combatEquipment';

const create = (data: Record<string, unknown>) => applyItemCommands([{ type: 'createItem', data, raw: JSON.stringify(data) }]);
beforeEach(() => {
  useItems.setState({ items: [] });
  useNpc.setState({ npcs: {} });
  useLedger.getState().clear();
  usePlayer.setState({ profile: { ...usePlayer.getState().profile, tier: '三阶', level: 25 } });
});

describe('新建装备的固定基值', () => {
  it('品级、阶位、同品级评分分别生效，异常评分不能突破档位', () => {
    const amounts = ITEM_GRADES.map(grade => weaponBudget('五阶', grade));
    expect(amounts.every((v, i) => v > (amounts[i - 1] ?? 0))).toBe(true);
    expect(weaponBudget('七阶', '紫色')).toBeGreaterThan(weaponBudget('一阶', '紫色'));
    expect(weaponBudget('三阶', '蓝色', 70)).toBeGreaterThan(weaponBudget('三阶', '蓝色', 31));
    expect(weaponBudget('三阶', '蓝色', 999999)).toBeLessThanOrEqual(weaponBudget('三阶', '蓝色', 70));
  });

  it('主角升阶和同 ID 再生成均不重定价，强化只在读取时乘一次', () => {
    const sword = { id: 'I_B1_01', name: '风刃', category: '武器', grade: '蓝色', score: '65（蓝色31-70）' };
    create(sword);
    const base = useItems.getState().items[0];
    expect(parseCombatStat(base.combatStat).patk).toBe(weaponBudget('三阶', '蓝色', 65));
    usePlayer.setState({ profile: { ...usePlayer.getState().profile, tier: '七阶', level: 65 } });
    useLedger.getState().clear();
    create(sword);
    expect(useItems.getState().items[0].combatStat).toBe(base.combatStat);
    const upgraded = { ...base, enhanceLevel: 8 };
    expect(parseCombatStat(effectiveCombatStat(upgraded)).patk).toBeGreaterThan(parseCombatStat(base.combatStat).patk);
    expect(effectiveCombatStat(upgraded)).toBe(effectiveCombatStat({ combatStat: base.combatStat, enhanceLevel: 8 }));
    expect(upgraded.combatStat).toBe(base.combatStat);
  });

  it('NPC 按持有者阶位生成法系防具，保留已有数字与非战斗物品', () => {
    useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), realm: '七阶·Lv.65|术士' } } });
    create({ owner: 'C1', name: '星辰法袍', category: '防具', grade: '史诗级' });
    const robe = useNpc.getState().npcs.C1.items?.[0];
    expect(parseCombatStat(robe?.combatStat).mdef).toBe(armorBudget('七阶', '史诗级'));
    create({ name: '旧武器', category: '武器', combatStat: '攻击力 9-12' });
    create({ name: '回复药水', category: '消耗品', grade: '紫色' });
    expect(useItems.getState().items.find(i => i.name === '旧武器')?.combatStat).toBe('攻击力 9-12');
    expect(useItems.getState().items.find(i => i.name === '回复药水')?.combatStat).toBeUndefined();
  });
});
