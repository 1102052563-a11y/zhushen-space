import { describe, expect, it, vi } from 'vitest';
import { createEvolutionBudget, evolutionDue, evolutionInterval, evolutionLimit } from './evolutionSchedule';
import { presenceSignal } from './turnPlan';

describe('自动演化的单一间隔', () => {
  it('2 与 3 都按 3 触发，不叠加为 6', () => {
    for (const [every, frequency] of [[2, 3], [3, 2]]) {
      expect([1, 2, 3, 4, 5, 6].filter(t => evolutionDue(t, { every }, frequency))).toEqual([3, 6]);
    }
    expect(evolutionInterval({ every: NaN }, 0)).toBe(1);
    expect(evolutionInterval({ every: -2 }, 2.5)).toBe(2);
  });

  it('只接受完整、唯一且位于状态块的登场行', () => {
    const block = '<state>evolve = 无\npresence = C1:remote,C2:stay\n</state>';
    expect(presenceSignal(block)).toBe('C1:remote,C2:stay');
    for (const bad of ['presence = 无', block + block, block + '<state>', block.replace('</state>', 'presence = 无\n</state>'),
      '<state>presence = </state>', block + '</state>']) expect(presenceSignal(bad)).toBeUndefined();
  });
});

describe('共享额度', () => {
  it('并行竞争同步扣减，一类只报一次，被拦截不推进上次提交时间', async () => {
    const notify = vi.fn();
    const { controls, report } = createEvolutionBudget(12, 2, notify, () => true);
    const calls = await Promise.all((['player', 'npc', 'pet', 'pet', 'item'] as const).map(async key =>
      controls.take(key, '额外处理')));
    expect(calls).toEqual([true, true, false, false, false]);
    controls.applied('player');
    controls.applied('pet');
    expect(controls.remaining()).toBe(0);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(report).toMatchObject({ used: 2, calls: { player: 1, npc: 1 }, lastAppliedTurn: { player: 12 }, blocked: ['pet', 'item'] });
    const next = createEvolutionBudget(13, 2, notify, () => true, report);
    expect(next.controls.remaining()).toBe(2);
    expect(next.report.lastAppliedTurn).toEqual({ player: 12 });
    next.controls.applied('player');
    expect(report.lastAppliedTurn).toEqual({ player: 12 });
    expect(createEvolutionBudget(11, 2, notify, () => true, report).report.lastAppliedTurn).toEqual({});
  });

  it('不限模式仍计数，失效后不能提交或继续请求', () => {
    const notify = vi.fn();
    let active = true;
    const { controls, report } = createEvolutionBudget(1, 0, notify, () => active);
    expect(controls.remaining()).toBe(Infinity);
    for (let i = 0; i < 110; i++) expect(controls.take('npc', '批量')).toBe(true);
    active = false;
    expect(controls.take('item', '补漏')).toBe(false);
    controls.applied('npc');
    controls.skip('player', '无变化');
    expect(report.used).toBe(110);
    expect(report.lastAppliedTurn).toEqual({});
    expect(notify).not.toHaveBeenCalled();
    expect([null, NaN, -1, '3', 3.7, 500].map(evolutionLimit)).toEqual([0, 0, 0, 0, 3, 99]);
  });
});
