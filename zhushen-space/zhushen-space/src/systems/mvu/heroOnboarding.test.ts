import { afterEach, beforeEach, expect, it } from 'vitest';
import { lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { usePlayer } from '../../store/playerStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useResource } from '../../store/resourceStore';
import { useOutfits } from '../../store/outfitStore';
import { buildHero, planHero } from './hero';
import { buildCast, planCast } from './cast';
import { profileReview } from './profileReview';
import { buildResources, planResources } from './resources';
import { parseMvuReply } from './protocol';

const summary = '【开局设定】所属乐园：轮回乐园｜年龄：十九｜主角背景：学生';
const hero = () => usePlayer.getState().profile;
const prepare = (changes: Record<string, unknown>) => {
  const { data } = buildHero();
  return planHero(data, { ...data, 主角档案: { ...data.主角档案, ...changes } }, '', hero().level);
};
beforeEach(() => {
  useMisc.setState({ turnCount: 1, worldName: '边城', worldTier: '一阶' });
  usePlayer.getState().setProfile({ name: '秋林', background: summary, appearance: '', preParadiseJob: '学生' });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {} });
  useLocks.getState().clearLocks();
});
afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useResource.setState(useResource.getInitialState());
  useOutfits.setState(useOutfits.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  localStorage.clear();
});

it('开局摘要保留年龄与背景，补录只替换后段，编号保留前导零且写入后标为只读', () => {
  const review = (turn: number) => profileReview({ ...buildHero().data, 主角: { 外观: '' }, 杂项: { _累计回合: turn } });
  expect(review(1)).toContain('创角摘要');
  expect(review(1)).toContain('开局沿用');
  expect(review(1)).toContain('/主角/外观');
  prepare({ 职业: '医师', 身份: '契约者', 烙印等级: 2, 契约者编号: '000058', 背景: '在医馆长大' })();
  expect(hero()).toMatchObject({ background: summary + '【补充背景】在医馆长大', profession: '医师',
    preParadiseJob: '学生', identity: '契约者', brandLevel: '2', contractorId: '000058' });
  expect(buildHero().data.主角档案._锁定).toContain('契约者编号');
  expect(() => prepare({ 契约者编号: '12' })).toThrow();
  prepare({ 背景: '在医馆长大，师从老郎中' })();
  expect(hero().background).toBe(summary + '【补充背景】在医馆长大，师从老郎中');
  expect(review(2)).not.toMatch(/开局沿用|创角摘要/);
});

it('锁定、占位和提交时玩家修改的内容不能被初次补录覆盖', () => {
  useLocks.getState().lock(lkPlayerField('appearance'));
  expect(profileReview({ ...buildHero().data, 主角: { 外观: '' } })).not.toContain('/主角/外观');
  const apply = prepare({ 职业: '向导' });
  useLocks.getState().lock(lkPlayerField('profession'));
  expect(apply).toThrow('锁定');
  const edit = prepare({ 外貌基底: '灰发' });
  usePlayer.getState().setProfile({ baseAppearance: '黑发', identity: '契约者' });
  expect(edit).toThrow('已改变');
  for (const value of ['未知', 'addNpc(2)', '']) expect(() => prepare({ 身份: value })).toThrow();
  expect(hero().baseAppearance).toBe('黑发');
});

