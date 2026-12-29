import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { useSettings, type MvuGuardMode } from '../../store/settingsStore';
import { runStateTransaction } from '../stateTransaction';
import { buildCast, castRules } from './cast';
import { mvuGuardOptions } from './guardMode';
import { prepareMvuSettlement } from './narrative';
import { npcGuide } from './npcRuleGuide';

const modes = ['relaxed', 'manual', 'lenient', 'native'] as const;
const add = (path: string, value: object) => ({ op: 'insert', path, value });
const pet = (value: object) => add('/宠物/-', value);
const npc = (姓名: string, 身份: string) => add('/NPC/' + 姓名, { 姓名, 身份 });
const all = () => useNpc.getState().npcs;
const capture = { 原编号: 'C1', 姓名: '赤牙', 主人: 'B1', 类别: '宠物', 种类: '雪狼' };
function plan(mode: MvuGuardMode, ops: object[], story: string) {
  useSettings.setState({ mvuGuardMode: mode });
  const update = '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(story, { update }, '', [], mvuGuardOptions());
}
function act(mode: MvuGuardMode, ops: object[], story: string) {
  const mvu = plan(mode, ops, story);
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues).toBeUndefined();
  runStateTransaction('伙伴档案', () => mvu.apply!());
}
beforeEach(() => {
  useMisc.setState({ turnCount: 6, worldName: '山谷' });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '赤牙', onScene: true, npcTag: '土著', bodyType: '兽形', favor: 20,
      profession: '狼王', background: '雪岭狼族', items: [{ id: 'I_C1_01', name: '护符', quantity: 1,
        category: '饰品', gradeDesc: '白色', effect: '守护', equipped: false, addedAt: 1 }] },
    G1: { ...defaultNpcRecord('G1'), name: '阿雪', onScene: true, npcTag: '宠物', ownerId: 'B1',
      profession: '白狐', extra: { 化名: '雪柔' } },
  } });
  useCharacters.setState({ characters: { C1: { id: 'C1', skills: [], traits: [], memory: { shortTerm: [
    { time: '第1日', location: '雪岭', content: '雪岭相遇' }], longTerm: [], core: [] } } } });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useSettings.setState(useSettings.getInitialState(), true);
  useLocks.getState().clearLocks();
});

it.each(modes)('%s · 同轮误将人形英灵送入两表只留有主档案，忽略临时召唤和分身', mode => {
  act(mode, [
    npc('银月', '人形英灵'), npc('黑雾', '临时分身'),
    pet({ 姓名: '银月', 主人: 'B1', 种类: '英灵', 类别: '召唤物', 形态: '人形' }),
    pet({ 姓名: '骷髅兵', 类别: '召唤物', 状态: '仅持续3回合' }),
    { op: 'replace', path: '/NPC/C1/状态', value: '戒备' },
  ], '你召唤出永久契约的人形英灵银月。临时分身黑雾和骷髅兵三回合后消散，赤牙保持戒备。');
  expect(Object.keys(all()).sort()).toEqual(['C1', 'G1', 'G2']);
  expect(all().G2).toMatchObject({ name: '银月', npcTag: '召唤物', ownerId: 'B1', bodyType: '人形', items: [] });
  expect(all().C1.status).toBe('戒备');
});

it.each(modes)('%s · 化形与已知别名不再建档，不覆盖主人或原档', mode => {
  act(mode, [npc('雪柔', '剑士'), npc('阿雪', '少女'), pet({ 姓名: '赤牙', 主人: 'B1', 种类: '狼' }),
    { op: 'replace', path: '/宠物/G1/形态', value: '人形' }], '阿雪化为人形，自称雪柔。赤牙依然警惕。');
  expect(Object.keys(all())).toEqual(['C1', 'G1']);
  expect(all().C1.npcTag).toBe('土著');
  expect(all().G1).toMatchObject({ name: '阿雪', bodyType: '人形', ownerId: 'B1', npcTag: '宠物' });
});

it.each(modes)('%s · 收服只转原档，保留装备记忆，下一轮仍按原编号更新', mode => {
  const ch = useCharacters.getState().characters.C1;
  const gear = all().C1.items;
  act(mode, [pet(capture)], '你将赤牙收为宠物。');
  expect(all().C1).toMatchObject({ name: '赤牙', npcTag: '宠物', ownerId: 'B1', profession: '雪狼', items: gear, favor: 20, background: '雪岭狼族' });
  expect(useCharacters.getState().characters.C1).toEqual(ch);
  const data = buildCast('').data;
  expect(data.在场NPC).not.toHaveProperty('C1');
  expect(data.宠物).toHaveProperty('C1');
  act(mode, [{ op: 'replace', path: '/宠物/C1/状态', value: '休息' }], '赤牙卧下休息。');
  expect(all().C1.status).toBe('休息');
  expect(Object.keys(all())).toEqual(['C1', 'G1']);
});

it.each(['你试图将赤牙收为宠物。', '你将赤牙收为宠物失败了。', '林峰将赤牙收为宠物。', '你临时控制了赤牙。', '你将赤牙收为宠物？'])('拒绝缺少依据的收服 %s', story => {
  expect(plan('manual', [pet(capture)], story).plan.pending).toBeTruthy();
  expect(all().C1.npcTag).toBe('土著');
});
it('锁定、夹带资产、冒领和未在场的原编号不能用来转档', () => {
  const tryAdopt = (patch: object) => plan('manual', [pet({ ...capture, ...patch })], '你将赤牙收为宠物。').plan.pending;
  for (const patch of [{ 原编号: 'G1' }, { 主人: 'C1' }, { 姓名: '灰狼' }, { 物品: [{ 名称: '金剑' }] }]) expect(tryAdopt(patch)).toBeTruthy();
  useLocks.getState().lock(lkNpcField('C1', 'npcTag'));
  expect(tryAdopt({})).toBeTruthy();
  useLocks.getState().clearLocks();
  useNpc.getState().setScene('C1', false, 6);
  expect(tryAdopt({})).toBeTruthy();
});
it('简写和详细提示均说明身份、时限及转档规则', () => {
  const part = castRules().split(/\n(?=  [^\s:]+:)/u)[2];
  for (const detailed of [false, true]) {
    const text = npcGuide(part, detailed);
    for (const rule of ['同一对象只保留一份档案', '临时召唤物不单独建档', '召唤师是职业', '原编号', '限时状态', '收服']) expect(text).toContain(rule);
  }
});
