import { describe, expect, it, vi } from 'vitest';
import {
  acceptSurrender, battleReport, countAlive, currentRound, gradeHit, mitigate, newBattle,
  playRound, spend, validateOrder, type FateBattle, type Orders,
} from './fateBattle';

const fixed = (n: number) => () => n;
const basic: Orders = { strike: '普攻', aim: '常规', tactic: '格挡', target: 'E1' };
function duel(kind: FateBattle['kind'] = '标准') {
  return newBattle({ scene: '钟楼对决', tier: 3, kind }, fixed(10));
}
function heroDice(b: FateBattle) {
  return b.rounds[0].draws.filter(d => d.side === 'P');
}

describe('v4.3 面板和阵营池', () => {
  it('五维与层级乘数计算 HP/MP/SP，按固定名单先取先攻，再排队', () => {
    const b = newBattle({}, fixed(10));
    const p = b.units[0];
    expect(p.hp).toBe(p.attrs.体 * 100 * 4 + Object.values(p.attrs).reduce((x, y) => x + y));
    expect(p.mp).toBe((p.attrs.智 + p.attrs.精) * 50 * 6);
    expect(p.sp).toBe((p.attrs.力 + p.attrs.敏) * 50 * 6);
    const r = currentRound(b);
    expect(r.draws.map(x => x.label)).toEqual(['P1', 'A1', 'E1', 'E2']);
    expect(r.timeline[0].id).toBe('A');
    expect(r.timeline.find(x => x.id === 'P')?.total).toBe(p.attrs.敏 + 10 + p.init);
  });
  it('高低层对抗仅攻击方连取两颗，先攻和往期战报不重掷，跨回合重新编号', () => {
    const b = duel(), before = JSON.stringify(b);
    const next = playRound(b, basic, fixed(10));
    expect(JSON.stringify(b)).toBe(before);
    expect(next.rounds[0].draws.map(x => x.label)).toEqual(['P1', 'E1', 'P2', 'E2']);
    expect(currentRound(next).draws.map(x => x.label)).toEqual(['P1','E1']);
    for (const tier of [2, 4]) {
      const s = duel();
      s.units[1].tier = tier;
      const rolls = [2, 17, 10, 11];
      const done = playRound(s, basic, () => rolls.shift() ?? 10);
      expect(heroDice(done).map(x => x.value)).toEqual([10, 2, 17]);
      const line = done.rounds[0].lines.find(x => x.title.includes('普攻 →'));
      expect(line?.detail).toContain(tier === 2 ? '取 17' : '取 2');
    }
  });
  it('导入高阶角色仅借用五维比例，所有属性上限二十', () => {
    const actor = { attrs: { str: 8000, agi: 50, con: 40, int: 10, cha: 10, luck: 1 }, tier: '巅峰至强', features: [] };
    const p = newBattle({ actor }, fixed(5)).units[0];
    expect(p).toMatchObject({ tier: 7, lv: 25, attrs: { 力: 20, 精: 1 } });
    expect(actor.attrs.str).toBe(8000);
  });
});
describe('伤害与意图', () => {
  it('命中七档按总值分级，护甲、五维和真实伤害分开计算', () => {
    expect([3,4,7,8,10,11,19,20,24,25,29,30].map(n => gradeHit(n).factor))
      .toEqual([0,0.3,0.3,0.8,0.8,1,1,1.3,1.3,1.6,1.6,2]);
    const d = duel().units[1];
    d.armor = 2000;
    d.attrs = { 力: 10, 体: 10, 敏: 10, 智: 12, 精: 8 };
    expect(mitigate(1000, d, '物理').value).toBeCloseTo(462.5);
    expect(mitigate(1000, d, '能量').value).toBeCloseTo(460);
    expect(mitigate(1000, d, '精神').value).toBeCloseTo(468);
    expect(mitigate(1000, d, '真实').value).toBe(1000);
  });
  it('意图对抗失败仍打常规伤害，低两层直接压制而不取意图骰', () => {
    const regular = playRound(duel(), basic, fixed(10));
    const aimed = playRound(duel(), { ...basic, aim: '核心' }, fixed(10));
    expect(aimed.units[1].hp).toBe(regular.units[1].hp);
    expect(aimed.rounds[0].lines.some(x => x.title.includes('失败，转为常规'))).toBe(true);
    const low = duel();
    low.units[1].tier = 5;
    const after = playRound(low, { ...basic, aim: '核心' }, fixed(14));
    expect(after.rounds[0].draws.filter(x => x.purpose.includes('意图'))).toHaveLength(0);
    expect(after.units[1].hp).toBeLessThan(low.units[1].hp);
  });
  it('核心暴击成功眩晕，守方跳过行动，不能凭意图直接击杀', () => {
    const seq = [20,1,20];
    const b = playRound(duel(), { ...basic, aim: '核心', strike: '重斩' }, () => seq.shift() ?? 8);
    expect(b.units[1].hp).toBeGreaterThan(0);
    expect(b.units[0].hp).toBe(b.units[0].hpMax);
    expect(b.rounds[0].lines.some(x => x.title.includes('眩晕'))).toBe(true);
    expect(b.units[1].stun).toBe(0);
  });
  it('非致死按实际评级决定击昏或失手，击杀才给经验', () => {
    for (const n of [11, 20]) {
      const b = duel();
      b.units[1].hp = 1;
      const done = playRound(b, { ...basic, aim: '非致死' }, fixed(n));
      expect(done.outcome).toBe('胜利');
      expect(done.units[1].state).toBe(n === 11 ? '昏迷' : '落败');
      expect(done.units[1].hp).toBe(n === 11 ? 1 : 0);
      expect(done.xp).toBe(n === 11 ? 0 : 11 * 50);
    }
  });
  it('连击、范围各自取骰，技能消耗只结算一份；穿界每场一次', () => {
    for (const strike of ['连射', '霜潮'] as const) {
      const b = newBattle({}, fixed(10));
      const fee = spend(b.units[0], strike);
      const done = playRound(b, { ...basic, strike }, fixed(12));
      expect(heroDice(done)).toHaveLength(3);
      expect(done.units[0].mp).toBe(b.units[0].mp - fee.mp);
      expect(done.units[0].sp).toBe(b.units[0].sp - fee.sp);
      const lines = done.rounds[0].lines.filter(x => x.side === 'P' && x.title.includes('→'));
      expect(lines).toHaveLength(2);
      expect(lines[1].title).toContain(strike === '霜潮' ? '伏弩手' : '灰刃');
    }
    const order = { ...basic, strike: '穿界' as const };
    const done = playRound(duel(), order, fixed(12));
    expect(validateOrder(done, order)).not.toBe('');
    expect(() => playRound(done, order, fixed(10))).toThrow();
  });
  it('集群禁止部位意图，范围额外计算命中数量和集群系数', () => {
    const b = newBattle({ scene: '兽群突围' }, fixed(10));
    expect(countAlive(b.units.at(-1)!)).toBe(4);
    expect(validateOrder(b, { ...basic, aim: '机能' })).not.toBe('');
    const done = playRound(b, { ...basic, strike: '霜潮' }, fixed(10));
    expect(done.rounds[0].lines.some(line => line.side === 'P' && line.detail.includes('集群 3'))).toBe(true);
    expect(countAlive(done.units.at(-1)!)).toBeLessThan(4);
  });
});
describe('战意与退出条件', () => {
  function low(kind: FateBattle['kind'], roll: number) {
    const b = duel(kind);
    b.units[1].hp = 200;
    // 模拟仅剩少量生命时，英雄失手，双方都存活。
    const seq = [1, 1, roll];
    return playRound(b, basic, () => seq.shift() ?? 10);
  }
  it('压制自动动摇，必须回应，不会把请降直接记成胜利', () => {
    const b = low('压制', 20);
    expect(b.outcome).toBe('交战中');
    expect(b.units[1].state).toBe('请降');
    expect(b.rounds[0].draws.some(x => x.purpose.includes('战意'))).toBe(false);
    expect(acceptSurrender(b, 'E1')).toMatchObject({ outcome: '胜利', xp: 0 });
    expect(b.units[1].state).toBe('请降');
    const execution = playRound(b, { ...basic, aim: '处决' }, fixed(1));
    expect(execution.rounds[1].lines.some(x => x.title.includes('暴击'))).toBe(true);
    expect(execution.outcome).toBe('胜利');
  });
  it('标准战意低于 12 崩溃，12 坚守', () => {
    expect(low('标准', 11).units[1].state).toBe('请降');
    expect(low('标准', 12).units[1].state).toBe('在场');
  });
  it('撤退与最快敌人对抗，成功即停且无经验，失败仍可攻击', () => {
    const order: Orders = { ...basic, tactic: '撤退' };
    const take = vi.fn(() => 10);
    const done = playRound(duel(), order, take);
    expect(done.outcome).toBe('撤退成功');
    expect(done.xp).toBe(0);
    expect(take).toHaveBeenCalledTimes(2);
    const seq = [1, 20];
    const failed = playRound(duel(), order, () => seq.shift() ?? 10);
    expect(failed.outcome).toBe('交战中');
    expect(failed.units[1].hp).toBeLessThan(failed.units[1].hpMax);
    expect(battleReport(failed)).toContain('【战斗结果】');
    expect(battleReport(failed)).toContain('P2=1');
  });
});
