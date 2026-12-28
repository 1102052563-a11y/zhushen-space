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
import { useSettings } from '../../store/settingsStore';
import { blankForm, emptyPower } from '../powerRules';
import { playerMaxHp, playerResourceMax } from '../playerVitals';
import { useOutfits } from '../../store/outfitStore';
import { useVariables } from '../../store/variableStore';
import { useTurnChanges } from '../../store/turnChangesStore';
import { TurnSettlement } from '../turnSettlement';
import { reconcileWallet, seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { itemCoreReset } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { buildMvuSnapshot } from './snapshot';
import { buildHero, planHero } from './hero';
import { importantDeeds } from './heroDeeds';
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
  add('/经历', { 描述: '觉醒天赋雪境' }), add('/新增限时状态', { 名称: '蓄力', 时长: '3回合', 属性加成: { 敏捷: 4 } }),
  delta('/能量条/rage/当前值', 10),
  set('/世界/时间', '第1天 11:00'), set('/世界/天气', '大雪'), set('/杂项/契约者人数', 22),
  set('/杂项/轮回历', '第1天 11:00'), add('/杂项/真相', '暴雪封住山门'),
];
function plan(text: string, patch: object[], strict = false) {
  const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '登山' }], '登山')[1].content;
  const raw = text + '<UpdateVariable><Analysis>Changes in this turn.</Analysis><JSONPatch>' +
    JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement(raw, { prompt }, '登山', [], { strict });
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
  itemCoreReset();
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useGame.setState(useGame.getInitialState());
  useOutfits.setState(useOutfits.getInitialState());
  useResource.setState(useResource.getInitialState());
  useSettings.setState(useSettings.getInitialState());
  useItems.setState(useItems.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  useVariables.setState(useVariables.getInitialState());
  useTurnChanges.setState(useTurnChanges.getInitialState());
  localStorage.clear();
});

it('单一别名、状态缺段和限时六维数字在完整回合本地规范，上限变化不直接回满', () => {
  const hpBase = playerMaxHp(), original = profile().attrs.con;
  const energy = { id: 'rage', name: '怒气', cur: 2, maxFormula: { con: 10 } };
  useResource.setState({ resources: [energy] });
  const cap = playerResourceMax(energy);
  commit('你受到攻击，生命降到 18，怒气增加 2 点。奋起令体质临时增加 2 点，效果持续3回合。', [
    set('/主角/HP', '18'), set('/主角/状态', '轻伤:🩸(失血);戒备:🛡️(防护｜防御时)'),
    { op: 'delta', path: '/能量条/怒气/当前', value: '+2' },
    add('/新增限时状态', { 名称: '奋起', 时长: '3回合', 属性加成: { 体质: '+2' } }),
  ]);
  expect(profile().attrs.con).toBe(original);
  expect(profile().status).toBe('轻伤:🩸(失血|||)；戒备:🛡️(防护|防御时||)');
  expect(playerMaxHp()).toBeGreaterThan(hpBase);
  expect(useGame.getState().player.hp).toBe(18);
  expect(useResource.getState().resources[0].cur).toBe(4);
  expect(playerResourceMax(energy)).toBe(cap + 20);
  const result = plan('奋起的效果解除。', [
    set('/限时状态/' + profile().statusEffects[0].id + '/解除', true),
    set('/能量条/rage/当前值', cap + 2),
  ]);
  result.apply!();
  expect(result.powerSkips?.join('')).toContain('按新上限');
  expect(useResource.getState().resources[0].cur).toBe(cap);
  expect(playerMaxHp()).toBe(hpBase);
});

it('形态由本地结算，不重复扣费、增加基础属性或叠加同名状态', () => {
  const form = { ...blankForm('rage'), name: '炎魔' };
  useResource.setState({ power: { ...emptyPower(), activeId: form.id, forms: [form] } });
  const result = plan('炎魔形态的维持费已由面板扣除。', [set('/能量条/怒气/当前值', '0')]);
  expect(result.powerSkips?.join('')).toContain('已跳过');
  result.apply!();
  expect(useResource.getState().resources[0].cur).toBe(2);
  for (const op of [delta('/基础属性/力量', 2), delta('/主角/攻击', 2),
    add('/新增限时状态', { 名称: '炎魔', 时长: '2回合', 属性加成: { 力量: 2 } })]) {
    expect(plan('变身炎魔形态，力量和攻击提升了2点。', [op]).plan.pending).toBeTruthy();
  }
});

