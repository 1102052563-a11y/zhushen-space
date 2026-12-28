import { afterEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { lkCharSkill, lkItemField, useLocks } from '../../store/lockStore';
import { selectLoadout } from './contextLoadout';
import { readMvuContext } from './contextOptions';
import { object, type Row } from './contextRows';
import { buildGear, planGear } from './gear';
import { compactHeroLoadout } from './heroLoadoutView';
import { buildInventory, planInventory } from './inventory';
import { formatMvuVariable, parseMvuReply } from './protocol';

const initial = [useCharacters, useItems, useLocks].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
afterEach(() => initial.forEach(restore => restore()));
const row = (data: Row, group: string, id: string) => object(object(data[group])[id]);

it('仅精简主角三组的重复或空白详情，保留编号、空表、写入口、零、锁定和时间', () => {
  const other = { 名称: '旧物', 效果: '旧效果', 简介: '旧效果', 外观: '' };
  const base = {
    背包: { I1: { _编号: 'I1', 名称: '赤草', 数量: 0, 已装备: false, 槽位: '', 已锁定: false, 标签: [], 数值: {},
      效果: '恢复体力', 简介: '恢复体力', 外观: '', 备注: '  ', 锁定字段: '外观、产地', 产地: '', _嵌入宝石: [] } },
    装备: { I2: { _编号: '旧编号', 名称: '冰刃', 数量: 1, 耐久: '0/80', _破损: true, 槽位: '',
      _强化等级: 0, _历史最高强化等级: 9, _镶嵌孔: 0, _已收纳: false, 已锁定: true,
      效果: '霜冻', 主动效果: '霜冻', 词缀: '霜冻', 持续时长: '4回合', 条件加成: false, _加入时间: 0 } },
    技能: { S1: { 名称: '横扫', 效果: '横扫两次', 描述: '横扫两次', _锁定: ['描述'], 遗忘: false },
      S2: { 名称: '夜行', 效果: '潜行', 描述: '潜行2秒', 冷却: '0回合', 总层数: '3', 层级进度: '1', 各层效果: '一层加速' } },
    新增物品: [], 新增装备: [], 新增技能: [],
    在场NPC: { C1: { 背包: { I1: other } } }, 宠物: { G1: { 技能: { S1: other } } },
    限时状态: { D1: other }, 天赋: { 浮空: other }, 自定义变量: { 装备: { I1: other } },
  };
  const before = structuredClone(base);
  const view = compactHeroLoadout(base);
  expect(row(view, '背包', 'I1')).toEqual({
    名称: '赤草', 数量: 0, 已装备: false, 槽位: '', 已锁定: false, 标签: [], 数值: {},
    效果: '恢复体力', 外观: '', 锁定字段: '外观、产地', 产地: '',
  });
  expect(view.装备).toEqual(base.装备);
  expect(view.技能).toEqual(base.技能);
  for (const key of ['新增物品', '新增装备', '新增技能', '在场NPC', '宠物', '限时状态', '天赋', '自定义变量'] as const)
    expect(view[key]).toBe(base[key]);
  expect(base).toEqual(before);
  expect(compactHeroLoadout(view)).toEqual(view);
  const empty = { 背包: {}, 装备: {}, 新增技能: [] };
  expect(compactHeroLoadout(empty)).toBe(empty);
});

it('可写面板和只读机制只合并同值字段，资源、独立倍率、同名不同值及不同单位仍可见', () => {
  const raw = {
    装备: { I2: { 数值: { grade: 3, statLines: ['力量+1'] },
      _数值: { grade: 3, statLines: ['力量+1'], affix: '锋利', combat: { hidden: true } } } },
    技能: {
      S1: { 数值: { grade: 1, summonProfile: { count: 3 }, mpCostMultiplier: 0 },
        _数值: { grade: 2, summonProfile: { count: 3 }, resCost: { id: '怒气', amount: 0 } } },
      S2: { 名称: '霜舞', 效果: '挥刃两次', 描述: '挥刃两次', 伤害: '120%', 属性加成: '力量+10', 数值: { maxTargets: 2 },
        _数值: { combat: { hidden: true }, resGate: { id: '灵压', amount: 5 }, resCost: { id: '怒气', amount: 0 },
          mvu: { basis: { hidden: true }, metrics: [
            { label: '目标上限', value: '2 名' }, { label: '目标上限', value: '2 组' },
            { label: '每段伤害', value: '60%' }, { label: '段数', value: '2 段' },
            { label: '力量', value: '+1' }, { label: '力量', value: '+10' },
          ] } } },
    },
  };
  const view = compactHeroLoadout(raw);
  expect(row(view, '装备', 'I2')).toEqual({ 数值: raw.装备.I2.数值, _数值: { affix: '锋利' } });
  expect(row(view, '技能', 'S1')).toEqual({ 数值: raw.技能.S1.数值, _数值: { grade: 2, resCost: { id: '怒气', amount: 0 } } });
  expect(row(view, '技能', 'S2')).not.toHaveProperty('描述');
  expect(row(view, '技能', 'S2')._数值).toEqual({ 机制: '目标上限 2 组，每段伤害 60%，段数 2 段，力量 +1',
    resGate: { id: '灵压', amount: 5 }, resCost: { id: '怒气', amount: 0 } });
  expect(formatMvuVariable(view, 'stat_data')).not.toMatch(/目标上限 2 名|combat:|basis:|hidden:/);
  expect(compactHeroLoadout(view)).toEqual(view);
});

it('极低预算后保留点名、已穿戴和面板刚结算详情，其他物品技能仍只发原摘要', () => {
  const base = {
    背包: { I1: { 名称: '止血草', 数量: 1, 效果: '止血', 简介: '止血' }, I2: { 名称: '旧药', 数量: 3, 效果: '隐藏药效' } },
    装备: { I3: { 名称: '轻甲', 已装备: true, 效果: '护体', 备注: '  ' } },
    技能: { S1: { 名称: '清风步', 等级: 'Lv.1', 效果: '加速', 描述: '加速' }, S2: { 名称: '翻滚', 等级: 'Lv.2', 效果: '隐藏技能' } },
    _面板已结算: '已获 I1',
  };
  const budget = selectLoadout(base, { options: readMvuContext(), scale: 0, turn: 2, input: '使用清风步', story: '', recent: '' });
  const result = compactHeroLoadout(budget);
  expect(Object.keys(object(result.背包))).toEqual(['I1', 'I2']);
  expect(result.背包).toEqual({ I1: { 名称: '止血草', 数量: 1, 效果: '止血' }, I2: { 名称: '旧药', 数量: 3 } });
  expect(result.装备).toEqual({ I3: { 名称: '轻甲', 已装备: true, 效果: '护体' } });
  expect(result.技能).toEqual({ S1: { 名称: '清风步', 等级: 'Lv.1', 效果: '加速' }, S2: { 名称: '翻滚', 等级: 'Lv.2' } });
});

it('实档精简不影响原表按路径补空、改数量、耐久和技能说明，锁定字段仍拦截', () => {
  useLocks.getState().clearLocks();
  useItems.setState({ items: [
    { id: 'I_B1_1', name: '薄荷', category: '材料', gradeDesc: '白色', quantity: 3, effect: '清凉', intro: '清凉', equipped: false, tags: [], addedAt: 0 },
    { id: 'I_B1_2', name: '短剑', category: '武器', gradeDesc: '蓝色', quantity: 1, effect: '削铁', durability: '7/8', equipped: false, tags: [], addedAt: 0 },
  ] });
  useCharacters.setState({ characters: { B1: { id: 'B1', skills: [
    { id: 'S_B1_1', name: '连击', level: 'Lv.2', effect: '连攻', desc: '连攻', addedAt: 0 },
  ], traits: [] } } });
  useLocks.getState().lock(lkItemField('I_B1_1', 'appearance'));
  useLocks.getState().lock(lkCharSkill('B1', '连击', 'note'));
  const bag = buildInventory().data, gear = buildGear('').data;
  const base = { ...bag, ...gear };
  const text = formatMvuVariable(compactHeroLoadout(base), 'stat_data');
  expect(text.length).toBeLessThan(formatMvuVariable(base, 'stat_data').length);
  expect(text).toContain('物品:');
  expect(row(bag, '背包', 'I_B1_1').简介).toBe('清凉');
  const update = (source: Row, ops: object[]) => parseMvuReply('<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', source);
  const change = (path: string, value: unknown) => ({ op: 'replace', path, value });
  const newBag = update(bag, [change('/物品/I_B1_1/简介', '草本'), change('/物品/I_B1_1/数量', 2)]);
  const newGear = update(gear, [change('/装备/I_B1_2/耐久', '6/8'), change('/技能/S_B1_1/描述', '两次连攻')]);
  expect(planInventory(bag, newBag, '用去一份薄荷。')).toBeTypeOf('function');
  expect(planGear(gear, newGear)).toBeTypeOf('function');
  expect(() => planInventory(bag, update(bag, [change('/物品/I_B1_1/外观', '鲜绿')]))).toThrow('锁定');
  expect(() => planGear(gear, update(gear, [change('/技能/S_B1_1/备注', '备用')]))).toThrow('锁定');
});
