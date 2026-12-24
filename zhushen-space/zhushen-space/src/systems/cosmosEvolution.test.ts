import { afterEach, expect, it, vi } from 'vitest';
import { useCosmos } from '../store/cosmosStore';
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
    n: 2, digest: '航路开放', ticker: '航路开放　•　「云海」[乐园·优先级1]（重启航道）　•　雪山（复苏）',
  });
  const { entities, eras } = useCosmos.getState();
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