it('重复别名、同名资源、隐藏资源及自定义字段不能绕过权限与唯一编号限制', () => {
  const old = useResource.getState().resources;
  useResource.setState({ resources: [...old, { ...old[0], id: 'rage2' }] });
  for (const ops of [[set('/能量条/怒气/当前值', '3')], [set('/能量条/隐藏/当前值', '2')],
    [set('/能量条/rage/上限', '90')], [set('/主角/HP', '10'), set('/主角/生命值', 1)],
    [set('/主角/_生命上限', 20)], [{ ...set('/主角/HP', 1), id: 3 }]]) {
    expect(plan('测试别名。', ops, true).plan.pending, JSON.stringify(ops)).toBeTruthy();
  }
  expect(useResource.getState().resources[0].cur).toBe(2);
});

it('非法装备字段指明缺项、错误列与多余列，不显示字段中的私密值', () => {
  const rejected = plan('获得装备。', [add('/新增装备', { 名称: '铁甲', 类型: '护甲', 数量: 2, 品级: '不合法', 密钥: '敏感内容' })]);
  expect(rejected.plan.pending).toContain('品级');
  expect(rejected.plan.pending).toContain('缺少字段：效果');
  expect(rejected.plan.pending).toContain('密钥');
  expect(rejected.plan.pending).not.toContain('敏感内容');
  expect(rejected.apply).toBeUndefined();
});

it('主角物品、装备和技能的别名可识别，保留细分类型和档案，自动穿戴关闭仍入背包', () => {
  useSettings.setState({ allowAutoEquip: false });
  const result = plan('获得长刀、兽骨和古物，你习得突进。', [
    add('/新增物品', { 名称: '古物', 类型: '未知奇物', 数量: '1', 效果: '能发出微光' }),
    add('/新增物品', { 名称: '狼骨', 类型: '兽骨', 细分类型: '头骨', 数量: '3', 效果: '可锻造' }),
    add('/新增装备', { 名称: '寒锋', 类型: '长刀', 槽位: '副武器2', 数量: '1', 品级: '蓝', 效果: '斩击', 数值: { grade: '3' } }),
    add('/新增技能', { 名称: '突进', 类型: '主动', 等级: 2, 效果: '向前突进', 数值: { maxTargets: '2' } }),
  ]);
  expect(result.plan.pending).toBeUndefined();
  expect(result.repairs?.join('')).toContain('自动装备已关闭');
  result.apply!();
  expect(useItems.getState().items).toMatchObject([
    { name: '古物', subType: '未知奇物', category: '凡物', effect: '能发出微光', equipped: false },
    { name: '狼骨', subType: '头骨', category: '材料', quantity: 3 },
    { name: '寒锋', category: '武器', gradeDesc: '蓝色', subType: '长刀', quantity: 1, equipped: false, numeric: { grade: 3 } },
  ]);
  expect(character().skills).toMatchObject([{ name: '突进', level: 'Lv.2', numeric: { maxTargets: 2 } }]);
});

