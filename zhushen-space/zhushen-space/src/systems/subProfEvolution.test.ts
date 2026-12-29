import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { StateTransactionError } from './stateTransaction';
import { prepareSubProfEvolution, settleSubProfEvolution } from './subProfEvolution';

const characters = useCharacters.getState();
const tree = useSubProfTree.getState();
const guard = { current: () => true };
const reply = `<think><upstore>bumpRecipe("B1",{"prof":"制茶师","name":"雪茶","delta":40})</upstore></think>
<upstore>
bumpRecipe("B1",{"prof":"制茶师","name":"雪茶","delta":5})
addRecipe("B1",{"prof":"制茶师","name":"雪茶","id":"替换","progress":100,"output":"清明"})
addRecipe("B1",{"prof":"制茶师","name":"未学配方"})
addRecipe("C1",{"prof":"制茶师","name":"雪茶"})
bumpSubProf("B1",{"name":"制茶师","delta":50})
</upstore>`;

beforeEach(() => {
  characters.addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', progress: 10, materials: '茶叶', output: '微凉' });
});
afterEach(() => {
  useCharacters.setState(characters, true);
  useSubProfTree.setState(tree, true);
});

it('正文未涉及副职业且没有升档时跳过，提到配方或升档时准备请求', () => {
  expect(prepareSubProfEvolution('等候')).toBeUndefined();
  expect(prepareSubProfEvolution('泡一杯雪茶')).toMatchObject({ mentioned: true, tierUpProfs: [] });
  tree.addSubProfMastery('B1', '制茶师', 50);
  const plan = prepareSubProfEvolution('等候')!;
  expect(plan).toMatchObject({ mentioned: false, tierUpProfs: ['制茶师'] });
  expect(plan.userContent).toContain('制茶师::雪茶');
});

it('配方按当前档位的成长倍率累加，质变只更新已学配方并保留编号与熟练度', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const plan = prepareSubProfEvolution('你冲泡雪茶。')!;
  expect(settleSubProfEvolution(guard, plan, reply)).toBe(2);
  const { B1, C1 } = useCharacters.getState().characters;
  expect(C1).toBeUndefined();
  expect(B1.subProfessions).toMatchObject([{
    name: '制茶师', progress: 0,
    recipes: [{ id: 'R1', name: '雪茶', progress: 17, output: '清明', materials: '茶叶' }],
  }]);
  expect(useSubProfTree.getState().progress.B1.evoSeenTier).toEqual({ 制茶师: 1 });
  expect(prepareSubProfEvolution('等候')).toBeUndefined();
});

it.each(['配方更新', '升档标记'])('%s 写入后失败，配方和已处理档位都恢复，重试只累计一次', failure => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  if (failure === '配方更新') {
    useCharacters.setState({ addRecipe: (...args) => { characters.addRecipe(...args); throw Error(failure); } });
  } else {
    useSubProfTree.setState({ setEvoSeenTier: (...args) => { tree.setEvoSeenTier(...args); throw Error(failure); } });
  }
  const before = useCharacters.getState();
  const treeBefore = useSubProfTree.getState();
  const plan = prepareSubProfEvolution('你冲泡雪茶。')!;
  expect(() => settleSubProfEvolution(guard, plan, reply)).toThrow(StateTransactionError);
  expect(useCharacters.getState()).toBe(before);
  expect(useSubProfTree.getState()).toBe(treeBefore);
  useCharacters.setState({ addRecipe: characters.addRecipe });
  useSubProfTree.setState({ setEvoSeenTier: tree.setEvoSeenTier });
  expect(settleSubProfEvolution(guard, prepareSubProfEvolution('你冲泡雪茶。')!, reply)).toBe(2);
  expect(useCharacters.getState().characters.B1.subProfessions?.[0].recipes[0].progress).toBe(17);
});

it('未升档时，回顾成品和讨论制作不会请求配方演化', () => {
  for (const story of ['你提到了雪茶。', '你请教如何制作雪茶。', '将制作的雪茶交给了队友。', '你收起刚在工坊冲泡的雪茶。'])
    expect(prepareSubProfEvolution(story)).toBeUndefined();
});

it('升档与买成品相遇只改良，不给练习熟练度', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const plan = prepareSubProfEvolution('你买了雪茶成品。')!;
  expect(settleSubProfEvolution(guard, plan, reply)).toBe(1);
  expect(useCharacters.getState().characters.B1.subProfessions?.[0].recipes[0]).toMatchObject({ progress: 10, output: '清明' });
});

it('空回复或负增量不消耗升档，等待期间改动过的配方不会被旧结果覆盖', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const plan = prepareSubProfEvolution('等候')!;
  expect(settleSubProfEvolution(guard, plan, '<upstore/>')).toBe(0);
  expect(settleSubProfEvolution(guard, plan,
    '<upstore>bumpRecipe("B1",{"prof":"制茶师","name":"雪茶","delta":-8})</upstore>')).toBe(0);
  expect(prepareSubProfEvolution('等候')?.tierUpProfs).toEqual(['制茶师']);
  characters.addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', output: '手动编辑' });
  expect(settleSubProfEvolution(guard, plan, reply)).toBeUndefined();
  expect(useCharacters.getState().characters.B1.subProfessions?.[0].recipes[0]).toMatchObject({ output: '手动编辑', progress: 10 });
});

it('过期的副职业回复不提高熟练度，也不提前消费升档标记', () => {
  tree.addSubProfMastery('B1', '制茶师', 50);
  const before = useCharacters.getState();
  const treeBefore = useSubProfTree.getState();
  const plan = prepareSubProfEvolution('等候')!;
  expect(settleSubProfEvolution({ current: () => false }, plan, reply)).toBeUndefined();
  expect(useCharacters.getState()).toBe(before);
  expect(useSubProfTree.getState()).toBe(treeBefore);
});
