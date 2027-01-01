import { describe, expect, it } from 'vitest';
import type { MiscTask } from '../store/miscStore';
import { WORLD_SETTLEMENT_RULE } from '../promptRules';
import { calculateSettlementPlan, settlementComplete, taskPromises, type PlanFacts } from './settlementPlan';
import { baseRating, gradeRewards, worldRating } from './settlementGrade';
import type { WorldSourceEntry } from './worldSource';

const main: MiscTask = { id:'T_1', name:'点亮信标', kind:'主线', status:'已完成', desc:'守住岸台',
  reward:'', penalty:'', startTime:'', endTime:'', addedAt:12, rating:'A' };
const facts: PlanFacts = { worldName:'夜航湾', worldTier:'五阶', playerTier:'五阶', worldSource:100, tasks:[main] };
const evaluate = (more: Partial<PlanFacts> = {}) => calculateSettlementPlan({ ...facts, ...more });
const event: WorldSourceEntry = { key:'watch', visit:'bay', turn:5, kind:'战斗', label:'岸台守卫', amount:8, total:108, rank:'头目' };
const chain: MiscTask = { ...main, mvuChain:true,
  rings:['取得航图','修复引航灯','撤离居民','封闭裂隙'].map((goal,i) => ({goal,idx:i+1,status:'done'})) };
const side: MiscTask = { ...main, id:'T_2', name:'转交日志', kind:'支线' };
const hidden: MiscTask = { ...side, id:'T_3', name:'还原真相', hiddenQuest:true };

describe('主线固定权重', () => {
  it.each([1,2,3,4,5,12])('%s 个必选环不放大主线评分，真实高难挑战仍有晋升资格', count => {
    const task={...chain,rings:Array.from({length:count},(_,i)=>({idx:i+1,goal:'目标'+i,status:'done' as const}))};
    const plan=evaluate({worldSource:80,sharedMain:true,tasks:[task,hidden],
      journal:[{...event,taskId:hidden.id,kind:'隐藏',amount:20,distinction:'重大隐藏'}]});
    expect(plan).toMatchObject({mainStages:count,mainRatingUnits:4,effectiveCount:5,grade:'S+'});
    expect(evaluate({worldSource:80,sharedMain:true,tasks:[task]}).grade).toBe('S');
  });
  it('跳过或待续的必选环不会获得完整权重，强行回归无收益', () => {
    const skipped={...chain,rings:chain.rings!.map(r=>r.idx===2?{...r,status:'skipped' as const}:r)};
    expect(evaluate({sharedMain:true,tasks:[skipped]})).toMatchObject({mainStages:3,mainStagesTotal:4,mainRatingUnits:3});
    expect(evaluate({sharedMain:true,tasks:[{...chain,awaitingNextRing:true}],forced:true}))
      .toMatchObject({complete:false,forced:true,grade:'E',amount:0});
  });
  it('同一完整主线在旧结算保留原环数和档位，新结算只折算一次', () => {
    const tasks=[{...chain,rings:chain.rings!.slice(0,2)}];
    expect(evaluate({worldSource:20,tasks})).toMatchObject({mainStages:2,effectiveCount:2,grade:'A-'});
    expect(evaluate({worldSource:30,tasks,sharedMain:true})).toMatchObject({mainStages:2,effectiveCount:4,grade:'A+'});
  });
});