it('新增装备遇到锁定槽位不替换旧物，副手与饰品编号分别生效，保留未穿戴的物品', () => {
  useSettings.setState({ allowAutoEquip: true });
  const dagger = { 名称: '骨刃', 类型: '匕首', 品级: '白色', 效果: '斩击', 槽位: '副武器3' };
  commit('获得并穿戴骨刃。', [add('/新增装备', dagger)]);
  const old = useItems.getState().items[0];
  expect(old.equipSlot).toBe('weapon:off3');
  useItems.getState().updateItem(old.id, { locked: true });
  const result = plan('获得铁刃和缎带，尝试穿戴。', [add('/新增装备', { ...dagger, 名称: '铁刃' }),
    add('/新增装备', { ...dagger, 名称: '缎带', 类型: '手镯', 槽位: '饰品 6' })]);
  result.apply!();
  expect(result.repairs?.join('')).toContain('锁定');
  expect(useItems.getState().items).toMatchObject([
    { name: '骨刃', equipped: true, equipSlot: 'weapon:off3', locked: true },
    { name: '铁刃', equipped: false }, { name: '缎带', equipped: true, equipSlot: 'accessory:#6' },
  ]);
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
  for (const key of ['穿搭', '传闻', '世界历', '世界事件', '世界声誉', '成就', '新增成就']) {
    expect(publicData).not.toHaveProperty(key);
    expect(变量更新规则).not.toHaveProperty(key);
  }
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
  const reputation = profile().repute;
  commit(story, ops);
  expect(profile()).toMatchObject({ attrs: { str: 7, agi: 5 }, level: 2, attrPoints: 3, profession: '游侠',
    statusEffects: [{ durationTurns: 3, attrs: { agi: 4 } }], deedLog: [{ time: '第1天 11:00', description: '觉醒天赋雪境' }] });
  expect(profile().repute).toEqual(reputation);
  expect(useItems.getState().currency.技能点).toBe(points + 1);
  expect(reconcileWallet({ ...useItems.getState().currency })).toEqual([]);
  expect(character().traits[0]).toMatchObject({ name: '雪境', effect: '耐寒', numeric: { profile: 'ice' } });
  expect(character().titles?.filter(x => x.equipped)).toMatchObject([{ name: '踏雪者', bonusEffect: '雪地加速' }]);
  expect(usePlayer.getState().achievements).toEqual([]);
  expect(useOutfits.getState().byChar.B1.activeId).toBe('');
  expect(useResource.getState().resources[0].cur).toBe(12);
  expect(useMisc.getState()).toMatchObject({ weather: '大雪', worldTime: '第1天 11:00', paradiseTime: '第1天 11:00',
    contractors: { count: 22 }, truths: ['暴雪封住山门'] });
  commit('雪境升级。你摘下踏雪者，蓄力结束。', [set('/天赋/雪境/品级', 'A'), set('/天赋/雪境/数值/intensity', 'high'),
    set('/称号/踏雪者/已佩戴', false), set('/限时状态/' + profile().statusEffects[0].id + '/解除', true)], 2);
  expect(profile().statusEffects).toEqual([]);
  expect(character().traits[0]).toMatchObject({ rarity: 'A', numeric: { intensity: 'high', profile: 'ice' } });
  expect(character().titles?.some(t => t.equipped)).toBe(false);
});

it('经历只选最近三条不同的重大转折，原有经历、成就及声誉完整保留', () => {
  const descriptions = ['与城主缔结盟约', '赴宴', '通关永冬世界', '计划觉醒天赋', '斩杀一只野狼',
    '击败山谷首领', '【重要】把母亲的信交给国王', '击败山谷首领。', '购买绷带'];
  const deedLog = descriptions.map((description, addedAt) => ({ time: '昨日', location: '山谷', description, addedAt }));
  const repute = { official: 3, folk: 4, shadow: 1, trade: 2 };
  usePlayer.getState().setProfile({ deedLog, repute });
  usePlayer.getState().addAchievement({ id: 'A1', name: '冰原猎人', desc: '', category: '探索',
    type: '普通', rarity: '白色', hidden: true, condition: '抵达冰原' });
  const shown = buildHero().data.主角经历;
  expect(shown.map(row => row._加入时间)).toEqual([2, 6, 7]);
  expect(importantDeeds(shown)).toEqual(shown);
  expect(importantDeeds(shown, 0)).toEqual([]);
  expect(buildMvuSnapshot().data).not.toHaveProperty('世界声誉');
  expect(buildMvuSnapshot().data).not.toHaveProperty('成就');
  expect(profile().deedLog).toEqual(deedLog);
  expect(profile().repute).toEqual(repute);
  expect(usePlayer.getState().achievements).toMatchObject([{ name: '冰原猎人' }]);
});

it('同轮跳过主角日常、计划及重复内容，仅追加一条有长期影响的事实', () => {
  usePlayer.getState().appendPlayerDeed('与城主缔结盟约');
  const { data } = buildHero();
  const 新增经历 = ['喝水', '准备完成主线', '【重要】与城主缔结盟约。', '觉醒冰雪天赋', '晋升二阶']
    .map(描述 => ({ 描述 }));
  planHero(data, { ...data, 新增经历 }, '你觉醒冰雪天赋，晋升二阶。', 1)();
  expect(profile().deedLog.map(d => d.description)).toEqual(['与城主缔结盟约', '觉醒冰雪天赋']);
  expect(() => planHero(data, { ...data, 主角经历: [] }, '', 1)).toThrow('历史经历只读');
});

