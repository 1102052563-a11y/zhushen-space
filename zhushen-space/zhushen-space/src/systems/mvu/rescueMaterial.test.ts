import { afterEach, beforeEach, expect, it } from 'vitest';
import { type InventoryItem, useItems } from '../../store/itemStore';
import { type MiscTask, useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useGame } from '../../store/gameStore';
import { usePlayer } from '../../store/playerStore';
import { useLocks, lkItemField, lkNpcField } from '../../store/lockStore';
import { prepareMvuSettlement } from './narrative';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { resetItemMemory, seedItemsIfEmpty } from '../ledger/itemCore';
import { resetWalletMemory, seedWalletIfEmpty } from '../ledger/walletCore';

const name='渡口转运', goal='把被困人员接回营地并安全安置';
const task:MiscTask={id:'T_1',name,kind:'主线',status:'进行中',desc:goal,finale:goal,progress:'已备妥船只',
  startTime:'第一日 08:00',endTime:'',worldName:'雪原',addedAt:100,mvuChain:true,currentRing:2,
  rings:[{idx:1,status:'done',goal:'准备船只',summary:'已备妥船只'},{idx:2,status:'active',goal}],
  reward:'通关时结算3200乐园币',penalty:'失败降低属性'};
const rope:InventoryItem={id:'I_B1_11',name:'麻绳一捆',quantity:1,effect:'可以牵引',category:'材料',
  gradeDesc:'白色',tags:[],addedAt:1,equipped:false};
const cloth:InventoryItem={...rope,id:'I_B1_14',name:'备用麻布',effect:'遮风用',category:'凡物'};
const story='你临时把粗麻绳绑在桩上，稳住船身。三人全数安全安置。主线任务「渡口转运」已完成。';
const replace=(path:string,value:unknown)=>({op:'replace',path,value});
const remove=(id:string)=>({op:'remove',path:'/物品/'+id});
const base=[replace('/世界/时间','第一日 09:06'),remove(rope.id),replace('/任务/T_1/完成本环',true),
  replace('/任务/T_1/本环总结','核实三人全数安全安置'),replace('/任务/T_1/进度','救援验收完成'),
  replace('/任务/T_1/状态','已完成')];
