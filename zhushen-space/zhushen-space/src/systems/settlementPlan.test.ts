import { describe, expect, it } from 'vitest';
import type { MiscTask } from '../store/miscStore';
import { WORLD_SETTLEMENT_RULE } from '../promptRules';
import { calculateSettlementPlan, settlementComplete, taskPromises, type PlanFacts } from './settlementPlan';
import { settlementRating } from './presetSettlement';
import type { WorldSourceEntry } from './worldSource';

const main: MiscTask = { id:'T_1', name:'点亮信标', kind:'主线', status:'已完成', desc:'守住岸台',
  reward:'', penalty:'', startTime:'', endTime:'', addedAt:12, rating:'A' };
const facts: PlanFacts = { worldName:'夜航湾', worldTier:'五阶', playerTier:'五阶', worldSource:100, tasks:[main] };
const evaluate = (more: Partial<PlanFacts> = {}) => calculateSettlementPlan({ ...facts, ...more });
const event: WorldSourceEntry = { key:'watch', visit:'bay', turn:5, kind:'战斗', label:'岸台守卫', amount:8, total:108, rank:'头目' };

describe('本次行程的评分与应发计划', () => {
  it('40/35/15/10 分别来自主线、源、支隐藏和特别表现，已付总额不混入标准币', () => {
    const side = { ...main, id:'T_2', kind:'支线' as const, rating:'B', reward:'金币 20' };
    const hidden = { ...side, id:'T_3', hiddenQuest:true, rating:'S' };
    const result = evaluate({ tasks: [main, side, hidden], journal:[event] });
    expect(result).toMatchObject({ mainDone:1, sideDone:1, hiddenDone:1, failed:0, complete:true,
      scores:{ main:80, source:88, side:76.5, special:88 }, score:83.1, grade:'A', multiplier:1.6,
      currency:'乐园币', base:40000, amount:64000, encounterAmount:0, attrPoints:0, realAttrPoints:13,
      skillPoints:13, goldSkillPoints:2, potential:9, levels:2, brandLevels:1, chest:'稀有级', crystal:{ size:'小', qty:1 } });
  });
  it('缺项按剩余权重同比分配，主线已达成且源为零时仍有正常通关奖励', () => {
    const plan = evaluate({ worldSource:0, tasks:[{ ...main, rating:undefined }] });
    expect(plan).toMatchObject({ scores:{ main:65, source:0, side:null, special:null },
      score:34.7, complete:true, grade:'D', multiplier:0.5, amount:20000 });
    expect(settlementRating(plan)).toContain('未记录');
    expect(evaluate({ forced:true }).forced).toBe(false);
  });
  it('档位按已验收必选环，跳过环不计入平均分，不覆盖同额但不同环的承诺', () => {
    const task: MiscTask = { ...main, status:'进行中', reward:'乐园币 +100', rings:[
      { idx:1, status:'done', goal:'寻找燃料', rating:'S', reward:'乐园币 +100' },
      { idx:2, status:'done', goal:'启动灯塔', rating:'A', reward:'乐园币 +100' },
      { idx:3, status:'skipped', goal:'护送', optional:true, rating:'E', reward:'物品「旧图」' },
    ] };
    const result = evaluate({ tasks:[task] });
    expect(result.complete).toBe(true);
    expect(result.scores).toEqual({ main:84, source:88, side:null, special:null });
    expect(result.promises).toEqual([1,2].map(ring => ({ taskId:task.id, taskName:task.name, ring, reward:task.reward })));
    expect(taskPromises({ ...task, reward:'物品「旧图」' })).toHaveLength(2);
    expect(taskPromises({ ...task, reward:'额外技能点 +1' }).at(-1)).toMatchObject({ reward:'额外技能点 +1' });
    const legacy: MiscTask = { ...main, reward:'乐园币 +100。', rings:[{ idx:1, status:'active', goal:'核对船号', reward:'乐园币 +100' }] };
    expect(taskPromises(legacy)).toEqual([{ taskId:main.id, taskName:main.name, ring:1, reward:'乐园币 +100' }]);
    expect(taskPromises({ ...legacy, status:'进行中' })).toEqual([]);
  });
  it('有待续、未清必选环或另一条未完成主线时不误归档，强行回归没有任何正向奖励', () => {
    const pending: MiscTask = { ...main, id:'T_2', mvuChain:true, awaitingNextRing:true,
      rings:[{ idx:1, goal:'补齐齿轮', status:'done', reward:'乐园币+100' }] };
    expect(settlementComplete(pending)).toBe(false);
    expect(settlementComplete({ ...pending, awaitingNextRing:false, rings:[
      ...pending.rings!, { idx:2, goal:'启动机关', status:'active' }] })).toBe(false);
    const tasks = [main, pending];
    expect(evaluate({ tasks })).toMatchObject({ mainDone:1, complete:false, amount:0 });
    const failed = evaluate({ tasks, forced:true, journal:[{ ...event, unpaidCurrency:100, currency:'乐园币' }] });
    expect(failed).toMatchObject({ forced:true, grade:'E', multiplier:0, amount:0, encounterAmount:0, attrPoints:0,
      realAttrPoints:0, skillPoints:0, goldSkillPoints:0, potential:0, levels:0, brandLevels:0,
      chest:'', crystal:null, medal:false, promises:[] });
    expect(evaluate({ tasks:[] }).complete).toBe(false);
    expect(WORLD_SETTLEMENT_RULE).toContain('已公示的失败条款和适用豁免');
    expect(WORLD_SETTLEMENT_RULE).not.toContain('全属性-50%');
  });
  it('世界之源流水只按唯一未付战斗金额折算，同名事件及不同币种不叠加', () => {
    const unpaid: WorldSourceEntry = { ...event, unpaidCurrency:500, currency:'乐园币' };
    expect(evaluate({ journal:[unpaid, unpaid, { ...event, key:'old' }, { ...unpaid, key:'other', currency:'灵魂钱币' },
      { ...unpaid, key:'not-battle', kind:'探索' }] }).encounterAmount).toBe(500);
    expect(evaluate({ journal:[event] }).encounterAmount).toBe(0);
  });
  it('更高阶主角在低阶世界的宝箱仍受来源世界上限约束', () => {
    const tasks = [{ ...main, rating:'SSS' }];
    const result = evaluate({ tasks, worldSource:155.8, worldTier:'一阶', playerTier:'六阶' });
    expect(result).toMatchObject({ grade:'SSS', multiplier:3, currency:'灵魂钱币', base:100, amount:300, chest:'稀有级',
      medal:true, crystal:{size:'大',qty:1}, attrPoints:0, realAttrPoints:28 });
    expect(evaluate({ tasks, worldSource:145, worldTier:'四阶', playerTier:'二阶' })).toMatchObject({
      chest:'史诗级', attrPoints:28, realAttrPoints:0, amount:10500 });
    expect(evaluate({ tasks, worldSource:180, playerTier:'无上之境' })).toMatchObject({
      grade:'SSS', amount:3000000, chest:'传说级' });
  });
  it('超过四十条的支线全部评分，最晚加入的任务及其奖励不被截断', () => {
    const extras = Array.from({length:46}, (_,i): MiscTask => ({ ...main, kind:'支线', id:'T_' + (i+2),
      rating: i < 40 ? 'A' : 'D', reward:'物品「回执」' }));
    const plan = evaluate({ tasks:[main, ...extras] });
    expect(plan).toMatchObject({ mainDone:1, sideDone:46, scores:{side:73.5} });
    expect(plan.promises).toHaveLength(46);
    expect(plan.promises.at(-1)?.taskId).toBe('T_47');
  });
});
