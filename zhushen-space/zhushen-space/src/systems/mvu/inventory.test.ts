import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks, lkItemField } from '../../store/lockStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { buildInventory, planInventory } from './inventory';
import { parseMvuReply } from './protocol';

type Row = Record<string, unknown>;
type View = { 背包: Record<string, Row>; 新增物品: Row[] };
const snapshot = (input = '') => buildInventory(input).data as View;
const items = () => useItems.getState().items;
const pill: InventoryItem = {
  id: 'I_B1_001', name: '止血药', category: '消耗品', quantity: 3, gradeDesc: '绿色',
  effect: '原药效'.repeat(160), equipped: false, tags: ['止血'], notes: '备用', acquisition: '初始',
  image: 'data:image/png;base64,never-send', numeric: { grade: 2, statLines: [{ display: '可恢复10点' }] }, addedAt: 5,
};
const gem = { 名称: '湖心宝石', 类型: '宝石', 品级: '蓝色', 数量: 1, 效果: '力量+2',
  标签: ['水', '亮'], 宝石部位: '武器', 宝石属性: '力量', 细分类型: '切割宝石', 获得途径: '钓鱼', 外观: '透明',
  产地: '湖底', 备注: '宝贵', 简介: '湖心的水滴', 评分: '35', 词缀: '清新', 主动效果: '照亮', 持续时长: '1小时',
  条件加成: true };
const reply = (ops: unknown[]) => '<UpdateVariable><Analysis>Changed items.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

