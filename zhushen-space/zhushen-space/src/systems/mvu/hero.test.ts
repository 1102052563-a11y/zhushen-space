import { beforeEach, afterEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { formatMvuVariable } from './protocol';
import { usePlayer } from '../../store/playerStore';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useLocks, lkPlayerAttr, lkCharTrait } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useGame } from '../../store/gameStore';
import { useResource } from '../../store/resourceStore';
import { useOutfits } from '../../store/outfitStore';
import { useVariables } from '../../store/variableStore';
import { useTurnChanges } from '../../store/turnChangesStore';
import { useCalendar } from '../../store/calendarStore';
import { TurnSettlement } from '../turnSettlement';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { buildMvuSnapshot } from './snapshot';
import { insertMvuPrompt, prepareMvuSettlement } from './narrative';

const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
const delta = (path: string, value: number) => ({ op: 'delta', path, value });
const add = (path: string, value: unknown) => ({ op: 'insert', path: path + '/-', value });
const profile = () => usePlayer.getState().profile;
const character = () => useCharacters.getState().characters.B1;
const talent = { 名称: '雪境', 品级: 'B', 效果: '耐寒', 描述: '永冻之地的祝福', 类型: '生存', 来源: '冬祭',
  等级: 'Lv.1', 属性加成: '魅力+1', 备注: '初次觉醒', 数值: { kind: 'talent', profile: 'ice', intensity: 'mid' } };
const story = '你完成了训练，力量永久提升了 2 点。你的等级提升至 2 级。你觉醒天赋雪境。你获得称号踏雪者。你解锁成就初到雪山。' +
  '向导当众赞扬了你。暴雪封住山门。你换上战斗服，蓄力持续3回合。';
