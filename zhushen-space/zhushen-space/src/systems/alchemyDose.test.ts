import { afterEach, beforeEach, expect, it } from 'vitest';
import { useGame } from '../store/gameStore';
import type { InventoryItem } from '../store/itemStore';
import { lkItemField, lkPlayerAttr, lkPlayerField, useLocks } from '../store/lockStore';
import { DEFAULT_PLAYER_PROFILE, usePlayer } from '../store/playerStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { alchemyDraft, freshAlchemy, saveAlchemy } from './alchemy';
import { applyDose, doseBlock } from './alchemyDose';
import { currentPlayerStats, playerMaxEp, playerMaxHp, syncDerivedVitals, vitalsBaseline } from './playerVitals';
import { runStateTransaction } from './stateTransaction';

const restore = [useGame, usePlayer, useSubProfTree, useLocks].map(store => {
  const old = store.getState();
  return () => store.setState(old as never, true);
});
const profile = () => usePlayer.getState().profile;
const game = () => useGame.getState().player;
const set = usePlayer.getState().setProfile;
const attrs = (patch: Partial<typeof DEFAULT_PLAYER_PROFILE.attrs>) => set({ attrs: { ...profile().attrs, ...patch } });
let s = freshAlchemy();
function item(id: string, review = '合格'): InventoryItem {
  const batch = 'test-' + Object.keys(s.batches).length;
  s.batches[batch] = id;
  return { name: id, id: batch, quantity: 1, addedAt: 1, gradeDesc: '传说级', equipped: false, category: '消耗品', tags: [], effect: '',
    alchemy: { id, review, batch, uses: 1 } };
}
function use(i: InventoryItem) {
  const before = vitalsBaseline();
  const note = applyDose(i, s);
  delete s.batches[i.alchemy!.batch];
  saveAlchemy(s, note);
  syncDerivedVitals(before);
  s = alchemyDraft();
  return note;
}
beforeEach(() => {
  usePlayer.setState({ profile: structuredClone(DEFAULT_PLAYER_PROFILE) });
  useGame.setState({ player: { ...game(), hp: 39, mp: 28, maxHp: 100, maxMp: 75, maxSan: 100, san: 47, def: 6 } });
  useSubProfTree.setState({ progress: {} });
  s = freshAlchemy();
  s.original = true;
});
afterEach(() => restore.forEach(fn => fn()));

it('未选择、未认证、普通药剂和终局任务件都不能结算永久收益', () => {
  const bottle = item('活力药液');
  s.original = false;
  expect(doseBlock(bottle, s)).toBeTruthy();
  s.original = true;
  delete s.batches[bottle.alchemy!.batch];
  expect(() => applyDose(bottle, s)).toThrow();
  expect(doseBlock(item('活力原液'), s)).toBeTruthy();
  expect(doseBlock(item('极之体壳'), s)).toBeTruthy();
  expect(s.doses).toEqual({});
  expect(profile().attrs.con).toBe(5);
});

it('库存和收益目标的锁定均不会损失批次、服用次数或授予部分收益', () => {
  const bottle = item('圣痕药剂');
  const lock = useLocks.getState();
  for (const key of [lkItemField(bottle.id, 'quantity'), lkPlayerAttr('str'), lkPlayerField('maxHp')]) {
    lock.lock(key);
    expect(() => applyDose(bottle, s)).toThrow('锁定');
    lock.unlock(key);
  }
  expect(doseBlock(bottle, s)).toBe('');
  expect(profile().attrs.str).toBe(5);
  expect(s.doses).toEqual({});
});

it('活力药液在普通体质 20 前有效，不能借换名换批或换世界绕过', () => {
  const bottle = item('活力药液');
  attrs({ con: 20 });
  expect(doseBlock(bottle, s)).toContain('低于 20');
  attrs({ con: 19 });
  expect(doseBlock(bottle, s)).toBe('');
  expect(s.doses).toEqual({});
  use(bottle);
  expect(profile().attrs.con).toBe(21);
  attrs({ con: 5 });
  const other = { ...item('活力药液'), name: '活力原液' };
  s.returns++;
  expect(() => applyDose(other, s)).toThrow('重复');
});