const opts={relaxed:true,separate:true};
function prepare(list:object[]=base,body=story,input='',context:object=opts) {
  return prepareMvuSettlement(body,{update:'<UpdateVariable><Analysis>Rescue</Analysis><JSONPatch>'+
    JSON.stringify(list)+'</JSONPatch></UpdateVariable>'},input,[],context);
}
function apply(list:object[]=base,body=story,input='') {
  const plan=prepare(list,body,input);
  expect(plan.plan.pending).toBeUndefined();
  runStateTransaction('救援核账',()=>new TurnSettlement(12).apply(body,'narrative',{mvu:plan}));
  return plan;
}
function held(p:ReturnType<typeof prepare>){return p.issues?.find(i=>i.reason.includes('保留原库存待核对'));}
beforeEach(()=>{
  useMisc.setState({worldName:'雪原',worldTime:'第一日 09:00',worldTier:'一阶',lastWorldSettleAt:50,sourceRulesAt:50,mainBudgetAt:50,
    tasks:[structuredClone(task)],archivedTasks:[],frozenTasks:[],turnCount:12});
  useItems.setState({items:[rope,cloth],shopBuybacks:[],panelEvents:[],recentlyDeleted:[],
    currency:{乐园币:200,灵魂钱币:30,黄金技能点:0,技能点:0}});
  seedItemsIfEmpty(useItems.getState().items);seedWalletIfEmpty({...useItems.getState().currency});
});
afterEach(()=>{
  useItems.setState(useItems.getInitialState(),true);
  useNpc.setState(useNpc.getInitialState(),true);
  useMisc.setState(useMisc.getInitialState(),true);
  usePlayer.setState(usePlayer.getInitialState(),true);
  useGame.setState(useGame.getInitialState(),true);
  useLocks.getState().clearLocks();
  resetItemMemory();resetWalletMemory();clearTurnChanges();localStorage.clear();
});
it('救援中临时用绳，验收任务并保留库存和原序号；再预检不能获取两次奖励',()=>{
  const p=apply();
  expect(held(p),JSON.stringify(p.issues)).toMatchObject({code:'MVU-300',indices:[1],level:'跳过'});
  expect(useMisc.getState().archivedTasks.find(t=>t.id===task.id)?.status).toBe('已完成');
  expect(useItems.getState().items).toEqual([rope,cloth]);
  expect(useItems.getState().currency.乐园币).toBe(200);
  const source=usePlayer.getState().profile.worldSource;
  expect(held(prepare())).toBeUndefined();
  expect(useMisc.getState().archivedTasks.filter(t=>t.id===task.id)).toHaveLength(1);
  expect(usePlayer.getState().profile.worldSource).toBe(source);
});
it('两件普通材料均无整件消耗依据时，按各自异常编号留档，现场麻布不扣为背包实物',()=>{
  const plan=apply([...base,remove(cloth.id)],story+'同伴用岸边的麻布包裹伤者。');
  expect(held(plan)?.indices).toEqual([1,6]);
  expect(useItems.getState().items).toEqual([rope,cloth]);
});
it('未指明归属的布料不扣，允许独立的中立回归时限通过原校验',()=>{
  const body='渡船靠岸，三名被困人员全数安全安置。主线任务「渡口转运」已完成。';
  const p=prepare([...base.filter((_,i)=>i!==1),remove(cloth.id),
    {op:'insert',path:'/限时状态/-',value:{名称:'任务回归时限',时长:'72小时',类型:'任务',倾向:'neutral',效果:'限时回归'}}],body);
  expect(held(p),JSON.stringify(p.issues)).toBeTruthy();
});
it('同轮验完两环，只暂缓麻布原操作，原任务计分与时间照常预检',()=>{
  const first='检查并修复岸边的救援渡船',one=first+'，救援渡船已经就位',two=goal+'，三人已经登岸，终局达成';
  useMisc.setState({tasks:[{...task,currentRing:1,desc:first,rings:[{idx:1,status:'active',goal:first},
    {idx:2,status:'planned',goal}]}]});
  const done='第一环与第二环均已达成：所有人已获救，主线全环达成。';
  const plan=apply([base[0],remove(cloth.id),base[2],replace('/任务/T_1/本环总结',one),
    replace('/任务/T_1/后续达成',[{序号:2,总结:two}]),replace('/任务/T_1/进度',done),base[5]],
    '主线《渡口转运》第一环已完成：'+one+'。\n主线《渡口转运》第二环已完成：'+two+'。\n'+done);
  expect(held(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[1]});
  expect(useMisc.getState().archivedTasks[0]?.rings?.map(r=>r.status),JSON.stringify(plan.repairs)).toEqual(['done','done']);
  expect(useItems.getState().items).toEqual([rope,cloth]);
});
it('同一句中明确舍弃别的容器，不据此扣除救援绳索；舍弃本物或省略宾语都不能拆',()=>{
  const summary=(s:string)=>base.map((o,i)=>i===3?replace('/任务/T_1/本环总结',s+'，用粗麻绳加固桩身并安全安置三人'):o);
  expect(held(prepare(summary('舍弃渡口竹筐保住人命'),story.replace('三人全数安全安置','核实外廊已经清空')))).toBeTruthy();
  for(const note of ['舍弃麻绳保住人命','全部舍弃','舍弃它','舍弃船上所有材料','舍弃麻绳装的竹筐保住人命'])
    expect(held(prepare(summary(note)))).toBeUndefined();
});
it.each(['上交麻绳才能开始撤离','以麻绳作为代价救回人质','救援前必须消耗一整捆粗麻绳',
  '接回伤者并将麻绳献祭','救援后将所带的物件交给村民','完成救援并归还绳索'])('明确交割或消耗要求保持关联组 %s',desc=>{
  useMisc.setState({tasks:[{...task,desc}]});
  expect(held(prepare())).toBeUndefined();
  expect(useMisc.getState().archivedTasks).toHaveLength(0);
});
it.each(['你把麻绳交给村长。','已用掉手中的一整捆麻绳。','将绳索赠送给他。','向祭坛献上供品。','必须先消耗材料才能脱险。'])('正文含交割或耗尽，拒绝降级 %s',prefix=>{
  expect(held(prepare(base,prefix+story))).toBeUndefined();
});
it.each([replace('/主角/乐园币',300),replace('/主角/生命值',99999),
  {op:'insert',path:'/物品/-',value:{名称:'铁锭',数量:1,类型:'材料',效果:'打造',品级:'白色'}},
  {op:'insert',path:'/交易事件/-',value:{类型:'服务支出',用途:'渡资',金额:10,货币:'乐园币'}},
  replace('/任务/T_1/奖励','追加奖励'),{op:'insert',path:'/限时状态/-',value:{名称:'回归时限',类型:'任务',倾向:'neutral',效果:'生命恢复'}},
  replace('/NPC/C2/物品/I_C2_04/数量',0),remove(rope.id),
])('钱货、增益或改写奖励不拆 %#',op=>expect(held(prepare([...base,op]))).toBeUndefined());
it('严格、普通、旧档和缺失工具均不走救援保留路径',()=>{
  for (const ctx of [{},{lenient:true},{...opts,strict:true}]) expect(held(prepare(base,story,'',ctx))).toBeUndefined();
  useMisc.setState({tasks:[{...task,addedAt:49}]});
  expect(held(prepare())).toBeUndefined();
  useMisc.setState({tasks:[structuredClone(task)],mainBudgetAt:undefined});
  expect(held(prepare())).toBeUndefined();
  useMisc.setState({mainBudgetAt:50});
  useLocks.getState().lock(lkItemField(rope.id,'quantity'),1);
  expect(held(prepare())).toBeUndefined();
  useLocks.getState().clearLocks();
  for(const item of [{...rope,locked:true},{...rope,quantity:2},{...rope,category:'重要物品' as const},{...rope,name:'回复药'}]){
    useItems.setState({items:[item]});
    expect(held(prepare())).toBeUndefined();
  }
  useItems.setState({items:[rope,{...rope,id:'I_B1_31'}]});
  expect(held(prepare())).toBeUndefined();
  useItems.setState({items:[rope,{...rope,id:'I_B1_31',name:'备用麻绳'}]});
  expect(held(prepare())).toBeUndefined();
  useItems.setState({items:[]});
  expect(held(prepare())).toBeUndefined();
});
it('仅有准备、没有独立救援结果时保持原拒绝',()=>{
  expect(held(prepare(base,'准备把麻绳绑在桩上，尚未安全安置任何人。'))).toBeUndefined();
});


