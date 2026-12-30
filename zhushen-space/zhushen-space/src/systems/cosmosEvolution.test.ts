import { afterEach, expect, it, vi } from 'vitest';
import { COSMOS_NEWS_LIMIT, useCosmos } from '../store/cosmosStore';
import { buildCosmosInjection } from './promptInjections';
import { rollbackEvoDomains } from './saveManager';
import { usePlayer } from '../store/playerStore';
import { prepareCosmosEvolution, settleCosmosEvolution } from './cosmosEvolution';
import { StateTransactionError } from './stateTransaction';

const cosmos = useCosmos.getState();
const player = usePlayer.getState();
const guard = { turn: 50, current: () => true };
const reply = {
  eras: [{ 名称: '星火时代', 脉络: { 干预方向: '推动', 干预强度: '高', 描述: '火种重现' }, pct: 99 }],
  entities: [
    { name: '「云海」[乐园·优先级1]', deeds: [{ desc: '重启航道' }] },
    { name: '雪山', status: '复苏' },
  ],
  digest: '航路开放',
};

afterEach(() => {
  vi.restoreAllMocks();
  useCosmos.setState(cosmos, true);
  usePlayer.setState(player, true);
});

function prepareBoard() {
  player.setProfile({ homeParadise: '自定义乐园', level: 1 });
  cosmos.setSettings({ enabled: true, participationGate: 'auto', participationUnlocked: false, seedMode: 'canon' });
  cosmos.setPresetEntries([{
    identifier: 'ctx', name: '测试', enabled: true, role: 'system',
    content: '${cosmos_snapshot}\n${turn}\n${story_text}\n${participation}',
  }], '测试');
}

it('本地棋盘按设定播种，主角母园和参与门槛先于本轮请求生效', () => {
  prepareBoard();
  const prompt = prepareCosmosEvolution(guard, '正文标记', '时代规则', true)!;
  expect(prompt).toContain('自定义乐园');
  expect(prompt).toContain('50\n正文标记\n【参与状态】已解锁');
  expect(prompt).toContain('时代规则');
  const state = useCosmos.getState();
  expect(state.seeded).toBe(true);
  expect(state.settings.participationUnlocked).toBe(true);
  expect(state.entities.find(e => e.name === '自定义乐园')).toMatchObject({ isPlayerKnown: true, towardParadise: '主角所属母园' });
});

it('自动解锁写入失败时，本次初始播种和新增母园一同撤销', () => {
  prepareBoard();
  useCosmos.setState({ setSettings: patch => { cosmos.setSettings(patch); throw new Error('门槛写入失败'); } });
  const before = useCosmos.getState();
  expect(() => prepareCosmosEvolution(guard, '正文', '规则', true)).toThrow(StateTransactionError);
  expect(useCosmos.getState()).toBe(before);
});

it('时代按干预强度推进，实体按裸名更新、记录回合，返回对应摘要', () => {
  cosmos.seedEntities([{ name: '云海', category: '乐园', id: 'existing' }]);
  expect(settleCosmosEvolution(guard, reply)).toEqual({
    n: 2, digest: '航路开放',
  });
  const { entities, eras, news } = useCosmos.getState();
  expect(news).toMatchObject([{ turn: 50, digest: '航路开放',
    items: [{ name: '云海', text: '重启航道' }, { name: '雪山', change: '首次记录 · 复苏' }],
    eras: [expect.stringContaining('星火时代')] }]);
  expect(entities).toMatchObject([
    { name: '云海', id: 'existing', lastEvolvedTurn: 50, deeds: [{ desc: '重启航道' }] },
    { name: '雪山', status: '复苏', lastEvolvedTurn: 50 },
  ]);
  expect(eras).toMatchObject([{ name: '星火时代', pct: 6, phase: '萌芽', chain: [{ desc: '火种重现' }] }]);
});

it.each(['时代', '实体回合', '合并去重'])('%s 写入失败时恢复整批，临界事件通知也应取消', step => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  cosmos.seedEntities([{ name: '云海', id: 'existing' }]);
  cosmos.setEras([{ name: '星火时代', pct: 78, phase: '发展', drivers: '', blockers: '', desc: '', chain: [] }]);
  if (step === '时代') useCosmos.setState({ setEras: list => { cosmos.setEras(list); throw Error(step); } });
  if (step === '实体回合') useCosmos.setState({ markEvolved: (name, turn) => {
    cosmos.markEvolved(name, turn);
    if (name === '雪山') throw Error(step);
  } });
  if (step === '合并去重') useCosmos.setState({ dedupeEntities: () => { cosmos.dedupeEntities(); throw Error(step); } });
  const before = useCosmos.getState();
  expect(() => settleCosmosEvolution(guard, reply)).toThrow(StateTransactionError);
  expect(useCosmos.getState()).toBe(before);
  expect(log).not.toHaveBeenCalledWith(expect.stringContaining('派生临界事件'));
  useCosmos.setState({ setEras: cosmos.setEras, markEvolved: cosmos.markEvolved, dedupeEntities: cosmos.dedupeEntities });
  settleCosmosEvolution(guard, reply);
  expect(useCosmos.getState().eras[0]).toMatchObject({ pct: 84, phase: '临界', criticalEvent: '星火时代·存亡之辩' });
  expect(log).toHaveBeenCalledWith(expect.stringContaining('派生临界事件'));
});

