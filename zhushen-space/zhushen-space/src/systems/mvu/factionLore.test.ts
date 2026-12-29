import { afterEach, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useFaction } from '../../store/factionStore';
import { useLocks, lkFactionField } from '../../store/lockStore';
import { captureContext, projectMvuContext } from './context';
import { buildMvuSnapshot } from './snapshot';
import { buildFactions, planFactions } from './factions';
import { factionFacts, factionLoreHint, mentionsFaction } from './factionLore';
import { withRelaxedMvu } from './relaxed';
import { runStateTransaction } from '../stateTransaction';

const stores = [useMisc, useFaction, useLocks].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
afterEach(() => stores.forEach(reset => reset()));
const film = '生化危机1', station = '2002年9月26日 蜂巢地下列车站';
const company = '保护伞公司';
const isaacs = '亚历山大·艾萨克斯';
const live = () => useFaction.getState().factions;

it.each([
  ['生化危机（游戏版）', '1998年7月，洋馆事件', 'S.T.A.R.S. 小队', '阿尔伯特·威斯克'],
  ['生化危机（游戏版）', '1998年7月，洋馆事件', 'Umbrella Corporation', '奥斯维尔·E·斯宾塞'],
  [film, station, company, isaacs],
  ['火影忍者', '晓组织初创时期', '晓', '弥彦'],
  ['火影忍者疾风传', '佩恩入侵木叶前', '晓组织', '佩恩'],
  ['咒术回战', '2018年6月', '东京都立咒术高等专门学校', '夜蛾正道'],
  ['咒术回战', '姐妹校交流会', '京都咒术高专', '乐岩寺嘉伸'],
])('%s · %s 核对 %s 首领', (world, scene, name, who) => {
  expect(factionFacts(world, scene, name).首领).toBe(who);
  expect(factionLoreHint(world, scene + '\n' + name)).toContain(who);
});

it('版本、阶段或组织层级不明时不套用负责人', () => {
  expect(factionFacts(film, '洋馆入口', company).首领).toBeUndefined();
  expect(factionFacts(film, station, '保护伞公司安保小队')).toEqual({});
  expect(factionFacts(film, station + ' 已经改写原作', company)).toEqual({});
  expect(factionFacts('火影忍者', '第四次忍界大战', '晓组织').首领).toBeUndefined();
  expect(factionFacts('咒术回战', '怀玉·玉折', '东京高专').首领).toBeUndefined();
  expect(factionLoreHint('白雾峡湾', station + company)).toBe('');
  expect(factionLoreHint(film, station + ' 蕾恩与队长同行')).toBe('');
  expect(factionLoreHint('咒术回战', '2018年6月 东京高专')).not.toContain('乐岩寺');
  expect(mentionsFaction('火影忍者', '晓', '拂晓时无人知晓。')).toBe(false);
});

it('精简和完整回合都只提供本世界相关资料，旧档单字晓由全名唤醒并沿用编号', () => {
  useMisc.setState({ worldName: '火影忍者', worldTime: '佩恩入侵木叶前一日 09:05', turnCount: 12 });
  useFaction.getState().upsertFaction('F3', { name: '晓', worldName: '火影忍者' });
  const base = buildMvuSnapshot();
  for (const phase of ['随正文','独立更新','重算'] as const) {
    const policy = captureContext(base.data);
    const view = projectMvuContext(base, '我留意晓组织。', '', phase, { ...policy, budget: phase === '重算' ? 3000 : 0 });
    expect(view.data.势力).toHaveProperty('F3');
    expect(view.prompt).toContain('首领为佩恩');
    expect(view.prompt).toContain('未出场也能填');
    expect(view.prompt).not.toContain('威斯克');
    expect(view.prompt).not.toContain('首领为弥彦');
  }
  const { data } = buildFactions();
  expect(() => planFactions(data, { ...data, 新增势力: [{ 名称: '晓组织' }] }, '晓组织现身。')).toThrow('同名势力');
});

it('旧档两位在场土著只写公司归属也能补齐公司资料，不把现场队长当首领', () => {
  useMisc.setState({ worldName: film, worldTime: station });
  const cast = { 在场NPC: Object.fromEntries(['詹姆斯','蕾恩'].map((姓名, i) => ['C' + i, {
    姓名, 在场: true, 类别: '土著', 身份: i ? '队员' : '安保小队队长', _归属世界: film, 附加信息: { 所属势力: company },
  }])) };
  const { data } = buildFactions();
  const repairs: string[] = [];
  const write = withRelaxedMvu(true, () => planFactions(data, data, '队长示意登车。', undefined, { cast, repairs }));
  expect(live()).toEqual({});
  runStateTransaction('补建公司', write);
  expect(live().F1).toMatchObject({ name: company, leader: isaacs, assets: '蜂巢地下研究设施', relations: '', favorToPlayer: 0 });
  expect(live().F1.members).not.toContain('詹姆斯');
  expect(repairs.join()).toContain('本世界设定补全');
});

it('原编号只补静态空栏，尊重本档、锁、隐藏记录、档案归属及事务回滚', () => {
  useMisc.setState({ worldName: film, worldTime: station });
  useFaction.getState().upsertFaction('F2', { name: company, leader: '本档新任负责人', worldName: film, favorToPlayer: -15 });
  useLocks.getState().lock(lkFactionField('F2', 'assets'));
  const { data } = buildFactions();
  const plan = (sent: object) => planFactions(data, data, '门上写着保护伞公司。', undefined, { cast: {}, repairs: [], sent: { ...sent } });
  plan({})();
  expect(live().F2.resources).toBe('');
  expect(() => runStateTransaction('中断', () => { plan(data)(); throw Error('撤销'); })).toThrow('撤销');
  expect(live().F2.resources).toBe('');
  plan(data)();
  expect(live().F2).toMatchObject({ leader: '本档新任负责人', assets: '', favorToPlayer: -15, resources: '安保部队、红后人工智能系统' });
});
