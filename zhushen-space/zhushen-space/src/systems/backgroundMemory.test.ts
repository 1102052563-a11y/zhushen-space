import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { applyMemoryCompression } from './backgroundMemory';
import { cancelBackground, captureBackground } from './backgroundTasks';
import { npcCoreRestore, npcCoreSnapshot } from './ledger/npcCore';

const reset = [useCharacters, usePlayer, useNpc, useMisc].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const npcCore = npcCoreSnapshot();
const limits = { shortTermKeep: 1, longTermKeep: 1 };
const entry = (content: string) => ({ time: '第1日', location: '北城', content });
const response = { content: JSON.stringify({ results: {
  B1: { shortTerm: [entry('压缩后'), entry('超出上限')], longTerm: [entry('沉淀')], bio: '新生平' },
  C1: { shortTerm: [], longTerm: [entry('守城')], bio: '新档案' },
  C9: { shortTerm: [entry('没有请求的角色')] },
} }) };

function targets() {
  return ['B1', 'C1'].map(id => ({
    id, name: id === 'B1' ? '主角' : '守卫', bio: id === 'B1' ? '原生平' : '原档案',
    ...useCharacters.getState().characters[id].memory!,
  }));
}

beforeEach(() => {
  usePlayer.getState().setBackground('原生平');
  useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), name: '守卫', background: '原档案' } } });
  for (const id of ['B1', 'C1']) {
    useCharacters.getState().setMemory(id, { shortTerm: [entry('短期')], longTerm: [], core: [entry('核心')] });
  }
});
afterEach(() => {
  cancelBackground();
  reset.forEach(restore => restore());
  npcCoreRestore(npcCore);
});

it('取消后即使请求仍返回，旧压缩、主角与 NPC 生平均不写入', async () => {
  const current = captureBackground();
  const before = [useCharacters.getState(), usePlayer.getState(), useNpc.getState(), useMisc.getState()];
  const compression = applyMemoryCompression(current, targets(), limits, async () => response);
  cancelBackground();
  await compression;
  [useCharacters, usePlayer, useNpc, useMisc].forEach((store, index) => expect(store.getState()).toBe(before[index]));
});

it('正常跨回合压缩保留追加的短期记忆和未提供的核心记忆', async () => {
  const current = captureBackground();
  const compression = applyMemoryCompression(current, targets(), limits, async () => response);
  useMisc.getState().setTurnCount(2);
  useCharacters.getState().appendMemory('B1', entry('次日出发'));
  await compression;
  expect(useCharacters.getState().characters.B1.memory).toMatchObject({
    shortTerm: [entry('压缩后'), entry('次日出发')], longTerm: [entry('沉淀')], core: [entry('核心')],
  });
  expect(usePlayer.getState().profile.background).toBe('新生平');
  expect(useNpc.getState().npcs.C1.background).toBe('新档案');
  expect(useCharacters.getState().characters.C9).toBeUndefined();
});

it('联机来宾只提交主角时，回复夹带的 NPC 记忆与生平一律忽略', async () => {
  const npc = useNpc.getState();
  const character = useCharacters.getState().characters.C1;
  await applyMemoryCompression(captureBackground(), targets().slice(0, 1), limits, async () => response);
  expect(useCharacters.getState().characters.C1).toBe(character);
  expect(useNpc.getState()).toBe(npc);
  expect(usePlayer.getState().profile.background).toBe('新生平');
});

it('已删除的角色和手动移除的记忆不会因迟到压缩被重建', async () => {
  const pending = applyMemoryCompression(captureBackground(), targets(), limits, async () => response);
  useCharacters.getState().removeCharacter('C1');
  useCharacters.getState().removeMemoryEntry('B1', 'short', 0);
  const before = useCharacters.getState();
  await pending;
  expect(useCharacters.getState()).toBe(before);
  expect(usePlayer.getState().profile.background).toBe('原生平');
  expect(useNpc.getState().npcs.C1.background).toBe('原档案');
});

it('等待期间手动修改的生平保持原值，重用相同编号的新 NPC 不接收上一任的记忆', async () => {
  const pending = applyMemoryCompression(captureBackground(), targets(), limits, async () => response);
  usePlayer.getState().setBackground('手动修改的生平');
  useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), name: '新居民' } } });
  const before = useCharacters.getState().characters.C1;
  await pending;
  expect(useCharacters.getState().characters.C1).toBe(before);
  expect(useNpc.getState().npcs.C1.background).not.toBe('新档案');
  expect(usePlayer.getState().profile.background).toBe('手动修改的生平');
});

it('压缩已经采用新结果后，从同一份旧记忆发出的后到回复不能再次覆盖', async () => {
  const current = captureBackground();
  const original = targets();
  const latest = applyMemoryCompression(current, original, limits, async () => response);
  const older = applyMemoryCompression(current, original, limits, async () => ({
    content: JSON.stringify({ results: { B1: { shortTerm: [entry('过时信息')], longTerm: [] } } }),
  }));
  await Promise.all([latest, older]);
  expect(useCharacters.getState().characters.B1.memory?.shortTerm).toEqual([entry('压缩后')]);
});

it('忽略推理中的示例，拒绝畸形替换层，允许另一个角色正常落库且保留核心记忆', async () => {
  const original = useCharacters.getState().characters.B1;
  await applyMemoryCompression(captureBackground(), targets(), limits, async () => ({
    content: '<think>{"results":{"B1":{"shortTerm":[]}}}</think>' + JSON.stringify({ results: {
      B1: { shortTerm: [{ content: {} }], longTerm: [], bio: '坏数据' },
      C1: { shortTerm: [entry('确认守城')], core: [] },
    } }),
  }));
  expect(useCharacters.getState().characters.B1).toBe(original);
  expect(usePlayer.getState().profile.background).toBe('原生平');
  expect(useCharacters.getState().characters.C1.memory).toMatchObject({
    shortTerm: [entry('确认守城')], core: [entry('核心')],
  });
});

it('压缩等待期间冻结的 NPC 不再接收旧回复', async () => {
  const old = useCharacters.getState().characters.C1;
  const pending = applyMemoryCompression(captureBackground(), targets(), limits, async () => response);
  useNpc.setState({ npcs: { C1: { ...useNpc.getState().npcs.C1, frozenAt: 2, onScene: false } } });
  await pending;
  expect(useCharacters.getState().characters.C1).toBe(old);
  expect(useNpc.getState().npcs.C1.background).toBe('原档案');
});
