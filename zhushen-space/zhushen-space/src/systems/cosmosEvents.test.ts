import { afterEach, beforeEach, expect, it } from 'vitest';
import type { WorldOption } from '../components/WorldSelector';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import { canCosmosInfluence, chooseCosmosTask } from './cosmosActions';
import { checkCosmosTask, cosmosWorldContext, cosmosWorldLines, cosmosStoryLines } from './cosmosConsequences';
import { serializeCosmosEvents } from './cosmosEvents';
import { settleCosmosEvolution } from './cosmosEvolution';
import { buildCosmosInjection } from './promptInjections';
import { rollbackEvoDomains } from './saveManager';
import { StateTransactionError } from './stateTransaction';
import { worldEntryText } from './worldEntry';
import { worldSelectionMessages } from './worldSelectionPrompt';

const seed = {
  name: '北境航路争夺', summary: '地精商会重启航标，守望乐园要求封存北线坐标。',
  factions: ['地精商会', '守望乐园'], worlds: ['风海大陆'], danger: '高', lead: 1,
  paths: [
    { title: '护送首航', goal: '护送地精商会的首航船队抵达北境港', outcome: '北线复航，商会重开通往北境的商路。', effect: '北境港恢复通航，商船开放搭乘。' },
    { title: '封存坐标', goal: '将北境航道坐标交给守望乐园的监察员', outcome: '守望乐园接管航标，商船暂时改道。', effect: '北境港封锁，商船只能绕行西岸。' },
  ],
};
const completed = '【虚空委托·护送首航】已完成，护送地精商会的首航船队抵达北境港。';
const board = useCosmos.getState(), misc = useMisc.getState(), player = usePlayer.getState();
const mode = useVariableMode.getState(), records = useWorldRecord.getState();
const state = useCosmos.getState;
const current = () => state().events[0];
const story = (mvu = false) => buildCosmosInjection(mvu).map(m => m.content).join('\n');
function advance(turn: number, events: unknown[] = [], narrative = '') {
  useMisc.setState({ turnCount: turn });
  return settleCosmosEvolution({ turn, current: () => true }, { events }, narrative);
}
function until(turn: number) {
  for (let i = current().lastTurn + 1; i <= turn; i++) advance(i);
}
function accept() {
  advance(2, [seed]);
  expect(chooseCosmosTask(current().id, 0)).toBe(true);
}

beforeEach(() => {
  board.seedFromCanon();
  board.setSettings({ enabled: true, mvuEnabled: true, seedMode: 'canon', participationGate: 'manual', participationUnlocked: true });
  useMisc.setState({ turnCount: 2, worldName: '轮回乐园' });
  player.setProfile({ level: 1, homeParadise: '轮回乐园' });
});
afterEach(() => {
  useCosmos.setState(board, true);
  usePlayer.setState(player, true);
  useMisc.setState(misc, true);
  useVariableMode.setState(mode, true);
  useWorldRecord.setState(records, true);
});

it('回复不能代接、直接收束、重复建档或重复推进，同一轮最多新增一件', () => {
  advance(2, [{ ...seed, taskState: '已完成', progress: 100, selected: 1, stage: '已结束' },
    { ...seed, name: '第二件事', summary: '另一条航道发生了变化。' }]);
  expect(state().events).toHaveLength(1);
  expect(current()).toMatchObject({ stage: '酝酿', progress: 0, taskState: '可接取' });
  expect(state().news[0].events?.[0].id).toBe(current().id);
  advance(2, [seed]);
  settleCosmosEvolution({ turn: 3, current: () => false }, { events: [seed] });
  settleCosmosEvolution({ turn: 3, current: () => true }, null);
  expect(current().progress).toBe(0);
  const node = '北线得到三支护航舰队的支持。';
  advance(3, [{ name: seed.name, node, lead: 0 }]);
  advance(4, [{ name: seed.name, node, lead: 1 }]);
  expect(current()).toMatchObject({ progress: 40, stage: '升级', lead: 0 });
  expect(cosmosWorldContext(['风海大陆'])).toContain(node);
  until(7);
  expect(current()).toMatchObject({ stage: '已结束', progress: 100, taskState: '已过期', outcome: seed.paths[0].outcome });
  advance(8, [seed]);
  expect(state().events).toHaveLength(1);
  expect(state().entities.filter(e => e.deeds.some(d => d.eventId === current().id))).toHaveLength(2);
  expect(chooseCosmosTask(current().id, 0)).toBe(false);
});