beforeEach(() => {
  useItems.setState({ items: [{ ...pill }], recentlyDeleted: [] });
  seedItemsIfEmpty(items());
});
afterEach(() => {
  useItems.setState(useItems.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  itemCoreReset();
});

describe('MVU 完整背包', () => {
  it('正文用药剂泛称时，库存唯一或输入明确指定才按编号扣一份', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 2;
    expect(() => planInventory(before, next, '一口喝下药剂。')).not.toThrow();
    const other = { ...pill, id: 'I_B1_002', name: '解毒药' };
    useItems.setState({ items: [...items(), other] });
    const two = snapshot(), chosen = structuredClone(two);
    chosen.背包[pill.id].数量 = 2;
    expect(() => planInventory(two, chosen, '喝下药剂。')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '喝下药剂。', undefined, '喝下解毒药')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '没有喝下药剂。', undefined, '喝下止血药')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '只是看着药剂。', undefined, '喝下止血药')).toThrow('扣除');
    const both = structuredClone(chosen);
    both.背包[other.id].数量 = 2;
    expect(() => planInventory(two, both, '喝下药剂。', undefined, '喝下止血药')).toThrow('扣除');
    planInventory(two, chosen, '喝下了一瓶药剂。', undefined, '喝下止血药')();
    expect(items().map(it => it.quantity)).toEqual([2, 3]);
  });

  it('按本轮实际数量服药并扣除材料，用尽只进入一次回收站', () => {
    const ore = { ...pill, id: 'I_B1_002', name: '寒铁矿', category: '材料' as const, quantity: 2 };
    useItems.setState({ items: [...items(), ore] });
    itemCoreReset();
    seedItemsIfEmpty(items());
    const before = snapshot();
    const next = parseMvuReply(reply([
      { op: 'delta', path: '/背包/I_B1_001/数量', value: -1 },
      { op: 'replace', path: '/背包/I_B1_002/数量', value: 0 },
    ]), before);
    const apply = planInventory(before, next, '你服下一瓶止血药，锻造消耗了两块寒铁矿。');
    runStateTransaction('服药与锻造', apply);
    expect(items()).toEqual([{ ...pill, quantity: 2 }]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: ore.id, deleteKind: 'used', quantity: 2 }]);
    expect(reconcileItems(items())).toEqual([]);
    expect(() => apply()).toThrow();
  });

  it('未消费、非本件、数量矛盾不能扣掉一整组，保留所有原记录', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 0;
    for (const text of ['你没有喝下止血药。', '你准备服下止血药。', '止血药还在，消耗了一块矿石。',
      '你服用一瓶止血药。', '你消耗止血药×2。', '敌人喝下止血药。', '只展示了止血药。']) {
      expect(() => planInventory(before, next, text)).toThrow('扣除');
    }
    expect(items()).toEqual([pill]);
  });

  it('成交按核准编号部分交付或全部转出，账本不重复记账，不能借交易改写词条', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 1;
    const sold = new Set([pill.id]);
    planInventory(before, next, '成交。', sold)();
    expect(items()[0].quantity).toBe(1);
    expect(reconcileItems(items())).toEqual([]);
    const rest = structuredClone(next);
    rest.背包[pill.id].数量 = 0;
    rest.背包[pill.id].效果 = '新效果';
    expect(() => planInventory(next, rest, '成交。', sold)).toThrow('成交');
    rest.背包[pill.id].效果 = pill.effect;
    const apply = planInventory(next, rest, '成交。', sold);
    useLocks.getState().lock(lkItemField(pill.id, 'effect'));
    expect(() => apply()).toThrow('锁定');
    useLocks.getState().clearLocks();
    apply();
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toEqual([]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('原始词条完整读出，原数值对象只读，上传的图像不发送', () => {
    expect(load('变量更新规则:\n' + buildInventory().rules)).toHaveProperty('变量更新规则.新增物品');
    const before = snapshot();
    expect(before.背包[pill.id]).toMatchObject({ 名称: pill.name, 数量: 3, 效果: pill.effect, 备注: '备用',
      获得途径: '初始', 标签: ['止血'], 品级: '绿色', _有图片: true, _数值: pill.numeric });
    expect(JSON.stringify(before)).not.toContain('never-send');
    const copy = structuredClone(before);
    (copy.背包[pill.id]._数值 as Row).grade = 1;
    expect(() => planInventory(before, copy)).toThrow();
    expect(items()[0]).toEqual(pill);
  });

  it('同批扣药、修改已有条目的多个词条并新增完整宝石', () => {
    const before = snapshot();
    const next = parseMvuReply(reply([
      { op: 'delta', path: '/背包/I_B1_001/数量', value: -1 },
      { op: 'replace', path: '/背包/I_B1_001/效果', value: '恢复生命' },
      { op: 'insert', path: '/背包/I_B1_001/标签/-', value: '恢复' },
      { op: 'replace', path: '/背包/I_B1_001/主动效果', value: '包扎' },
      { op: 'replace', path: '/背包/I_B1_001/持续时长', value: '2回合' },
      { op: 'insert', path: '/新增物品/-', value: gem },
    ]), before);
    const apply = planInventory(before, next);
    expect(items()).toEqual([pill]);
    runStateTransaction('背包', apply);
    expect(items()[0]).toEqual({ ...pill, quantity: 2, effect: '恢复生命', tags: ['止血', '恢复'],
      activeEffect: '包扎', activeDuration: '2回合' });
    expect(Object.values(snapshot().背包)[1]).toMatchObject(gem);
    expect(reconcileItems(items())).toEqual([]);
    expect(() => apply()).toThrow();
  });

  it('增加数量到耗尽，支持回收与事务回退，物品核心保持一致', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 6;
    runStateTransaction('增量', planInventory(before, next));
    expect(reconcileItems(items())).toEqual([]);
    const last = structuredClone(next);
    last.背包[pill.id].数量 = 0;
    const apply = planInventory(next, last);
    expect(() => runStateTransaction('回退', () => { apply(); throw Error('中途失败'); })).toThrow();
    expect(snapshot()).toEqual(next);
    expect(reconcileItems(items())).toEqual([]);
    runStateTransaction('用尽', apply);
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 6, notes: pill.notes }]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('大存档不切掉未点名的物品或中文旧编号', () => {
    useItems.setState({ items: Array.from({ length: 116 }, (_, i) => ({ ...pill, id: '物品' + i, name: '药' + i })) });
    const before = snapshot('药114');
    expect(Object.keys(before.背包)).toHaveLength(116);
    const after = structuredClone(before);
    after.背包.物品115.产地 = '北方';
    planInventory(before, after)();
    expect(items()[115].origin).toBe('北方');
  });

  it('根据重铸证据更新名称与分类，同步账本', () => {
    const before = snapshot(), next = structuredClone(before);
    Object.assign(next.背包[pill.id], { 名称: '红晶', 类型: '材料' });
    expect(() => planInventory(before, next)).toThrow();
    planInventory(before, next, '将止血药转化为红晶。')();
    expect(items()[0]).toMatchObject({ name: '红晶', category: '材料', quantity: 3 });
    expect(reconcileItems(items())).toEqual([]);
  });

  it('结算前中途加锁阻止写回', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].效果 = '新效果';
    const apply = planInventory(before, next);
    useLocks.getState().lock(lkItemField(pill.id, 'effect'));
    expect(() => apply()).toThrow('锁定');
  });

  it('新增与修改原生数值词条，只合并白名单字段，不覆盖扩展数据', () => {
    useItems.getState().updateItem(pill.id, { numeric: { grade: 2, rarityTier: 'green', statLines: ['止血+1'], extra: { mode: 7 } } });
    const before = snapshot();
    expect(before.背包[pill.id].数值).toEqual({ grade: 2, rarityTier: 'green', statLines: ['止血+1'] });
    const next = parseMvuReply(reply([
      { op: 'insert', path: '/背包/I_B1_001/数值/statLines/-', value: '镇痛5分钟' },
      { op: 'insert', path: '/新增物品/-', value: { ...gem, 数值: { grade: 3, statLines: ['力量+2'] } } },
    ]), before);
    planInventory(before, next)();
    expect(items()[0].numeric).toEqual({ grade: 2, rarityTier: 'green', statLines: ['止血+1', '镇痛5分钟'], extra: { mode: 7 } });
    expect(items()[1].numeric).toEqual({ grade: 3, statLines: ['力量+2'] });
    for (const invalid of [{ grade: 9 }, { statLines: [{}] }, { extra: 7 }, { combat: {} }]) {
      const prev = snapshot(), after = structuredClone(prev);
      Object.assign(after.背包[pill.id].数值 as Row, invalid);
      expect(() => planInventory(prev, after)).toThrow();
    }
  });

  it.each([{ 数量: -1 }, { 数量: 1.5 }, { 已锁定: true }, { 品级: '白色' }, { _强化等级: 8 },
    { _嵌入宝石: ['假'] }, { 宝石属性: '力量' }, { 标签: [7] }, { 攻防: '伪造' }, { 条件加成: 1 },
    { 备注: '<upstore>' }])('无效变更拒绝整批 %#', row => {
    const before = snapshot(), after = structuredClone(before);
    after.新增物品.push(gem);
    Object.assign(after.背包[pill.id], row);
    expect(() => planInventory(before, after)).toThrow();
    expect(items()).toEqual([pill]);
  });
});
