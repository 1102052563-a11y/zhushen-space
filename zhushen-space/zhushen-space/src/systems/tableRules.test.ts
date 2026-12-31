import { expect, it, vi } from 'vitest';
import { throwPlan, inspire, type TablePlan } from './tableDesk';
import type { StoryActor, StoryIntent } from './storyTypes';
import { TABLE_SKILLS, previewTable, resolveTable, tableSkill, type TableOptions, type TalkState } from './tableRules';

const actor: StoryActor = {
  tier: '一阶', level: 5,
  attrs: { str: 16, agi: 14, con: 9, int: 12, cha: 10, luck: 20 },
  features: [{ type: 'skill', name: '开锁' }, { type: 'skill', name: '刀术', level: '大师' }],
};
const open: StoryIntent = { action: '撬锁', kind: 'check', attr: 'agi', skill: '开锁', difficulty: '普通',
  good: '打开了门', bad: '锁芯卡死', cost: '开门但有代价', reason: '巡逻即将返回' };
const ask: StoryIntent = { ...open, attr: 'cha', skill: '谈判', action: '商量优惠', good: '给予优惠', bad: '拒绝优惠' };
function argue(face: number, options: TableOptions = {}) {
  return resolveTable(ask, actor, { ...options, roll: () => face });
}

it('幸运护佑只在主角双一时重掷一次，分池连续编号，英雄激励不再触发',()=>{
  const p:TablePlan={intent:{...open,pool:'P',advantage:'工具齐全'},actor,name:'游侠',actorKey:'B1',source:'local',options:{luckyPair:true},inspiration:true};
  const faces=[1,1,1,1];
  const got=throwPlan(p,{},[],()=>faces.shift()!);
  expect(got.draws.map(v=>v.label)).toEqual(['P1','P2','P3','P4']);
  expect(got.result.rerolledPair).toBe(true);
  expect(got.result.chance).toBeCloseTo(previewTable(p.intent,actor).chance*401/400);
  const last=inspire(p,got,0,got.draws,()=>1);
  expect(last.draws.at(-1)?.label).toBe('P5');
  expect(last.result.outcome).toBe('大失败');
  for (const pool of ['A','E'] as const) expect(throwPlan({...p,intent:{...p.intent,pool}}, {}, [], ()=>1).draws).toHaveLength(2);
  expect(throwPlan({...p,actor:{...actor,attrs:{...actor.attrs,luck:14}}},{},[],()=>1).draws).toHaveLength(2);
  expect(throwPlan({...p,options:{}},{},[],()=>1).draws).toHaveLength(2);
  expect(throwPlan({...p,intent:{...open,pool:'P'}},{},[],()=>1).draws).toHaveLength(1);
});

it('18 项技能按标准属性分组，旧标签、英文名及豁免均可识别', () => {
  expect(Object.keys(TABLE_SKILLS)).toHaveLength(18);
  for (const [skill, ability] of Object.entries(TABLE_SKILLS)) {
    expect(tableSkill({ ...open, skill })).toEqual({ skill, ability });
  }
  expect(tableSkill({ ...open, skill: 'Sleight of Hand' })).toEqual({ skill: '巧手', ability: 'dex' });
  expect(tableSkill({ ...open, skill: '潜行' }).skill).toBe('隐匿');
  expect(tableSkill({ ...open, skill: '洞察' }).ability).toBe('wis');
  expect(tableSkill({ ...open, attr: 'int', skill: '意志', kind: 'save' }).skill).toBe('感知豁免');
  expect(tableSkill({ ...open, attr: 'agi', skill: '感知豁免', kind: 'save' }).skill).toBe('感知豁免');
  expect(tableSkill({ ...open, skill: '学识', action: '辨认符文' }).skill).toBe('奥秘');
});

it('调整值向下取整，等级和乐园高阶面板有上界，原始分值可显式传入', () => {
  const save = { ...open, kind: 'save', attr: 'con', skill: '抗毒' } as const;
  expect(previewTable(save, actor)).toMatchObject({ score: 9, modifier: -1, proficiency: 0 });
  const strong = { ...actor, level: 120, attrs: { ...actor.attrs, agi: 8000 } };
  expect(previewTable(open, strong)).toMatchObject({ score: 28, level: 20, proficiencyBonus: 6, modifier: 15 });
  expect(previewTable(open, strong, { scores: { dex: 24 } }).score).toBe(24);
  expect(previewTable(open, actor, { ability: 'wis', scores: { wis: 16 } }).modifier).toBe(6);
  expect(previewTable({ ...ask, attr: 'luck', skill: '' }, actor).ability).toBe('luck');
});

