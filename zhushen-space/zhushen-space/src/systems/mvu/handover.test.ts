import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useNpc } from '../../store/npcStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { confirmedHandover } from './handover';
import { prepareMvuSettlement } from './narrative';

const badge: InventoryItem = { id: 'I_B1_09', name: '铜风火印木腰牌（叁车·副杂拾号）', category: '重要物品',
  quantity: 1, effect: '试差凭证', gradeDesc: '白色', tags: [], equipped: false, addedAt: 1 };
const mat = { ...badge, id: 'I_B1_10', name: '半领旧苇席', category: '凡物' as const, effect: '睡席' };
const scene = '你站在车辕前，把那枚铜风火印木腰牌解了下来。你将牌子递到钱百川跟前，直接说明自己这趟不干了，哪怕没有工钱，牌子也还给他。' +
  '钱百川准备拨算盘珠子的手指顿住了。他看着递到眼前的硬木腰牌，随后伸出右手接过了那枚腰牌。';
const checkout = '那个管通铺的伙计正站在门槛内侧，手里提着熄了芯的风灯，伸手接过你递来的旧苇席。他顺手把席子塞回门框内侧的木架格里。';
const remove = (it: InventoryItem) => ({ op: 'remove', path: '/物品/' + it.id });
const settle = (story: string, ops: object[], relaxed = true) => prepareMvuSettlement(story, { update: JSON.stringify(ops) },
  '我打算把腰牌还给钱百川，把旧苇席归还伙计。', [], { strict: true, relaxed });
