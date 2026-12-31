import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCanonRoute } from '../../store/canonRouteStore';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { upsertSuxiaoNpc } from '../canonRoute';
import { runStateTransaction } from '../stateTransaction';
import { availableMvuNpc, buildCast, planCast } from './cast';
import { prepareMvuSettlement } from './narrative';
import { parseMvuReply } from './protocol';

const put = useNpc.getState().upsertNpc;
const live = () => useNpc.getState().npcs;
const actor = () => live().C33;
const duplicate = { 姓名: '白夜', 身份: '猎杀者', 类别: '契约者', 在场: false, 背景: '不应覆盖',
  基础属性: { 力量: 42 }, 物品: [{ 名称: '重复刀刃', 类型: '武器', 品级: '白色', 效果: '锋利' }] };
const patch = (value: unknown, path = '/NPC/白夜') =>
  '<UpdateVariable><Analysis>核对场景</Analysis><JSONPatch>' +
  JSON.stringify([{ op: 'insert', path, value }]) + '</JSONPatch></UpdateVariable>';
const story = '远处传来白夜的消息。';
function plan(value: unknown = duplicate, path?: string) {
  const base = buildCast('').data;
  return planCast(base, parseMvuReply(patch(value, path), base), story);
}

beforeEach(() => {
  useLocks.getState().clearLocks();
  useMisc.setState({ worldName: '哥亚王国', turnCount: 73 });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  put('C33', { name: '白夜', onScene: false, lastSeenTurn: 64 });
  useCanonRoute.setState({ enabled: true, suxiao: { state: 'on-track', npcId: 'C33' } });
  upsertSuxiaoNpc(0);
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCanonRoute.setState(useCanonRoute.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('原著已离场人物重复登记离场只作提示，不重发物品、不改动进度或见面回合', () => {
  expect(availableMvuNpc(actor())).toBe(false);
  const before = live(), sheets = useCharacters.getState().characters, route = useCanonRoute.getState().suxiao;
  const result = prepareMvuSettlement(story, { update: patch(duplicate) }, '进入王都', [],
    { strict: true, relaxed: true, separate: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues ?? []).toEqual([]);
  expect(result.repairs).toContainEqual(expect.stringContaining('原著档案已离场'));
  runStateTransaction('原著重复离场', result.apply!);
  expect(live()).toBe(before);
  expect(useCharacters.getState().characters).toBe(sheets);
  expect(useCanonRoute.getState().suxiao).toBe(route);
  expect(actor()).toMatchObject({ onScene: false, lastSeenTurn: 64, isCanonLocked: true });
});

it('同盟跨站沿用原编号和共同经历，仍由原著路线更新成长', () => {
  useCanonRoute.getState().setSuxiao({ state: 'allied' });
  put('C33', { background: '并肩守城', personality: '旧日习惯' });
  plan()();
  expect(upsertSuxiaoNpc(1)).toBe('C33');
  expect(Object.keys(live())).toEqual(['C33']);
  expect(actor()).toMatchObject({ background: '并肩守城', personality: '旧日习惯', profession: '灭法之影',
    isCanonLocked: true, onScene: false });
});

it.each(['死亡', '文字死亡', '冻结', '归档', '锁场景', '土著跨界', '同名歧义', '同名归档', '已在场'])(
  '原著重复离场不绕过 %s 校验', kind => {
    if (kind === '死亡') put('C33', { isDead: true });
    if (kind === '文字死亡') put('C33', { status: '已死亡' });
    if (kind === '冻结') put('C33', { frozenAt: 73 });
    if (kind === '归档') put('C33', { archived: true });
    if (kind === '锁场景') useLocks.getState().lock(lkNpcField('C33', 'onScene'));
    if (kind === '土著跨界') put('C33', { npcTag: '土著', worldName: '别处' });
    if (kind === '同名歧义') {
      put('C34', { name: '林川', extra: { 别名: '白夜' }, onScene: false });
      expect(live().C34.extra).toMatchObject({ 别名: '白夜' });
    }
    if (kind === '同名归档') {
      put('C34', { name: '白夜', archived: true, onScene: false });
      expect(live().C34.archived).toBe(true);
    }
    if (kind === '已在场') put('C33', { onScene: true });
    const before = live();
    expect(() => plan()).toThrow();
    expect(live()).toBe(before);
  });

it('不兼容原著人物的返场请求、绑定、类别冲突或死亡声明', () => {
  const { 在场: _scene, ...unknown } = duplicate;
  const before = live();
  for (const value of [unknown, { ...duplicate, 在场: true }, { ...duplicate, UID: 'char_001' },
    { ...duplicate, 类别: '土著' }, { ...duplicate, 状态: '已死亡' }]) expect(() => plan(value)).toThrow();
  expect(() => plan('C33', '/返场NPC/-')).toThrow();
  expect(live()).toBe(before);
});