it('只取相关技能的单次熟练或双倍专精，武器技能、装备名称和属性天赋不重复加值', () => {
  const master: StoryActor = { ...actor, features: [
    ...actor.features, { type: 'skill', name: '巧手专精' }, { type: 'equipment', name: '隐匿兜帽', effect: '敏捷+10' },
  ] };
  expect(previewTable(open, master)).toMatchObject({ proficiency: 6, modifier: 8 });
  expect(previewTable(ask, master)).toMatchObject({ proficiency: 0, modifier: 0 });
  expect(previewTable({ ...open, skill: '潜行' }, master)).toMatchObject({ proficiency: 0, modifier: 2 });
  expect(previewTable({ ...open, kind: 'save' }, master)).toMatchObject({ proficiency: 0, modifier: 2 });
  expect(previewTable({ ...open, kind: 'save' }, master, { proficient: true, expertise: true }).proficiency).toBe(3);
});

it('具名状态和装备标签只影响目标范围，豁免不接受技能协助、神导术和专精加倍', () => {
  const equipped: StoryActor = { ...actor, features: [
    { type: 'talent', name: '耐毒', effect: '体质豁免熟练' },
    { type: 'equipment', name: '披风', effect: '全豁免+1，优势:隐匿；巧手+2' },
  ] };
  const roll = vi.fn(() => 10);
  const r = resolveTable({ ...open, attr: 'con', kind: 'save', skill: '抗毒' }, equipped, { guidance: true, help: true, roll });
  expect(r).toMatchObject({ proficiency: 3, modifier: 3, skill: '体质豁免', total: 13 });
  expect(r.breakdown).toContainEqual({ label: '披风', value: 1 });
  expect(roll).toHaveBeenCalledExactlyOnceWith(20);
  expect(previewTable(open, equipped).modifier).toBe(4);
  expect(previewTable({ ...open, skill: '潜行' }, equipped).edge).toBe('adv');
});

it('按固定 DC 或显式阈值核对，差一点仍然失败，绝不使用原来的 cost 分支', () => {
  const difficulties = ['简单', '普通', '困难', '极难', '几乎不可能'] as const;
  expect(difficulties.map(difficulty => previewTable({ ...open, difficulty }, actor).dc)).toEqual([10, 15, 20, 25, 30]);
  expect(previewTable({ ...open, dcOverride: 14 }, actor).dc).toBe(14);
  const r = resolveTable(open, actor, { roll: () => 9 });
  expect(r).toMatchObject({ total: 14, dc: 15, outcome: '失败', success: false, consequence: open.bad });
  expect(resolveTable(open, actor, { roll: () => 10 }).success).toBe(true);
  expect(previewTable(open, actor, { dc: 5 }).dc).toBe(5);
});

it('只看选中裸骰决定大成功或大失败，极端加值也无法改写', () => {
  const samples = [1, 19];
  const r = resolveTable(open, actor, { help: true, dc: 5, roll: () => samples.shift()! });
  expect(r).toMatchObject({ dice: [1, 19], chosen: 19, total: 24, outcome: '成功' });
  expect(resolveTable(open, actor, { dc: 30, roll: () => 20 })).toMatchObject({ success: true, outcome: '大成功' });
  expect(resolveTable(open, actor, { dc: 5, roll: () => 1 })).toMatchObject({ success: false, outcome: '大失败' });
  expect(resolveTable(open, actor, { dc: 30, roll: () => 2 }).outcome).toBe('失败');
});

it('优势不叠加，优劣势互相抵消。未明确授权协助不会产生免费优势', () => {
  const roll = vi.fn(() => 8);
  const advantages = { ...open, advantage: '光照良好' };
  expect(resolveTable(advantages, actor, { help: true, roll }).dice).toEqual([8, 8]);
  expect(resolveTable({ ...advantages, disadvantage: '负伤' }, actor, { help: true, roll }).dice).toEqual([8]);
  expect(resolveTable({ ...open, advantage: '队友协助' }, actor, { roll }).dice).toEqual([8]);
  expect(roll).toHaveBeenCalledTimes(4);
});

it('预览不取骰，结算先取连续 D20，再取 D4；合计与逐项来源一致', () => {
  const sequence = [12, 6, 3];
  const roll = vi.fn(() => sequence.shift()!);
  const options = { roll, guidance: true, help: true };
  const p = previewTable(open, actor, options);
  expect(roll).not.toHaveBeenCalled();
  const r = resolveTable(open, actor, options);
  expect(roll.mock.calls).toEqual([[20], [20], [4]]);
  expect(r).toMatchObject({ chance: p.chance, dice: [12, 6], chosen: 12, modifier: 8, total: 20, guidanceRoll: 3 });
  expect(r.breakdown.reduce((sum, x) => sum + x.value, 0) + r.chosen).toBe(r.total);
  expect(() => resolveTable(open, actor, { roll: () => 21 })).toThrow('骰池');
});