function operator(id:string,name:string) {
  useNpc.getState().upsertNpc(id,{name,npcTag:'土著',worldName:'雪原',onScene:true,mvuLoadoutReady:{gear:true},items:[]});
}
const clothOps=[base[0],remove(cloth.id),...base.slice(2)];
const sleeve='你从包里取出备用麻布，在袖口勒紧两圈护住旧伤。三名乘客全数安全安置。主线《渡口转运》已完成。';
const deadline={名称:'回归时限',时长:'72小时',类型:'誓约',倾向:'neutral',效果:'请于期限内回归乐园',属性加成:{}};
const status=(row:object)=>({op:'insert',path:'/限时状态/-',value:row});
it('失去通信信号是现场风险，两位现场人物互递水壶与修船所用的半股绳索彼此独立',()=>{
  operator('C7','阿林');operator('C8','船长');
  useMisc.setState({tasks:[{...task,desc:'暴雪中营地即将失去通信信号。'+goal}]});
  const body='你解开随身粗麻绳，挑出一半股数加固船舷。阿林蹲下身，从衣袋摸出一个水壶递给船长。'+
    '三人全数安全安置。主线任务「渡口转运」已完成。'+
    '<details><summary><span>💭</span></summary>麻绳的代价和消耗合理吗？</details>';
  const hp=useGame.getState().player.hp-8;
  const plan=apply([...base,replace('/主角/生命值',hp)],body);
  expect(held(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[1]});
  expect(useGame.getState().player.hp).toBe(hp);
  expect(useMisc.getState().worldTime).toContain('09:06');
  expect(useMisc.getState().archivedTasks[0]?.status).toBe('已完成');
  expect(useItems.getState().items).toEqual([rope,cloth]);
});
it.each(['你从包里取出麻绳递给船长。','阿林拿出麻绳递给船长。','阿林拿出它递给船长。','有人摸出水壶递给船长。',
  '阿林摸出水壶递给你。','阿林摸出水壶递给船长，用麻绳换取过路费。','阿林取出你借给他的水壶递给船长。'])(
  '转交双方、货物或代价不独立不拆 %s',handover=>{
    operator('C7','阿林');operator('C8','船长');
    expect(held(prepare(base,handover+story))).toBeUndefined();
  });
