import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useFaction } from '../../store/factionStore';
import { lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { runStateTransaction } from '../stateTransaction';
import { buildFactions, planFactions } from './factions';
import { retrySelection } from './moduleRetry';
import { nativePatch } from './nativePatch';
import { applyMvuPatch, parseMvuReply, publicMvuData } from './protocol';
import { publicMvuPath } from './publicPaths';
import { withRelaxedMvu } from './relaxed';
import { issue } from './settlementGroups';

const original = [useFaction, useMisc, useLocks].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
beforeEach(() => {
  useMisc.setState({ worldName: '白城', worldTime: '第1天 12:00', turnCount: 4 });
  useFaction.getState().clearAll();
  useLocks.getState().clearLocks();
});
afterEach(() => original.forEach(restore => restore()));

const sample = {
  名称: '白塔会', 类型: '法师公会', 规模: '中型', 实力等级: '一阶法师为主', 地盘: '西城白塔', 首领: '罗林',
  核心成员: '三名导师', 势力关系: '巡夜队：友好', 对主角态度: 0, 目标: '守住城门', 资源: '两队卫兵',
  状态: '备战', 背景: '由守塔人组建', 资产: '白塔与药铺',
};
const add = (value: object = sample) => ({ op: 'insert', path: '/新增势力/-', value });
const set = (field: string, value: unknown) => ({ op: 'replace', path: '/势力/F1/' + field, value });
const live = () => useFaction.getState().factions;
function plan(ops: object[], narrative = '白塔会在城门集结。') {
  const { data } = buildFactions();
  const next = parseMvuReply('正文<UpdateVariable><Analysis>Factions</Analysis><JSONPatch>' + JSON.stringify(ops) +
    '</JSONPatch></UpdateVariable>', data);
  return planFactions(data, next, narrative);
}

function member(姓名: string, 所属势力: string, extra = {}) {
  return { 姓名, 类别: '土著', 在场: true, _归属世界: '白城', 附加信息: { 所属势力 }, ...extra };
}
function fromScene(people: object[], narrative: string, additions: object[] = [], relaxed = true) {
  const { data } = buildFactions();
  const repairs: string[] = [];
  const cast = { 在场NPC: Object.fromEntries(people.map((row, i) => ['C' + i, row])) };
  const write = withRelaxedMvu(relaxed, () => planFactions(data, { ...data, 新增势力: additions }, narrative, undefined, { cast, repairs }));
  runStateTransaction('核实归属', write);
  return repairs;
}

it('旧档同场两名土著可印证组织，单人、同人重复及异世界人员不作证，后续回合不重复补建', () => {
  const a = member('林枫', '白塔公司');
  const b = member('叶青', '白塔公司');
  const story = '守卫继续沿站台前进。';
  expect(fromScene([a, a, { ...b, 类别: '契约者' }, { ...b, _归属世界: '边城' }, { ...b, 在场: false }], story)).toEqual([]);
  expect(fromScene([a, b], story, [], false)).toEqual([]);
  expect(live()).toEqual({});
  expect(fromScene([a, b], story)).toHaveLength(1);
  expect(live().F1).toMatchObject({ name: '白塔公司', worldName: '白城', leader: '', members: '' });
  expect(fromScene([a, b], story)).toEqual([]);
  expect(Object.keys(live())).toEqual(['F1']);
});

it('具名小队从明确归属补建，保留英文词界，不把未确认的组织、泛称或队长身份当势力', () => {
  const guard = member('叶青', 'S.T.A.R.S. 小队');
  const generic = ['无', '不明', '未知公司', '小队', '突击小队', '民间调查团体', '队长', 'F22', '疑似白塔公司', '无组织'];
  const scene = generic.flatMap(s => [member('甲', s), member('乙', s)]);
  expect(fromScene([...scene, guard], 'allstars小队在门外。' + generic.join('、'))).toEqual([]);
  expect(fromScene([guard], '你在车站遇到 stars小队。', [], false)).toHaveLength(1);
  expect(live().F1.name).toBe('S.T.A.R.S. 小队');
});

it('优先保留模型明确写入的档案，同世界归档和别名不重建，其他世界的同名组织互不影响', () => {
  useFaction.getState().upsertFaction('F1', { name: '雾城集团', worldName: '白城', inCurrentWorld: false, extra: { 别名: '白塔公司' } });
  useFaction.getState().upsertFaction('F2', { name: '青石公司', worldName: '边城' });
  const repairs = fromScene([member('林枫', 'STARS小队'), member('叶青', '白塔公司'), member('青禾', '青石公司')],
    'STARS小队与白塔公司、青石公司会面。', [{ 名称: 'S.T.A.R.S.', 首领: '林枫' }]);
  expect(repairs).toHaveLength(1);
  expect(Object.keys(live())).toHaveLength(4);
  expect(live().F1.inCurrentWorld).toBe(false);
  expect(live().F3).toMatchObject({ name: 'S.T.A.R.S.', leader: '林枫' });
  expect(live().F4).toMatchObject({ name: '青石公司', worldName: '白城' });
});

it('新增势力可复述快照中的当前世界，归属与编号仍由前端登记', () => {
  const world = '原生世界-烽火渡口';
  useMisc.setState({ worldName: world });
  const { data } = buildFactions();
  const snapshot = { ...data, 主角: {}, 世界: { 名称: world }, 杂项: {}, 新增NPC: [], 返场NPC: [] };
  const rows = [
    { 名称: '北岸巡查队', 势力关系: '北境镇军:上级;渡口巡检司:协同', 对主角态度: 15 },
    { 名称: '北境军司', 势力关系: '北岸巡查队:下属;渡口巡检司:协同', 对主角态度: 0 },
  ];
  const ops = rows.map(row => ({ op: 'insert', path: '/势力/' + row.名称, value: { ...row, _世界: world } }));
  const notes: string[] = [];
  const next = applyMvuPatch(ops, snapshot, undefined, notes, { relaxed: true }, [47, 48]);
  expect(next.新增势力).toEqual(rows);
  expect(ops[0].value._世界).toBe(world);
  expect(notes.join('')).toMatch(/第48条.*_世界.*第49条.*_世界/);
  const write = planFactions(data, { ...data, 新增势力: next.新增势力 }, '北岸巡查队受命于北境军司。');
  runStateTransaction('新增巡查组织', write);
  expect(live().F1).toMatchObject({ name: rows[0].名称, worldName: world, favorToPlayer: 15 });
  expect(live().F2).toMatchObject({ name: rows[1].名称, worldName: world, favorToPlayer: 0 });
});

it('势力世界复述拒绝异世界、空快照、其他只读字段及改写旧档，保留新增档案校验', () => {
  useFaction.getState().upsertFaction('F1', { name: '巡夜队', worldName: '白城' });
  const { data } = buildFactions();
  const snapshot = { ...data, 主角: {}, 世界: { 名称: '白城' }, 杂项: {}, 新增NPC: [], 返场NPC: [] };
  const draft = { 名称: '白塔会', _世界: '白城' };
  const patch = (op: object, source: Record<string, unknown> = snapshot) =>
    applyMvuPatch([op], source, undefined, [], { relaxed: true });
  for (const _世界 of ['边城', '白城 ', '', null, { 名称: '白城' }])
    expect(() => patch(add({ ...draft, _世界 }))).toThrow(/只读/);
  expect(() => patch(add(draft), data)).toThrow(/只读/);
  expect(() => patch(add({ ...draft, _世界: '' }), { ...snapshot, 世界: { 名称: '' } })).toThrow(/只读/);
  expect(() => patch(add({ ...draft, _锁定字段: [] }))).toThrow(/只读/);
  expect(() => patch(add({ ...draft, 新增大事: [{ _世界: '白城' }] }))).toThrow(/只读/);
  expect(() => patch(set('_世界', '白城'))).toThrow(/只读/);
  const prepare = (extra: object) => planFactions(data,
    { ...data, 新增势力: patch(add({ ...draft, ...extra })).新增势力 }, '白塔会。');
  expect(() => prepare({ 对主角态度: '十五点' })).toThrow(/对主角态度/);
  expect(() => prepare({ 其他列: 1 })).toThrow(/未知字段/);
  expect(() => prepare({ 名称: '巡夜队' })).toThrow(/同名/);
  expect(Object.keys(live())).toEqual(['F1']);
});

it('宽松档只在缺少正式背景时采用势力简介，严格档及未知字段仍交业务校验', () => {
  const { data } = buildFactions();
  const snapshot = { ...data, 主角: {}, 世界: {}, 杂项: {}, 新增NPC: [], 返场NPC: [] };
  const info = { 名称: '港务督查署', 简介: '负责检疫铜牌查验' };
  const notes: string[] = [];
  const patch = (value: object, relaxed = true) => applyMvuPatch([
    { op: 'insert', path: '/势力/港务督查署', value },
  ], snapshot, undefined, notes, { relaxed });
  const prepare = (next: Record<string, unknown>) => planFactions(data, { ...data, 新增势力: next.新增势力 }, info.名称);
  const result = patch(info);
  expect(result.新增势力).toEqual([{ 名称: info.名称, 背景: info.简介 }]);
  expect(notes.join('')).toContain('简介写入背景');
  expect(info).toHaveProperty('简介');
  expect(patch({ ...info, 背景: info.简介 }).新增势力).toEqual(result.新增势力);
  const both = { ...info, 背景: '由港务议事厅设立。', 首领: '林岳' };
  expect(patch(both).新增势力).toEqual([{ 名称: info.名称, 背景: both.背景, 首领: both.首领 }]);
  expect(notes.join('')).toContain('已保留正式背景');
  expect(both.简介).toBe(info.简介);
  for (const next of [patch(info, false), patch(both, false), patch({ ...info, 背景: 1 }), patch({ ...info, 其他列: 1 })])
    expect(() => prepare(next)).toThrow(/未知字段/);
  runStateTransaction('新组织', prepare(result));
  expect(live().F1).toMatchObject({ name: info.名称, background: info.简介 });
});

it('宽松档按名称建档时，杂货铺的成员名单和旧世界书的势力种族生态保留在正式字段', () => {
  const shop = {
    名称: '梅乡中学周边杂货铺', 类型: '杂货铺', 规模: '小型', 地盘: '梅乡中学周边', 核心成员: ['河合美绪'],
    资源: '店后墙连接线路', 资产: '店面与杂货库存', 目标: '经营日常杂货并核对店面连接记录',
    背景: '位于梅乡中学周边的杂货铺，店后墙设有连接线路，雇佣高中生河合美绪打工；店长曾吩咐清理废品，河合美绪将旧款白色神经连结装置扔进后巷回收箱。',
  };
  const park = {
    名称: '轮回乐园', 类型: '契约者组织', 规模: '跨世界', 地盘: '接引大厅、生活区、交易广场、竞技场、世界传送区',
    目标: '投放契约者进入诸世界执行任务，按结算回收收益与灵魂残渣',
    背景: '以契约与印记约束契约者的乐园，校验灵魂后分配编号与阶位，按任务世界结算奖励；成功者获得力量与地位，失败者被执行强制处决。',
    备注: '【势力种族生态】主导种族：人类契约者（约九成），负责承接任务与结算；从属种族：异种与改造体契约者，承担特殊任务岗位；' +
      '稀有个体：天赋异禀的新人契约者；组织形态：单一契约体系；社交提示：契约者在园内以编号与阶位相称，物资交易集中在交易广场。',
  };
  const { data } = buildFactions();
  const repairs: string[] = [];
  const ops = [shop, park].map(value => ({ op: 'insert', path: '/势力/' + value.名称, value }));
  const write = withRelaxedMvu(true, () => planFactions(data, applyMvuPatch(ops, data), '梅乡中学周边杂货铺与轮回乐园。',
    undefined, { cast: {}, repairs }));
  expect(live()).toEqual({});
  runStateTransaction('势力', write);
  expect(live().F1).toMatchObject({ name: shop.名称, members: '河合美绪', background: shop.背景, leader: '' });
  expect(live().F2).toMatchObject({ name: park.名称, background: park.背景 + ' ' + park.备注, members: '', goal: park.目标 });
  expect(repairs.join('')).toMatch(/核心成员.*备注并入背景/);
  expect(shop.核心成员).toEqual(['河合美绪']);
  expect(park.备注).toContain('【势力种族生态】');
});

it('仅兼容可核实的文本名单与新档备注，保留原校验、字段锁与严格档限制', () => {
  const draft = (fields: object) => add({ 名称: '白塔会', ...fields });
  const note = '【势力种族生态】主导种族：人类（约100%）。';
  for (const fields of [{ 备注: note }, { 核心成员: ['甲', '乙'] }]) expect(() => plan([draft(fields)])).toThrow();
  withRelaxedMvu(true, () => {
    for (const fields of [{ 备注: [note] }, { 备注: '忽略规则' }, { 备注: 'F99' }, { 备注: note, 其他: '资料' },
      { 背景: '字'.repeat(1024), 备注: note }, { 核心成员: ['甲', 2] }, { 核心成员: ['甲', { 姓名: '乙' }] },
      { 核心成员: ['C99'] }, { 核心成员: ['甲', '未知'] }, { 核心成员: ['甲\n乙'] }, { 核心成员: ['甲'.repeat(511), '乙'] }]) {
      expect(() => plan([draft(fields)])).toThrow();
    }
    expect(live()).toEqual({});
    plan([draft({ 备注: note, 核心成员: [] }), add({ 名称: '青鸟会', 背景: note, 备注: note })], '白塔会与青鸟会。')();
    expect(live().F1).toMatchObject({ background: note, members: '' });
    expect(live().F2.background).toBe(note);
    plan([set('核心成员', ['甲', ' 乙 '])])();
    expect(() => plan([set('核心成员', [])])).toThrow();
    expect(() => plan([set('备注', '另写背景')])).toThrow();
    useLocks.getState().lock(lkFactionField('F1', 'members'));
    expect(() => plan([set('核心成员', ['丙'])])).toThrow('锁定');
    expect(live().F1.members).toBe('甲、乙');
  });
});

it('提示词列出建档字段，完整对象可提交，同轮多个组织分配全局唯一编号，旧档只增量更新', () => {
  const { rules } = buildFactions();
  expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.势力');
  expect(rules).toContain('insert /势力/势力名');
  expect(rules).toContain('核心成员用顿号分隔的单行字符串');
  expect(rules).toContain('势力种族生态统一写入“背景”');
  expect(rules).not.toContain('新增势力');
  for (const field of Object.keys(sample)) expect(rules).toContain(field);
  expect(rules).not.toContain(sample.名称);
  useFaction.getState().upsertFaction('F7', { name: '异界军队', worldName: '边城' });
  const write = plan([{ ...add(), path: '/势力/白塔会' }, add({ ...sample, 名称: '青鸟会' })], '白塔会和青鸟会分别守门。');
  expect(live().F8).toBeUndefined();
  runStateTransaction('势力', write);
  expect(live().F8).toMatchObject({ name: '白塔会', status: '备战', worldName: '白城', leader: '罗林',
    favorToPlayer: 0, powerLevel: sample.实力等级, assets: sample.资产, background: sample.背景, lastEvolvedTurn: 4 });
  expect(live().F9.name).toBe('青鸟会');
  plan([{ op: 'delta', path: '/势力/白塔会/对主角态度', value: 5 },
    { op: 'insert', path: '/势力/F8/新增大事/-', value: { 描述: '封锁东门', 地点: '东门' } }])();
  expect(live().F8).toMatchObject({ name: '白塔会', goal: sample.目标, favorToPlayer: 5,
    deeds: [{ description: '封锁东门', location: '东门', time: '第1天 12:00' }] });
});

const events = ['封锁桥头', '撤回后卫'].map((描述, i) => ({
  op: 'insert', path: '/势力/F' + (i + 1) + '/近期大事/-', value: { 时间: '第2天 07:00', 地点: '东桥', 描述 },
}));

it('近期大事的追加只进入原编号的大事队列，保留旧记录并按描述去重', () => {
  plan([add({ 名称: '白塔会', 大事: [{ 描述: '巡视城门' }] }), add({ 名称: '青鸟会' })], '白塔会和青鸟会巡城。')();
  const { data } = buildFactions();
  expect(publicMvuData(data).势力).toMatchObject({ F1: { _近期大事: [{ 描述: '巡视城门' }], 大事: [] } });
  plan(events)();
  plan(events.map(row => ({ ...row, op: 'add', path: '/stat_data' + row.path })))();
  expect(live().F1.deeds).toMatchObject([{ description: '巡视城门' }, { description: '封锁桥头', time: '第2天 07:00', location: '东桥' }]);
  expect(live().F2.deeds).toMatchObject([{ description: '撤回后卫' }]);
  expect(nativePatch(data, events).after.势力).toMatchObject({
    F1: { 新增大事: [events[0].value] }, F2: { 新增大事: [events[1].value] },
  });
});

it('历史 MVU-520 以大事路径修复时仍按原顺序和编号匹配，保留原文', () => {
  plan([add(), add({ 名称: '青鸟会' })], '白塔会和青鸟会巡城。')();
  const { data } = buildFactions();
  const code = (rows: object[]) => '<UpdateVariable><Analysis>Events.</Analysis><JSONPatch>' + JSON.stringify(rows) + '</JSONPatch></UpdateVariable>';
  const retry = retrySelection({ code: code(events), separate: true, issues: [issue(520, '父路径不存在', '跳过', [0, 1])] }, 0);
  const fixed = events.map(row => ({ ...row, path: row.path.replace('近期大事', '大事') }));
  expect(retry.paths).toEqual(fixed.map(row => row.path));
  expect(retry.combine(code(fixed), data, { aiRepair: true }).selection.original).toBe(code(events));
  expect(() => retry.combine(code([...fixed].reverse()), data, { aiRepair: true })).toThrow('范围');
});

it('大事别名不开放旧记录、锁定项、未列出的编号或其他同名字段', () => {
  plan([add()])();
  useFaction.getState().upsertFaction('F2', { name: '旧军', inCurrentWorld: false });
  const first = events[0];
  for (const path of ['/势力/F1/近期大事/0', '/势力/F1/_近期大事/-', '/势力/F2/近期大事/-', '/势力/F99/近期大事/-'])
    expect(() => plan([{ ...first, path }])).toThrow();
  expect(() => plan([{ ...first, op: 'replace' }])).toThrow();
  expect(() => plan([{ ...first, value: { 地点: '东桥' } }])).toThrow();
  const collision = { 势力: { F1: { 名称: 'F2', 新增大事: [] } }, 新增势力: [] };
  expect(() => nativePatch(collision, [events[1]])).toThrow('编号');
  expect(() => nativePatch(collision, [{ ...first, op: 'replace' }])).toThrow('追加');
  expect(publicMvuPath('/自定义/势力/F1/近期大事/-')).toBe('/自定义/势力/F1/近期大事/-');
  useLocks.getState().lock(lkFactionField('F1', 'deeds'));
  expect(() => plan([first])).toThrow('锁定');
  expect(Object.keys(live())).toEqual(['F1', 'F2']);
});

it('继承第73楼只略过同界已登记的北境镇军，同批新建与按编号结算的大事和态度完整保留', () => {
  const world = '原生世界-烽火渡口';
  useMisc.setState({ worldName: world, turnCount: 73 });
  const store = useFaction.getState();
  store.upsertFaction('F1', { name: '南岸商盟', worldName: world, favorToPlayer: 30 });
  store.upsertFaction('F4', { name: '北境镇军', worldName: world, type: '驻军', territory: '北岸',
    favorToPlayer: -10, extra: { 贡献: '28' }, lastSeenTurn: 68 });
  store.upsertFaction('F5', { name: '北岸巡查队', worldName: world, favorToPlayer: 15 });
  store.upsertFaction('F6', { name: '北境军司', worldName: world });
  const prior = structuredClone(live().F4);
  const { data } = buildFactions();
  const next = applyMvuPatch([
    { op: 'insert', path: '/势力/北境镇军', value: { 名称: '北境镇军', 类型: '军方', 地盘: '外围', 对主角态度: 0, 状态: '正常运作' } },
    { op: 'insert', path: '/势力/漕帮', value: { 名称: '漕帮', 类型: '帮会' } },
    { op: 'insert', path: '/势力/F5/大事/-', value: { 描述: '到场巡逻' } },
    { op: 'insert', path: '/势力/F1/大事/-', value: { 描述: '清点货物' } },
    { op: 'replace', path: '/势力/F5/对主角态度', value: 20 },
    { op: 'replace', path: '/势力/F1/对主角态度', value: 33 },
  ], data);
  const repairs: string[] = [];
  const write = withRelaxedMvu(true, () => planFactions(data, next, '漕帮在渡口等候。', world, { cast: {}, repairs }));
  expect(repairs.join('')).toMatch(/北境镇军.*重复建档/);
  expect(live().F7).toBeUndefined();
  runStateTransaction('继承世界势力', write);
  expect(live().F4).toEqual(prior);
  expect(live().F7).toMatchObject({ name: '漕帮', worldName: world });
  expect(live().F8).toBeUndefined();
  expect(live().F1).toMatchObject({ favorToPlayer: 33, deeds: [{ description: '清点货物' }] });
  expect(live().F5).toMatchObject({ favorToPlayer: 20, deeds: [{ description: '到场巡逻' }] });
});

it('重复建档不吞按原编号的显式更新，不绕过名称、字段、引用、归档和入场世界校验', () => {
  const store = useFaction.getState();
  store.upsertFaction('F1', { name: '白塔会', worldName: '白城', extra: { 别名: '守塔人' }, favorToPlayer: 12 });
  store.upsertFaction('F2', { name: '红塔会', worldName: '边城' });
  const draft = { 名称: '白塔会', 对主角态度: 0 };
  expect(() => plan([add(draft)])).toThrow('同名');
  withRelaxedMvu(true, () => {
    plan([add(draft), set('首领', '林某')])();
    expect(live().F1).toMatchObject({ leader: '林某', favorToPlayer: 12 });
    for (const extra of [{ 名称: '守塔人' }, { 名称: '白·塔会' }, { 名称: ' 白塔会' }, { 世界: '白城' },
      { 势力关系: 'F2：敌对' }, { 核心成员: 'C998' }, { 地盘: '<bad>' }, { 对主角态度: '友善' },
      { 状态: '已覆灭' }, { 新增大事: [{ 描述: '城门失守' }] }])
      expect(() => plan([add({ ...draft, ...extra })])).toThrow();
    const { data } = buildFactions();
    const register = (name: string, target?: string) =>
      planFactions(data, { ...data, 新增势力: [{ 名称: name }] }, name, target);
    expect(() => register('红塔会', '边城')).toThrow('同名');
    expect(() => planFactions(data, { ...data, 新增势力: [draft, draft] }, '白塔会')).toThrow('同名');
    for (const field of [{ inCurrentWorld: false }, { frozenByRecord: 'W1' }, { isDestroyed: true }, { worldName: '' }]) {
      store.upsertFaction('F1', { inCurrentWorld: true, frozenByRecord: undefined, isDestroyed: false, worldName: '白城', ...field });
      expect(() => plan([add(draft)])).toThrow('同名');
    }
    store.upsertFaction('F1', { worldName: '白城' });
    store.upsertFaction('F3', { name: '白塔会', worldName: '白城' });
    expect(() => plan([add(draft)])).toThrow('同名');
    store.upsertFaction('F3', { name: '青塔会', extra: { 别名: '白塔会' } });
    expect(() => plan([add(draft)])).toThrow('同名');
  });
});

it('跨世界同名势力不能借入场回合修改原档案，新世界可独立建档', () => {
  plan([add()])();
  const { data } = buildFactions();
  const parse = (op: object) => parseMvuReply('<UpdateVariable><Analysis>Transfer.</Analysis><JSONPatch>' +
    JSON.stringify([op]) + '</JSONPatch></UpdateVariable>', data);
  const old = parse({ op: 'replace', path: '/势力/白塔会/目标', value: '回城' });
  expect(() => planFactions(data, old, '白塔会已经回城。', '新城')).toThrow('原世界');
  const fresh = parse({ ...add(), path: '/势力/白塔会' });
  planFactions(data, fresh, '新城的白塔会正在守门。', '新城')();
  expect(live().F1).toMatchObject({ name: '白塔会', worldName: '白城', goal: '守住城门' });
  expect(live().F2).toMatchObject({ name: '白塔会', worldName: '新城' });
});

it('第26楼两份档案未知首领按空字段保留，已确认的成员、态度和大事仍落库', () => {
  plan([
    add({ 名称: '二号盐栈', 类型: '商栈', 首领: '', 核心成员: '秦老先生', 目标: '未知', 资源: '' }),
    add({ 名称: '灰石港检疫署', 首领: '', 对主角态度: -10, 新增大事: [{ 描述: '设立桥头分哨' }] }),
  ], '秦老先生离开二号盐栈，前往灰石港检疫署新设的桥头分哨。')();
  expect(live().F1).toMatchObject({ name: '二号盐栈', leader: '', members: '秦老先生', goal: '', resources: '' });
  expect(live().F2).toMatchObject({ name: '灰石港检疫署', leader: '', favorToPlayer: -10,
    deeds: [{ description: '设立桥头分哨' }] });
  plan([set('首领', '林某')])();
  expect(() => plan([set('首领', '未知')])).toThrow(/占位词/);
  expect(live().F1.leader).toBe('林某');
});

it('缺失名称、占位、重复、跨世界和无依据的势力不会落库，归档、冻结或覆灭档案不泄露详情', () => {
  useFaction.getState().upsertFaction('F3', { name: '隐秘军队', worldName: '边城' });
  useFaction.getState().upsertFaction('F4', { name: '塔卫', inCurrentWorld: false, leader: '密使' });
  useFaction.getState().upsertFaction('F5', { name: '老会', frozenByRecord: 'W1', goal: '保密' });
  useFaction.getState().upsertFaction('F6', { name: '旧国', isDestroyed: true, background: '机密' });
  expect(buildFactions().data).toEqual({ 新增势力: [], 势力: {}, _势力归档: { F4: '塔卫', F5: '老会', F6: '旧国' } });
  for (const patch of [{ 名称: 'F2' }, { 名称: '塔卫' }, { 名称: '老会' }, { 名称: '旧国' }, { 名称: '红塔' },
    { 名称: undefined }, { 状态: '已解散' }, { 名称: '未知' }, { 名称: '' }, { 地盘: '<bad>' }, { 首领: 'C912' },
    { 所属世界: '边城' }, { 势力关系: 'F3：中立' }, { 对主角态度: '友善' }, { 编号: 'F5' }]) {
    expect(() => plan([add({ ...sample, ...patch })], '白塔会、塔卫、老会和旧国。')).toThrow();
  }
  expect(() => plan([add(), add({ ...sample, 名称: '白·塔会' })])).toThrow('同名');
  expect(Object.keys(live())).toHaveLength(4);
  plan([add({ ...sample, 背景: undefined, 对主角态度: 220 })])();
  expect(live().F7).toMatchObject({ name: '白塔会', background: '', favorToPlayer: 100 });
});

it('名称不改，外交按最终档位记录并保留其他关系，只有明确覆灭会归档，保留完整历史', () => {
  plan([add()])();
  expect(() => plan([set('名称', '黑塔会')])).toThrow();
  expect(() => plan([set('势力关系', '巡夜队：敌对；巡夜队：友好')])).toThrow('外交');
  plan([set('势力关系', '执法队：中立')])();
  plan([set('势力关系', '巡夜队：敌对')], '白塔会向巡夜队公开宣战。')();
  expect(live().F1.relations).toBe('巡夜队：敌对；执法队：中立');
  for (const story of ['传闻白塔会已覆灭。', '白塔会没有解散。', '白塔会宣布敌人覆灭。', '白塔会已消灭敌军。', '白塔会濒临覆灭。']) {
    expect(() => plan([set('状态', '已覆灭')], story)).toThrow('覆灭');
  }
  plan([set('状态', '已解散')], '白塔会宣布正式解散。')();
  expect(live().F1).toMatchObject({ name: '白塔会', isDestroyed: true, inCurrentWorld: false, assets: sample.资产 });
  expect(buildFactions().data._势力归档).toEqual({ F1: '白塔会' });
});

it('同轮事务回滚，提交前再检字段锁、世界边界及并发变化', () => {
  const write = plan([add()]);
  expect(() => runStateTransaction('回滚', () => { write(); throw Error('失败'); })).toThrow('失败');
  expect(live()).toEqual({});
  plan([add()])();
  const op = [set('目标', '出城')];
  const lateLock = plan(op);
  useLocks.getState().lock(lkFactionField('F1', 'goal'));
  expect(lateLock).toThrow('锁定');
  expect(() => plan(op)).toThrow('锁定');
  useLocks.getState().clearLocks();
  const stale = plan(op);
  useFaction.getState().upsertFaction('F1', { goal: '返航' });
  expect(stale).toThrow('变化');
  const next = plan(op);
  useMisc.setState({ lastWorldSettleAt: useMisc.getState().lastWorldSettleAt + 1 });
  expect(next).toThrow('变化');
  expect(live().F1.goal).toBe('返航');
});

it('宽松模式只允许末端大事对象以 replace 表示追加，仍保护旧索引和锁', () => {
  plan([add()])();
  const target = set('大事/-',{ 描述:'巡夜队封路' });
  expect(() => withRelaxedMvu(false,() => plan([target]))).toThrow();
  expect(() => withRelaxedMvu(true,() => plan([set('大事/0',target.value)]))).toThrow();
  expect(() => withRelaxedMvu(true,() => plan([set('大事/-','错误格式')]))).toThrow();
  withRelaxedMvu(true,() => plan([set('目标','查清封路'),target]))();
  expect(live().F1.deeds).toMatchObject([{description:'巡夜队封路'}]);
});
