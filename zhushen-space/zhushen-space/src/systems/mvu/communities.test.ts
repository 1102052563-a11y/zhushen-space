import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useTeam } from '../../store/adventureTeamStore';
import { useCosmos } from '../../store/cosmosStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useTerritory } from '../../store/territoryStore';
import { runStateTransaction } from '../stateTransaction';
import { buildCommunities, planCommunities } from './communities';
import { parseMvuReply } from './protocol';

const original = [useTerritory, useTeam, useCosmos, useMisc, useNpc].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
beforeEach(() => {
  useMisc.setState({ worldName: '轮回乐园', worldTime: '第3天 09:00', turnCount: 9 });
  useTerritory.getState().clearTerritory();
  useTeam.getState().clearTeam();
  useCosmos.getState().clearCosmos();
  useNpc.setState({ npcs: {} });
});
afterEach(() => original.forEach(restore => restore()));
const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'insert', path: path + '/-', value });
const building = { 名称: '药房', 外观: '白石拱顶', 效果: '提供配药工作台', 说明: '沿墙设药柜' };
const claim = [set('/领地/开辟', true), set('/领地/名称', '白堡'), set('/领地/外观', '白色城堡'), add('/领地/新增建筑', building)];
const establish = [set('/冒险团/建立', true), set('/冒险团/名称', '远星')];
const story = '你在轮回乐园获得名为白堡的永久基地，建成药房。你正式建立远星永久冒险团。';
function plan(ops: object[], narrative = story) {
  const { data } = buildCommunities();
  const next = parseMvuReply('正文<UpdateVariable><Analysis>Communities</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', data);
  return planCommunities(data, next, narrative);
}

it('同轮开辟永久领地、建造完整建筑及建立冒险团，沿用原来的考核流程与进度结算', () => {
  expect(load('变量更新规则:\n' + buildCommunities().rules)).toHaveProperty('变量更新规则.万族');
  const writes = plan([...claim, ...establish, set('/领地/增加进度', 15), add('/冒险团/新增大事', { 描述: '正式建团' })]);
  expect(useTerritory.getState().unlocked).toBe(false);
  runStateTransaction('团体', writes);
  expect(useTerritory.getState()).toMatchObject({ unlocked: true, name: '白堡', buildProgress: 15, buildings: [
    { name: '药房', appearance: building.外观, effect: building.效果, description: building.说明, level: 1 },
  ] });
  expect(useTeam.getState()).toMatchObject({ established: true, name: '远星', rank: 'E', assessment: { pending: true, isEstablish: true },
    deeds: [{ description: '正式建团', time: '第3天 09:00' }] });
  const id = useTerritory.getState().buildings[0].id;
  plan([set('/领地/建筑/' + id + '/等级', 2), set('/冒险团/增加经验', 10), set('/冒险团/增加活跃度', 3)],
    '白堡的药房升级。远星冒险团完成任务。')();
  expect(useTerritory.getState().buildings[0].level).toBe(2);
  expect(useTeam.getState()).toMatchObject({ teamExp: 10, activity: 53, assessment: { pending: true } });
  for (const op of [set('/领地/建筑/' + id + '/外观', '改写'), add('/领地/新增建筑', building), set('/领地/开辟', true),
    set('/冒险团/建立', true), set('/冒险团/名称', '别团'), set('/冒险团/增加经验', 31)]) expect(() => plan([op])).toThrow();
});

it('委托、计划、借宿、临时队伍和加入他人团不能自动创建，跨世界与手动仓库操作受保护', () => {
  for (const narrative of ['你计划获得名为白堡的基地，建成药房。', '你没有获得白堡基地，建成药房。', '你获得白堡临时基地，建成药房。']) {
    expect(() => plan(claim, narrative)).toThrow();
  }
  for (const narrative of ['你正式加入远星冒险团。', '你建立临时远星冒险团。', '你打算正式建立远星永久冒险团。',
    '你目睹许文正式建立远星永久冒险团。', '许文在你面前正式建立远星永久冒险团。', '许文请你正式建立远星永久冒险团。']) {
    expect(() => plan(establish, narrative)).toThrow();
  }
  expect(() => plan([...claim, { op: 'insert', path: '/领地/仓库', value: [] }])).toThrow();
  useMisc.setState({ worldName: '雪山' });
  expect(() => plan(claim)).toThrow();
  expect(useTerritory.getState().unlocked).toBe(false);
  expect(useTeam.getState().established).toBe(false);
});

