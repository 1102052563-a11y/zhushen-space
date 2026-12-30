import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { runStateTransaction } from '../stateTransaction';
import { retrySelection } from './moduleRetry';
import { prepareMvuSettlement } from './narrative';
import { applyMvuPatch, type VerifiedPatch } from './protocol';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const bomb = { id: 'I_C4_05', name: '灰壳震爆弹', category: '消耗品', gradeDesc: '白色',
  effect: '震慑目标', quantity: 1, equipped: false, addedAt: 1 };
const rifle = { ...bomb, id: 'I_C4_01', name: '步枪', category: '武器', durability: '17/25',
  equipped: true, equipSlot: 'weapon:main' };
const path = '/NPC/C4/物品/I_C4_05';
const remove = { op: 'remove', path };
const zero = { op: 'replace', path: path + '/数量', value: 0 };
const rifleUse = { op: 'replace', path: '/NPC/C4/物品/I_C4_01/耐久', value: '16/25' };
const text = '哈克掷出最后一枚灰壳震爆弹，又用步枪连续点射。';
const code = (ops: object[]) => '<UpdateVariable><Analysis>用尽</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const items = () => useNpc.getState().npcs.C4.items;
beforeEach(() => {
  useMisc.setState({ worldName: '废墟', turnCount: 8 });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C4', { name: '哈克', onScene: true, npcTag: '土著', worldName: '废墟',
    items: [{ ...rifle }, { ...bomb }] });
  useNpc.getState().upsertNpc('C5', { name: '艾琳', onScene: true, npcTag: '土著', worldName: '废墟',
    items: [{ ...bomb, id: 'I_C5_05' }] });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it.each([false, true])('同轮武器磨损和震爆弹用尽，原文与序号保留，只扣本人一次，宽松=%s', relaxed => {
  const ops = [rifleUse, remove], update = code(ops);
  const before = buildMvuSnapshot().data;
  let preview: VerifiedPatch | undefined;
  const notes: string[] = [];
  applyMvuPatch(ops, before, undefined, notes, { relaxed, preview: p => { preview = p; } }, [9, 10]);
  expect(preview).toMatchObject({ indices: [9, 10], operations: [
    { path: '/在场NPC/C4/背包/I_C4_01/耐久' }, { op: 'replace', path: '/在场NPC/C4/背包/I_C4_05/数量', value: 0 },
  ] });
  expect(notes.join()).toContain('第11条');
  expect(code(ops)).toBe(update);
  const result = prepareMvuSettlement(text, { update }, '', [], { strict: true, relaxed });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  expect(items()).toHaveLength(2);
  runStateTransaction('人物用尽', result.apply!);
  expect(items()).toMatchObject([{ id: rifle.id, durability: '16/25' }]);
  expect(useNpc.getState().npcs.C5.items).toMatchObject([{ id: 'I_C5_05', quantity: 1 }]);
});

it('在场宠物整叠用尽只扣本人，离场或锁定时保留', () => {
  const pet = { name: '黑羽', npcTag: '宠物', ownerId: 'B1', worldName: '废墟' };
  const op = { op: 'remove', path: '/宠物/G1/物品/I_G1_02' };
  const run = () => prepareMvuSettlement('黑羽用完了自己的灰壳震爆弹。', { update: code([op]) }, '', [], { strict: true });
  for (const [onScene, locked] of [[false, false], [true, true], [true, false]]) {
    useNpc.getState().upsertNpc('G1', { ...pet, onScene, items: [{ ...bomb, id: 'I_G1_02', quantity: 2, locked }] });
    const result = run();
    if (!onScene || locked) expect(result.apply).toBeUndefined();
    else {
      expect(result.plan.pending).toBeUndefined();
      runStateTransaction('宠物用尽', result.apply!);
    }
    expect(useNpc.getState().npcs.G1.items).toHaveLength(onScene && !locked ? 0 : 1);
    expect(items()).toEqual([rifle, bomb]);
  }
});

it('锁定、隐藏、错号、重复和混合指令不能通过移除消耗人物物品', () => {
  const run = (ops: object[]) => prepareMvuSettlement(text, { update: code(ops) }, '', [], { strict: true, relaxed: true });
  for (const ops of [[remove, remove], [remove, zero], [zero, remove], [{ ...remove, value: 0 }],
    [{ ...remove, path: '/NPC/C5/物品/I_C4_05' }], [{ ...remove, path: '/NPC/C4/物品/I_C4_01' }],
    [{ ...remove, path: path + '/_编号' }], [{ ...remove, path: '/NPC/C4/物品' }],
    [remove, { op: 'replace', path: path + '/备注', value: '已消耗' }]]) {
    expect(run(ops).apply, JSON.stringify(ops)).toBeUndefined();
  }
  const locks = useLocks.getState();
  for (const key of [lkItemField(bomb.id, 'name'), lkNpcField('C4', 'items')]) {
    locks.lock(key);
    expect(run([remove]).apply).toBeUndefined();
    locks.unlock(key);
  }
  const base = buildMvuSnapshot().data;
  const hidden = { ...base, 在场NPC: {} };
  expect(prepareMvuSettlement(text, { update: code([remove]), sentView: { data: hidden, separate: true } },
    '', [], { strict: true, relaxed: true }).apply).toBeUndefined();
  expect(items()).toEqual([rifle, bomb]);
});

it('分组修复只允许本人同编号整件移除与清零互换，不接受换人、部分扣量或额外键', () => {
  const retry = (op: object) => retrySelection({ separate: true, code: code([rifleUse, op]),
    issues: [issue(540, '只读或保留字段 _编号', '跳过', [1])] }, 0);
  const data = buildMvuSnapshot().data;
  for (const [old, fix] of [[remove, zero], [zero, remove], [remove, { ...zero, op: 'delta', value: -1 }]]) {
    expect(retry(old).combine(code([fix]), data, { aiRepair: true }).code).toContain(JSON.stringify([rifleUse, fix]));
  }
  for (const bad of [{ ...zero, value: 1 }, { ...zero, path: '/NPC/C5/物品/I_C5_05/数量' }, { ...zero, other: true }])
    expect(() => retry(remove).combine(code([bad]), data, { aiRepair: true })).toThrow('超出所选范围');
});
