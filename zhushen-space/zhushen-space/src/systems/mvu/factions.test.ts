import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useFaction } from '../../store/factionStore';
import { lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { runStateTransaction } from '../stateTransaction';
import { buildFactions, planFactions } from './factions';
import { applyMvuPatch, parseMvuReply } from './protocol';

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

it('锈潮港入场时只在宽松档将新势力的简介归入背景，歧义和未知字段仍交业务校验', () => {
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
  for (const next of [patch(info, false), patch({ ...info, 背景: '冲突' }), patch({ ...info, 其他列: 1 })])
    expect(() => prepare(next)).toThrow(/未知字段/);
  runStateTransaction('新组织', prepare(result));
  expect(live().F1).toMatchObject({ name: info.名称, background: info.简介 });
});

it('提示词列出建档字段，完整对象可提交，同轮多个组织分配全局唯一编号，旧档只增量更新', () => {
  const { rules } = buildFactions();
  expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.势力');
  expect(rules).toContain('insert /势力/势力名');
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