describe('从世界之源到最终档位', () => {
  it('世界之源按下限取档，保留小数，不跨界四舍五入', () => {
    const cuts = [0,5,10,15,20,25,30,40,55,100];
    const grades = ['D','C','B-','B','B+','A-','A','A+','S-','S'];
    expect(cuts.map(baseRating)).toEqual(grades);
    expect(cuts.slice(1).map(n=>baseRating(n-0.1))).toEqual(grades.slice(0,-1));
  });
  it.each([
    [38.9,2,'A+'], [39.3,5,'S-'], [41.3,7,'S'], [55,2,'S'],
    [30,1,'A'], [30,4,'A+'], [30,6,'S-'], [30,9,'S'], [25,10,'S'], [100,40,'S'],
  ] as const)('%s%% 加 %s 项为 %s，单靠数量最高到 S', (worldSource,effectiveCount,grade)=>{
    expect(worldRating({worldSource,effectiveCount,complete:true,forced:false,perfect:false,
      higherTier:false,worldImpact:false,specialChallenge:false,gradeUp:false}).grade).toBe(grade);
  });
  it('白塔群岛 107% 四环、一支、一隐藏，旧档缺失评分及环流水也能按六项取得 S+', () => {
    const facts = {worldName:'白塔群岛', worldTier:'一阶', playerTier:'一阶', worldSource:107};
    const tasks = [chain,side,hidden].map(t=>({...t,rating:undefined}));
    const plan = evaluate({...facts,tasks});
    expect(plan).toMatchObject({complete:true,worldSource:107,mainDone:1,mainStages:4,mainStagesTotal:4,
      sideDone:1,hiddenDone:1,effectiveCount:6,baseGrade:'S',grade:'S+',worldChest:false,
      amount:35000,attrPoints:25,realAttrPoints:0,skillPoints:10,goldSkillPoints:0,potential:15,levels:3,brandLevels:4});
    expect(plan.gradeReasons.join()).toContain('完美攻略');
    expect(evaluate({...facts,tasks:[chain,side]})).toMatchObject({effectiveCount:5,grade:'S',amount:26000,
      attrPoints:20,skillPoints:8,potential:10,levels:3,brandLevels:3});
    expect(evaluate({...facts,tasks:[main,side,hidden]}).grade).toBe('S');
    for (const status of ['进行中','已失败']) {
      expect(evaluate({...facts,tasks:[...tasks,{...side,id:'T_4',name:'击退劫匪',status}]}).grade).toBe('S');
    }
    expect(evaluate({...facts,worldSource:149.9,tasks}).worldChest).toBe(false);
    expect(evaluate({...facts,worldSource:150,tasks:[main]})).toMatchObject({grade:'SSS',worldChest:true});
  });
  it('青沙渡 40% 五项仍是 S，白塔 107% 六项仍是 S+，只在原 S+ 上继续晋升', () => {
    const run = {playerTier:'一阶',worldTier:'一阶',tasks:[chain,side,hidden]};
    const three = {...chain,rings:chain.rings!.slice(0,3)};
    expect(evaluate({...run,worldSource:40,tasks:[three,side,hidden]})).toMatchObject({
      effectiveCount:5,grade:'S',amount:26000,attrPoints:20,skillPoints:8,potential:10,levels:3,brandLevels:3});
    for (const [worldSource,grade,amount] of [
      [107,'S+',35000],[124.99,'S+',35000],[125,'SS',46000],[149.99,'SS',46000],
      [150,'SSS',60000],[220,'SSS',60000],
    ] as const) {
      const plan = evaluate({...run,worldSource,activeEffects:['世界结算黄金技能点+1']});
      expect(plan).toMatchObject({grade,amount,baseGrade:'S',effectiveCount:6,worldChest:worldSource>=150,
        medal:true,goldSkillPoints:1,scores:{special:100}});
      expect(plan.gradeReasons.join(' ')).toContain('晋升 '+grade);
    }
    expect(evaluate({...run,worldSource:125,tasks:[chain,side]})).toMatchObject({grade:'S',amount:26000});
    expect(evaluate({...run,worldSource:125,tasks:[chain,side],activeEffects:['综合评价+1']})).toMatchObject({grade:'SS',amount:46000});
    expect(evaluate({...run,worldSource:180,tasks:[],forced:true})).toMatchObject({grade:'E',amount:0,worldChest:false});
  });
  it('所有阶位的 SS、SSS 奖励逐档递增，跨阶物资仍按低阶限制', () => {
    for (let tier=1;tier<=14;tier++) {
      const rewards = (['S+','SS','SSS'] as const).map(g=>gradeRewards(g,tier,tier));
      for (const key of ['amount',tier<4?'attrPoints':'realAttrPoints','skillPoints','potential','levels','brandLevels'] as const) {
        expect(rewards[1][key]).toBeGreaterThan(rewards[0][key]);
        expect(rewards[2][key]).toBeGreaterThan(rewards[1][key]);
      }
      expect(rewards.map(r=>r.crystal?.qty)).toEqual(tier===1?[1,1,1]:[3,4,5]);
      expect(gradeRewards('SSS',tier,1).materials).toEqual([]);
    }
    expect(gradeRewards('SS',8,8).materials).toEqual([{name:'精炼不朽石',quantity:25}]);
    expect(gradeRewards('SSS',8,8).materials).toEqual([{name:'精炼不朽石',quantity:30}]);
  });
  it('同轮一次性勾完且缺少独立总结的主线仅计一项，包含终局与贪婪环', () => {
    const rings = [...chain.rings!,{goal:'排除隐患',idx:5,status:'done' as const,optional:true}];
    const journal = rings.map(({idx}):WorldSourceEntry => ({...event,key:'ring:'+idx,taskId:chain.id,
      kind:idx===5?'贪婪':idx===4?'终局':'主线',ring:idx}));
    expect(evaluate({tasks:[{...chain,rings}],journal})).toMatchObject({mainStages:1,greedDone:0,effectiveCount:1});
    const separate = rings.map(r=>({...r,summary:'已成功'+r.goal}));
    expect(evaluate({tasks:[{...chain,rings:separate}],journal})).toMatchObject({mainStages:4,greedDone:1,effectiveCount:5});
    const duplicates = [...rings,{...rings[0],idx:6,goal:'第六环：取得航图'},{...rings[1],goal:'混入的同环'}];
    expect(evaluate({tasks:[{...chain,rings:duplicates}]})).toMatchObject({mainStages:4,greedDone:1,effectiveCount:5});
  });
  it('未接、重复、默认职业任务不占数量，职业任务原始承诺仍可兑现', ()=>{
    const jobs = [
      {...side,id:'T_4',name:'转交 日志。'}, {...side,id:'T_5',name:'未启委托',status:'未接取'},
      {...side,id:'T_6',name:'铁匠学徒',prof:true,reward:'乐园币 +100'},
      {...side,id:'T_7',name:'水手考核',prof:true,reward:'计入世界任务数量'},
    ];
    const plan = evaluate({tasks:[chain,side,hidden,...jobs]});
    expect(plan).toMatchObject({sideDone:2,hiddenDone:1,effectiveCount:7,grade:'S+'});
    expect(plan.promises).toContainEqual({taskId:'T_6',taskName:'铁匠学徒',reward:'乐园币 +100'});
  });
  it('额外晋档需要真实流水或已生效的固定条款，忽略自报评级、预告与概率词', ()=>{
    const major: WorldSourceEntry = {...event,kind:'隐藏',distinction:'重大隐藏',taskId:hidden.id,amount:20};
    const facts = {tasks:[main,hidden],worldSource:80};
    expect(evaluate({...facts,journal:[major]}).grade).toBe('S+');
    expect(evaluate({...facts,worldSource:79.9,journal:[major]}).grade).toBe('S');
    expect(evaluate({...facts,journal:[{...major,taskId:'T_999'}]}).grade).toBe('S');
    expect(evaluate({...facts,journal:[{...event,kind:'探索',distinction:'改变世界命运'}]}).grade).toBe('S+');
    expect(evaluate({...facts,worldTier:'六阶',journal:[event]}).grade).toBe('S+');
    expect(evaluate({...facts,activeEffects:['有概率综合评价+1','未生效世界结算黄金技能点+9']}))
      .toMatchObject({grade:'S',goldSkillPoints:0});
    expect(evaluate({...facts,activeEffects:['综合评价+1','世界结算时，额外获得黄金技能点+1']}))
      .toMatchObject({grade:'S+',goldSkillPoints:1});
  });
  it('普通和真实属性点、结算币种及高阶材料按阶位分离', ()=>{
    expect(gradeRewards('S+',3,3)).toMatchObject({attrPoints:35,realAttrPoints:0});
    expect(gradeRewards('S+',4,4)).toMatchObject({attrPoints:0,realAttrPoints:14});
    expect(evaluate({worldTier:'五阶',playerTier:'五阶'})).toMatchObject({currency:'乐园币',materials:[]});
    expect(evaluate({worldTier:'六阶',playerTier:'六阶'})).toMatchObject({currency:'灵魂钱币',
      materials:[{name:'圣灵级强化石',quantity:3}]});
    expect(gradeRewards('S+',9,9).materials).toEqual([{name:'灵魂晶魄',quantity:4},{name:'起源石',quantity:1}]);
  });
});

