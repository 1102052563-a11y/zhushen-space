import { afterEach, beforeEach, expect, it } from 'vitest';
import { type InventoryItem, useItems } from '../../store/itemStore';
import { lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { captureTurnValues } from '../turnChanges';
import { mvuReceipt } from './receipt';

const blade: InventoryItem = {
  id: 'I_B1_01', name: '蚀刻短刀', category: '武器', gradeDesc: '白色', quantity: 1,
  equipped: true, equipSlot: 'weapon:main', effect: '', durability: '5/5', tags: [], addedAt: 10,
};

beforeEach(() => {
  useMisc.setState({ turnCount: 6 });
  useItems.setState({ items: [{ ...blade }] });
  useNpc.setState({ npcs: {} });
  useLocks.getState().clearLocks();
});
afterEach(() => {
  useItems.setState(useItems.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('以已入账金额和实际扣货为准，正常成交不再提示漏账', () => {
  const before = captureTurnValues();
  const after = { ...before, items: [], currency: { ...before.currency, 乐园币: before.currency.乐园币 + 150 } };
  const receipt = mvuReceipt(before, after, {}, '你卖出蚀刻短刀，收到150乐园币。', ['出售蚀刻短刀']);
  expect(receipt?.changes).toEqual(['出售蚀刻短刀', '乐园币 +150', '蚀刻短刀 -1']);
  expect(receipt?.checks).toEqual([]);
});

it('正文成交却没有更新时只给出提示，报价和意向不会改变库存', () => {
  const before = captureTurnValues();
  const receipt = mvuReceipt(before, before, {}, '你卖出蚀刻短刀，收到150乐园币。');
  expect(receipt?.checks.join('')).toContain('未发现对应的交易记录');
  expect(receipt?.changes).toEqual([]);
  expect(mvuReceipt(before, before, {}, '你打算出售蚀刻短刀，先问问价。')).toBeUndefined();
  expect(useItems.getState().items).toEqual([blade]);
});

it('区分待核对和档案缺项，不提示用户锁定的空字段', () => {
  useNpc.getState().upsertNpc('C1', { name: '叶青', onScene: true, personality: '沉静' });
  useLocks.getState().lock(lkNpcField('C1', 'appearance5'), '');
  const before = captureTurnValues();
  const report = mvuReceipt(before, before, { 在场NPC: { C1: {} } }, '叶青向你道别，离开了酒馆。');
  expect(report?.checks.join('')).toContain('叶青 可能已离开');
  expect(report?.gaps).toEqual(['叶青 · 当前动机']);
  expect(useNpc.getState().npcs.C1.onScene).toBe(true);
});

it('破损时手动穿戴不会挤掉替代武器，修复后可以换回', () => {
  const { updateItem, equipItem } = useItems.getState();
  const spare = { ...blade, id: 'I_B1_02', name: '备用短刀', equipped: false, equipSlot: undefined };
  useItems.setState({ items: [{ ...blade }, spare] });
  const equipped = () => useItems.getState().items.filter(it => it.equipped).map(it => it.id);
  const before = captureTurnValues();
  updateItem(blade.id, { durability: '0/5' });
  expect(equipped()).toEqual([]);
  const report = mvuReceipt(before, captureTurnValues(), {}, '蚀刻短刀的耐久降至零。');
  expect(report?.changes).toEqual(['蚀刻短刀 · 已破损 0/5', '蚀刻短刀 · 已卸下']);
  equipItem(spare.id, 'weapon:main');
  equipItem(blade.id, 'weapon:main');
  expect(equipped()).toEqual([spare.id]);
  updateItem(blade.id, { durability: '3/5' });
  equipItem(blade.id, 'weapon:main');
  expect(equipped()).toEqual([blade.id]);
});

it('六维以实际写入前后值为准，真实直加单列，档案变化仅列字段名', () => {
  const before = captureTurnValues();
  const secret = '不能出现在回执中的内容'.repeat(50);
  const after = { ...before, profile: {
    ...before.profile, attrs: { str: 7, agi: 4, con: 6, int: 3, cha: 9, luck: 7 }, realAttrs: { luck: 1 },
    identity: secret, preParadiseJob: secret, background: secret, imageTags: secret, appearance: secret,
  } };
  const report = mvuReceipt(before, after, {}, '基础力量 +30，获得一段记忆' + secret);
  const changes = report?.changes.join('') ?? '';
  for (const entry of ['力量 +2（5→7）', '敏捷 -1（5→4）', '体质 +1', '智力 -2', '魅力 +4', '幸运 +2', '真实属性直加 · 幸运 +1',
    '主角档案更新 5 项', '身份', '原职业', '背景', '生图提示词', '外观']) expect(changes).toContain(entry);
  expect(changes).not.toMatch(/不能出现|获得一段记忆|30|生物强度/);
  const unchanged = { ...after, profile: { ...after.profile, attrs: { ...after.profile.attrs }, avatar: secret, bioStrength: 'T4' } };
  expect(mvuReceipt(after, unchanged, {}, '你的力量临时增加。')).toBeUndefined();
});

it('开局回执按真实结算结果和可写范围查缺，锁定、已补、系统计算、条件项均不列缺项', () => {
  const before = captureTurnValues();
  useLocks.getState().lock(lkPlayerField('gender'));
  const data = {
    主角档案: { 身份: '', 种族: '', 外貌基底: '', 性格详情: '', 生图提示词: '', 性别: '', 生物强度: '',
      头衔: '', 竞技场排名: '', 原职业: '', 背景: '【开局设定】来历', _锁定: ['种族'], _主角锁定: ['外观'] },
    主角: { 外观: '', 状态: '一切正常' }, 杂项: { _累计回合: 0 },
  };
  const after = { ...before, profile: { ...before.profile, identity: '契约者', background: data.主角档案.背景 } };
  const missing = mvuReceipt(before, after, data, '')?.gaps.join('') ?? '';
  for (const key of ['原职业', '外貌基底', '性格详情', '生图提示词', '背景（仅创角摘要）']) expect(missing).toContain(key);
  expect(missing).not.toMatch(/身份|种族|性别|外观|状态|生物强度|头衔|排名|来历|契约者/);
  const complete = { ...after, profile: { ...after.profile, background: after.profile.background + '【补充背景】其他经历' } };
  expect(mvuReceipt(before, complete, data, '')?.gaps.join('')).not.toContain('背景');
});

it('后续只提示正文涉及的主角缺项，其他人的职业和补丁文本不触发提醒', () => {
  const before = captureTurnValues();
  const data = { 主角档案: { 身份: '', 职业: '', 原职业: '', 背景: '' } };
  expect(mvuReceipt(before, before, data, '店主介绍了自己的职业。你抬起手。<UpdateVariable>你的身份</UpdateVariable>')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '你在入园前曾从事医疗工作。')?.gaps).toEqual(['主角 · 原职业']);
  expect(mvuReceipt(before, before, data, '你入园前的职业是医师。')?.gaps).toEqual(['主角 · 原职业']);
  expect(mvuReceipt(before, before, data, '你的原职业是医师。你已完成转职。')?.gaps).toEqual(['主角 · 职业、原职业']);
  expect(mvuReceipt(before, before, data, '你已完成转职。')?.gaps).toEqual(['主角 · 职业']);
});
