import { expect, it } from 'vitest';
import { collectWorldDeeds, matchRealmDeed } from './worldDeeds';
import { realmIdentity } from './realmIdentity';
import type { MiscTask } from '../store/miscStore';
import { calculateSettlementPlan } from './settlementPlan';
import { buildWorldExchange } from './worldExchange';

const cases = [
  ['轮回','砸入木楔撑开锈死的活门','警笛重鸣'],
  ['圣光','用雪橇拖运伤员','五名值夜人全部脱离浮冰登上西堤'],
  ['圣域','按约拉响信号停闸','核实机房独力停机'],
  ['守望','轮换遮护、分配余水顶住旱潮','十二株补种苗全数稳住'],
  ['守望','留守稳住铁桥支架','待队尾通过后才撤回,完成向北岸的全面转移'],
  ['轮回','强行撬开卡死的主轴','风轮重新转动'],
  ['轮回','徒手劈开冰障','最后一人穿过水道'],
  ['轮回','拆掉外层灌渠','恢复供水'],
  ['轮回','撬开挡路的倒木','清出一条通道'],
  ['天启','盘点备件并拆借备用齿轮','主机恢复运行'],
  ['天启','核算船只运力分批接送','最后一批安全送达'],
  ['天启','调配水量给两处农田','保住下季种源'],
  ['天启','水泵重新运转','动用两套备用轴承'],
  ['天启','磨坊持续运行','消耗储备木炭三斤'],
  ['天启','往返两趟','接回六名旅客'],
  ['天启','逐区清点活苗','合计85株须根湿润可作来年种源'],
  ['死亡','追溯机械震动的故障点','切断故障传递路径'],
  ['死亡','锁定冲击方向','临时封堵裂口'],
  ['死亡','追踪扩散源头','阻断蔓延'],
  ['死亡','查出引水管被碎石堵死','拆开支路隔离复发源'],
  ['死亡','判明泥石流移动方向','最后一人及时脱险'],
  ['死亡','剪除病枝','阻断传播路径后保住核心母株'],
  ['圣域','与值守者约定启停顺序','两端已响应'],
  ['圣域','同先行者约好接应次序','对方已接走队尾'],
  ['圣域','促成两方达成协定','双方实际履行分配方案'],
  ['圣域','两端照约各作一次响应','全员安全归队'],
  ['圣光','引导迷路人员循声走出险地','两人安全返回'],
  ['圣光','接应失温旅人并给他们保暖','伤情稳定'],
  ['圣光','给濒枯的幼苗补水','弱苗重新挺立'],
  ['圣光','三名旅客循灯光与路标返营','当面清点无缺'],
  ['圣光','以夹板止血固定','完成首批转运'],
  ['守望','轮班支撑主轴','交班后仍能稳定运行'],
  ['守望','分段接应撤离队伍','队尾安全撤出'],
  ['守望','轮替保护外围','核心区保持完好'],
  ['守望','见证换班全程','最薄弱处承压稳固'],
  ['曙光','拿两端读数交叉验证','排除误报'],
  ['曙光','分头核对安全路标和足迹','确认方向无误'],
  ['曙光','两处独立验证新芽的状态','识别假活'],
  ['曙光','两端记录交叉核对','结果一致'],
  ['曙光','两处登记双向核对','三人无一失联'],
  ['曙光','用两项独立证据复核','种子可供下一季育苗'],
] as const;
const homes = [...new Set(cases.map(c=>c[0]))];
type Goal = Parameters<typeof collectWorldDeeds>[0][number];
const ready = (summary:string, extra:Partial<Goal>={}):Goal=>({
  kind:'主线',name:'原约',mvuChain:true,rings:[{idx:2,status:'done',goal:'达成约定',summary}],...extra,
});
const check = (home:string,...tasks:Goal[]) =>
  matchRealmDeed(realmIdentity(home),collectWorldDeeds(tasks,'群岛',[],'visit'));

it.each(cases)('%s的现场实绩须兼有具体操作和结果，%s', (home,method,result)=>{
  const line=method+'，'+result;
  const hit=check(home,ready(line));
  expect(hit?.label).toContain(result);
  expect(hit?.proof).toBe('第2环战果');
  expect(homes.filter(other=>check(other,ready(line)))).toEqual([home]);
  for (const text of [method,result,'计划'+line,'如果'+line,'未能'+line,'队友独自'+line,
    method+'，未能'+result,'候选行动：'+line,line+'，最终失败']) {
    expect(check(home,ready(text)),text).toBeUndefined();
  }
  expect(check(home,ready(method),ready(result))).toBeUndefined();
  for (const status of ['active','skipped','planned'] as const) {
    expect(check(home,ready('',{rings:[{idx:2,status,goal:'检验',summary:line}]}))).toBeUndefined();
  }
  expect(check(home,ready('',{name:line,rings:undefined}))).toBeUndefined();
  expect(check(home,ready('',{rings:[{idx:1,goal:line,status:'done'}]}))).toBeUndefined();
});

