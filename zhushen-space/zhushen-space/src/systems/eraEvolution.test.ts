import { describe, expect, it } from 'vitest';
import { evolveEras, serializeEraHistory } from './eraEvolution';
import { CRITICAL_STEPS, MAX_ACTIVE_ERAS, phaseOf, serializeErasForEvo, type EraOutcome, type PotentialEra } from './eraModel';

const context = { turn: 20, date: '乐园历二年' };
const era = (pct: number, extra: Partial<PotentialEra> = {}): PotentialEra => ({
  name: '航路贯通', pct, phase: phaseOf(pct), drivers: '', blockers: '', desc: '', chain: [], ...extra,
});
const event = (desc: string, direction = '推动', name = '航路贯通') =>
  ({ name, node: { direction, intensity: '高', desc } });

describe('时代演化 · 结算与去重', () => {
  it('只接受有因果的节点，拒绝伪造结局、进度、删除和残缺记录', () => {
    const initial = [era(23)];
    const raw = [null, false, [], {}, { name: '航路贯通', pct: 100, verdict: 'settle' },
      { ...event('妄删'), remove: true }, { 名称: '航路贯通', 移除: true }, event(''), event('无效方向', '?'),
      { name: '新纪元', node: { direction: '推动', desc: '缺强度' } }, { name: '新纪元', node: {} }];
    const unchanged = evolveEras(initial, [], raw, context);
    expect(unchanged.eras).toBe(initial);
    expect(unchanged.history).toEqual([]);
    expect(unchanged.updates).toEqual([]);
    const valid = evolveEras(initial, [], [{
      名称: '「航路贯通」', 脉络: { 干预方向: '推动', 干预强度: '中强度', 描述: '船队出航' },
      pct: 100, verdict: 'void', criticalEvent: '不应提前出现',
    }], context);
    expect(valid.eras[0].pct).toBe(27);
    expect(valid.eras[0].criticalEvent).toBeUndefined();
    expect(initial[0].pct).toBe(23);
    expect(initial[0].chain).toEqual([]);
  });

  it('同名重复、同轮二次提交以及后续改标点重播都只计一次', () => {
    const first = evolveEras([], [], [event('星门贯通'), event('穿越星门'), event('星门贯通！', '推动', '新航路')], context);
    expect(first.eras).toHaveLength(1);
    expect(first.eras[0]).toMatchObject({ pct: 6, chain: [{ ...context, desc: '星门贯通' }] });
    const second = evolveEras(first.eras, [], [event('另一事件')], context);
    expect(second.eras).toBe(first.eras);
    const third = evolveEras(first.eras, [], [event('星门，贯通。', '推动', ' 航路·贯通 ')], { ...context, turn: 21 });
    expect(third.eras).toBe(first.eras);
    expect(serializeErasForEvo(first.eras)).toContain('星门贯通');
  });

  it('80% 首次触发后保留事件名，后续 3 次有效抑止也能走完归墟', () => {
    let s = evolveEras([era(74)], [], [{ ...event('开启前哨站'), criticalEvent: '最后星门之争' }], context);
    expect(s.eras[0]).toMatchObject({ pct: 80, phase: '临界', criticalEvent: '最后星门之争', criticalSteps: 0 });
    expect(s.updates[0]).toContain('派生临界事件');
    expect(evolveEras(s.eras, [], [], { ...context, turn: 21 }).eras).toBe(s.eras);
    for (let i = 1; i <= CRITICAL_STEPS; i++) {
      expect(s.history).toEqual([]);
      s = evolveEras(s.eras, s.history, [{ ...event('第' + i + '道封锁线', '抑止'), criticalEvent: '伪造事件' }],
        { ...context, turn: context.turn + i });
    }
    expect(s.eras).toEqual([]);
    expect(s.history).toMatchObject([{ name: '航路贯通', verdict: 'void', criticalEvent: '最后星门之争', net: -4, turn: 23 }]);
    expect(s.updates[0]).toContain('归墟');
  });

  it('旧档已达临界，即使没有新脉络也补事件名，不提前裁决', () => {
    const fixed = evolveEras([era(100)], [], [], context);
    expect(fixed.eras[0]).toMatchObject({ pct: 100, criticalEvent: '航路贯通·存亡之辩', criticalSteps: 0, chain: [] });
    expect(fixed.history).toEqual([]);
    expect(evolveEras(fixed.eras, [], [], context).updates).toEqual([]);
    const settled = evolveEras(fixed.eras, [], [event('航线正式开放')], context);
    expect(settled.history[0]).toMatchObject({ ...context, verdict: 'settle', summary: '航线正式开放' });
    expect(settled.eras).toEqual([]);
  });

  it('旧档允许仅补临界名称，不能用一次命名替代进展或改写已确定事件', () => {
    const first = evolveEras([era(88)], [], [{ name: '航路贯通', criticalEvent: '星门争夺战' }], context);
    expect(first.eras[0]).toMatchObject({ pct: 88, criticalEvent: '星门争夺战', criticalSteps: 0, chain: [] });
    const next = evolveEras(first.eras, [], [{ name: '航路贯通', criticalEvent: '虚构结局' }], context);
    expect(next.eras).toBe(first.eras);
    expect(next.updates).toEqual([]);
  });

  it('势均力敌派生新转折点，保留进度和历史，后续打破僵局，一旦定鼎便无法重开', () => {
    const old = era(99, { criticalEvent: '封锁战', chain: [{ direction: '抑止', intensity: '高', desc: '关闭通道' }] });
    const draw = evolveEras([old], [], [event('拆除封锁')], context);
    expect(draw.history[0]).toMatchObject({ verdict: 'derive', criticalEvent: '封锁战', net: 0 });
    expect(draw.eras[0].criticalEvent).not.toBe('封锁战');
    expect(draw.eras[0].pct).toBe(100);
    expect(draw.eras[0].chain).toHaveLength(2);
    const won = evolveEras(draw.eras, draw.history, [event('抵达彼岸')], { ...context, turn: 21 });
    expect(won.eras).toEqual([]);
    expect(won.history.map(h => h.verdict)).toEqual(['settle', 'derive']);
    expect(draw.history).toHaveLength(1);
    expect(evolveEras([], won.history, [event('重新出现', '推动', '「航路贯通」')], { ...context, turn: 22 }).eras).toEqual([]);
    expect(serializeEraHistory(won.history)).toContain('抵达彼岸');
  });
});

