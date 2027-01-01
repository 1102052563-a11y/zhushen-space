import type { JewelBranch } from './jewelTypes'

export type Trial = {
  sample:string
  choices:string[]
  correct:number
  pass:string
}
type Exercise = Trial & { tier:number; name:string; clue:string }
type Case = {tier:number; name:string; brief:string; approaches:Record<JewelBranch,string>; trap:string; check:string}
type Teacher = Trial & { name:string; source:string; branch:JewelBranch; lesson:string; exam:number; perk:string }
type Work = { name:string; base:string; tests:Trial[]; pupil:string }

export const JEWEL_PATHS:JewelBranch[]=['c','s','m']
export const JEWEL_PATH_NAME:Record<JewelBranch,string>={c:'切磨师',s:'催化师',m:'镶嵌师'}
export const JEWEL_EXAMS:Exercise[]=[
  {tier:0,name:'识别裂纹',sample:'斜光下，试石有一条白线穿过腰部，底面另有一道毛裂。客户要留女儿的刻线，将来还想再切一次。',
    clue:'台架刻度 · 顺纹 +90，保留余量 1。过裂 +102，余量归零。薄片可供灯具使用。',
    choices:['过裂取高值','绕开刻线，顺纹取芯','切两枚灯片'],correct:1,pass:'留下刻线与一次可磨余量。'},
  {tier:0,name:'指定孔返还',sample:'两颗蓝石取自同一堆。寄件单写「拾潮乙，次孔」，仓里还有一件同名的甲。',
    clue:'甲号首孔和乙号次孔的来源编号相同。取件须同时对上装备和孔位。',
    choices:['拾潮乙 · 2 号孔','拾潮甲 · 1 号孔','按原堆编号全取'],correct:0,pass:'只移交乙甲次孔的一颗原物。'},
  {tier:1,name:'同名异效选料',sample:'「年轮」甲为蓝色生命石，乙为蓝色法力石，丙为紫色生命石。需要两颗同档同属试料。',
    clue:'封签余量 · 甲 2 颗，乙 1 颗，丙 1 颗。',
    choices:['甲与丙各一颗','甲与乙各一颗','甲号取两颗'],correct:2,pass:'同堆按数量扣，余下两组不动。'},
  {tier:1,name:'拆前报价',sample:'一颗蓝色石必须完整返还，尚未安装，客户要你为这次装配选最便宜的安全方案。',
    clue:'蓝石护托预付 257，使用后补 309。里德无损 720。普通剥离可能碎石。',
    choices:['普通剥离 0','预埋护托共 566','回头再请里德 720'],correct:1,pass:'新装预付护托生效一次，已镶石不能补买。'},
  {tier:2,name:'属性池断档',sample:'三颗暗金基础攻击石要合传说。客户坚持只保留基础攻击，拒绝换相。',
    clue:'目标池没有基础攻击，护甲穿透属于另一项属性。',
    choices:['撤回工单，保留三石','同属直接合成','自费稳定，改成穿透'],correct:0,pass:'缺项不能承诺锁定，先征求改图授权。'},
  {tier:2,name:'同套拆前拆后',sample:'在身的两件甲各有两枚不灭壁垒石。另两枚放在备用甲里。现在取走在身的一颗。',
    clue:'仅实穿计数。两件档体质 +15，四件档减伤 12%。',
    choices:['凑到五颗，仍有四件档','只余三颗，保留两件档','三颗不再享受任何档'],correct:1,pass:'套数 4 → 3，保留体质，撤回四件档减伤。'},
  {tier:2,name:'给自创图做反例',sample:'护身面以最大生命 500 的 20% 为门槛。哪一击不足以核销？',
    clue:'只看护盾和其他减伤后的有效直击余伤，测试三种独立开局。',
    choices:['直击 115，护盾挡 15','直击 120，护盾已空','直击 104，器纹再减 6'],correct:2,pass:'余伤 98 小于 100，保留护身面次数。'},
  {tier:3,name:'复原失败订单',sample:'两件护手原本相互调石，提交前目标孔突然已满。散石已预留，工费未收。',
    clue:'换座必须两端同时完成；禁用文字返石。',
    choices:['整单停止，核对旧位','先拆源孔','先扣款，靠口述补石'],correct:0,pass:'费用、套装和实物位置均保持原状。'},
  {tier:3,name:'联合署名',sample:'留线石由老匠人切成，今天锻造铺重做甲胚，宝石师只做装配。',
    clue:'作者、造器和装配是三件分别可查的事。',
    choices:['只写最后一人','都记成亲传','按各自工序列三人'],correct:2,pass:'旧作保留原署名，新座另记造器和装配。'},
  {tier:3,name:'让学徒复做',sample:'学徒照图总切去一道见证线，而你在场时每次都能做对。',
    clue:'盲测试的是别人能否独立完成工序。',
    choices:['你来下最后一刀','补标刻线和方向，换件复测','用同名新石混交'],correct:1,pass:'师傅离台后，学徒也能留下正确的见证线。'},
]