it('拒绝不存在的对手、相同路线、多句或过长目标，空白起步不凭空扩充世界', () => {
  const [a, b] = seed.paths;
  advance(2, [null, {}, { ...seed, factions: ['地精商会', '虚构商会'] }, { ...seed, paths: [a, a] },
    { ...seed, paths: [{ ...a, goal: a.goal + '。再去沙海。' }, b] },
    { ...seed, paths: [{ ...a, goal: a.goal.repeat(10) }, b] }]);
  expect(state().events).toEqual([]);
  board.setSettings({ seedMode: 'blank' });
  // 切换种子选项不会删除已知世界。这里模拟只认识两个势力、还没听过风海大陆的新档。
  board.seedEntities(state().entities.filter(e => seed.factions.includes(e.name)), true);
  advance(3, [seed], '我看见了悬赏告示。');
  expect(state().events).toEqual([]);
  advance(4, [seed], '我看见了地精商会的告示。');
  expect(current().worlds).toEqual([]);
});

it('多世界选卡为靠后的世界保留完整进展，三件长摘要不会被截在句中', () => {
  const worlds = ['风海大陆', '天穹港', '黎明要塞'];
  for (let turn = 2; turn <= 4; turn++) {
    advance(turn, [{ ...seed, worlds, name: seed.name + turn, summary: '风暴'.repeat(80) + turn + '号港口尚未封锁。' }]);
  }
  const ctx = cosmosWorldContext(worlds);
  for (const name of worlds) expect(ctx).toContain(name + '：');
  expect(ctx.endsWith('号港口尚未封锁。')).toBe(true);
  const [local] = cosmosStoryLines(state().events, '风海大陆', '轮回乐园');
  expect(local.match(/号港口尚未封锁。/g)).toHaveLength(3);
});

it('同时最多三场，重叠事件只能持有一份委托，放弃不准改投且不会泄露私人记录', () => {
  accept();
  const first = current().id;
  for (let i = 3; i <= 5; i++) advance(i, [{ ...seed, name: seed.name + i, summary: seed.summary + i }]);
  expect(state().events).toHaveLength(3);
  expect(chooseCosmosTask(current().id, 0)).toBe(false);
  expect(chooseCosmosTask(first, null)).toBe(true);
  expect(chooseCosmosTask(first, 1)).toBe(false);
  expect(chooseCosmosTask(current().id, -1)).toBe(false);
  expect(chooseCosmosTask(current().id, 1)).toBe(true);
  expect(serializeCosmosEvents(state().events)).not.toMatch(/已接取委托|已放弃委托/);
  checkCosmosTask(6, completed, false);
  expect(current().taskState).toBe('进行中');
  until(7);
  expect(state().events.find(e => e.id === first)).toMatchObject({ taskState: '已放弃', outcome: seed.paths[1].outcome });
});

it('跨世界委托仅验收接取后的新正文，截止回合仍可改变结局', () => {
  accept();
  checkCosmosTask(2, completed, true);
  useMisc.setState({ worldName: '风海大陆' });
  for (const mvu of [false, true]) {
    expect(story(mvu)).toContain('【跨世界虚空委托】');
    expect(story(mvu)).not.toMatch(/封存坐标|北线复航|商船只能绕行/);
  }
  checkCosmosTask(3, '你尝试护送，但没有抵达北境港。', true);
  until(6);
  expect(current()).toMatchObject({ taskState: '进行中', stage: '临界', progress: 80 });
  checkCosmosTask(7, completed, true);
  checkCosmosTask(7, completed, true);
  expect(current().timeline.filter(n => n.text.includes('已完成'))).toHaveLength(1);
  advance(7, [{ name: seed.name, node: '巡查队已部署完毕。', lead: 1 }]);
  expect(current()).toMatchObject({ taskState: '已完成', evidence: completed, influence: true, finishedTurn: 7, consequence: seed.paths[0].effect });
  expect(state().news[0].digest).toContain(seed.paths[0].outcome);
  expect(story(true)).toContain('你曾完成「护送首航」');
  expect(story(true)).not.toContain('【跨世界虚空委托】');
});