it('只保护未用尽的袖口裹布，原有伤势与中立时限正常生成',()=>{
  const plan=apply([...clothOps,status(deadline)],sleeve);
  expect(held(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[1]});
  expect(useMisc.getState().archivedTasks[0]?.status).toBe('已完成');
  expect(useItems.getState().items).toEqual([rope,cloth]);
});
it('明确撕尽余料时照常扣除，不能按临时加固保留一整份',()=>{
  const plan=apply(clothOps,'你先用备用麻布勒紧袖口。你把剩下的备用麻布撕成窄条，全部用尽。三人全数安全安置。主线任务「渡口转运」已完成。');
  expect(held(plan)).toBeUndefined();
  expect(useItems.getState().items.find(x=>x.id===cloth.id)).toBeUndefined();
  expect(useMisc.getState().archivedTasks[0]?.status).toBe('已完成');
});
const loanTask=[base[0],remove(cloth.id),base[2],replace('/任务/T_1/本环总结','三人已安全安置，借用的铜制指北针完好归还。'),...base.slice(4)];
const returnPlan='先借用现场的器具，能归还的都归还。';
const loanScene=sleeve+'所借指北针已完好归还。';
it('借来的器具已归还，仍缠在手腕上的自有布料没有交付，人物离场改动继续预检',()=>{
  operator('C7','阿林');
  const plan=apply([...loanTask,replace('/NPC/C7/在场',false),status(deadline)],loanScene,returnPlan);
  expect(held(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[1]});
  expect(useNpc.getState().npcs.C7.onScene).toBe(false);
  expect(useItems.getState().items).toEqual([rope,cloth]);
  expect(useMisc.getState().archivedTasks[0]?.status).toBe('已完成');
});
it.each([sleeve+'所借工具已完好归还。',sleeve+'所借指北针和备用麻布已完好归还。',
  loanScene+'还须归还所有物资。',loanScene+'你将麻布交还给了向导。',sleeve+'所借指北针已完好归还才能放人。'])(
  '借物缺少明确回执或有其他交割条件不拆 %s',body=>{
    expect(held(prepare(loanTask,body,returnPlan))).toBeUndefined();
  });
it('背包有同物、原约需交付或角色解锁必须失去物品时不拆',()=>{
  useItems.setState({items:[rope,cloth,{...cloth,id:'I_B1_26',name:'备用指北针'}]});
  expect(held(prepare(loanTask,loanScene,returnPlan))).toBeUndefined();
  useItems.setState({items:[rope,cloth]});
  for(const desc of ['营救后必须失去麻布','救援者须归还指北针','必须失去信号器才能结束救援']){
    useMisc.setState({tasks:[{...task,desc}]});
    expect(held(prepare(loanTask,loanScene,returnPlan))).toBeUndefined();
  }
});
it.each([{属性加成:{力量:3}},{属性加成:[]},{倾向:'positive'},{效果:'回归时奖励生命值'}])(
  '有增益或异常的回归状态不拆 %#',patch=>{
    expect(held(prepare([...clothOps,status({...deadline,...patch})],sleeve))).toBeUndefined();
  });