describe('时代演化 · 合并与跨世界延续', () => {
  const full = Array.from({ length: MAX_ACTIVE_ERAS }, (_, i) => era(10 + i, { name: '时代' + i, desc: i ? '' : '航道 星门' }));

  it('满额时同义更新并入已有时代，独立新线不会挤走低进度旧线', () => {
    const s = evolveEras(full, [], [event('无关事件', '推动', '另起一线'),
      { ...event('航线恢复', '推动', '航路复苏'), desc: '航道 星门 联通' }], context);
    expect(s.eras.map(e => e.name)).toEqual(full.map(e => e.name));
    expect(s.eras[0]).toMatchObject({ pct: 16, aliases: ['航路复苏'] });
    const next = evolveEras(s.eras, [], [event('第二艘船靠岸', '推动', '航路复苏')], { ...context, turn: 21 });
    expect(next.eras[0].pct).toBe(22);
  });

  it('先结算已有时代再接受新线，保留历史，只有限量摘要进入提示词', () => {
    const history: EraOutcome[] = Array.from({ length: 24 }, (_, i) => ({
      ...context, verdict: 'settle', name: '旧时代' + i, criticalEvent: '旧事', net: 2, summary: '结局' + i,
    }));
    const s = evolveEras([era(95, { criticalEvent: '开放' }), ...full.slice(1)], history,
      [event('新线起因', '推动', '新纪元'), event('航路开放')], context);
    expect(s.history).toHaveLength(25);
    expect(s.history.at(-1)).toBe(history.at(-1));
    expect(serializeEraHistory(s.history)).not.toContain('旧时代23');
    expect(s.eras).toHaveLength(MAX_ACTIVE_ERAS);
    expect(s.eras.at(-1)?.name).toBe('新纪元');
  });

  it('仅合并有关联的非临界时代，保留脉络和最早日期，不能借旧名重开已归档的分支', () => {
    const desc = '航道 星门';
    const old = [
      era(30, { desc, startDate: '10年', chain: [{ desc: '集结', direction: '推动', intensity: '高' }] }),
      era(75, { desc, name: '商路修复', startDate: '2年', chain: [{ desc: '集结。', direction: '推动', intensity: '高' }] }),
      era(90, { desc, name: '航道战事', criticalEvent: '边缘战场' }),
    ];
    const s = evolveEras(old, [], [event('全线通航', '推动', '商路修复')], context);
    expect(s.eras).toHaveLength(2);
    expect(s.eras[0]).toMatchObject({ name: '航路贯通', aliases: ['商路修复'], startDate: '2年', pct: 81 });
    expect(s.eras[0].chain).toHaveLength(2);
    expect(s.eras[1]).toBe(old[2]);
    const settled = evolveEras([{ ...s.eras[0], pct: 99 }], [], [event('全部开放')], { ...context, turn: 21 });
    const replay = evolveEras([], settled.history, [event('借旧名重开', '推动', '商路修复')], { ...context, turn: 22 });
    expect(replay.eras).toEqual([]);
  });
});