describe('本次行程的评分与应发计划', () => {
  it('按实际完成项和世界之源定档，任务原始评级与已付总额不混入标准币', () => {
    const side = { ...main, id:'T_2', kind:'支线' as const, rating:'B', reward:'金币 20' };
    const hidden = { ...side, id:'T_3', hiddenQuest:true, rating:'S' };
    const result = evaluate({ tasks: [main, side, hidden], journal:[event] });
    expect(result).toMatchObject({ mainDone:1, sideDone:1, hiddenDone:1, failed:0, complete:true,
      scores:{ main:100, source:100, side:100, special:null }, effectiveCount:3, baseGrade:'S', grade:'S', multiplier:2.6,
      currency:'乐园币', base:30000, amount:78000, encounterAmount:0, attrPoints:0, realAttrPoints:14,
      skillPoints:8, goldSkillPoints:0, potential:10, levels:3, brandLevels:3, chest:'传说级', crystal:{ size:'大', qty:2 } });
  });
  it('主线已达成且源为零时仍有正常通关奖励，未填评级与中文评级不回落到 B', () => {
    const plan = evaluate({ worldSource:0, tasks:[{ ...main, rating:undefined }] });
    expect(plan).toMatchObject({ scores:{ main:100, source:0, side:null, special:null },
      complete:true, grade:'D', multiplier:0.2, amount:6000 });
    expect(evaluate({ worldSource:0, tasks:[{...main,rating:'甲等'}] }).grade).toBe(plan.grade);
    expect(evaluate({ forced:true }).forced).toBe(false);
  });
  it('档位按已验收必选环，跳过环不计入有效项，不覆盖同额但不同环的承诺', () => {
    const task: MiscTask = { ...main, status:'进行中', reward:'乐园币 +100', rings:[
      { idx:1, status:'done', goal:'寻找燃料', rating:'S', reward:'乐园币 +100' },
      { idx:2, status:'done', goal:'启动灯塔', rating:'A', reward:'乐园币 +100' },
      { idx:3, status:'skipped', goal:'护送', optional:true, rating:'E', reward:'物品「旧图」' },
    ] };
    const result = evaluate({ tasks:[task] });
    expect(result.complete).toBe(true);
    expect(result).toMatchObject({mainStages:2, mainStagesTotal:2, effectiveCount:2, grade:'S'});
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
    expect(result).toMatchObject({ grade:'SSS', multiplier:6, currency:'灵魂钱币', base:100, amount:600, chest:'稀有级',
      medal:true, crystal:{size:'小',qty:1}, materials:[], attrPoints:0, realAttrPoints:35, worldChest:true });
    expect(evaluate({ tasks, worldSource:145, worldTier:'四阶', playerTier:'二阶' })).toMatchObject({
      grade:'S', chest:'史诗级', attrPoints:24, realAttrPoints:0, amount:31200 });
    expect(evaluate({ tasks, worldSource:180, playerTier:'无上之境' })).toMatchObject({
      grade:'SSS', amount:6000000, chest:'传说级' });
  });
  it('超过四十条的支线全部评分，最晚加入的任务及其奖励不被截断', () => {
    const extras = Array.from({length:46}, (_,i): MiscTask => ({ ...main, kind:'支线', id:'T_' + (i+2),
      name:'第'+i+'号委托',rating: i < 40 ? 'A' : 'D', reward:'物品「回执」' }));
    const plan = evaluate({ tasks:[main, ...extras] });
    expect(plan).toMatchObject({ mainDone:1, sideDone:46, effectiveCount:47, scores:{side:100} });
    expect(plan.promises).toHaveLength(46);
    expect(plan.promises.at(-1)?.taskId).toBe('T_47');
  });
});

