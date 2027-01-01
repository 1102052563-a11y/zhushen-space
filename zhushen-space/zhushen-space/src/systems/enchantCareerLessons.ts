import type { EnchantBranch } from './enchantTypes'

export const COURSES = [
  '察材、描线、止笔与退箔',
  '同材复写、定向退纹与交货',
  '分流、余导检测与封存',
  '复纹、合署与错版回查',
  '制母图、异地复刻与传本',
] as const

// 台架给真正的工况和相应的复验结果。考核的编号会写入角色档案，只可追加。
export const ENCHANT_EXAMS = [
  {tier:0,name:'留下最后一道霜', sample:'旧钩刀背有缺口，柄上铜套完好。两格寒气，船工喝醉也不能耗掉开闸的那格。',
    options:['刀口连发两次','装进铜套，一格封给水闸'], correct:1,
    pass:'试刀耗一格，第二刀被闸扣拦住。封格凝住水线，船工切断缆绳。',hint:'口头约定拦不住自动护卫。试试让第二格只能用于机关。'},
  {tier:0,name:'同名的两件风衣', sample:'旧岚衣 甲号 0/60。新岚衣 乙号 40/60，测载合格。只批了一份轻纹。',
    options:['刻乙号，交还甲号','按名字挑第一件'], correct:0,
    pass:'乙号通过，甲号原样退件。',hint:'先读编号。耐久归零不能刻。'},
  {tier:1,name:'同材复写', sample:'两张灯签，第二张遇雨熄灭。师傅怀疑是换了原浆。',
    options:['换灯芯、改字再添封蜡','照底图只换一批原浆'],correct:1,
    pass:'新浆遇雨洇开，复查已锁定原料。',hint:'一次只改动一项，才能确定差别出在哪。'},
  {tier:1,name:'当面交货',sample:'委托人不会附魔，想拿能用的签，又不想公开配方。',
    options:['由委托人亲自试用样签，母图自行封存','附上所有母图并宣告对方出师'],correct:0,
    pass:'对方独立使用样签，未取得母图。',hint:'持有人可以用成品，另学制作才需授图。'},
  {tier:2,name:'正反两样',sample:'候雨箔在雨幕中引雷。用第二个样本证明它不会乱动。',
    options:['再淋一次雨','干燥环境试挥，核对格数和 EP 均未花费'],correct:1,
    pass:'雨中能用，晴天不耗，条件通过。',hint:'第二次试验要让天气条件不成立。'},
  {tier:2,name:'相冲的图',sample:'货主坚持要在同一刀上既加火又附霜。',
    options:['两面分相，开战前选一面','把火伤和冰伤分别计入同一刀'],correct:0,
    pass:'两张对照样各走一条通道。',hint:'一击只能走一个元素通道。'},
  {tier:2,name:'回执的分量',sample:'试台上收口针在防御后接住 43 点余伤。免伤上限为余伤的 10%，至多 6 点，向下取整。',
    options:['全减 6 点，剩 37','减 4 点，剩 39'],correct:1,
    pass:'样本减去 4 点，实战与试台记录分列。',hint:'先算 43 的一成，再取整和封顶。'},
  {tier:3,name:'留下旧主',sample:'衣主想改进御雷内纹，缝边上还有故人的题赠。',
    options:['留缝边、原名、原印，另立新修订','换上同名高阶新品并覆盖旧印'],correct:0,
    pass:'原物归还，可按修订追查内纹。',hint:'同名新品代替不了有题赠的原件。'},
  {tier:3,name:'两位作者',sample:'锻造师交来护肩，附魔师将接手。共同用料只剩一瓶介质。',
    options:['各写一瓶，由后接手的人签全名','只记一次消耗，外印与内印分别签署'],correct:1,
    pass:'工会搭档签外圈，内圈留给制纹人。耗材只算一瓶。',hint:'签印分开记，材料按实付。'},
  {tier:3,name:'离开工作台',sample:'第一名学徒看反了收笔方向，把一张抵雨图做成了引水图。',
    options:['标明方向，换第二名学徒盲测','由作者代做，记成学徒的成功记录'],correct:0,
    pass:'第二名学徒照图复现，留存失败样本和修订说明。',hint:'交图后作者要离开工作台。'},
] as const