it('同轮重算替代旧请求时，旧请求不能初始化棋盘或让时代再推进一次', () => {
  prepareBoard();
  let version = 1;
  const old = { turn: 50, current: () => version === 1 };
  version++;
  const before = useCosmos.getState();
  expect(prepareCosmosEvolution(old, '正文', '规则', true)).toBeUndefined();
  expect(useCosmos.getState()).toBe(before);
  settleCosmosEvolution(guard, reply);
  const committed = useCosmos.getState();
  expect(settleCosmosEvolution(old, reply)).toBeUndefined();
  expect(useCosmos.getState()).toBe(committed);
});

it('空白棋盘从自选母园和正文起步，过滤预设中的原著事件和无依据的新势力', () => {
  player.setProfile({ homeParadise: '星海乐园' });
  cosmos.setSettings({ enabled: true, seedMode: 'blank' });
  const narrative = '船长向我介绍「云海」一族，航道终于重开。';
  const prompt = prepareCosmosEvolution(guard, narrative, '时代', true)!;
  expect(prompt).toContain('【空白起步】');
  expect(prompt).toContain('星海乐园');
  expect(prompt).not.toContain('曙光乐园');
  expect(useCosmos.getState().entities.map(e => e.name)).toEqual(['星海乐园']);
  settleCosmosEvolution(guard, { ...reply, digest: '雪山已复苏' }, narrative);
  const s = useCosmos.getState();
  expect(s.seeded).toBe(true);
  expect(s.entities.map(e => e.name)).toEqual(['星海乐园', '云海']);
  expect(JSON.stringify(s.news)).not.toContain('雪山');
  expect(s.news[0].items).toMatchObject([{ name: '云海', text: '重启航道' }]);
});

it('空白开局没有正文依据时不凭空建立势力、时代与快讯', () => {
  cosmos.setSettings({ enabled: true, seedMode: 'blank' });
  prepareCosmosEvolution(guard, '休息。', '时代', true);
  settleCosmosEvolution(guard, reply, '休息。');
  expect(useCosmos.getState()).toMatchObject({ entities: [{ category: '乐园' }], eras: [], news: [] });
});

it('MVU 只给开启后的已知动态，不透露未知势力或计划，旧档默认不增加上下文', () => {
  cosmos.setSettings({ enabled: true });
  cosmos.seedEntities([
    { name: '明灯', isPlayerKnown: true, deeds: [{ desc: '北境已开航' }], goal: '秘密夺权' },
    { name: '暗星', deeds: [{ desc: '准备封锁' }] },
  ]);
  expect(buildCosmosInjection(true)).toEqual([]);
  cosmos.setSettings({ mvuEnabled: true });
  const block = buildCosmosInjection(true)[0].content;
  expect(block).toContain('北境已开航');
  expect(block).not.toMatch(/暗星|秘密夺权|准备封锁/);
  cosmos.setSettings({ enabled: false });
  expect(buildCosmosInjection(true)).toEqual([]);
});

it('快讯记录实际变化和原有位次，重复回包不重复播报，重建清除本局记录', () => {
  cosmos.seedEntities([{ name: '云海', category: '乐园', rank: 4, status: '困顿', isPlayerKnown: true }]);
  const event = { entities: [{ name: '云海', status: '复苏', rank: 3, deeds: [{ desc: '重开港口' }] }] };
  settleCosmosEvolution(guard, event);
  settleCosmosEvolution({ ...guard, turn: 51 }, event);
  expect(useCosmos.getState().news).toMatchObject([{ items: [
    { name: '云海', change: '困顿 → 复苏 · 第4 → 第3', text: '重开港口', relevant: true },
  ] }]);
  for (let n = 0; n < COSMOS_NEWS_LIMIT; n++)
    settleCosmosEvolution({ ...guard, turn: n + 52 }, { entities: [{ name: '云海', goal: '护航' + n }] });
  expect(useCosmos.getState().news).toHaveLength(COSMOS_NEWS_LIMIT);
  expect(useCosmos.getState().news.at(-1)?.turn).toBe(52);
  cosmos.seedFromCanon();
  expect(useCosmos.getState().news).toEqual([]);
});

it('时代裁决随档保留，能供后续推演和常规正文读取，旧快照回滚不会混入未来快讯', () => {
  cosmos.setSettings({ enabled: true });
  cosmos.seedEntities([{ name: '轮回乐园', isPlayerKnown: true }]);
  cosmos.setEras([{ name: '星火时代', phase: '临界', pct: 96, criticalEvent: '决战',
    drivers: '', blockers: '', desc: '', chain: [] }]);
  settleCosmosEvolution(guard, { eras: reply.eras });
  const state = useCosmos.getState();
  expect(state.eras).toEqual([]);
  expect(state.eraHistory).toMatchObject([{ verdict: 'settle', name: '星火时代', turn: 50 }]);
  expect(state.news[0].eras[0]).toContain('定鼎');
  expect(prepareCosmosEvolution({ ...guard, turn: 51 }, '返园', '规则', true)).toContain('近期时代裁决');
  expect(buildCosmosInjection()[0].content).toContain('星火时代');
  const old = { entities: state.entities, seeded: true, settings: { enabled: true } };
  const restored = useCosmos.persist.getOptions().merge!(old, state);
  expect(restored).toMatchObject({ eraHistory: [], news: [], settings: { mvuEnabled: false } });
  rollbackEvoDomains({ turn: 49, stores: { 'drpg-cosmos': JSON.stringify({ state: old }) } });
  expect(useCosmos.getState()).toMatchObject({ eraHistory: [], news: [], eras: [] });
});
