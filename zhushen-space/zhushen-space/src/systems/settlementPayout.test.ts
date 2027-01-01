import { expect, it, beforeEach, afterEach } from 'vitest';
import { useMisc, type MiscTask, type ArchivedTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import { seedWalletIfEmpty, walletReset } from './ledger/walletCore';
import { itemCoreReset } from './ledger/itemCore';
import { useLedger } from './ledger/ledgerStore';
import { captureTurnValues } from './turnChanges';
import { TurnSettlement } from './turnSettlement';
import { runStateTransaction } from './stateTransaction';
import { paymentTerms, rememberTaskPayments, taskDues } from './settlementDues';
import { prepareSettlementAccount } from './settlementAccounting';
import { isSettlementCard } from './settlementCard';
import { buildSettlementPlan } from './settlementPlan';
import { seedExchangeInput, worldKeysInput } from './settlementIntent';
import { currentVisit } from './settlementHonors';
import { returnFromWorld } from './worldEntry';
import { redeemWorldOffer } from './worldExchange';

const worldName = '夜港';
const first: MiscTask = { id:'T_1', name:'护航', kind:'主线', worldName, desc:'救回水手', status:'进行中', startTime:'', endTime:'',
  reward:'乐园币 600', penalty:'强行处决', addedAt:11, mvuChain:true,
  rings:[{idx:1,status:'active',goal:'拿到信标',reward:'乐园币 +200'}, {idx:2,status:'planned',goal:'船靠岸',reward:'400乐园币'}] };
const cleared: ArchivedTask = { ...first, status:'已完成', settledAt:100, rating:'S',
  rings:first.rings!.map(r => ({...r,status:'done',rating:'S'})) };
const side: ArchivedTask = { ...cleared, id:'T_2', name:'抄录', kind:'支线', reward:'100乐园币、技能点+2、物品「日志」×2',
  rings:undefined, receivedGoods:[{name:'日志', qty:1}] };
const restore = [useMisc,useItems,useWorldRecord,usePlayer,useSkillTree,useVariableMode].map(st => {
  const s = st.getState(); return () => st.setState(s as never,true);
});
const card = '<世界结算>【最终清算】\n获得货币：999999 乐园币\n综合评价：SSS</世界结算>\n' +
  '<state>乐园币 += 999999\n技能点 += 99</state>\n<upstore>createItem({"name":"日志","category":"重要物品","quantity":2})\n' +
  'createItem({"name":"传说级奖励宝箱","category":"重要物品","quantity":1})\n' +
  'createItem({"name":"夜港钟室秘匣","category":"重要物品","desc":"开启可得本世界战利品","quantity":1})</upstore>';
beforeEach(() => {
  useVariableMode.setState({mode:'mvu'});
  useMisc.setState({worldName, worldTier:'一阶', lastWorldSettleAt:1, tasks:[], archivedTasks:[cleared,side], turnCount:9});
  usePlayer.getState().setProfile({name:'唐原', tier:'一阶', level:3, worldSource:108, brandLevel:'2', attrPoints:4, realAttrPoints:0});
  useItems.setState({items:[], currency:{乐园币:100, 灵魂钱币:0, 技能点:5, 黄金技能点:1}});
  seedWalletIfEmpty({...useItems.getState().currency});
});
afterEach(() => {
  useLedger.getState().clear();walletReset();itemCoreReset();restore.forEach(fn=>fn());localStorage.clear();
});
it('固定数额支持前后缀、千分位、组合，忽略概率和区间', () => {
  expect(paymentTerms('1,280枚乐园币、潜能点+3，黄金技能点 ×1、真实属性点2，技能点+1，乐园币+100',false))
    .toEqual({乐园币:1380, 潜能点:3, 黄金技能点:1, 真实属性点:2, 技能点:1});
  expect(paymentTerms('乐园币500～900，奖励 20% 概率获得1技能点，可能获得 300 乐园币',false)).toEqual({});
});
it('两份任务同楼到账，分开记账，保留主线活动环的实领', () => {
  useMisc.setState({ tasks:[first,{ ...side,status:'进行中' }],archivedTasks:[] });
  const before = captureTurnValues();
  useMisc.setState({ tasks:[{ ...first, rings: [cleared.rings![0],{...first.rings![1],status:'active'}]}],archivedTasks:[side] });
  useItems.getState().adjustCurrency('乐园币',300);
  rememberTaskPayments(before,captureTurnValues(),'护航已发放乐园币 +200。抄录已发放100乐园币。');
  expect(useMisc.getState().tasks[0].received).toEqual({乐园币:200});
  expect(useMisc.getState().archivedTasks[0].received).toEqual({乐园币:100});
  useMisc.setState({tasks:[], archivedTasks:[{...cleared,received:useMisc.getState().tasks[0].received},useMisc.getState().archivedTasks[0]]});
  expect(taskDues(buildSettlementPlan(),new Map(),false).due).toEqual({乐园币:400,技能点:2});
});
it.each([undefined,'乐园币 ×100'])('同楼主线推进、支线另行核销时，回归只补未付的主线和技能点（分环 %s）', reward => {
  const start = { ...first, reward:'600乐园币，回归时发放',rings:first.rings!.map(r=>({...r,reward:undefined})) };
  const ring = { idx:1,goal:'切换照明电源',reward,status:'done' as const };
  useMisc.setState({tasks:[start,{...side,status:'进行中',rings:[{...ring,status:'active'}]}],archivedTasks:[]});
  const before = captureTurnValues();
  useMisc.setState({tasks:[{...start,rings:start.rings.map(r=>({...r,status:r.idx===1?'done':'active'}))}],
    archivedTasks:[{...side,rings:[ring]}]});
  useItems.getState().adjustCurrency('乐园币',100);
  const after = captureTurnValues();
  for (let i=0;i<2;i++) rememberTaskPayments(before,after,'【支线·抄录：验收通过。】\n【报酬100乐园币，当轮核销，已入账。】\n护航第1环已完成。');
  expect(useMisc.getState().tasks[0].received).toBeUndefined();
  const paid = useMisc.getState().archivedTasks[0];
  expect(paid.received).toEqual({乐园币:100});
  useMisc.setState({tasks:[],archivedTasks:[cleared,paid]});
  expect(taskDues(buildSettlementPlan(),new Map(),false).due).toEqual({乐园币:600,技能点:2});
});
function depart(simulateFailure = false, input = '【结算任务】', reply = card) {
  return runStateTransaction('回归验收', () => {
    expect(isSettlementCard(input,reply)).toBe(true);
    const account = prepareSettlementAccount(reply,[],captureTurnValues(),input);
    useMisc.getState().markWorldSettled();
    new TurnSettlement(10).apply(account.commands,'narrative',{returning:true,playerAction:input});
    if (simulateFailure) useItems.getState().adjustCurrency('技能点',-1);
    account.verify(captureTurnValues,10);
    returnFromWorld(10,20);
    return account.receipt(captureTurnValues());
  });
}
it.each([false,true])('结算回复误写货架商品不直接入包，明确契约仍按应付数量核销（有约定 %s）', promised => {
  const special='猎影破甲手雷';
  usePlayer.getState().setProfile({homeParadise:'轮回乐园'});
  if (promised) useMisc.setState({archivedTasks:[cleared,{...side,reward:'物品「猎影破甲手雷」×1'}]});
  const extras=[special,'轮回乐园·猎影破甲手雷','夜港·潮盐止血粉','夜港·夜行药剂','港口通行证'];
  const reply = card.replace('</upstore>', '\n'+extras.map(name =>
    'createItem('+JSON.stringify({name,category:'消耗品',quantity:3})+')').join('\n')+'</upstore>');
  depart(false, '【结算任务】',reply);
  const qty = (name:string) => useItems.getState().items.reduce((n,i) => n+(i.name===name ? i.quantity:0),0);
  expect(extras.map(qty)).toEqual([Number(promised),0,0,0,3]);
  const [sheet]=useWorldRecord.getState().exchanges;
  expect(sheet.slots.every(s => !s.redeemed)).toBe(true);
  const before=useItems.getState().currency.乐园币;
  redeemWorldOffer(sheet,'realm');
  expect(qty(special)).toBe(Number(promised)+1);
  expect(useItems.getState().currency.乐园币).toBe(before-800);
  expect(() => redeemWorldOffer(sheet,'realm')).toThrow();
});
it('同楼先探索后建世界志的旧行程凭据仍可解锁商品，更早的同名世界记录不会串入', () => {
  const visit = currentVisit();
  const id = useWorldRecord.getState().activateWorld({name:worldName,turn:5});
  useWorldRecord.getState().updateRecord(id, {entryTimestamp:5});
  usePlayer.getState().setProfile({sourceJournal:[
    {key:'prev',visit,turn:4,kind:'探索',label:'护送水手',amount:2,total:2},
    {key:'next',visit,turn:5,kind:'探索',label:'调查密室',amount:2,total:4},
  ]});
  const receipt = depart();
  expect(receipt.exchangeId).toBe(id);
  expect(receipt.sourceJournal).toMatchObject([{key:'next',visit}]);
  expect(useWorldRecord.getState().exchanges[0].slots[1].reason).toContain('调查密室');
});
it('转化种子只给一枚，保留单独的任务欠款，不发世界奖或里程碑', () => {
  useMisc.setState({archivedTasks:[{...cleared,received:{乐园币:200}}]});
  usePlayer.getState().setProfile({worldSource:99});
  expect(()=>depart(false,seedExchangeInput)).toThrow('不足');
  usePlayer.getState().setProfile({worldSource:108});
  const receipt = depart(false,seedExchangeInput);
  expect(receipt.exchangeId).toBeUndefined();
  expect(useWorldRecord.getState().exchanges).toEqual([]);
  expect(receipt.plan).toMatchObject({seedExchange:true,amount:0,levels:0,attrPoints:0,skillPoints:0});
  expect(useItems.getState().currency).toMatchObject({乐园币:500,技能点:5,黄金技能点:1});
  expect(usePlayer.getState().profile).toMatchObject({level:3,brandLevel:'2',attrPoints:4,worldSource:0,worldHonors:{earned:[]}});
  expect(useItems.getState().items.map(t=>[t.name,t.quantity])).toEqual([['世界之种',1]]);
  expect(()=>depart(false,seedExchangeInput)).toThrow();
});
it('125% 达到 SS 时只领一档奖励并继承 S+ 里程碑，已核销款不重发', () => {
  usePlayer.getState().setProfile({worldSource:125});
  const extra = {...side,id:'T_3',name:'封印密室',hiddenQuest:true,reward:'',receivedGoods:undefined};
  const final = {...side,id:'T_4',name:'护送商队',reward:'',receivedGoods:undefined};
  useMisc.setState({archivedTasks:[cleared,{...side,received:{乐园币:100}},extra,final]});
  const receipt = depart();
  expect(receipt.plan).toMatchObject({effectiveCount:5,grade:'SS',amount:46000,worldChest:false,levels:4,brandLevels:5});
  const [shelf] = useWorldRecord.getState().exchanges;
  expect(shelf).toMatchObject({id:receipt.exchangeId,grade:'SS',world:worldName,turn:10});
  expect(shelf.slots.map(s => s.id)).toEqual(['local','deed','realm','medal']);
  expect(useItems.getState().currency).toMatchObject({乐园币:100+46000+600,技能点:5+13+4+2,黄金技能点:1});
  expect(usePlayer.getState().profile).toMatchObject({attrPoints:34,level:7,brandLevel:'7',worldSource:0,
    worldHonors:{sCount:1,perfectCount:1,earned:['rank-s','perfect']}});
  expect(captureTurnValues().bonusPP).toBe(19);
  expect(useItems.getState().items.some(t=>t.name==='世界级宝箱')).toBe(false);
  const paid=captureTurnValues();
  expect(()=>depart()).toThrow('没有待结算');
  expect(captureTurnValues().currency).toEqual(paid.currency);
  const charm = redeemWorldOffer(shelf, 'medal');
  expect(charm).toMatchObject({category:'饰品', origin:worldName, acquisition:'世界专属兑换'});
  expect(useItems.getState().items.some(i => i.name === '通关勋章')).toBe(false);
  expect(useItems.getState().items.some(i => i.name === '完美攻略者纪念徽章')).toBe(true);
  expect(useItems.getState().currency).toEqual(paid.currency);
});
it('150% 首次突破只发一个世界级宝箱和一枚徽章，低阶不能替换钥匙，不重复兑现成就', () => {
  usePlayer.getState().setProfile({worldSource:150});
  expect(()=>depart(false,worldKeysInput)).toThrow('资格');
  expect(depart().plan).toMatchObject({grade:'SSS',worldChest:true,amount:60000});
  expect(useItems.getState().currency).toMatchObject({乐园币:100+60000+600+100,技能点:5+16+5+2,黄金技能点:1});
  expect(usePlayer.getState().profile).toMatchObject({attrPoints:40,level:8,brandLevel:'8',worldSource:0});
  expect(captureTurnValues().bonusPP).toBe(24);
  for (const name of ['世界级宝箱','完美攻略者纪念徽章']) {
    expect(useItems.getState().items.filter(t=>t.name===name).map(t=>t.quantity)).toEqual([1]);
  }
  expect(usePlayer.getState().profile.worldHonors).toMatchObject({sCount:1,perfectCount:1,earned:['rank-s','perfect','source-150']});
  expect(()=>depart()).toThrow('没有待结算');
  expect(usePlayer.getState().profile.worldHonors?.perfectCount).toBe(1);
});
it('八阶改领三枚钥匙，保留常规奖和新增第五次完美攻略权限，不重复颁发首通或扩容', () => {
  usePlayer.getState().setProfile({worldSource:152,level:72,tier:'八阶',worldHonors:{sCount:4,perfectCount:4,
    earned:['rank-s','perfect','triple-s','source-150'],lastVisit:'prior',storageM3:15,privileges:['储蓄空间扩容 15 m³']}});
  useMisc.setState({worldTier:'八阶'});
  const plan = depart(false,worldKeysInput).plan;
  expect(plan).toMatchObject({grade:'SSS',worldChest:false,worldKeys:true});
  expect(useItems.getState().items.find(t=>t.name==='世界钥匙')?.quantity).toBe(3);
  expect(useItems.getState().items.some(t=>/世界级宝箱|完美攻略者/.test(t.name))).toBe(false);
  expect(useItems.getState().currency.灵魂钱币).toBe(plan!.amount);
  expect(usePlayer.getState().profile.worldHonors).toMatchObject({perfectCount:5,storageM3:15,privileges:['储蓄空间扩容 15 m³','高级结算权限']});
});
it('世界总额含已分配的途中所得和升级点，另奖单算，第三次卓越扩容只记一次', () => {
  usePlayer.getState().setProfile({worldSource:150,visitAttributes:{visit:currentVisit(),normal:5,real:0},
    worldHonors:{sCount:2,perfectCount:0,earned:['rank-s'],lastVisit:'prior',storageM3:0,privileges:[]}});
  useMisc.setState({archivedTasks:[cleared,{...side,reward:'额外普通属性点 +2'}]});
  const receipt=depart();
  expect(receipt.plan).toMatchObject({attrPoints:36,attrPaid:5,attrFromLevel:15,attrDue:16});
  expect(usePlayer.getState().profile).toMatchObject({attrPoints:4+36-5+2,worldHonors:{sCount:3,perfectCount:1,storageM3:15}});
  expect(usePlayer.getState().profile.visitAttributes).toBeUndefined();
});
it('旧档重复编号以结案为准，同楼另有非任务收入时只扣已实领任务款', () => {
  useMisc.setState({ tasks:[first,{ ...side,status:'进行中' }],archivedTasks:[cleared] });
  const before = captureTurnValues();
  useMisc.setState({tasks:[first],archivedTasks:[cleared,side]});
  useItems.getState().adjustCurrency('乐园币',160);
  rememberTaskPayments(before,captureTurnValues(),'抄录已发放100乐园币。另有运费收入60乐园币。');
  const plan=buildSettlementPlan();
  expect(plan.tasks).toHaveLength(2);
  expect(plan.complete).toBe(true);
  expect(taskDues(plan,new Map(),false).due.乐园币).toBe(600);
});
it('任务原价与环小计只计一次，实际钱包、升级、潜能及实物全部对账，归零后拒绝再次发奖', () => {
  useMisc.setState({archivedTasks:[{...cleared,received:{乐园币:200}},side]});
  const plan = buildSettlementPlan();
  const receipt = depart();
  expect(receipt.plan?.mainDone).toBe(1);
  expect(receipt.source).toBe(108);
  expect(usePlayer.getState().profile.worldSource).toBe(0);
  expect(useItems.getState().currency).toMatchObject({乐园币:100+plan.amount+500,技能点:5+plan.skillPoints+plan.levels+2});
  expect(useItems.getState().items.filter(t=>/宝箱|秘匣/.test(t.name))).toHaveLength(1);
  expect(useItems.getState().items.find(t=>t.name==='日志')?.quantity).toBe(1);
  expect(()=>depart()).toThrow('没有待结算');
});
it('入账不完整时整笔回滚并可重试', () => {
  const before=captureTurnValues();
  expect(()=>depart(true)).toThrow('核账未通过');
  expect(useWorldRecord.getState().exchanges).toEqual([]);
  const restored=captureTurnValues();
  expect(restored.currency).toEqual(before.currency);
  expect(restored.profile).toEqual(before.profile);
  expect(restored.items).toEqual(before.items);
  expect(restored.bonusPP).toBe(before.bonusPP);
  expect(restored.worldName).toBe(worldName);
  expect(depart().plan?.sideDone).toBe(1);
  expect(useWorldRecord.getState().exchanges).toHaveLength(1);
});
it('当次旅程超过四十条归档仍完整保留，不遗失首条主线', () => {
  for (let i=3;i<=53;++i) {
    const t = { ...first,id:'T_'+i,name:'委托'+i,kind:'支线' as const,rings:undefined };
    useMisc.setState({tasks:[t]});
    useMisc.getState().settleTask(t.id,'已完成');
  }
  const plan=buildSettlementPlan();
  expect(plan.tasks).toHaveLength(53);
  expect(plan.mainDone).toBe(1);
  expect(plan.sideDone).toBe(52);
});
it('六阶同时入账灵魂钱币和旧任务乐园币，成长、烙印及结晶按核定数量到账', () => {
  usePlayer.getState().setProfile({level:52,tier:'六阶',brandLevel:'Lv.53'});
  useMisc.setState({worldTier:'六阶',archivedTasks:[cleared]});
  const plan = buildSettlementPlan();
  const receipt = depart();
  expect(plan.currency).toBe('灵魂钱币');
  expect(useItems.getState().currency).toMatchObject({乐园币:700,灵魂钱币:plan.amount});
  expect(usePlayer.getState().profile).toMatchObject({brandLevel:String(53+plan.brandLevels), realAttrPoints:plan.realAttrPoints});
  expect(receipt.plan?.crystal).toBeTruthy();
  expect(useItems.getState().items.filter(it=>it.name.includes('灵魂结晶')).map(it=>it.quantity)).toEqual([plan.crystal!.qty]);
});
it('未完成主线不能仅凭模型自称有回归许可领通关奖，强退保留公示条款', () => {
  useMisc.setState({tasks:[first],archivedTasks:[side]});
  const before = captureTurnValues();
  expect(()=>prepareSettlementAccount(card+'无主线豁免',[],before,'【结算任务】')).toThrow('主线尚未验收');
  const account = prepareSettlementAccount(card,[],before,'确认回归');
  new TurnSettlement(10).apply(account.commands,'narrative',{returning:true,playerAction:'确认回归'});
  account.verify(captureTurnValues);
  const receipt = account.receipt(captureTurnValues());
  expect(receipt.plan).toMatchObject({grade:'E',amount:0,forced:true});
  expect(receipt.exchangeId).toBeUndefined();
  expect(useWorldRecord.getState().exchanges).toEqual([]);
  expect(receipt.notes.join()).toContain('强行处决');
  expect(captureTurnValues().currency).toEqual(before.currency);
});
it('强退仅核算未完成任务公示的减点，已完成任务与模型清单不能追加惩罚', () => {
  useMisc.setState({tasks:[{...first,penalty:'全属性永久下降1点'}],archivedTasks:[{...cleared,id:'T_9',penalty:'全属性永久下降20%'}]});
  const before=captureTurnValues();
  const account=prepareSettlementAccount(card,[],before,'强行回归');
  new TurnSettlement(10).apply(account.commands,'narrative',{returning:true,playerAction:'强行回归'});
  account.verify(captureTurnValues);
  expect(Object.values(captureTurnValues().profile.attrs)).toEqual(Object.values(before.profile.attrs).map(n=>n-1));
});

it('最终实物清单和任务约定互证时可补无指令的单件，不能凭单边公告或此前已交物重复发放', () => {
  const a = {...cleared, rings:undefined,reward:'世界之源0%至5%，基础奖励800乐园币与舒缓海盐茶礼盒'};
  const b = {...side,receivedGoods:undefined,reward:'定制海风邮戳纪念册与300乐园币'};
  useMisc.setState({archivedTasks:[a,b]});
  const text = '<世界结算>【最终清算】\n综合评级：A+\n获得货币：1100 乐园币\n- 获得实物奖励：舒缓海盐茶礼盒 ×1、定制海风邮戳纪念册 ×1、虚构奖品 ×1、定制海风邮戳纪念册 ×1\n</世界结算>';
  const payout = (raw=text) => prepareSettlementAccount(raw,[],captureTurnValues(),'【结算任务】').commands;
  const issued = payout();
  expect(issued.match(/定制海风邮戳纪念册/g)).toHaveLength(1);
  expect(issued.match(/舒缓海盐茶礼盒/g)).toHaveLength(1);
  expect(issued).not.toContain('虚构奖品');
  expect(payout(text.replace('茶礼盒 ×1','茶礼盒 ×100'))).not.toContain('茶礼盒');
  expect(payout(text+'<upstore>createItem({"name":"舒缓海盐茶礼盒","category":"重要物品","quantity":1})</upstore>').match(/茶礼盒/g)).toHaveLength(1);
  useMisc.setState({archivedTasks:[{...a,receivedGoods:[{name:'舒缓海盐茶礼盒',qty:1}]},{...b,reward:'随机奖励，定制海风邮戳纪念册与300乐园币'}]});
  expect(payout()).not.toMatch(/茶礼盒|纪念册/);
});
