import { expect, it } from 'vitest';
import { object, type Row } from './contextRows';
import { storyItemIndex } from './storyItemIndex';

const item = (名称: string, extra: Row = {}) => ({
  名称, 类型: '凡物', 品级: '白色', 数量: 1, 效果: '只在需要时保留的详细说明', ...extra,
});

it('缩写普通物品，保留原键、顺序、零数量和有效状态，不影响其他投影或原记录', () => {
  const first = Object.freeze(item('备用麻布', {
    _编号: 'I1', 数量: 0, 已锁定: false, 已装备: false, _已收纳: true, _破损: true,
    耐久: '0/80', _强化等级: 0, 槽位: '', _有图片: false, _锁定: [], 锁定字段: '',
  }));
  const second = item('粗麻补给袋', { _编号: '旧编号', 状态: '已拆封', _强化等级: 1 });
  const data = Object.freeze({
    背包: Object.freeze({ I1: first, I10: second }),
    装备: { E1: item('护腕') }, 主角: {}, 在场NPC: { C1: { 背包: { P1: item('旧衣') } } },
  });
  const view = storyItemIndex(data, '坐下喝茶', '');
  expect(view.背包).toEqual({
    I1: { 名称: '备用麻布', 类型: '凡物', 品级: '白色', 数量: 0, _已收纳: true, _破损: true, 耐久: '0/80' },
    I10: { 名称: '粗麻补给袋', 类型: '凡物', 品级: '白色', 数量: 1, _编号: '旧编号', 状态: '已拆封', _强化等级: 1 },
  });
  expect(Object.keys(object(view.背包))).toEqual(['I1', 'I10']);
  expect(view.装备).toBe(data.装备);
  expect(view.主角).toBe(data.主角);
  expect(view.在场NPC).toBe(data.在场NPC);
  expect(first.效果).toBeTruthy();
  expect(storyItemIndex(view, '坐下喝茶', '')).toBe(view);
});

it('关键物件、装备、战术携带和锁定字段不受精简影响', () => {
  const kept = [
    { 类型: '重要物品' }, { 类型: '剧情物品' }, { 类型: '武器' }, { 类型: '防具' },
    { 类型: '装备' }, { 任务物品: true }, { 已装备: true }, { _战术: true }, { 已锁定: true }, { 锁定字段: '效果' },
    { _锁定字段: ['备注'] }, { _锁定: ['类型'] }, { _真名已锁定: true },
    { 标签: ['支线任务'] }, { 备注: '一条关键线索' }, { 效果: '联络信物' },
    { 简介: '与旧友的约定' }, { 获得途径: '剧情伏笔' }, { 细分类型: '凭证' },
  ].map((fields, i) => item('旧物' + i, fields));
  const data = { 背包: Object.fromEntries(kept.map((r, i) => ['I' + i, r])) };
  expect(storyItemIndex(data, '我想起当初', '')).toBe(data);
});

it('当前与近期点名、任务、面板收据和同名条目均完整保留，不跨编号及泛称命中', () => {
  const bag = {
    I1: item('普通干粮'), I10: item('旧羊皮卷'), I2: item('旧渡口黄铜指北针'),
    I3: item('满装清水皮囊'), I4: item('防水速写本'), I5: item('风干苔肉'),
    I6: item('粗盐一包'), I7: item('硬苔饼一块'), I8: item('防水速写本'), I9: item('蓝色材料'),
  };
  const data = { 背包: bag, 任务: { Q1: { 目标: '需要粗盐，另外找速写本' } }, _面板已结算: 'I10 入库，风干苔肉 +1' };
  const view = object(storyItemIndex(data, '指北针和皮囊在哪里？', '普通的袋子里有一块石头。').背包);
  for (const id of ['I10', 'I2', 'I3', 'I4', 'I5', 'I6', 'I8'] as const) expect(view[id]).toBe(bag[id]);
  for (const id of ['I1', 'I7', 'I9']) expect(view[id]).not.toHaveProperty('效果');
  expect(storyItemIndex({ 背包: bag }, '', '之前把硬苔饼递给我').背包).toMatchObject({ I7: bag.I7 });
});

it('不补回预算投影已省略的字段，空表、已是索引的记录及旧档异常行保持原样', () => {
  for (const data of [{}, { 背包: [] }, { 背包: {} }, { 背包: {
    A: { 名称: '黄铜指北针', 数量: 2 }, B: { 名称: '普通干粮' }, C: null, D: '旧行', E: { 备注: '无名' },
  } }]) expect(storyItemIndex(data, '黄铜指北针', '')).toBe(data);
});