const setupWork=()=>{
  const stages=['清点闸门零件并确定修缮顺序','拉紧松动门栓并固定漏水木板','检查升降装置，完成验收'];
  const one='岸边清点闸门零件，共有两枚铁钉和一块支撑板，确定修缮顺序。';
  const two='拉紧松动门栓并固定漏水木板，绑扎用的粗麻绳耗去了大半。';
  const route:MiscTask={...task,name:'岸闸修缮',desc:stages[0],finale:stages[2],progress:'开始修缮',currentRing:1,
    rings:stages.map((goal,i)=>({idx:i+1,goal,status:i===0?'active':'planned'}))};
  useMisc.setState({tasks:[route]});
  const body='主线《岸闸修缮》第1环已完成：'+one+'\n渡工用借来的麻绳缠紧校正杆。粗麻绳用去了大半。\n'+
    '主线《岸闸修缮》第2环已完成：'+two+'\n第3环已开启：'+stages[2]+'。现场的粗麻绳剪断耗光。';
  const list=[base[0],remove(rope.id),base[2],replace('/任务/T_1/本环总结',one),
    replace('/任务/T_1/后续达成',[{序号:2,总结:two}]),replace('/任务/T_1/进度','第一环与第二环均已达成，进入第三环：'+stages[2])];
  return {body,list,route};
};
it('借用材料的现场用量不能证明玩家整件消耗，只核对可独立验收的连续环，不提前结案',()=>{
  const {list,body}=setupWork();
  const plan=apply(list,body);
  expect(held(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[1]});
  expect(useMisc.getState().tasks[0].rings?.map(r=>r.status)).toEqual(['done','done','active']);
  expect(useMisc.getState().archivedTasks).toHaveLength(0);
  expect(useItems.getState().items).toEqual([rope,cloth]);
  expect(useItems.getState().currency.乐园币).toBe(200);
  expect(held(prepare(list,body))).toBeUndefined();
});
it('借用场景缺乏部分用量、独立验收、受保护装备、重复扣除、库存收支或交付约定时不拆',()=>{
  const {list,body,route}=setupWork();
  for(const s of [body.replace('借来的','自备的'),body.replaceAll('大半','全部'),body.replace('第1环已完成','第1环未完成'),
    body+'你把麻绳交给渡工。',body+'你从背包里拿出自己的麻绳。',body+'随身的麻绳已经耗光。']){
    expect(held(prepare(list,s))).toBeUndefined();
  }
  const invalid=list.map((o,i)=>i===4?replace('/任务/T_1/后续达成',[null]):o);
  expect(held(prepare(invalid,body))).toBeUndefined();
  for(const op of [remove(rope.id),remove(cloth.id),replace('/主角/乐园币',999),replace('/物品/'+cloth.id+'/数量',0),
    replace('/NPC/C2/物品/I_C2_01/数量',1),replace('/任务/T_1/状态','已完成')]){
    expect(held(prepare([...list,op],body))).toBeUndefined();
  }
  for(const item of [{...rope,locked:true},{...rope,equipped:true},{...rope,category:'武器' as const},{...rope,quantity:2}]){
    useItems.setState({items:[item,cloth]});
    expect(held(prepare(list,body))).toBeUndefined();
  }
  useItems.setState({items:[rope,cloth]});
  for(const desc of ['交付备料后才能修缮','必须耗尽材料才能继续','把粗麻绳系在旧闸门上']){
    useMisc.setState({tasks:[{...route,desc}]});
    expect(held(prepare(list,body))).toBeUndefined();
  }
});

const lantern={名称:'防雨手灯',类型:'工具',品级:'白色',数量:1,效果:'照明',细分类型:'手灯'};
const insert=(path:string,value:unknown)=>({op:'insert',path,value});
const transfer={类型:'转移',收到:[{编号:'/物品/0',数量:1}],对方:'C4'};
const toolGift=[base[0],insert('/物品/-',lantern),insert('/交易事件/-',transfer),...base.slice(2)];
const receipt='主线《渡口转运》第2环已完成，三人全员安全安置。\n主线《渡口转运》终局达成，全部目标已达成。';
const arrival='向导从口袋中摸出一盏备用手灯塞进你手心。三名乘客已平安返回。';
const giftStory=arrival+'\n'+receipt;
const giver=(name='短柄手灯',onScene=true)=>useNpc.getState().upsertNpc('C4',{name:'向导',npcTag:'土著',worldName:'雪原',onScene,mvuLoadoutReady:{gear:true},
  items:[{...rope,id:'I_C4_02',name,category:'工具',effect:'照明'},
    {...rope,id:'I_C4_03',name:'船桨',category:'工具',effect:'划船',durability:'9/12'}]});