it('圣痕一次，力量、敏捷、生命上限分别入账，反复派生不叠加且不自动回满', () => {
  const bottle = item('圣痕药剂');
  attrs({ con: 41 });
  expect(doseBlock(bottle, s)).toContain('800');
  attrs({ con: 40, agi: 20 });
  expect(doseBlock(bottle, s)).toContain('低于 20');
  attrs({ agi: 19 });
  use(bottle);
  expect(profile().attrs).toMatchObject({ str: 6, agi: 20, con: 40 });
  expect(playerMaxHp()).toBe(900);
  expect(game()).toMatchObject({ hp: 39, maxHp: 900 });
  expect(currentPlayerStats().vitalBreakdown('hp').total).toBe(900);
  expect(playerMaxHp()).toBe(900);
  expect(profile().statusEffects).toEqual([]);
});

it('黎明之焰不能突破本阶上限，觉醒后不再按普通属性服药', () => {
  const bottle = item('黎明之焰');
  attrs({ str: 49 });
  expect(doseBlock(bottle, s)).toContain('上限');
  set({ tier: '四阶' });
  expect(doseBlock(bottle, s)).toContain('已觉醒');
  set({ tier: '二阶' });
  use(bottle);
  expect(profile().attrs).toMatchObject({ str: 52, con: 8 });
});

it('生命特性按真实体质与种族验证，永久血蓝和真实直加分开计算', () => {
  const bottle = item('生命特性·01号');
  expect(doseBlock(bottle, s)).toContain('真实体力');
  set({ tier: '六阶' });
  expect(doseBlock(bottle, s)).toContain('种族');
  set({ race: '亡灵' });
  expect(doseBlock(bottle, s)).toContain('禁用');
  set({ race: '人类', realAttrs: { con: 175, int: 6 } });
  expect(doseBlock(bottle, s)).toContain('180');
  set({ realAttrs: { con: 174, int: 6 } });
  const hp = playerMaxHp(), ep = playerMaxEp();
  use(bottle);
  expect(profile().attrs.con).toBe(5);
  expect(profile().realAttrs).toEqual({ con: 176, int: 6 });
  expect(playerMaxHp()).toBe(hp + 2 * 20 * 5 + 1000);
  expect(playerMaxEp()).toBe(ep + 400);
  expect(game()).toMatchObject({ hp: 39, mp: 28 });
});

it('海洋原液核对真实属性窗口，只提升理智上限', () => {
  set({ tier: '七阶', realAttrs: { int: 195 } });
  expect(doseBlock(item('海洋原液'), s)).toContain('200');
  set({ realAttrs: { int: 194 } });
  use(item('海洋原液'));
  expect(game()).toMatchObject({ maxSan: 110, san: 47 });
});

it.each(['完美', '奇迹', '巅峰'])('上古秘药%s首瓶允许第二瓶普通品，再无第三瓶', review => {
  use(item('上古秘药', review));
  expect(playerMaxHp()).toBe(2600);
  expect(doseBlock(item('上古秘药', '完美'), s)).toContain('普通合格品');
  use(item('上古秘药'));
  expect(doseBlock(item('上古秘药'), s)).toContain('重复');
  expect(playerMaxHp()).toBe(5100);
  expect(game().def).toBe(18);
  expect(s.doses['上古秘药']).toBe(2);
});

it('上古秘药普通首瓶不创建额外资格，太阳秘药按单一百分比结算', () => {
  use(item('上古秘药'));
  expect(doseBlock(item('上古秘药', '完美'), s)).toContain('重复');
  use(item('太阳秘药', '巅峰'));
  expect(playerMaxHp()).toBe(Math.round(2600 * 1.11));
  expect(doseBlock(item('太阳秘药'), s)).toContain('重复');
});

it('外层事务拒绝扣货时永久收益、派生和回执同步撤销', () => {
  expect(() => runStateTransaction('炼金研习', () => {
    use(item('上古秘药', '完美'));
    throw Error('库存变化');
  })).toThrow();
  expect(playerMaxHp()).toBe(100);
  expect(game()).toMatchObject({ hp: 39, maxHp: 100, def: 6 });
  expect(alchemyDraft().doses).toEqual({});
});