// 每一张封签工单都有三种独立交法。验收的对象是本单，不因另学一脉再次计奖。
export const JEWEL_CASES:Case[]=[
  {tier:0,name:'灯匠的旧甲',brief:'那条浅白线是她女儿刻的。先在样件演示如何保留原物。',approaches:{
    c:'在样坯标出留线方向，另借反光夹',s:'试合备用料与晶脂，委托工会加工',m:'软托试镶后核对原孔归位'},trap:'磨掉白线再交更亮的石头',check:'原石刻线不得改变。'},
  {tier:1,name:'只剩一颗稳定剂',brief:'三枚蓝石同属同档。紫色池里有相同属性，客人要省下稳定剂。',approaches:{
    c:'挑出不用重切的合格石',s:'按三同属定向，不用稳定剂',m:'调换两枚现有石头的位置，校准部位'},trap:'先打开最后一瓶稳定剂',check:'客户明确要求保留试剂。'},
  {tier:1,name:'第二枚同名石',brief:'两枚同名石均是生命 +90，客人要找回带旧记号的那一枚。',approaches:{
    c:'依拓片核旧刻痕',s:'比对寄件试样的相容记录',m:'按旧孔和寄件回单归位'},trap:'凭名字挑第一枚',check:'名称相同不代表原物相同。'},
  {tier:2,name:'被调换的货',brief:'旧石封口朝南，今天却朝北。原主想知道工艺记录能证明什么。',approaches:{
    c:'用拓片标出切面差异',s:'复验旧料相容记录',m:'对比安装时的孔位图'},trap:'仅凭朝向宣告是假货',check:'工艺证据只足以指出差异。'},
  {tier:2,name:'借来的胸针',brief:'对方只授权测量。需要做一枚试样，原件不得作耗材。',approaches:{
    c:'磨备用料，不动胸针',s:'取同档库存合出替用件',m:'只用授权试托，不拆借件'},trap:'先拿胸针当主料',check:'借物不能消耗。'},
  {tier:2,name:'三种灯油',brief:'试验三种灯油，先排除会使晶脂浑浊的一种。',approaches:{
    c:'在顺纹薄片上看透光度',s:'对照两组相斥反应',m:'校正备用石与灯座接触面，逐样比对'},trap:'把三种混在一起再测',check:'每次只换一个变量。'},
  {tier:3,name:'不许出鞘',brief:'封存旧刃不得出鞘。只验外部工艺记录。',approaches:{
    c:'远读已记录的刀柄刻线',s:'取同型样石复验，不取主石',m:'从原孔外接光路'},trap:'拆封取下主石',check:'主石和封签都应留在原处。'},
  {tier:3,name:'失约前一夜',brief:'只剩一轮行动。委托写明今天必须交付，且允许工会代做。',approaches:{
    c:'完成本轮能交件的保形工序',s:'用已经核过的合格料定向',m:'先排三孔，一次提交'},trap:'先拆明天再找材料',check:'必须先核实整单交期。'},
  {tier:3,name:'两位署名人',brief:'两位制作者都在世，不准用工坊印记覆盖先前的功劳。',approaches:{
    c:'分开记录原作者和切磨者',s:'逐颗写清原料出处与加工人',m:'分列造器与安装'},trap:'抹去旧署名，只留店名',check:'授权限定到当次加工。'},
  {tier:3,name:'留给守夜人',brief:'守夜人不肯放下旧甲。用试件验证方案，不能让他临时掉套。',approaches:{
    c:'另制暗箱镜遮光',s:'在旧灯座直接合晶',m:'先算套数，再一次完成保全转镶'},trap:'先卸全套，等回来再装',check:'守夜期间不能缺少防护。'},
]

