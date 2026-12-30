import { afterEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { usePlayer } from '../../store/playerStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { confirmConsumption } from './itemLifecycle';
import { prepareMvuSettlement } from './narrative';

const mask: InventoryItem = {
  id: 'I_B1_06', name: '无纺布口罩', category: '凡物', quantity: 50, effect: '遮住口鼻',
  gradeDesc: '白色', tags: [], equipped: false, addedAt: 1,
};
const cloth = { ...mask, id: 'I_B1_11', name: '棉布口罩', effect: '可清洗重复使用' };
const use = (story: string, qty = 1, source = mask, items = [source], input = '') =>
  confirmConsumption(source, items, story, input, qty, '林源');

afterEach(() => {
  useItems.setState(useItems.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  itemCoreReset();
});

it.each([
  ['replace', 49, '林源从盒里抽出一枚一次性无纺布口罩戴上，压低帽檐。'],
  ['delta', -1, '你从盒中取出一枚口罩，戴在脸上。'],
  ['delta', -1, '你从整盒五十枚无纺布口罩里抽出一枚戴好，盒中还剩四十九枚。'],
  ['replace', 49, '林源从这盒50枚装的无纺布口罩中取出1枚，戴在脸上。'],
] as const)('取用并戴上一次性口罩，%s 数量与同编号备注一起生效一次', (op, value, story) => {
  usePlayer.getState().setProfile({ name: '林源' });
  useItems.setState({ items: [{ ...mask }] });
  seedItemsIfEmpty(useItems.getState().items);
  const notes = '已拆封，取用一枚遮住口鼻，余四十九枚';
  const update = JSON.stringify([{ op, path: '/物品/I_B1_06/数量', value },
    { op: 'replace', path: '/物品/I_B1_06/备注', value: notes }]);
  const result = prepareMvuSettlement(story, { update }, '穿上工装，戴上口罩', [], { strict: true, relaxed: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect(useItems.getState().items[0].quantity).toBe(50);
  result.apply!();
  expect(useItems.getState().items).toMatchObject([{ id: mask.id, quantity: 49, notes }]);
});

it('佩戴须能对应本轮玩家取用的具体口罩，仅可扣一枚', () => {
  for (const story of ['林源戴上无纺布口罩。', '你把一次性无纺布口罩戴好。', '你抽出一个无纺布口罩，遮住口鼻。',
    '戴上口罩。', '你使用了一枚无纺布口罩。', '你拆开包装取用一只口罩。', '你从盒里抽出一枚无纺布口罩，仔细戴好后压紧鼻梁。',
    '你戴上 I_B1_06。', '你从口罩盒里抽出一枚戴上。', '你戴上鸭舌帽和口罩。',
    '你从整盒五十枚无纺布口罩里抽出一枚戴好，盒中还剩四十九枚。']) {
    expect(() => use(story), story).not.toThrow();
    expect(() => use(story, 2)).toThrow('扣除');
  }
  expect(use('你戴上口罩。', 1, mask, [mask, cloth], '使用 I_B1_06')).toBe(false);
  expect(use('你戴上无纺布口罩。', 1, mask, [mask, cloth])).toBe(false);
  expect(() => use('你戴上口罩。', 1, mask, [mask, cloth])).toThrow('扣除');
  expect(() => use('你戴上棉布口罩。', 1, mask, [mask, cloth], '拿无纺布口罩')).toThrow('扣除');
  expect(() => use('你戴上口罩。', 1, mask, [mask, { ...mask, id: 'I_B1_25' }])).toThrow('扣除');
  expect(() => use('你戴上无纺布口罩。', 1, mask, [mask, { ...mask, id: 'I_B1_25' }])).toThrow('扣除');
});

it('穿戴不能仅凭输入、备注、旧状态、第三人的动作或可复用物品扣库存', () => {
  for (const story of ['', '你戴着无纺布口罩。', '你重新戴上刚摘下的无纺布口罩。', '你准备戴上无纺布口罩。',
    '你没戴上无纺布口罩。', '你尚未取用无纺布口罩。', '你不取用无纺布口罩。', '你昨天戴上无纺布口罩。',
    '你拿出无纺布口罩又放回。', '你戴上帽子，查看无纺布口罩。', '你戴上了两枚无纺布口罩。',
    '你从整盒五十枚无纺布口罩里抽出两枚戴好。', '你从整盒五十枚无纺布口罩里抽出一枚又放回。',
    '你从整盒五十枚无纺布口罩里抽出一枚，戴好帽子。', '队友从整盒五十枚无纺布口罩里抽出一枚戴好。',
    '你把整盒五十枚无纺布口罩转装进背包。', '你准备从整盒五十枚无纺布口罩里抽出一枚戴好。',
    '你取出一枚口罩，戴上帽子。', '你把口罩放进口袋，戴好手套。', '队友转身，戴上口罩。',
    '你戴上口罩了吗？', '你取用口罩？', '你戴上口罩前停了下来。', '你看见佐藤戴上口罩。', '你重新戴上口罩。',
    '队友取用无纺布口罩戴上。', '佐藤裕太戴上无纺布口罩。', '你给巡警戴上无纺布口罩。',
    '你看着队友戴上无纺布口罩。', '她掏出口罩，戴上。', '“戴上口罩。”', '你戴上棉布口罩。']) {
    expect(() => use(story, 1, mask, [mask], '取用无纺布口罩戴上'), story).toThrow('扣除');
  }
  expect(() => use('你取用棉布口罩戴上。', 1, cloth)).toThrow('扣除');
  expect(() => use('你使用了棉布口罩。', 1, cloth)).toThrow('扣除');
  expect(() => use('你戴上无纺布口罩。', 1, { ...mask, effect: '可反复使用' })).toThrow('扣除');
  expect(use('你扔掉一枚棉布口罩。', 1, cloth)).toBe(false);
  expect(use('你消耗了两枚无纺布口罩。', 2)).toBe(false);
});