const receiptIssue=(p:ReturnType<typeof prepare>)=>p.issues?.find(i=>i.reason.includes('未入包、未扣对方库存'));
it('收物与交接一并待核对，近似名不代扣，不影响无关工具正常磨损和独立验收',()=>{
  giver();
  const plan=apply([...toolGift,replace('/NPC/C4/物品/I_C4_03/耐久','8/12')],giftStory);
  expect(receiptIssue(plan),JSON.stringify(plan.issues)).toMatchObject({code:'MVU-300',indices:[1,2],level:'跳过'});
  expect(useItems.getState().items).toEqual([rope,cloth]);
  expect(useItems.getState().currency.乐园币).toBe(200);
  expect(useNpc.getState().npcs.C4.items).toMatchObject([{name:'短柄手灯',quantity:1},{name:'船桨',durability:'8/12'}]);
  expect(useMisc.getState().archivedTasks.find(t=>t.id===task.id)?.status).toBe('已完成');
  const source=usePlayer.getState().profile.worldSource;
  expect(receiptIssue(prepare(toolGift,giftStory))).toBeUndefined();
  expect(usePlayer.getState().profile.worldSource).toBe(source);
});
it('另一位新人物档案格式错误仍单独报错，挂起指令按原始序号保留',()=>{
  giver();
  const bad=insert('/NPC/旅客',{姓名:'旅客',外观详情:'未识别字段'});
  const plan=apply([bad,...toolGift],giftStory);
  expect(receiptIssue(plan),JSON.stringify(plan.issues)).toMatchObject({indices:[2,3]});
  expect(plan.issues).toContainEqual(expect.objectContaining({code:'MVU-400',indices:[0]}));
  expect(useMisc.getState().archivedTasks[0]?.status).toBe('已完成');
  expect(useItems.getState().items).toEqual([rope,cloth]);
});
it('来源确有原物时按原交易规则仅转移一件，背包锁和身份规则继续生效',()=>{
  giver(lantern.名称);
  useLocks.getState().lock(lkNpcField('C4','items'),true);
  const locked=prepare(toolGift,giftStory);
  expect(receiptIssue(locked)).toBeUndefined();
  expect(locked.issues?.some(i=>i.reason.includes('锁定'))).toBeTruthy();
  useLocks.getState().clearLocks();
  const ok=apply(toolGift,giftStory);
  expect(ok.issues,JSON.stringify(ok.issues)).toBeUndefined();
  expect(useNpc.getState().npcs.C4.items.some(i=>i.name===lantern.名称)).toBe(false);
  expect(useItems.getState().items.filter(i=>i.name===lantern.名称)).toMatchObject([{quantity:1}]);
});
it('仅在新规则、保护模式与在场来源下允许独立验收',()=>{
  giver();
  for(const ctx of [{},{lenient:true},{...opts,strict:true},{...opts,preview:()=>{}}])
    expect(receiptIssue(prepare(toolGift,giftStory,'',ctx))).toBeUndefined();
  useMisc.setState({tasks:[{...task,addedAt:49}]});
  expect(receiptIssue(prepare(toolGift,giftStory))).toBeUndefined();
  useMisc.setState({tasks:[structuredClone(task)]});
  giver('短柄手灯',false);
  expect(receiptIssue(prepare(toolGift,giftStory))).toBeUndefined();
});
it.each(['收集手灯以后再开始救援','将手灯交付村长后才能撤离','以接收装备换取过河资格',
  '必须完成上交才能救人','到达营地须持有凭证','必须收到工具后才能开始救援','取得应急工具才能继续撤离'])('物品关联主线或额外门槛不拆 %s',desc=>{
  giver();
  useMisc.setState({tasks:[{...task,desc}]});
  expect(receiptIssue(prepare(toolGift,giftStory))).toBeUndefined();
});
it.each([receipt,arrival,'你把手灯交给向导。'+giftStory,'向导要你先付款。'+giftStory,'先交付一枚徽章，'+giftStory,
  giftStory.replace('塞进你手心','塞进你手心作为报酬'),giftStory.replace('第2环已完成','第2环尚未完成'),
  giftStory.replace('三人全员','靠着手灯才使三人全员')])('缺少独立的交接或验收证据不拆 %#',body=>{
  giver();
  expect(receiptIssue(prepare(toolGift,body))).toBeUndefined();
});
it.each([insert('/物品/-',lantern),insert('/交易事件/-',transfer),replace('/主角/乐园币',300),remove(rope.id),
  replace('/NPC/C4/物品/I_C4_03/数量',0),replace('/NPC/C4/物品/I_C4_03/耐久','12/12'),
  replace('/任务/T_1/奖励','新奖励'),replace('/任务/T_1/本环总结','取得手灯并接回伤员'),
  replace('/任务/T_1/分环/0/总结','不得修改历史')])('额外资产、奖项、库存变更及其他预检错误不拆 %#',op=>{
  giver();
  expect(receiptIssue(prepare([...toolGift,op],giftStory))).toBeUndefined();
});
it('没有交易收据时不猜测为赠品，假借转移的有价交割、非工具与附加效果不拆',()=>{
  giver();
  for(const [goods,deal] of [[lantern,{...transfer,金额:1,货币:'乐园币'}],[lantern,{...transfer,类型:'购买'}],
    [lantern,{...transfer,交出:[{编号:rope.id,数量:1}]}],[{...lantern,类型:'材料'},transfer],
    [{...lantern,品级:'绿色'},transfer],[{...lantern,主动效果:'生命+1'},transfer]]){
    const ops=[insert('/物品/-',goods),insert('/交易事件/-',deal),...base.slice(2)];
    expect(receiptIssue(prepare(ops,giftStory))).toBeUndefined();
  }
  expect(receiptIssue(prepare(toolGift.filter((_,i)=>i!==2),giftStory))).toBeUndefined();
});