it('同一事务撤回角色升级、属性点、天赋、世界杂项与资源', () => {
  const before = buildMvuSnapshot().data;
  expect(() => runStateTransaction('模拟掉电', () => { commit(story, ops); throw Error('终止'); })).toThrow('终止');
  expect(buildMvuSnapshot().data).toEqual(before);
  expect(reconcileWallet({ ...useItems.getState().currency })).toEqual([]);
});

it.each([true, false])('越界基础属性与资源按各自上限落盘，并保留修正记录，严格=%s', strict => {
  const cap = (buildHero().data.基础属性 as { _单项上限: number })._单项上限;
  const result = plan(story, [delta('/基础属性/力量', 1000), delta('/能量条/rage/当前值', 100)], strict);
  expect(result.plan.pending).toBeUndefined();
  expect(result.repairs).toEqual(expect.arrayContaining([
    expect.stringContaining('力量 1005 → ' + cap + '（上限）'), expect.stringContaining('当前值 102 → 50（上限）'),
  ]));
  result.apply!();
  expect(profile().attrs.str).toBe(cap);
  expect(useResource.getState().resources[0].cur).toBe(50);
});

it('全属性提升不要求正文逐项列出维度，按明确的属性路径落盘', () => {
  const result = plan(story + '另有一次全属性提升。', [delta('/基础属性/敏捷', 1)], true);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(profile().attrs).toMatchObject({ str: 5, agi: 6 });
});

it('同一楼先有临时效果或天赋预告，后来实际成长时保留永久变化', () => {
  const result = plan('力量临时提升2点。即将觉醒雪境。技能升级到2级。' + story,
    [delta('/基础属性/力量', 2), add('/新增天赋', talent), set('/主角/等级', 2)], true);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(profile().attrs.str).toBe(7);
  expect(character().traits).toMatchObject([{ name: '雪境' }]);
});

it.each([
  ['临时加成', '装备使力量临时提升2点。', delta('/基础属性/力量', 2)],
  ['错误维度', story, delta('/基础属性/敏捷', 1)],
  ['未觉醒', '即将觉醒雪境。', add('/新增天赋', talent)],
  ['点数伪造', story, delta('/主角档案/_属性点', 3)],
  ['角色升级', '疾风步技能升级到2级。', set('/主角/等级', 2)],
  ['已移除的穿搭路径', story, set('/穿搭/B1/当前编号', 'battle')],
  ['已移除的世界声誉', story, delta('/世界声誉/官方评价', 1)],
  ['已移除的成就', story, add('/成就', { 名称: '初到雪山', 品级: '白色' })],
] as const)('严格重算拒绝 %s，正常回合只结算安全的独立组', (_, body, op) => {
  const patch = [set('/世界/天气', '阴天'), op];
  const strict = plan(body, patch, true);
  expect(strict.plan.pending).toBeTruthy();
  expect(strict.apply).toBeUndefined();
  expect(useMisc.getState().weather).toBe('晴');
  const result = plan(body, patch);
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toMatchObject([{ level: '跳过', indices: [1] }]);
  const before = buildMvuSnapshot().data;
  result.apply!();
  expect(useMisc.getState().weather).toBe('阴天');
  expect(buildMvuSnapshot().data).toEqual({ ...before, 世界: { ...before.世界 as object, 天气: '阴天' } });
});

it('属性和天赋锁生效，不能通过整条移除绕开锁', () => {
  commit(story, [add('/新增天赋', talent)]);
  useLocks.getState().lock(lkPlayerAttr('str'), 5);
  useLocks.getState().lock(lkCharTrait('B1', '雪境', 'effect'), '耐寒');
  for (const op of [delta('/基础属性/力量', 1), set('/天赋/雪境/效果', '更耐寒'), set('/天赋/雪境/移除', true)]) {
    expect(plan('力量提升1点。失去了雪境。', [op]).plan.pending).toContain('锁定');
  }
});