describe('世界之源基础评价、任务升档与特殊条件', () => {
  const route: MiscTask = { ...main, rating:undefined, mvuChain:true,
    rings:['查清海图','夺回灯芯','守住栈桥','重启灯塔'].map((goal,i) => ({ idx:i+1, goal, status:'done' })) };
  const side: MiscTask = { ...main, kind:'支线', id:'T_2', name:'救援船员', rating:'良' };
  const hidden: MiscTask = { ...side, id:'T_3', name:'密室档案', hiddenQuest:true, rating:'甲等' };
  const perfect: Partial<PlanFacts> = { worldTier:'一阶', playerTier:'一阶', worldSource:107, tasks:[route, side, hidden] };
  it('基础档取真实来源值，下界计入下一档；升档最多常规 S', () => {
    const cuts = [0,5,10,15,20,25,30,40,55,100];
    const grades = ['D','C','B-','B','B+','A-','A','A+','S-','S'];
    cuts.forEach((cut,i) => {
      expect(baseRating(cut)).toBe(grades[i]);
      if (i) expect(baseRating(cut - 0.01)).toBe(grades[i-1]);
    });
    for (const [worldSource,effectiveCount,grade] of [
      [38.9,2,'A+'],[39.3,5,'S-'],[41.3,7,'S'],[106.76,6,'S'],[30,1,'A'],[15,10,'A+'],
    ] as const) {
      expect(worldRating({ worldSource,effectiveCount,complete:true,forced:false,perfect:false,
        specialChallenge:false,worldImpact:false,higherTier:false,gradeUp:false }).grade).toBe(grade);
    }
  });
  it('107% + 四个独立主线环 + 支线 + 隐藏 = 6 项 S+，不依赖世界名、任务评级或新流水', () => {
    const plan = evaluate(perfect);
    expect(plan).toMatchObject({ mainDone:1,mainStages:4,mainStagesTotal:4,sideDone:1,hiddenDone:1,effectiveCount:6,
      baseGrade:'S',grade:'S+',worldSource:107,worldChest:false,amount:35000,attrPoints:25,realAttrPoints:0,
      skillPoints:10,potential:15,goldSkillPoints:0,levels:3,brandLevels:4 });
    expect(plan.gradeReasons.join(' ')).toContain('完美攻略');
    expect(evaluate({...perfect,worldSource:99.99}).grade).toBe('S');
    expect(evaluate({...perfect,tasks:[route,side]}).grade).toBe('S');
    expect(evaluate({...perfect,tasks:[route,hidden]}).grade).toBe('S+');
    expect(evaluate({...perfect,tasks:[main,side,hidden]}).grade).toBe('S');
    expect(evaluate({...perfect,worldSource:149.9}).worldChest).toBe(false);
    expect(evaluate({worldSource:150})).toMatchObject({grade:'SSS',worldChest:true});
    expect(evaluate({worldSource:150,forced:true,tasks:[]})).toMatchObject({grade:'E',worldChest:false,materials:[]});
  });
  it('终局是末环，补发差额不增加项数；已丢失路线的旧档按原始逐环流水恢复', () => {
    const journal: WorldSourceEntry[] = route.rings!.map(r => ({ ...event,kind:r.idx===4?'终局':'主线',
      taskId:route.id, ring:r.idx, key:r.idx===4?'finale':'ring:'+route.id+':'+r.idx, turn:r.idx }));
    const expected = {mainStages:4,mainStagesTotal:4,effectiveCount:6,grade:'S+'};
    expect(evaluate({...perfect,journal})).toMatchObject(expected);
    const tasks = [main,side,hidden];
    expect(evaluate({...perfect,tasks,journal})).toMatchObject(expected);
    const last: WorldSourceEntry = {...journal[3],kind:'主线',key:'ring:T_1:4'};
    const prepaid = [...journal.slice(0,3),last,{...journal[3],turn:5}];
    expect(evaluate({...perfect,tasks,journal:prepaid})).toMatchObject(expected);
    const legacy = [...prepaid.slice(0,4),{...journal[3],ring:undefined}];
    expect(evaluate({...perfect,tasks,journal:legacy})).toMatchObject(expected);
    expect(evaluate({...perfect,tasks,journal:legacy.map(e=>({...e,taskId:'T_99'}))})).toMatchObject({
      mainStages:1,effectiveCount:3,grade:'S' });
    expect(evaluate({...perfect,tasks:[{...main,status:'进行中'},side,hidden],journal})).toMatchObject({
      complete:false,mainStages:0,grade:'E',promises:[] });
    expect(main.rings).toBeUndefined();
  });
  it('未接、拒绝及普通职业不扣分，已接未完成或失败会阻止完美攻略', () => {
    const extra = {...side,name:'额外委托',id:'T_4'};
    for (const status of ['未接取','拒绝','已拒绝','尚未接受','可接取']) {
      expect(evaluate({...perfect,tasks:[route,side,hidden,{...extra,status}]})).toMatchObject({
        grade:'S+',effectiveCount:6,failed:0 });
    }
    for (const status of ['进行中','已失败','已放弃']) {
      expect(evaluate({...perfect,tasks:[route,side,hidden,{...extra,status}]})).toMatchObject({
        grade:'S',effectiveCount:6,failed:status==='进行中'?0:1 });
    }
    expect(evaluate({...perfect,tasks:[route,side,hidden,{...extra,prof:true,status:'进行中'}]}).grade).toBe('S+');
    expect(evaluate({tasks:[main,{...extra,prof:true,reward:'计入世界综合评价'}]}).effectiveCount).toBe(2);
    expect(evaluate({tasks:[main,{...main,id:'T_4',status:'进行中'}]}).complete).toBe(false);
  });
  it('复制目标、改序号、同一回合无独立回执关单、同名委托不增加计分项', () => {
    const cloned: MiscTask = { ...route,rings:[
      {idx:1,status:'done',goal:'第一环：开门',reward:'乐园币+10'},
      {idx:1,status:'done',goal:'第一环：开门',reward:'乐园币+10'},
      {idx:2,status:'done',goal:'第2环 开门！'},
      {idx:3,status:'done',goal:'待揭晓'},
    ] };
    const copied = {...side,id:'T_5',name:'救援 船员。'};
    expect(evaluate({tasks:[cloned,side,copied,side]})).toMatchObject({mainStages:1,effectiveCount:2,sideDone:1});
    expect(taskPromises(cloned)).toHaveLength(1);
    const journal: WorldSourceEntry[] = route.rings!.map(r => ({ ...event,kind:'主线',taskId:route.id,ring:r.idx,key:'ring:'+r.idx }));
    expect(evaluate({...perfect,journal})).toMatchObject({effectiveCount:3,grade:'S'});
    expect(evaluate({...perfect,journal:journal.map((e,turn)=>({...e,turn}))})).toMatchObject({effectiveCount:6,grade:'S+'});
    const skipped = { ...route,rings:route.rings!.map((r,i)=>i===1?{...r,status:'skipped' as const}:r) };
    expect(evaluate({...perfect,tasks:[skipped,side,hidden]})).toMatchObject({mainStages:3,effectiveCount:5,grade:'S'});
  });
  it('重大挑战、跨阶头目、世界级事件与固定加成各有可验证依据；模型自述无效', () => {
    const special: WorldSourceEntry = {...event,kind:'隐藏',taskId:hidden.id,amount:20,distinction:'重大隐藏'};
    const mission = {tasks:[main,hidden],worldSource:80};
    expect(evaluate({...mission,journal:[special]}).grade).toBe('S+');
    expect(evaluate({...mission,worldSource:79.9,journal:[special]}).grade).toBe('S');
    expect(evaluate({...mission,journal:[{...special,taskId:'T_99'}]}).grade).toBe('S');
    const greed: MiscTask = {...route,rings:[...route.rings!,{idx:5,status:'done',goal:'封印风暴',optional:true}]};
    const extra: WorldSourceEntry = {...event,kind:'贪婪',taskId:greed.id,ring:5,amount:20};
    expect(evaluate({tasks:[greed],worldSource:80,journal:[extra]})).toMatchObject({effectiveCount:5,greedDone:1,grade:'S'});
    expect(evaluate({tasks:[greed],worldSource:80,journal:[{...extra,distinction:'高难贪婪'}]}).grade).toBe('S+');
    expect(evaluate({worldTier:'六阶',journal:[event]}).grade).toBe('S+');
    expect(evaluate({worldTier:'六阶',journal:[{...event,rank:'精英'}]}).grade).toBe('S');
    expect(evaluate({journal:[{...event,kind:'探索',distinction:'改变世界命运',amount:25}]}).grade).toBe('S+');
    expect(evaluate({worldName:'超脱世界',tasks:[{...main,name:'轮回级·重大隐藏',desc:'改变世界命运，综合评价+1'}],
      activeEffects:['若拯救世界则综合评价+1','综合评价+1%','黄金技能点+1']})).toMatchObject({grade:'S',goldSkillPoints:0});
    expect(evaluate({activeEffects:['世界结算时，综合评价提升一档','世界结算时，额外获得1点黄金技能点']}))
      .toMatchObject({grade:'S+',goldSkillPoints:1});
  });
  it('按档位统一币值与成长表，高阶实物受世界阶位限制', () => {
    for (const [grade,amount,attrPoints,skillPoints,potential] of [
      ['D',2000,2,0,1],['C',4000,4,1,2],['B',6000,6,2,3],['A-',8000,8,3,4],['A',10000,10,4,5],
      ['A+',12000,12,5,6],['S-',19000,15,6,8],['S',26000,20,8,10],['S+',35000,25,10,15],
      ['SS',46000,30,13,19],['SSS',60000,36,16,24],
    ] as const) {
      const reward = gradeRewards(grade,1,1);
      expect(reward).toMatchObject({amount,attrPoints,skillPoints,potential,realAttrPoints:0});
      expect(Math.round(reward.base*reward.multiplier)).toBe(amount);
    }
    for (let tier=6;tier<=14;tier++) {
      const reward = gradeRewards('S+',tier,tier);
      expect(reward.materials.length).toBeGreaterThan(0);
      expect(reward.materials.every(m=>m.quantity>0 && !m.name.includes('灵魂结晶'))).toBe(true);
      expect(gradeRewards('E',tier,tier).materials).toEqual([]);
      expect(gradeRewards('S+',tier,5).materials).toEqual([]);
    }
  });
});