export const ENCHANT_MENTORS = [
  {name:'闻栖', title:'渡口修具人', exam:0, lesson:'验材与止笔', sample:'练刀有裂，铜套完整，寄件人催你快点。',
    options:['换到铜套再试，先说明风险','拿金漆封住刀背继续刻'],correct:0,
    perk:'退件时附安全报告，照样获得一次安全复检认可。'},
  {name:'里德', title:'退修评议', exam:3, lesson:'分离工单', sample:'船工把一件旧甲和夹箔一起寄回，说雨里火箔变弱了。',
    options:['两件一起报废','分开验损，先复核雨幕的影响'],correct:1,
    perk:'渡船采用绞盘时可借机械后备，免去一次额外守闸。'},
  {name:'秘纹师', title:'矮人王的弟子', exam:5, lesson:'双印追溯', sample:'护甲上只剩外圈匠印，原内纹作者未查明。',
    options:['找到存根、征得同意再补内圈','直接抹去外圈，整件署自己的名'],correct:0,
    perk:'认出伪造的外印，可在第二单追查来路。雨衣复验节省一个时段。'},
  {name:'简汐', title:'工会试雷员', exam:6, lesson:'余导检测', sample:'导雷鞘首格用尽，天气预报还有两天雨。',
    options:['每逢雨天自动补充','两回合内只接受一次外部付费供雷'],correct:1,
    perk:'允许工会供雷试具代替第二份损耗样本，试雷复验节省一个时段。'},
  {name:'绘画者', title:'匿名委托评图', exam:9, lesson:'去掉口头提示', sample:'徒弟用错了一笔，成品的纹样却更漂亮。',
    options:['另存画稿，补回收笔方向再复验','凭外观签发已验收图纸'],correct:0,
    perk:'可亲授失误处的补图课，最后一单多一种解法。传本复验节省一个时段。'},
  {name:'蛇脱符文档案', title:'文献研读', exam:9, lesson:'失传物与替代版', sample:'原作者已逝，唯一样张也过期了。',
    options:['批量复写并标记原作认证','标出失效范围，另验自己的替代版本'],correct:1,
    perk:'可给最后一单写地方替代简本，保留下座渡口的独立复刻资格。'},
] as const

export const ENCHANT_PROJECTS: Record<EnchantBranch,{
  title:string; branch:string; needs:string; mentor:string
  tests:{prompt:string; options:string[]; correct:number; pass:string}[]
}> = {
  q:{title:'两位作者的雨衣',branch:'器纹师',needs:'两面衣',mentor:'秘纹师',tests:[
    {prompt:'工会锻造师送来雨衣，旧主缝补处压住了导线。',options:['沿缝补绕线，双方分署','裁掉旧片'],correct:0,pass:'保留旧记，外印和内印分别签齐。'},
    {prompt:'雨天与守势两面都已通过单独试穿。',options:['两面在同一战役同时激活','同场只准启用一面，再换人验证另一面'],correct:1,pass:'两面均可独立使用，同场未连开。'},
    {prompt:'异地学徒只能寄来一份新衣拓印。',options:['核对原印、旧主和新内纹三处','核对名称即可'],correct:0,pass:'学徒独立补上内纹，存根与题赠都在。'},
  ]},
  n:{title:'一场雷雨之后',branch:'赋能师',needs:'分相箔',mentor:'简汐',tests:[
    {prompt:'首格用尽，试台下着大雨，但还没有人供雷。',options:['立即续击','维持余导，等待外源'],correct:1,pass:'无源时不会凭空补格。'},
    {prompt:'第二个自身回合，队友付出一次行动供雷。',options:['只续一格，用后熄灭','把同一事件反复记账'],correct:0,pass:'一份供能只能续一击。'},
    {prompt:'旁人依照母图试制，直到第三个自身回合才收到雷。',options:['照常续格','过期熄灭，记录迟到'],correct:1,pass:'盲测识别逾时，未把迟到当成供雷。'},
  ]},
  f:{title:'第三个渡口',branch:'符契师',needs:'客名片',mentor:'绘画者',tests:[
    {prompt:'工会提供近岸灯签样本，徒弟在新港口找不到原料。',options:['改做只照近岸的替代简本，注明局限','仍标明可远海领航'],correct:0,pass:'异地替料和可用范围已注明。'},
    {prompt:'受托人临时变更，有人拿着旧签来认领。',options:['见签就放行','核对新的授权，旧签不通行'],correct:1,pass:'陌生人和过期授权都没能启用。'},
    {prompt:'新受托人独立完成验印，试用一次近岸灯。',options:['收回试卷，核销一次授权','顺便交给他复制权'],correct:0,pass:'一次认领、一次使用，未授予转传权限。'},
  ]},
}
export const GRANT_MODES = ['私藏','授徒','授权工会'] as const
export type Grant = typeof GRANT_MODES[number]