it('既守住队尾又明确完成全员疏散可满足两园各自条件，计划或缺少结果不算',()=>{
  const line='留守稳住铁桥支架，待队尾通过后才撤回，完成全员疏散';
  expect(homes.filter(home=>check(home,ready(line))).sort()).toEqual(['守望','圣光'].sort());
  for(const s of ['留守稳住铁桥支架，待队尾通过后才撤回','计划'+line,'队友独自'+line,
    '留守稳住铁桥支架，队尾未通过就撤回，完成部分转移']) expect(check('守望',ready(s))).toBeUndefined();
});

it('只认实际核销的投入、当面清点的归队人员、找到并隔离的故障源',()=>{
  expect(check('天启',ready('供热机组稳定运行；耗用备用燃料两罐'))?.label).toContain('两罐');
  for (const [home,line] of [
    ['天启','供热机组稳定运行；库存备用燃料两罐'],
    ['天启','供热机组稳定运行；消耗备用燃料0罐'],
    ['天启','供热机组稳定运行；预计消耗备用燃料两罐'],
    ['天启','供热机组稳定运行，无需消耗备用燃料两罐'],
    ['天启','供热机组稳定运行，队友独自动用两套备用工具'],
    ['天启','供热机组稳定运行。消耗备用燃料两罐'],
    ['圣光','三名旅客循灯光与路标未返营，清点无缺'],
    ['圣光','三名旅客循灯光与路标返营，清点缺一人'],
    ['圣光','三名旅客循灯光返营，同伴独自清点无缺'],
    ['圣光','三名旅客自行返营，当面清点无缺'],
    ['死亡','查出喷嘴堵塞，隔离无关区域'],
    ['死亡','查出喷嘴堵塞，还无法隔离复发源'],
    ['死亡','查出喷嘴堵塞，队友独自隔离复发源'],
    ['死亡','发现气压持续升高，隔离复发源'],
  ]) expect(check(home,ready(line)),line).toBeUndefined();
});

it('回执可用连写和倒装句，但只认可当环行动后写实的结果',()=>{
  const actual=[
    ['轮回','撞开阻路的残骸清出一条撤离通道并用绳索加固'],
    ['曙光','远端复述先白后黄，与近端两次观测的记录交叉核对无误；确认信号真实'],
    ['圣域','两端依约各作一次回应：引桥放下后起步，众人全数安全返回'],
    ['天启','借索道往返三趟接回学员与向导共五人入营，尚余两人在山上'],
    ['死亡','跟着震动判明落石滑落方向，避入掩体后队尾脱离危险'],
    ['圣光','用纱布和木板止血固定并完成首批转运'],
  ];
  for (const [home,line] of actual) {
    expect(homes.filter(h=>check(h,ready(line))),line).toEqual([home]);
    expect(check(home,ready('计划'+line))).toBeUndefined();
  }
  for (const [home,line] of [
    ['轮回','撞开残骸，争取打通撤离路线'],
    ['轮回','撞开残骸，队友独自清出撤离通道'],
    ['轮回','撞开残骸，讨论清出一条通道的方案'],
    ['轮回','撞开残骸，未清出撤离通道'],
    ['轮回','所有旅客经通道安全撤离'],
    ['天启','往返两趟，可接回三名向导'],
    ['天启','将往返两趟接回三名向导'],
    ['天启','往返两趟，船上仍有三人在等待'],
    ['死亡','盯住危险的移动方向，全员未脱险'],
    ['死亡','判明旅客的来向，全员脱险'],
    ['死亡','全员安全上岸，巨浪被岸堤挡住无法追及'],
    ['圣域','双方约好每次各响两声，全员安全返回'],
    ['圣域','两端照约各作一次响应，全员仍未归队'],
    ['圣光','止血固定，拟完成首批转运'],
    ['曙光','两端记录交叉核对，结果不一致'],
    ['曙光','核对无误，任务完成'],
    ['曙光','两端读数未交叉核对无误'],
  ]) expect(check(home,ready(line)),line).toBeUndefined();
});