const view = { 背包: { [badge.id]: { 名称: badge.name, 数量: 1 } }, 在场NPC: { C8: { 姓名: '钱百川' } } };
beforeEach(() => {
  useItems.setState({ items: [{ ...badge }, { ...mat }], recentlyDeleted: [] });
  seedItemsIfEmpty(useItems.getState().items);
  useNpc.getState().upsertNpc('C8', { name: '钱百川', onScene: true, mvuUid: 'char_008' });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useItems.setState(useItems.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  itemCoreReset();
});

it.each([true, false])('拆下长名腰牌、递到跟前且对方接过，给原 NPC 一件，回收站不能再领取 · 宽松 %s', relaxed => {
  const result = settle(scene, [remove(badge)], relaxed);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect(result.repairs?.join()).toContain('钱百川');
  expect(useItems.getState().items).toHaveLength(2);
  result.apply!();
  expect(useItems.getState().items.map(i => i.id)).toEqual([mat.id]);
  expect(useItems.getState().recentlyDeleted).toEqual([]);
  expect(useNpc.getState().npcs.C8.items).toMatchObject([{ name: badge.name, quantity: 1 }]);
});

it('未建档的伙计实际接过玩家递来的借物，归还按正式转出处理', () => {
  const result = settle(checkout, [remove(mat)]);
  expect(result.plan.pending).toBeUndefined();
  expect(result.repairs?.join()).toContain('伙计');
  result.apply!();
  expect(useItems.getState().items.map(i => i.id)).toEqual([badge.id]);
  expect(useItems.getState().recentlyDeleted).toEqual([]);
  expect(Object.keys(useNpc.getState().npcs)).toEqual(['C8']);
});

it('交接仍须通过背包锁检查，已有交易事件只结算一次', () => {
  useLocks.getState().lock(lkNpcField('C8', 'items'));
  expect(settle(scene, [remove(badge)]).plan.pending).toContain('锁定');
  useLocks.getState().clearLocks();
  const transfer = { op: 'insert', path: '/交易事件/-', value: { 类型: '转移', 对方: 'C8', 交出: [{ 编号: badge.id, 数量: 1 }] } };
  const result = settle(scene, [remove(badge), transfer]);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(useNpc.getState().npcs.C8.items).toMatchObject([{ name: badge.name, quantity: 1 }]);
});

it('转赠、转交、姓名和身份称谓，均需唯一匹配', () => {
  const detect = (s: string) => confirmedHandover(view, badge.id, s);
  expect(detect('你把铜风火印木腰牌赠送给钱百川。')).toEqual({ partner: '钱百川', type: '赠送' });
  expect(detect('你将铜风火印木腰牌转交给伙计。')).toEqual({ partner: '伙计', type: '转移' });
  expect(detect('你把腰牌归还给钱百川。钱百川接过了腰牌。')).toEqual({ partner: '钱百川', type: '转移' });
  for (const s of ['你将铜风火印木腰牌递到钱百川跟前。', scene.replace('接过了', '拒绝接过'),
    '你打算把铜风火印木腰牌还给钱百川。', '你把铜风火印木腰牌还给钱百川了吗？', '你将铜风火印木腰牌转交给伙计，伙计拒收。',
    '你没有把铜风火印木腰牌给钱百川。', '你看见老张把铜风火印木腰牌归还给钱百川。', '钱百川将铜风火印木腰牌归还给你。',
    '“你将铜风火印木腰牌转交给伙计。”', '任务未完成。', '昨日你将铜风火印木腰牌转交给伙计。'])
    expect(detect(s), s).toBeUndefined();
  expect(confirmedHandover({ ...view, 背包: { ...view.背包, I_B1_08: { 名称: '铜风火印木腰牌（另一车）' } } },
    badge.id, scene)).toBeUndefined();
});

it('全称的否定、提议、第三方交接与拒收不能绕过判断当作用尽', () => {
  for (const text of ['你只是想把半领旧苇席送给伙计。', '伙计把半领旧苇席交给你。',
    '你把半领旧苇席送给伙计，伙计却拒收了。', '你把半领旧苇席归还给伙计了吗？',
    '你将半领旧苇席递给张婆子，伙计接过了半领旧苇席。', '你将半领旧苇席交还给伙计，你又拿回了它。']) {
    expect(settle(text, [remove(mat)]).plan.pending, text).toBeTruthy();
    expect(useItems.getState().items).toHaveLength(2);
  }
});

it.each([true, false])('物归原主、动作未完成和接收方不明时拒绝推断扣减 · 宽松 %s', relaxed => {
  for (const story of [
    '你把铜风火印木腰牌交给钱百川，他看完当即还给你。',
    '你把铜风火印木腰牌交给钱百川。看过以后，钱百川把腰牌还给了你，你把它重新系回腰间。',
    '你把铜风火印木腰牌交给钱百川。钱百川翻看了一阵。天已黑了。伙计点上灯。钱百川将腰牌还给你。',
    '你把铜风火印木腰牌交给钱百川之前，又犹豫了。最后你把腰牌收进怀中。',
    '你把铜风火印木腰牌交给钱百川的随从。',
    '你把铜风火印木腰牌交给钱百川和他的伙计。',
    '钱百川的随从接过你递来的铜风火印木腰牌。',
    '你把铜风火印木腰牌递到钱百川面前，钱百川的随从接过了腰牌。',
  ]) {
    expect(confirmedHandover(view, badge.id, story), story).toBeUndefined();
    const result = settle(story, [remove(badge)], relaxed);
    expect(result.plan.pending, story).toBeTruthy();
    expect(result.repairs?.join() ?? '', story).not.toContain('已按正文核对交接');
    expect(useItems.getState().items[0], story).toMatchObject({ id: badge.id, quantity: 1 });
    expect(useNpc.getState().npcs.C8.items ?? [], story).toHaveLength(0);
  }
});

it('刚制作的成品叠入库存后，须同一编号恰好入库一件且数量仍一致，不能顺带扣旧库存', () => {
  const name = '试制药水', id = 'I_B1_1', item = { id, name, delta: 1, left: 3 };
  const before = { 背包: { [id]: { 名称: name, 数量: 3 } } };
  const story = '你把刚在工坊制作的试制药水交给队友。你领取了试制药水图纸。';
  const entry = { id: 'p1', source: '合成入库', items: [item], coins: [] };
  const detect = (events: typeof entry[], qty = 1) => confirmedHandover(before, id, story, qty, events);
  expect(detect([entry])).toEqual({ partner: '队友', type: '转移' });
  expect(detect([entry], 2)).toBeUndefined();
  expect(detect([])).toBeUndefined();
  expect(detect([entry, entry])).toBeUndefined();
  expect(detect([{ ...entry, source: '开箱入库' }])).toBeUndefined();
  for (const change of [{ id: 'I_B1_2' }, { name: name + '图纸' }, { delta: 2 }, { left: 4 }])
    expect(detect([{ ...entry, items: [{ ...item, ...change }] }])).toBeUndefined();
});

it('有多件时交出的数量必须和实际扣减逐件相符', () => {
  const medicine = { ...mat, category: '消耗品' as const, name: '止血药', quantity: 5 };
  useItems.setState({ items: [medicine] });
  itemCoreReset();
  seedItemsIfEmpty(useItems.getState().items);
  const story = '你把两瓶止血药赠送给钱百川。';
  expect(settle(story, [remove(medicine)]).plan.pending).toBeTruthy();
  const result = settle(story, [{ op: 'delta', path: '/物品/' + mat.id + '/数量', value: -2 }]);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(useItems.getState().items).toMatchObject([{ name: '止血药', quantity: 3 }]);
  expect(useNpc.getState().npcs.C8.items).toMatchObject([{ name: '止血药', quantity: 2 }]);
});