const ops = [
  delta('/基础属性/力量', 2), set('/主角/等级', 2), set('/主角档案/职业', '游侠'),
  add('/新增天赋', talent), add('/新增称号', { 名称: '踏雪者', 品级: '蓝色', 已佩戴: true, 来源: '委托',
    效果: '雪地步行', 额外效果: '雪地加速', 描述: '雪原的英雄', 获得时间: '第1天' }),
  add('/新增成就', { 名称: '初到雪山', 解锁条件: '到达雪山', 隐藏: true }),
  add('/新增经历', { 描述: '参加冬祭' }), add('/新增限时状态', { 名称: '蓄力', 时长: '3回合', 属性加成: { 敏捷: 4 } }),
  delta('/能量条/rage/当前值', 10), set('/穿搭/B1/当前编号', 'battle'),
  delta('/世界声誉/民间口碑', 1), set('/世界声誉/传播方式', '目击'),
  set('/世界/时间', '第1天 11:00'), set('/世界/天气', '大雪'), set('/杂项/契约者人数', 22),
  set('/杂项/轮回历', '第1天 11:00'), add('/杂项/真相', '暴雪封住山门'),
  add('/新增世界事件', { 名称: '山门封锁', 地点: '山门', 描述: '大雪封山' }),
  add('/新增传闻', { 名称: '山间雪怪', 流传版本: '雪里有怪物' }),
  add('/新增世界历', { 名称: '冬祭', 月: 1, 日: 12 }),
];
function plan(text: string, patch: object[]) {
  const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '登山' }], '登山')[1].content;
  const raw = text + '<UpdateVariable><Analysis>Changes in this turn.</Analysis><JSONPatch>' +
    JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(raw, { prompt }, '登山');
}
function commit(text: string, patch: object[], turn = 1) {
  const mvu = plan(text, patch);
  expect(mvu.plan).toEqual({});
  const book = new TurnSettlement(turn);
  book.apply(text, 'narrative', { mvu });
  return book;
}
beforeEach(() => {
  seedWalletIfEmpty({ ...useItems.getState().currency });
  usePlayer.setState({ profile: { ...usePlayer.getInitialState().profile, name: '旅人', location: '山下' }, achievements: [] });
  useMisc.setState({ worldName: '雪山', worldTier: '一阶', turnCount: 1, weather: '晴', worldTime: '第1天 10:00',
    paradiseTime: '第1天 10:00', settings: { ...useMisc.getState().settings, enabled: true } });
  useCharacters.setState({ characters: { B1: { id: 'B1', traits: [], skills: [], titles: [
    { name: '旧日行者', rarity: '白色', equipped: true, addedAt: 1 },
  ] } } });
  useResource.setState({ resources: [{ id: 'rage', name: '怒气', cur: 2, max: 50 }, { id: 'hidden', name: '隐藏', cur: 1, inject: false }] });
  useOutfits.setState({ byChar: { B1: { activeId: '', outfits: [
    { id: 'battle', name: '战斗服', desc: '便于活动', tags: '战斗', imageTags: '', createdAt: 1 },
  ] } } });
});
afterEach(() => {
  walletReset();
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCalendar.setState(useCalendar.getInitialState());
  useGame.setState(useGame.getInitialState());
  useOutfits.setState(useOutfits.getInitialState());
  useResource.setState(useResource.getInitialState());
  useItems.setState(useItems.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  useVariables.setState(useVariables.getInitialState());
  useTurnChanges.setState(useTurnChanges.getInitialState());
  localStorage.clear();
});

it('全量提示词各根都有更新规则，旧自定义变量长表、复合名称和标签不被截断', () => {
  const rows = Array.from({ length: 72 }, (_, i) => ({ key: '变量/' + i, value: i, label: '值', type: 'number' as const, showInStatusBar: true }));
  useVariables.setState({ variables: [...rows, { key: 'hp', value: '长'.repeat(800), label: '自定义', type: 'string', showInStatusBar: true }] });
  const snapshot = buildMvuSnapshot();
  const { 变量更新规则 } = load(snapshot.rules) as { 变量更新规则: object };
  const publicData = load(formatMvuVariable(snapshot.data, 'stat_data')) as object;
  for (const key of Object.keys(publicData)) expect(Object.hasOwn(变量更新规则, key), key).toBe(true);
  expect(publicData).toHaveProperty('NPC');
  expect(publicData).not.toHaveProperty('在场NPC');
  expect(publicData).not.toHaveProperty('新增NPC');
  expect(Object.keys(snapshot.data.自定义变量 as object)).toHaveLength(73);
  expect(snapshot.data.自定义变量).toMatchObject({ hp: '长'.repeat(800) });
  expect(snapshot.data.能量条).not.toHaveProperty('hidden');
  const hp = useGame.getState().player.hp;
  commit('出发。', [delta('/自定义变量/变量~171', 1), set('/自定义变量/hp', '完成')]);
  expect(useVariables.getState().variables.at(-2)?.value).toBe(72);
  expect(useGame.getState().player.hp).toBe(hp);
});

it('同一回复包含属性、等级、天赋、称号、状态、能量和世界杂项，次轮按名与编号继续修改', () => {
  const points = useItems.getState().currency.技能点;
  commit(story, ops);
  expect(profile()).toMatchObject({ attrs: { str: 7, agi: 5 }, level: 2, attrPoints: 3, profession: '游侠',
    statusEffects: [{ durationTurns: 3, attrs: { agi: 4 } }], repute: { folk: 3 }, deedLog: [{ time: '第1天 11:00' }] });
  expect(useItems.getState().currency.技能点).toBe(points + 1);
  expect(reconcileWallet({ ...useItems.getState().currency })).toEqual([]);
  expect(character().traits[0]).toMatchObject({ name: '雪境', effect: '耐寒', numeric: { profile: 'ice' } });
  expect(character().titles?.filter(x => x.equipped)).toMatchObject([{ name: '踏雪者', bonusEffect: '雪地加速' }]);
  expect(usePlayer.getState().achievements[0]).toMatchObject({ name: '初到雪山', hidden: true });
  expect(useOutfits.getState().byChar.B1.activeId).toBe('battle');
  expect(useResource.getState().resources[0].cur).toBe(12);
  expect(useMisc.getState()).toMatchObject({ weather: '大雪', worldTime: '第1天 11:00', paradiseTime: '第1天 11:00',
    contractors: { count: 22 }, truths: ['暴雪封住山门'], worldEvents: [{ name: '山门封锁' }], rumors: [{ name: '山间雪怪' }] });
  expect(useCalendar.getState().items[0].name).toBe('冬祭');
  commit('雪境升级。你摘下踏雪者，蓄力结束。', [set('/天赋/雪境/品级', 'A'), set('/天赋/雪境/数值/intensity', 'high'),
    set('/称号/踏雪者/已佩戴', false), set('/限时状态/' + profile().statusEffects[0].id + '/解除', true)], 2);
  expect(profile().statusEffects).toEqual([]);
  expect(character().traits[0]).toMatchObject({ rarity: 'A', numeric: { intensity: 'high', profile: 'ice' } });
  expect(character().titles?.some(t => t.equipped)).toBe(false);
});

it('同一事务撤回角色升级、属性点、天赋、世界事件、日历、穿搭与资源', () => {
  const before = buildMvuSnapshot().data;
  expect(() => runStateTransaction('模拟掉电', () => { commit(story, ops); throw Error('终止'); })).toThrow('终止');
  expect(buildMvuSnapshot().data).toEqual(before);
  expect(reconcileWallet({ ...useItems.getState().currency })).toEqual([]);
});

it.each([
  ['临时加成', '装备使力量临时提升2点。', delta('/基础属性/力量', 2)],
  ['阶位超限', story, delta('/基础属性/力量', 1000)],
  ['错误维度', story, delta('/基础属性/敏捷', 1)],
  ['未觉醒', '即将觉醒雪境。', add('/新增天赋', talent)],
  ['点数伪造', story, delta('/主角档案/_属性点', 3)],
  ['角色升级', '疾风步技能升级到2级。', set('/主角/等级', 2)],
  ['越权穿搭', story, set('/穿搭/B1/当前编号', 'other')],
  ['资源条越界', story, delta('/能量条/rage/当前值', 100)],
  ['无来源声誉', story, delta('/世界声誉/官方评价', 1)],
] as const)('拒绝 %s，保留其他变量', (_, body, op) => {
  const result = plan(body, [set('/世界/天气', '阴天'), op]);
  expect(result.plan.pending).toBeTruthy();
  expect(result.apply).toBeUndefined();
  expect(useMisc.getState().weather).toBe('晴');
});

it('属性和天赋锁生效，不能通过整条移除绕开锁', () => {
  commit(story, [add('/新增天赋', talent)]);
  useLocks.getState().lock(lkPlayerAttr('str'), 5);
  useLocks.getState().lock(lkCharTrait('B1', '雪境', 'effect'), '耐寒');
  for (const op of [delta('/基础属性/力量', 1), set('/天赋/雪境/效果', '更耐寒'), set('/天赋/雪境/移除', true)]) {
    expect(plan('力量提升1点。失去了雪境。', [op]).plan.pending).toContain('锁定');
  }
});