it('仅正文明确加入的在场人物可被关联，团队效果和原团长不可冒领或改写', () => {
  plan([...claim, ...establish])();
  useNpc.getState().upsertNpc('C1', { name: '云青', onScene: true, npcTag: '契约者' });
  const member = { 编号: 'C1', 职务: '斥候', 备注: '夜间巡逻' };
  const text = '云青加入远星冒险团。远星冒险团解锁协作增益。';
  const join = add('/冒险团/新增成员', member);
  plan([join, add('/冒险团/新增效果', { 名称: '协作', 说明: '战斗同步', 来源: '团体契约' })], text)();
  expect(useTeam.getState().members).toMatchObject([{ id: 'C1', role: '斥候', note: '夜间巡逻' }]);
  expect(() => plan([join], text)).toThrow('重复');
  expect(() => plan([add('/领地/新增成员', member)], text)).toThrow();
  plan([add('/领地/新增成员', member)], '云青加入白堡基地。')();
  expect(useTerritory.getState().members).toMatchObject([{ id: 'C1', role: '斥候' }]);
  useTeam.getState().togglePerkLock('协作');
  expect(() => plan([set('/冒险团/效果/0/说明', '力量+99')], text)).toThrow('锁定');
  expect(() => plan([set('/冒险团/_团长', 'C1')], text)).toThrow();
  useNpc.getState().setScene('C1', false);
  expect(() => plan([set('/冒险团/成员/C1/职务', '先锋')], text)).toThrow('在场');
});

it('万族沿原有棋盘，未公开实体不入快照。保护参与门槛、乐园、排名及实体身份', () => {
  const fresh = { 名称: '雾裔', 类别: '种族', 状态: '稳固', 实力: '擅长隐匿', 疆域: '雾海', 资源: '雾晶', 目标: '守住航道',
    对乐园态度: '保持中立', 新增大事: ['雾裔关闭北航道，商船改道'] };
  const op = add('/万族/新增实体', fresh), narrative = '雾裔关闭北航道，商船改道。';
  expect(() => plan([op], narrative)).toThrow('棋盘');
  useCosmos.getState().upsertEntity({ id: 'co_home', name: '轮回乐园', category: '乐园', isPlayerKnown: true, rank: 1 });
  useCosmos.getState().upsertEntity({ name: '隐藏神灵', category: '神灵', isPlayerKnown: false });
  expect(JSON.stringify(buildCommunities().data)).not.toContain('隐藏神灵');
  plan([op], narrative)();
  const entity = useCosmos.getState().entities.find(e => e.name === '雾裔')!;
  expect(entity).toMatchObject({ isPlayerKnown: true, lastEvolvedTurn: 9, power: fresh.实力, deeds: [{ desc: fresh.新增大事[0] }] });
  const prefix = '/万族/实体/' + entity.id;
  plan([set(prefix + '/目标', '封锁航路'), add(prefix + '/新增关系', { 对象: '轮回乐园', 关系: '签约' })], '雾裔与轮回乐园签约。')();
  expect(useCosmos.getState().entities.find(e => e.id === entity.id)).toMatchObject({ goal: '封锁航路', relations: [{ target: '轮回乐园' }] });
  expect(() => plan([op], narrative)).toThrow('已存在');
  expect(() => plan([set(prefix + '/对乐园态度', '血盟')], narrative)).toThrow('未解锁');
  expect(() => plan([set('/万族/实体/co_home/状态', '覆灭')], '轮回乐园已覆灭。')).toThrow('乐园');
  expect(() => plan([set('/万族/实体/co_home/_排名', 7)], '轮回乐园位列第七。')).toThrow();
});

it('许可和档案变动后拒绝旧规划，外层事务能撤回两个模块的写入', () => {
  const stale = plan([...claim, ...establish]);
  useTeam.getState().setTeam({ name: '已改名' });
  expect(stale).toThrow('档案');
  const apply = plan([...claim, ...establish]);
  expect(() => runStateTransaction('回滚', () => { apply(); throw Error('中断'); })).toThrow('中断');
  expect(useTerritory.getState().unlocked).toBe(false);
  expect(useTeam.getState().established).toBe(false);
});