it('低阶协助只记入个人履历，解锁以验收时为准，不追改旧贡献', () => {
  board.setSettings({ participationGate: 'auto', participationUnlocked: false });
  const { settings } = state();
  expect(canCosmosInfluence(settings, 49, 60)).toBe(false);
  expect(canCosmosInfluence(settings, 50, 1)).toBe(true);
  expect(canCosmosInfluence(settings, 1, 61)).toBe(true);
  expect(canCosmosInfluence({ ...settings, participationGate: 'off', participationUnlocked: true }, 50, 61)).toBe(false);
  accept();
  checkCosmosTask(3, completed, false);
  board.setSettings({ participationUnlocked: true });
  until(7);
  expect(current()).toMatchObject({ taskState: '已完成', influence: false, consequence: seed.paths[1].effect });
  expect(cosmosWorldLines(state().events, '风海大陆')[0]).toContain('你曾完成');
  expect(cosmosWorldContext(['风海大陆'])).not.toContain('你曾完成');
});

it('普通和 MVU 使用同一实际后果，按全名匹配，返园支持其他母园和专属房间', () => {
  advance(2, [{ ...seed, factions: ['轮回乐园', '守望乐园'] }]);
  until(7);
  const { outcome, effect } = seed.paths[1];
  const ctx = { tier: '四', leisure: false, home: '轮回乐园', books: [], systemPrompt: '' };
  const selection = (leisure: boolean) => worldSelectionMessages({ ...ctx, leisure }, ['风海大陆'], [])[1].content;
  expect(selection(false)).toContain(effect);
  expect(selection(true)).not.toContain(effect);
  expect(worldEntryText({ name: '风海·大陆' } as WorldOption)).toContain(effect);
  expect(worldEntryText({ name: '风海大陆', worldType: '休闲世界' } as WorldOption)).not.toContain(effect);
  expect(cosmosWorldLines(state().events, '风海大陆外传')).toEqual([]);
  for (const mvu of [false, true]) {
    useMisc.setState({ worldName: '风海大陆外传' });
    expect(story(mvu)).not.toContain(outcome);
    useMisc.setState({ worldName: '风海大陆' });
    expect(story(mvu)).toContain(effect);
    expect(story(mvu)).not.toContain(seed.paths[0].effect);
  }
  const id = records.activateWorld({ name: '风海大陆', tier: '四', turn: 8 });
  records.updateRecord(id, { cardSnapshot: { worldType: '休闲世界' } });
  expect(story(true)).not.toContain(effect);
  for (const w of ['专属房间', '天启乐园', '轮回乐园']) expect(cosmosStoryLines(state().events, w, '天启乐园')[0]).toContain(outcome);
});

it('MVU 独立开关关闭时不显示、不验收，暂停期间不能接取或放弃', () => {
  mode.setMode('mvu');
  accept();
  board.setSettings({ mvuEnabled: false });
  expect(cosmosWorldContext(['风海大陆'])).toBe('');
  expect(chooseCosmosTask(current().id, null)).toBe(false);
  checkCosmosTask(3, completed, true);
  expect(current().taskState).toBe('进行中');
  expect(story(true)).toBe('');
  board.setSettings({ enabled: false });
  checkCosmosTask(4, completed, false);
  expect(current().taskState).toBe('进行中');
});

it('落幕写入失败时恢复整个棋盘，读旧档清空新事件，读新档可续做', () => {
  accept();
  until(6);
  const before = state();
  useCosmos.setState({ appendDeed: (name, deed) => { board.appendDeed(name, deed); throw Error('写入失败'); } });
  expect(() => advance(7)).toThrow(StateTransactionError);
  expect(state().events).toBe(before.events);
  expect(state().entities).toBe(before.entities);
  expect(state().news).toBe(before.news);
  const merge = useCosmos.persist.getOptions().merge!;
  expect(merge(JSON.parse(JSON.stringify(before)), board).events).toEqual(before.events);
  expect(merge({ entities: [] }, before).events).toEqual([]);
  rollbackEvoDomains({ turn: 1, stores: { 'drpg-cosmos': JSON.stringify({ state: { entities: [] } }) } });
  expect(state().events).toEqual([]);
});