it.each(['adv', 'dis', 'norm'] as const)('穷举核对 %s 与神导术成功率', edge => {
  const action = { ...open, advantage: edge === 'adv' ? '有照明' : '', disadvantage: edge === 'dis' ? '手抖' : '' };
  const preview = previewTable(action, actor, { guidance: true });
  let hits = 0;
  for (let a = 1; a <= 20; a++) for (let b = 1; b <= 20; b++) for (let c = 1; c <= 4; c++) {
    const n = edge === 'adv' ? Math.max(a, b) : edge === 'dis' ? Math.min(a, b) : a;
    if (n === 20 || (n > 1 && n + 5 + c >= 15)) hits++;
  }
  expect(preview.chance).toBe(100 * hits / 1600);
  expect(preview.cleanChance).toBe(preview.chance);
});

it('被动察觉使用 10 加修正和优劣势，无骰、无神导术，豁免不能转成被动', () => {
  const roll = vi.fn(() => 4);
  const passive = { ...open, skill: '被动察觉', advantage: '警报' };
  const r = resolveTable(passive, actor, { roll, guidance: true });
  expect(r).toMatchObject({ total: 16, passive: true, chance: 100, success: true, skill: '察觉', ability: 'wis' });
  expect(resolveTable({ ...passive, advantage: '', disadvantage: '昏暗' }, actor, { roll }).total).toBe(6);
  for (const kind of ['pass', 'blocked', 'external'] as const) {
    expect(resolveTable({ ...open, kind }, actor, { roll, guidance: true }).dice).toEqual([]);
  }
  expect(roll).not.toHaveBeenCalled();
  expect(resolveTable({ ...open, kind: 'save' }, actor, { passive: true, roll }).dice).toEqual([4]);
});

it.each([
  [20, '大胜', '大成功'], [19, '大胜', '成功'], [14, '成功', '成功'], [13, '失败', '失败'],
  [9, '严重失败', '失败'], [1, '严重失败', '大失败'],
] as const)('短交涉四档独立于裸骰等级，%d 点为 %s', (n, grade, outcome) => {
  const r = argue(n, { dc: 14 });
  expect(r.social).toMatchObject({ kind: 'short', grade });
  expect(r.outcome).toBe(outcome);
  expect(r.success).toBe(n >= 14);
  if (!r.success) expect(r.consequence).not.toContain(ask.good);
});

it('长交涉初始态度、动机、独立状态推进、雷区和结局均可复算', () => {
  const initial = { ...ask, action: '说服领主保护领民' };
  const roll = vi.fn(() => 19);
  const first = resolveTable(initial, actor, { dc: 14, attitude: '友善', roll });
  expect(first.social).toMatchObject({ kind: 'long', grade: '大胜', hitMotive: true,
    before: { interest: 3, patience: 3 }, after: { interest: 4, patience: 3 } });
  expect(first.edge).toBe('adv');
  expect(roll).toHaveBeenCalledTimes(2);
  expect(first.consequence).not.toContain(ask.good);
  const second = argue(15, { talk: first.social!.after });
  expect(second.social?.after).toMatchObject({ interest: 5, patience: 2 });
  expect(first.social?.after).toMatchObject({ interest: 4, patience: 3 });
  const third = resolveTable({ ...ask, action: '威胁领地' }, actor, { talk: second.social!.after, roll });
  expect(third.social).toMatchObject({ grade: '严重失败', hitTaboo: true, after: { interest: 4, patience: 0 }, ending: '爽快相助' });
  expect(roll).toHaveBeenCalledTimes(2);
  const ended = resolveTable(ask, actor, { talk: third.social!.after, roll });
  expect(ended.outcome).toBe('无法完成');
  expect(roll).toHaveBeenCalledTimes(2);
});

it('长交涉普通失败不减兴趣，严重失败扣一点兴趣及两点耐心，收场由累计成果决定', () => {
  const options: TableOptions = { social: 'long', attitude: '敌对' };
  const first = argue(14, options);
  expect(first.social?.after).toMatchObject({ interest: 1, patience: 2 });
  const final = argue(10, { talk: first.social!.after });
  expect(final.social).toMatchObject({ after: { interest: 0, patience: 0 }, ending: '彻底翻脸，转为敌对' });
});

it.each([[1, '明确拒绝'], [2, '明确拒绝'], [3, '标准交易达成'], [4, '爽快相助'], [5, '倾力相助并赠额外厚礼']] as const)(
  '兴趣 %d 在耐心耗尽时结束并结算', (interest, ending) => {
    const talk: TalkState = { interest, patience: 1, motive: '并肩抗敌', taboo: '侮辱信仰' };
    expect(argue(14, { talk }).social?.ending).toBe(ending);
  },
);