it('值守需当班验压，保种区分盘存、切断损害和独立核实，不认计划、数量或片面观测',()=>{
  const actual=[
    ['守望','在风暴来临时于支架下见证轮岗全过程，拉索未滑、地脚咬紧，受力点承压稳定，设备持续运转'],
    ['天启','逐层查实留种：东侧52株、西侧54株共106株幼苗根下湿气足以越冬，可作来年种源'],
    ['死亡','清除田旁八株病株、重整支架，与工人隔离病区、修整土面，黄昏前保住内层健康植株'],
    ['曙光','用须根生长和切面渗水等独立迹象复核留存活种可供下季繁育，深层根系仍无法判断'],
  ];
  for (const [home,line] of actual) expect(homes.filter(h=>check(h,ready(line))),line).toEqual([home]);
  expect(check('天启',ready(actual[1][1]))?.label).toContain('106株');
  expect(check('死亡',ready(actual[2][1]))?.label).toContain('隔离病区');
  for (const [home,line] of [
    ['守望','安排接替下一班，尚需观察薄弱处能否承压'],
    ['守望','见证换班全程，受力点未能保持稳固'],
    ['守望','见证换班全程，机器正常运转'],
    ['天启','逐区清点活苗，合计85株，能否留种待验'],
    ['天启','逐区清点活苗，合计85株须根湿润，不可作来年种源'],
    ['天启','逐区清点活苗，合计0株须根湿润可作种源'],
    ['死亡','剪除病枝，保住核心植株'],
    ['死亡','剪除病枝，没能隔离病区，保住核心植株'],
    ['死亡','剪除病枝，隔离病区后仍未保住健康幼苗'],
    ['曙光','用独立迹象复核留种，种子是否可供来年播种仍待核实'],
    ['曙光','用独立迹象复核，无法确认幼苗可作种源'],
  ]) expect(check(home,ready(line)),line).toBeUndefined();
});

it('单环旧档保留原有具体战果，但新增专长不认旧标题、未执行的意图、任务进度或任务奖励',()=>{
  const actual:Goal={kind:'主线',name:'护送伤员撤离'};
  expect(check('圣光',actual)).toBeDefined();
  expect(check('圣光',{...actual,name:'准备护送伤员撤离'})).toBeUndefined();
  expect(check('圣光',{...actual,miscCreatedTurn:1})).toBeUndefined();
  const line='强行撬开卡死的主轴，风轮重新转动';
  const t={...actual,name:line,progress:line,reward:line} as MiscTask;
  expect(check('轮回',t)).toBeUndefined();
  expect(check('轮回',ready('',{rings:[{idx:1,goal:'击败强敌',status:'done'}]}))).toBeUndefined();
  expect(check('自定义乐园',ready(line))).toBeUndefined();
});
it('两条独立战果分别验收，失败、冲突和跨环信息不能拼出优惠',()=>{
  const line='强行撬开卡死的主轴，风轮重新转动。两端独立验证，排除误报';
  expect(check('轮回',ready(line))?.label).toContain('重新转');
  expect(check('曙光',ready(line))?.label).toContain('排除误报');
  expect(check('轮回', ready('',{rings:[
    {idx:1,status:'done',goal:'试验',summary:'强行撬开卡死的主轴'},
    {idx:2,status:'done',goal:'试验',summary:'风轮重新转动'},
  ]}))).toBeUndefined();
});

it('混入其他环的回执只计已完成的对应环，不使用后续环预告和别环标题',()=>{
  const first={idx:1,status:'done' as const,goal:'核清',summary:'第一环：已出发；第2环：两处登记双向核对，三人无一失联'};
  const second={idx:2,status:'active' as const,goal:'两处登记双向核对，三人无一失联'};
  expect(check('曙光',ready('',{rings:[first,second]}))).toBeUndefined();
  expect(check('曙光',ready('',{rings:[first,{...second,status:'done'}]}))).toBeUndefined();
  const summary='第二环：对照两份名册双向核对，三人全员在驿站过夜';
  expect(check('曙光',ready('',{rings:[first,{...second,status:'done',summary}]}))?.proof).toBe('第2环战果');
  expect(check('曙光',ready('两处登记双向核对，尚有一人失联'))).toBeUndefined();
});

it('已核验的现场结果进入实际货架，新目标、现场名和未兑现方案不能替代实绩', ()=>{
  for (const [name,method,result] of cases) {
    const line=method+'，'+result;
    const shelf=(summary:string)=>{
      const task:MiscTask={id:'T_27',name:line,desc:line,progress:line,status:'已完成',kind:'主线',mvuChain:true,worldName:'群岛',
        startTime:'',endTime:'',addedAt:1,reward:'',penalty:'',rings:[{idx:1,status:'done',goal:line,summary}]};
      const plan=calculateSettlementPlan({worldName:'群岛',playerTier:'一阶',worldTier:'一阶',worldSource:25,tasks:[task]});
      return buildWorldExchange(plan,[],'本次',name+'乐园',5)!;
    };
    const hit=shelf(line);
    expect(hit.realmCheck,name).toMatchObject({matched:true,price:400,regularPrice:800});
    expect(hit.realmCheck?.evidence).toContain(result);
    expect(hit.slots.find(s=>s.id==='realm')?.price).toBe(400);
    for(const invalid of ['', '已安全离开', '先前想要'+line,'同伴独自'+line]) {
      const miss=shelf(invalid);
      expect(miss.realmCheck,name+invalid).toMatchObject({matched:false,price:800});
      expect(miss.slots.find(s=>s.id==='realm')?.price).toBe(800);
    }
  }
},30_000);