it('开局随从与宠物按原编号补录，区分不可覆盖的身份、职业与物种', () => {
  useNpc.getState().createCompanion({ name: '苏宁', realm: '一阶·Lv.2|青衣使者', profession: '药师', background: '来自边城' });
  useNpc.getState().upsertNpc('G1', { name: '小白', ownerId: 'C1', npcTag: '宠物', profession: '白狐', onScene: true });
  useLocks.getState().lock(lkNpcField('G1', 'items'));
  useLocks.getState().lock(lkNpcField('G1', '种族'));
  const { data } = buildCast('');
  const review = profileReview(data);
  expect(review).toContain('/NPC/C1');
  expect(review).toContain('范例台词');
  expect(review).toContain('/宠物/G1');
  expect(review.split('/宠物/G1')[1].split('。')[0]).not.toMatch(/自述|台词|背包|附加信息\/种族/);
  expect(data.在场NPC).toMatchObject({ C1: { 身份: '青衣使者', 职业: '药师' } });
  expect(data.宠物).toMatchObject({ G1: { 种类: '白狐', 主人: 'C1' } });
  const patch = (value: object[]) => planCast(data, parseMvuReply('<UpdateVariable><Analysis>First.</Analysis><JSONPatch>' +
    JSON.stringify(value) + '</JSONPatch></UpdateVariable>', data), '苏宁喂了小白。');
  const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
  expect(() => patch([set('/在场NPC/C1/阶位', '一阶·Lv.2|冒名使者')])).toThrow('身份');
  expect(() => patch([set('/宠物/G1/职业', '黑熊')])).toThrow('种类');
  expect(() => patch([set('/宠物/G1/附加信息/种族', '灵狐')])).toThrow('附加字段不可用');
  patch([set('/在场NPC/C1/年龄', 21), set('/在场NPC/C1/自述', '我在边城行医。'),
    set('/在场NPC/C1/附加信息/所属势力', '青衣堂'),
    set('/在场NPC/C1/范例台词', '先把手伸出来。'), set('/在场NPC/C1/原则底线', '先救伤者'),
    set('/宠物/G1/常驻外貌', '雪白绒毛')])();
  expect(useNpc.getState().npcs.C1).toMatchObject({ age: '21', profession: '药师', npcTag: '随从', extra: { 所属势力: '青衣堂' } });
  expect(useNpc.getState().npcs.G1).toMatchObject({ ownerId: 'C1', baseAppearance: '雪白绒毛' });
  expect(profileReview(buildCast('').data)).toContain('新增小传');
});

it('新召唤物按原卡比例建档，专属持有物和技能保留，不能伪造内部比例', () => {
  const { data } = buildCast('');
  const pet = { 名称: '青羽', 主人: 'B1', 人物类型: '召唤物', 种类: '鹰', 形态: '兽形',
    位阶: '一阶', 等级: 2, 外观与性格: '外观：青羽金瞳；性格：警觉', HP_Cur: 50, HP_Max: 100,
    技能: { 俯冲: { 效果: '迅速下落' } }, 物品栏: { 兽粮: { 数量: 2, 效果: '补充体力' } } };
  const plan = (entry: object) => planCast(data, { ...data, 新增宠物: [entry] }, '你召唤了青羽。');
  expect(() => plan({ ...pet, 体力比例: 1 })).toThrow();
  expect(() => plan({ ...pet, 主人: 'C999' })).toThrow();
  plan(pet)();
  const n = useNpc.getState().npcs.G1;
  expect(n).toMatchObject({ ownerId: 'B1', npcTag: '召唤物', appearanceDetail: '青羽金瞳', personality: '警觉',
    profession: '鹰', items: [{ name: '兽粮', quantity: 2 }] });
  expect(n.hp).toBe(Math.round(n.maxHp! / 2));
  expect(useCharacters.getState().characters.G1.skills[0].name).toBe('俯冲');
});

it('开局资源与衣柜保留玩家输入，校验全部通过后才提交，禁止覆盖中途手改', () => {
  useResource.setState({ resources: [{ id: 'focus', name: '专注', cur: 9, max: 50 }] });
  const dress = useOutfits.getState().addOutfit('B1', { name: '白袍', desc: '', tags: '', imageTags: '' });
  const { data } = buildResources(buildCast('').data);
  const next = structuredClone(data);
  next.能量条.focus.当前值 = 7;
  next.穿搭.B1.当前编号 = dress;
  const apply = planResources(data, next);
  useOutfits.getState().removeOutfit('B1', dress);
  expect(apply).toThrow('穿搭已变更');
  expect(useResource.getState().resources[0].cur).toBe(9);
  const again = planResources(data, { ...data, 能量条: next.能量条 });
  useResource.getState().setCur('focus', 15);
  expect(again).toThrow('能量条已变更');
  expect(useResource.getState().resources[0].cur).toBe(15);
});