export const JEWEL_TEACHERS:Teacher[]=[
  {name:'宝石街工匠',lesson:'先看寄件单',source:'工会见习',exam:0,branch:'c',sample:'甲号有刻线，是待交寄件；乙号是新坯。拿哪颗练手？',
    choices:['甲号','乙号'],correct:1,pass:'学会比对刻线。',perk:'灯匠允许直接留拓片，补证不用再等一轮。'},
  {name:'贝妮',lesson:'试合与算账',source:'工会演示记录',exam:2,branch:'s',sample:'三同属本可省下稳定剂，但两份样料在试合前已相斥。',
    choices:['先停手，查清相斥再合三石','只合两份当成升级','先拆稳定剂'],correct:0,pass:'识别相斥迹象，合成仍需三石。',perk:'试合反例可用来核对雾港的晶脂单，免去盲试。'},
  {name:'里德',lesson:'先问拆不拆',source:'维修回单',exam:3,branch:'m',sample:'同名刀甲要转交次孔原石，乙只要查看部位。',
    choices:['两把全拆','先拆乙号','核甲号次孔，乙号试排'],correct:2,pass:'只取指定的一枚。',perk:'可请里德核验灯座回单，补证不用再等一轮。'},
  {name:'林德伯格遗稿',lesson:'晶脂的三种去处',source:'遗稿复原',exam:4,branch:'c',sample:'生命、火焰与幽邃试片相继送来。把谁用于暗箱？',
    choices:['生命','幽邃','火焰'],correct:1,pass:'反亲和样本也找到了合适用途。',perk:'雾港可借用工会暗箱遮光一次。'},
  {name:'隐名女宝石大师',lesson:'账页与切线',source:'匿名互授样卷',exam:6,branch:'s',sample:'账单漏记了原料，候选图沿裂口切掉最后一点余量。对方希望隐名。',
    choices:['补齐原料成本，保留余量与匿名署名','要求她说出全名','照旧下刀'],correct:0,pass:'两处错误都找到了。',perk:'可在归档争议中以匿名工艺记录补证。'},
  {name:'恶魔铁匠',lesson:'三次行动',source:'工会履约模拟',exam:8,branch:'m',sample:'三个封签样中有两枚紫石，另一个是蓝色。三步之内完成同档配列校核。',
    choices:['强装、拆解、再试','先签收再换材料','核料、换合格样、依约交件'],correct:2,pass:'交法、品级与时间都对得上。',perk:'可以凭联合署名验安装记录，工会合格不等于本人认可。'},
]

export const JEWEL_PROJECTS:Record<JewelBranch,Work>={
  c:{name:'潮痕之眼',base:'晶脂透镜',pupil:'磨坊学徒',tests:[
    {sample:'为抗侵蚀透镜选一块最相合的料。',choices:['幽邃','生命','地脉'],correct:1,pass:'透镜澄明，留出了见证线。'},
    {sample:'学徒换了一颗深色反亲和石。',choices:['停手，标为暗箱用料','继续净化'],correct:0,pass:'反亲和样本没有进入净化件。'},
    {sample:'只留一张图给学徒，怎样认出原主的刻痕？',choices:['比主属性','按价格','当面比对拓片'],correct:2,pass:'学徒与寄件人各自认出原石。'},
  ]},
  s:{name:'回声母晶',base:'原位合晶',pupil:'试料员',tests:[
    {sample:'一颗已镶主石，两颗同档散料。完工后哪一处应当有成品？',choices:['只在原孔','背包和原孔各一枚'],correct:0,pass:'三枚封签料只结出一颗母晶。'},
    {sample:'客户临时调入更高一档的第三枚原料。',choices:['照价吞下','整单停住，退回三石'],correct:1,pass:'异档材料未被误用。'},
    {sample:'同一场回放出现第三次。应当如何定型？',choices:['立即继承三条效果','重复结算','等三类不同事件，再选一次'],correct:2,pass:'只允许一次永久转向。'},
  ]},
  m:{name:'归港星盘',base:'三石配列',pupil:'守灯人',tests:[
    {sample:'随行和留守方案各有六颗，实际只有六枚。',choices:['另发一套','记录两个排法，实物只有一套'],correct:1,pass:'两图共用同一套六枚封签石。'},
    {sample:'学徒在提交前抽走一件目标装备。',choices:['整单停止，原位不动','先拆原石'],correct:0,pass:'缺件时没有丢失原石。'},
    {sample:'换回时原本的两件档会断开。',choices:['先领中途套装奖励','按名字换','展示前后差额，重新核价'],correct:2,pass:'装配图按真实孔位复现。'},
  ]},
}

export const JEWEL_GRANTS=['工会公版','隐名','私传'] as const
export type JewelGrant=typeof JEWEL_GRANTS[number]

export const JEWEL_FAILURES=['普通失败','降低一级','归零','分解 · 同档无保护','保护石已生效','必成','分解 · 跨档失效']
