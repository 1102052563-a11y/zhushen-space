import { parseCheckTags, stripCheckTags } from './autoDiceDetect';
import type { AttrKey, Difficulty } from './diceEngine';
import type { StoryIntent } from './storyTypes';
import { TABLE_SKILLS, TABLE_ABILITIES, type Ability } from './tableRules';

export function isStorySystemTurn(text: string): boolean {
  return !text.trim() || /【(?:战斗结果|结算任务|进入世界|结束世界|回归乐园|强化结果|合成结果|锻造结果)|已结算并写入面板|<检定结果>/.test(text);
}

interface Rule {
  match: RegExp | ((action: string) => boolean);
  skill: string;
  attr: AttrKey;
  good: string;
  bad: string;
  cost?: string;
  save?: boolean;
  edge?: RegExp;
  burden?: RegExp;
}

// 只在医疗判断中消去物品名里的动词，原句仍用于显示和判断急救包等工具优势。
const medicalSupply = /(?:止血|急救|抢救|缝合|解毒|救治)(?:用的?|的)?(?:绷带|纱布|敷料|带|贴|钳|针线?|线|药[剂水粉膏片丸草液]?|剂|粉|散|膏|丹|丸|包(?!扎)|箱|盒|套装|工具|器械|用品|物资|道具|手册|效果|功效)/g;
function treatingInjury(action: string): boolean {
  if (!/急救|抢救|止血|缝合|解毒|救治/.test(action)) return false;
  const text = action.replace(/紧急救(?:援|助|灾|险|火|场)/g, '应急处置').replace(medicalSupply, '医用品');
  if (/抢救/.test(text) && /齿盘|齿轮|钟芯|零件|引擎|发动机|仪器|货物|文物|档案|资料|文件|账簿/.test(text) &&
      !/伤员|伤者|伤口|出血|病人|患者|救人|止血|包扎/.test(text)) return false;
  const verbs = /急救|抢救|止血|缝合|解毒|救治|包扎|(?:按压|压住|捂住|敷在|敷到).{0,6}(?:伤口|伤处|出血点)|(?:使用|服用|喝下|敷上|缠上|绑上|(?<=^|我|先|改|再|就|直接|立即)用)(?:一[卷支瓶包份])?医用品$/g;
  for (const hit of text.matchAll(verbs)) {
    // 否定或询问只约束紧接的动作，不能吞掉同句稍后的实际施救。
    const before = text.slice(0, hit.index);
    if (/(?:不打算|不想|不愿|不再|不必|无需|不要|不用|没有|拒绝|放弃|停止|不|没|别|如何|怎么|是否|能否|能不能)(?:尝试|进行|继续|再|去)?(?:使用医用品|用医用品)?(?:(?:给|替|为|帮)(?:自己|他|她|伤员|伤者|队友))?$/.test(before)) continue;
    return true;
  }
  return false;
}

// 每段行动取最贴合目标的一条。手段和目标共存时，先看玩家要达成什么。
const rules: Rule[] = [
  { match: /(?:抵御|抵抗|挣脱|顶住|扛住|顶着|承受|稳住|抗住).{0,7}(?:强风|狂风|巨浪|冲撞|撞击|推力|拉力|吸力|重压|引力|冲击波|束缚|缠绕)|(?:强风|狂风|巨浪|引力|冲击波|藤蔓).{0,8}(?:推倒|推开|卷走|拖走|缠住|束缚|掀翻|吹飞)/,
    skill: '力量豁免', attr: 'str', save: true, good: '稳住身体，未被强制移动或束缚', bad: '被外力推离原位或受制' },
  { match: /(?:抵抗|抵御|对抗|摆脱|挣脱|抗拒).{0,8}(?:灵魂|因果)(?:攻击|冲击|侵蚀|伤害|吸取|抹杀|斩断)|(?:灵魂|因果)(?:攻击|冲击|侵蚀|伤害|吸取|抹杀|斩断).{0,5}(?:命中|降临|袭来)/,
    skill: '意志', attr: 'int', save: true, good: '稳住自身，挡下这次侵袭', bad: '没能抵御侵袭，受到相应影响' },
  { match: /(?:抵抗|抵御|对抗|摆脱|挣脱|抗拒).{0,8}(?:放逐|附体|附身|夺舍|灵魂置换|位面驱逐)|(?:放逐术|附身术|夺舍).{0,5}(?:命中|降临|袭来)/,
    skill: '魅力豁免', attr: 'cha', save: true, good: '维持自身的存在与身份', bad: '没能抵御这次侵袭，受到相应影响' },
  { match: /(?:抵抗|抵御|对抗|摆脱|挣脱|抗拒).{0,8}(?:幻术|幻象|幻觉|心智迷宫|记忆篡改|心灵震爆|心智封锁)|(?:心智迷宫|心灵震爆).{0,5}(?:袭来|命中|笼罩)/,
    skill: '智力豁免', attr: 'int', save: true, good: '识别并抵御认知干扰', bad: '陷入干扰，暂时判断失准' },
  { match: /抗毒|耐毒|中毒|吸入.{0,6}(?:毒|瘴)|(?:屏息|憋气|屏住呼吸|捂住口鼻|抵(?:抗|御)|忍住|穿过|穿越|冲过|闯入|进入|走进|遭遇).{0,8}(?:毒|瘴)|(?:毒雾|毒气|毒烟|瘴气).{0,8}(?:袭来|涌来|弥漫|扑面|蔓延|扑来|笼罩|呛|屏息|屏住呼吸|捂住口鼻)/,
    skill: '抗毒', attr: 'con', save: true, good: '抵御这次毒性', bad: '毒性发作，按暴露程度出现不适', edge: /防毒面具|解毒剂|防毒药|解毒药|湿布捂/, burden: /伤及肺部|呼吸困难|面具破损/ },
  { match: /(?:摆脱|抵抗|抵御|对抗|挣脱|承受|稳住).{0,8}(?:魅惑|恐惧|幻觉|幻术|威压|诅咒|精神|催眠|心神|心智)|(?:精神冲击|恐惧光环|心灵震慑).{0,5}(?:袭来|笼罩|压来)/,
    skill: '意志', attr: 'int', save: true, good: '保持清醒和自主行动', bad: '短暂受干扰，错过当前时机', edge: /心灵屏障|精神护符/, burden: /精神恍惚|心神不宁/ },
  { match: /(?:闪避|闪开|躲开|躲避|避开|翻滚躲|侧身躲).{0,8}(?:暗箭|飞箭|弩箭|箭雨|飞刀|落石|塌方|陷阱|爆炸|火球|喷火|机关|坠物|冲击波)|(?:落石|暗箭|箭雨|陷阱|爆炸|机关).{0,6}(?:触发|袭来|射来|砸下|滚落|飞来|爆发|突然启动)/,
    skill: '闪避', attr: 'agi', save: true, good: '避开这次突发危险', bad: '来不及脱离危险范围，承受现场冲击', edge: /提前预警|提前发现|有人提醒|有掩体/, burden: /脚踝受伤|被缚|无处借力/ },
  { match: /硬抗|硬扛|扛住|抵御严寒|强忍|忍受|顶住|屏息|屏住呼吸|憋气|长途跋涉|负重疾行|失血过多|(?:寒潮|热浪).{0,5}袭来/,
    skill: '耐力', attr: 'con', save: true, good: '顶住这次压力', bad: '体力透支，被迫停下来恢复', edge: /保暖衣|充足休息/, burden: /体力不支|饥寒交迫/ },
  { match: /审讯|盘问|拷问|逼供|逼问/,
    skill: '威吓', attr: 'cha', good: '在对方知情且可以承受的范围内取得答复', bad: '对方拒绝作答并加强戒心', edge: /握有把柄|有力物证|掌握证词/, burden: /虚张声势|证据矛盾/ },
  { match: /游说|促成.{0,8}(?:联盟|合作)|结盟|缔结同盟|要求.{0,8}出兵|争取.{0,6}支持|和谈|停战交涉/,
    skill: '游说', attr: 'cha', good: '对方在自身利益允许的范围内愿意合作', bad: '对方拒绝这次合作提议', edge: /有担保|共同利益|救命之恩/, burden: /失信在先|刚刚得罪/ },
  { match: /洞悉|洞察.{0,6}(?:动机|意图|人心|谎言)|判断.{0,8}(?:说谎|撒谎|真话|诚意|谎言|企图|动机|意图)|看穿.{0,6}(?:谎|伪装|欺骗|心思)|察言观色/,
    skill: '洞悉', attr: 'int', good: '从言行间辨明可疑之处', bad: '未能看清对方真实意图' },
  { match: /砍价|讨价|还价|压价|谈价|谈判|议价|谈条件|要求.{0,6}(?:降价|打折)|争取.{0,5}折扣/,
    skill: '谈判', attr: 'cha', good: '对方接受合理范围内的让步', bad: '对方拒绝让步，原条件不变', cost: '对方只接受部分让步，是否成交由玩家决定', edge: /报价单|低价单|比价凭证|熟客|老顾客|掌握底价/, burden: /急需|有求于人|被识破/ },
  { match: /冒充|假扮|伪装成|蒙混|撒谎|说谎|欺骗|欺瞒|骗过|骗取|哄骗|伪造|谎称|诈称|诓骗|假装(?:付钱|付款|交钱)|用假(?:钱|币)/,
    skill: '欺骗', attr: 'cha', good: '说辞暂时取得信任', bad: '对方起疑，要求核实身份或说辞', edge: /配套证件|可信证据|配套制服|内应配合/, burden: /前后矛盾|已被识破|露出破绽/ },
  { match: /威胁|恐吓|威吓|逼问|震慑对方|胁迫/,
    skill: '威吓', attr: 'cha', good: '对方短暂退让', bad: '对方拒绝配合，并提高戒心', edge: /握有把柄|掌握把柄|包围对方/, burden: /虚张声势|已被看穿/ },
  { match: /驯兽|(?:安抚|驯服|驾驭|平复|驯养|控制).{0,7}(?:马|兽|狼|犬|狗|鹰|坐骑|野猪|猛禽|动物|狮|虎)/,
    skill: '驯兽', attr: 'int', good: '动物暂时安定并愿意配合', bad: '动物受惊，难以靠近', edge: /熟悉的气味|惯用饲料/, burden: /濒临发狂|身受重伤/ },
  { match: /说服|劝说|劝降|交涉|求情|拉拢|贿赂|收买|策反|斡旋|恳求|鼓动|安抚.{0,6}(?:惊慌|暴怒|失控)|(?:请求|劝|请).{0,8}(?:放行|帮忙|通融|出兵|交出)/,
    skill: '说服', attr: 'cha', good: '对方在自身立场允许的范围内同意请求', bad: '对方拒绝当前请求，需要新的筹码或途径', cost: '对方原则上同意，但提出额外条件，等待玩家决定', edge: /证据确凿|出示.{0,6}(?:证据|信物|凭证)|握有证据|有力证据|有担保|有人担保|救命之恩/, burden: /失信在先|当众羞辱|刚刚得罪/ },
  { match: /识破|辨别真伪|识别谎言|看穿|试探.*(?:口风|虚实)|观察.{0,5}(?:神色|表情|微表情)/,
    skill: '洞察', attr: 'int', good: '察觉可供核实的言行细节', bad: '暂时无法辨明虚实' },
  { match: /(?:拆除|解除|排除|拆解|拆掉|拆卸).{0,6}(?:机关|陷阱|引信|炸弹)|排雷/,
    skill: '拆陷阱', attr: 'agi', good: '解除当前危险装置', bad: '未能解除，装置仍有触发风险', edge: /拆弹工具|机关图纸/, burden: /徒手|倒计时|视野模糊/ },
  { match: /撬(?:开|动)?.{0,8}(?:锁|门|保险箱|箱子)|开锁|挑锁|拨锁|解锁|捅锁|(?:铁丝|发卡|开锁器|撬棍|撬针).{0,8}开门|打开.{0,6}(?:锁住|上锁|门锁|锁孔|铁锁|挂锁|锁着)/,
    skill: '开锁', attr: 'agi', good: '打开这道锁', bad: '锁仍未打开，尝试消耗了时间', cost: '锁打开了，但留下明显的撬动痕迹', edge: /专业.{0,4}(?:工具|开锁器)|专用.{0,3}(?:工具|开锁器)|开锁工具|盗贼工具|万能钥匙/, burden: /徒手|临时工具|生锈的铁丝|单手|手抖|手指受伤|倒计时|限时/ },
  { match: /扒窃|偷走|偷取|窃取|摸走|顺走|顺手牵羊|偷窃/,
    skill: '偷窃', attr: 'agi', good: '取到所需物品且未被当场发现', bad: '没有拿到物品，并引起注意', edge: /对方分心|人群掩护/, burden: /众目睽睽|被盯着/ },
  { match: /潜(?:行|入|伏|藏)|偷偷.{0,5}(?:进入|绕过|摸进)|溜进|摸进|隐匿|藏身|避开.{0,5}(?:耳目|视线|巡逻)|绕过.{0,5}(?:守卫|守军|岗哨|巡逻)|悄悄.{0,6}(?:进入|靠近|跟踪|穿过|通过)|跟踪/,
    skill: '潜行', attr: 'agi', good: '未被发现地到达目标位置', bad: '暴露行踪，引起警觉', cost: '到达目标位置，但留下可追踪的痕迹', edge: /夜色|趁夜(?!色)|黑夜|黑暗|阴影|浓雾|大雾|雨声|掩护|隐身|隐形|换岗|守卫分心/, burden: /重甲|铠甲作响|强光|探照灯|光天化日|空旷|碎玻璃|积雪/ },
  { match: /(?:回忆|考证|追溯|辨认|辨识|查考|研究|解读|鉴定|分析|认出|查证|推断|判断).{0,12}(?:历史|年代|朝代|典故|旧闻|家徽|纹章|古代王朝|王室谱系|史料|史实)/,
    skill: '历史', attr: 'int', good: '确认与当前线索有关的史实', bad: '没能找出可靠的历史依据' },
  { match: /(?:解读|研究|判断|辨认|辨识|认出|分析|调查|回忆|鉴定|识别|检查|考证).{0,12}(?:宗教|祭祀|神徽|神像|神明|神祇|神殿|教派|教义|圣徽|邪教|祭坛|神圣符号)/,
    skill: '宗教', attr: 'int', good: '辨明信仰或仪式的来历', bad: '未能辨明其信仰背景' },
  { match: /(?:解读|研究|判断|辨认|辨识|认出|分析|回忆|鉴定|识别|检查|区分).{0,10}(?:植物|草药|菌类|蘑菇|动物|鸟类|矿物|树种|物种|毒草|天气|地貌|野果|毒蘑菇)/,
    skill: '自然', attr: 'int', good: '识别其自然特性及潜在风险', bad: '无法可靠判断其性质' },
  { match: /(?:解读|研究|判断|辨认|辨识|认出|分析|回忆|鉴定|识别|检查|推演|破解|侦测).{0,12}(?:奥秘|奥术|法术|魔法|法阵|符文|魔力|咒文|附魔|禁制|封印)/,
    skill: '奥秘', attr: 'int', good: '看清关键的魔法原理', bad: '未能辨明魔法的作用或来源' },
  { match: /(?:当众|上台|登台|即兴|为.{1,6}|向.{1,6}|试着|尝试|我要|我来|我)(?:表演|演奏|献唱|演唱|起舞|演出|弹奏)|(?:表演|演奏|献唱|演唱|起舞|演出|弹奏).{0,10}(?:取悦|赢得|博取|争取|吸引|打动|观众)/,
    skill: '表演', attr: 'cha', good: '表演得到听众认可', bad: '未能打动观众，错过表现机会' },
  { match: /察觉|侦察|侧耳|倾听|聆听|听声|警戒四周|留意.{0,8}(?:动静|脚步|声音|异响|埋伏)|观察.{0,10}(?:四周|动静|埋伏|远处|异常)|(?:留心|警惕|寻找).{0,6}(?:伏兵|潜伏者|伏击|埋伏)/,
    skill: '察觉', attr: 'int', good: '注意到现场可见或可听的异常', bad: '错过眼前的警兆', edge: /望远镜|照明充足|视野开阔/, burden: /嘈杂|浓雾|漆黑|视线受阻|光线昏暗/ },
  { match: /搜查|侦查|搜寻|搜索|探查|排查|勘察|调查|查找|辨识|鉴定|检查|寻找(?!水源)|观察.{0,10}(?:线索|陷阱|破绽|暗门|机关|踪迹|山门)|(?:发现|找出).{0,6}(?:暗门|机关|陷阱|破绽|线索)/,
    skill: '调查', attr: 'int', good: '找到额外线索或取得先机', bad: '没有额外发现，保留推进所需的基本线索', cost: '找到线索，但多花了一段时间', edge: /详图|图纸|放大镜|有照明|侦测器/, burden: /漆黑|黑暗|浓雾|大雾|视线受阻|光线昏暗|匆忙/ },
  { match: /施法|施展法术|施放|结印|布阵|破阵|驱散|封印.{0,6}(?:恶灵|魔物|怪物)/,
    skill: '施法', attr: 'int', good: '法术按预期生效', bad: '法术未能成形，错过施法时机', edge: /仪式准备完毕|法阵辅助/, burden: /施法受扰|魔力紊乱/ },
  { match: /破解|解谜|推理|推演|解读|辨认|研究|分析|破译|翻译|参悟|推算/,
    skill: '学识', attr: 'int', good: '理解关键信息', bad: '未能得出可靠结论，保留已有信息', cost: '理解了要点，但需要额外时间验证', edge: /参考资料|对照表|完整图纸|已有译本/, burden: /残缺不全|倒计时|字迹模糊/ },
  { match: /(?:用|以|凭|靠)巧手.{0,28}(?:取出|拆下|拆除|卸下|取下|抢救|修理|修复|拨动|解开)/,
    skill: '巧手', attr: 'agi', good: '精细操作成功，目标保持完好', bad: '操作受阻，暂时无法完成', edge: /专用工具|精密工具/, burden: /手抖|手指受伤/ },
  { match: treatingInjury,
    skill: '医疗', attr: 'int', good: '暂时稳定伤情', bad: '伤情未稳定，需要其他治疗手段', edge: /急救包|医疗箱|医疗器械/, burden: /徒手|缺药|缺乏器材/ },
  { match: /追踪|辨别方向|寻找水源|野外求生|辨别毒蘑菇/,
    skill: '求生', attr: 'int', good: '找到可靠的踪迹或方向', bad: '失去踪迹，需要寻找其他路径', edge: /地图|指南针|新鲜脚印/, burden: /暴雨|沙暴|大雾/ },
  { match: /攀爬|攀登|泅渡|游过|游泳|翻墙|爬墙|爬上.{0,5}(?:崖|墙)|翻过.{0,5}(?:墙|围栏)/,
    skill: '运动', attr: 'str', good: '安全越过障碍', bad: '未能越过障碍，需要重新寻找路线', cost: '越过障碍，但消耗额外体力', edge: /绳索|攀岩绳|攀爬绳|抓钩|有绳|绳梯/, burden: /湿滑|打滑|暴雨|负重|重甲|单手/ },
  { match: /跳过|跃过|跳跃|翻越|腾挪|走钢丝|保持平衡|施展轻功|逃脱|逃跑|追赶|闪避|躲开|躲避|翻滚/,
    skill: '身法', attr: 'agi', good: '完成移动并稳住身形', bad: '未能按计划脱身或越过障碍', edge: /助跑|绳索|安全绳|抓钩/, burden: /湿滑|负重|重甲|脚踝受伤/ },
  { match: /制服|压制|擒拿|擒住|扭住|角力|掰手腕|掳走|强行带走|推倒|搬开|抬起|举起.{0,6}(?:巨|石|重|车)|(?:撞|踢|踹|砸|劈|撞击|破|推|顶|掰|扯|拉|强行打开).{0,6}(?:门|墙|闸|栏|锁|枷|巨石|铁链|绳索)|挣断|挣脱|破门|硬闯/,
    skill: '蛮力', attr: 'str', good: '克服阻力，达成当前目标', bad: '未能克服阻力，错过这次机会', edge: /借助杠杆|撬棍|合力|借力|趁其不备/, burden: /单手|负伤|手臂受伤|脚下打滑/ },
  { match: /碰运气|碰碰运气|赌一把|押注|抽签|摸奖|听天由命/,
    skill: '', attr: 'luck', good: '随机事件朝有利方向发展', bad: '这次没有获得期望的机会' },
];

const abilityKeys: Record<Ability, AttrKey> = { str: 'str', dex: 'agi', con: 'con', int: 'int', wis: 'int', cha: 'cha', luck: 'luck' };
const skillNames = Object.keys(TABLE_SKILLS) as (keyof typeof TABLE_SKILLS)[];
const saving = (Object.keys(TABLE_ABILITIES) as Ability[]).filter(k => k !== 'luck');
const passiveSkills = ['察觉', '调查', '洞悉'] as const;
export const storySkills = [...new Set([
  ...rules.map(r => r.skill).filter(Boolean), ...skillNames, ...passiveSkills.map(k => '被动' + k),
  ...saving.map(k => TABLE_ABILITIES[k] + '豁免'),
])];

// 明确的技能/豁免名称优先于句子中的动作线索。例如“感知豁免抵抗幻觉”不再由“幻觉”改成智力。
function declared(action: string): Rule | undefined {
  const compact = action.replace(/\s+/g, '');
  const savingKey = saving.find(k => compact.includes(TABLE_ABILITIES[k] + '豁免'));
  if (savingKey) return {
    attr: abilityKeys[savingKey], skill: TABLE_ABILITIES[savingKey] + '豁免', save: true,
    match: /豁免/, good: '抵御了当下的威胁', bad: '未能抵御，受到该威胁的实际影响',
  };
  const passive = passiveSkills.find(k => compact.includes('被动' + k));
  const name = passive ?? skillNames.find(k => compact === k || compact.includes(k + '检定') ||
    compact.includes('检定' + k) || compact.includes('使用' + k + '技能') ||
    new RegExp('(?:用|以|进行|使出|利用|依靠|尝试|发动)' + k + '(?:来|去|做|试|寻找|检查|辨认|辨别|分析|查看|打开|靠近|套出|越过|入手|$)').test(compact));
  if (!name) return;
  const template = rules.find(r => r.skill === name);
  return {
    match: /检定/, good: '达成本次行动的具体目标', bad: '本次尝试失败，需要换个方法',
    ...template, attr: abilityKeys[TABLE_SKILLS[name]], skill: passive ? '被动' + passive : name,
  };
}

/** 单纯照价付款/接受既定条件无检定价值。偷换、欺骗或试图获取额外利益仍有独立风险。 */
export function routinePayment(action: string): boolean {
  return /(?:付钱|付款|买单|结账|结帐|付账|付清|交钱|缴费|支付|付给|付出|交纳|缴纳|交付|交上|递上|交给).{0,12}(?:费用|账款|金币|银币|铜币|乐园币|过路费|入城费|通行费|价款)|付款|付钱|买单|结账|交钱|缴费|照价(?:买|付)|(?:按|照|接受|同意)(?:原价|标价|报价|要价|市价|明码标价|对方的条件)|(?:正常|按价|照价|按标价|全价)购(?:买|入)|^(?:我)?(?:直接|老实|主动)?(?:退让|妥协|让步)$/.test(action)
    && !/贿赂|收买|假(?:装|币|钱)|伪造|蒙混|偷换|偷取|偷窃|欺骗|威胁|偷偷|暗中|潜入|砍价|压价|讨价|还价|说服|讲价|骗过|逃单|赖账|挟持|劫持|冒充/.test(action);
}
const ordinary = /挥挥?手|打招呼|寒暄|闲聊|聊(?:聊|天)|问好|告别|道谢|喝水|喝茶|吃饭|散步|打量风景|看看风景|握手|起床|坐下|赠送|送礼|回家|道别|打个招呼|问路/;
const refusal = /(?:不想|不敢|不打算|不会|不愿|不得|不要|不再|不去|不准备|不曾|并不|没(?:有)?|放弃|停止|拒绝|取消|不能|别|不)(?:尝试|继续|去|再|主动|对.{1,4})?(?:攻击|交手|进攻|战斗|动手|出手|挥刀|砍价|撬|开锁|闯|潜|跟踪|说服|强攻|偷|跑|逃|追|打(?!算)|搜|检查|调查|观察|威胁|抵抗|躲|闪|拆|攀|翻|施法|开门|推开|砍|杀|踹|劈|碰运气|谈判|骗|冒险)/;
const directAttack = /攻击|发起战斗|开始战斗|进入战斗|对战|挥(?:剑|刀|拳)|拔刀|动手|出拳|交手|斩向|砍向|刺向|射击|开枪|普攻|重击|搏斗|格挡|强攻|砍(?:他|她|死|了|一刀)|用.{0,6}(?:击杀|斩杀|进攻|刺杀)/;
const special = /^(?:我|尝试|开始|继续|进行|我要|我开始|我尝试)?(?:炼金|锻造|裁缝制作|烹饪|缝制|炼制药|熔炼|研磨药|制作药水)|(?:强化|锻造|合成|分解|重铸).{0,10}(?:武器|装备|道具|长刀|剑|材料|宝石|药剂)|(?:装备|武器|宝石)(?:强化|合成|锻造)/;
const unachievable = /(?:徒手|赤手空拳|空手|光凭肉身|仅凭蛮力).{0,15}(?:撕裂空间|星球|月亮|星辰|太阳|法则屏障|绝对屏障|不可破坏|无法破坏|无敌屏障|神级封印|次元壁|穿墙|摘星)|(?:凡人|普通人|没有翅膀|不会飞|没有飞行能力).{0,12}(?:飞上|飞过|飞到|腾空飞行)|(?:说服|命令|劝说).{0,10}(?:尸体|死人|石头|没有意识的)|(?:一跃|跳到|跳上|跳过).{0,6}(?:月球|月亮|太空|星球)|(?:复活|起死回生).{0,5}(?:没有复活能力|无复活道具)/;

function direct(action: string, kind: 'blocked' | 'pass' | 'external', reason: string, attr: AttrKey = 'str', good = ''): StoryIntent {
  return { action, kind, attr, difficulty: '普通', skill: '', reason,
    good, bad: kind === 'blocked' ? reason : '' };
}

const activeObstacles=(scene:string)=>scene.replace(/(?:无人|没人|没有人|不再有人|没有|并无|无)(?:任何|其他|人)?(?:守卫|卫兵|把守|巡逻|看守|监视|警戒|警报|陷阱|阻拦)(?:在场|值守|巡逻|把守|看守)?/g,'');
const doorAction = /开门|打开|推开|拉开|走进|拧开|解锁|开锁|撬锁/;
const doorStealthCue = /悄悄|潜入|不惊动|不出声|偷偷|无声(?:无息)?地?(?:开门|推开|拉开|打开|拧开|解锁|开锁|用|拿|取|摸|掏|插)/;
function stealthyOpening(action: string, lead: string): boolean {
  if (doorStealthCue.test(action)) return true;
  const clauses = lead.split('，');
  const previous = clauses.at(-1) ?? '';
  // 只有拿取钥匙等直接准备动作，才把明确的潜行目的再向前追溯一句。
  return doorStealthCue.test(previous) ||
    (/(?:拿出|掏出|取出|摸出|插入|拿起|抽出|取下).{0,6}(?:钥匙|门卡)$/.test(previous) &&
      /不惊动|不出声/.test(clauses.at(-2) ?? ''));
}
function certain(action: string, scene: string, rule: Rule | undefined, needsStealth: boolean): StoryIntent | undefined {
  if (unachievable.test(action) || (/不可破坏|绝对无法破坏/.test(scene) && /破坏|劈开|砸开|击碎|撕开|撞开/.test(action)))
    return direct(action, 'blocked', '当前手段无法满足前提，需要先改变条件或改用其他办法');
  if (special.test(action)) return direct(action, 'external', '由对应的装备或制作系统结算，剧情不重复检定');
  if (rule?.skill === '谈判' && clueIn(scene, /无权.{0,5}(?:改价|降价|让价|打折|调价|定价|修改价格)|一口价|固定价|价格固定|不接受议价|不议价/))
    return direct(action, 'blocked', '对方不能改价，需要另找有权限的人或调整交易条件', 'cha');
  if (rule?.skill === '抗毒' && /(?:免疫.{0,4}(?:毒素|毒性|毒气|毒雾|中毒)|(?:毒素|毒性|中毒|毒气)免疫|百毒不侵)/.test(scene) &&
      !/不免疫|无法免疫|失去.{0,5}免疫|免疫失效|无视免疫|穿透免疫/.test(scene))
    return direct(action, 'pass', '已有的毒素免疫覆盖本次暴露', 'con', '这次暴露没有导致中毒');
  if (/撬|开锁|挑锁|铁丝|发卡/.test(action) && /魔法封印|魔法禁制|法术封印|没有锁孔|无锁孔|魔法锁/.test(scene) &&
      !/破魔|解除封印|破除封印|附魔撬针/.test(action))
    return direct(action, 'blocked', /封印|禁制|魔法锁/.test(scene) ? '机械开锁工具无法解除魔法，需要先破除封印' : '没有可供开锁工具操作的锁孔', 'agi');
  if (/通行|通过|过关|进(?:城|门|入)|放行|出示/.test(action) && /通行证|通行令|通行凭证/.test(scene) &&
      /出示|持有|持|拿出|递交|对应|有效|获准/.test(scene) && !/伪造|假冒|过期|没有|未获|失效|无效|严禁|借用|偷来|遗失|禁行|骗|盘查|冒充|无权/.test(scene))
    return direct(action, 'pass', '有效凭证已满足该处通行条件', 'cha', '凭证通过查验，获准通行');
  if (doorAction.test(action) && !needsStealth &&
      !/躲开|陷阱|限时|倒计时|钥匙不对|钥匙损坏|错误的钥匙|阻拦/.test(activeObstacles(scene)) &&
      (/(?:用|拿|持|插入).{0,6}(?:钥匙|门卡)/.test(action) ||
       /没(?:有)?(?:上锁|锁)|未(?:上锁|锁)|已经解锁|门开着|虚掩|未闩|门没关/.test(scene) ||
       /^(?:我|我就|我去)?(?:随手)?(?:推开|拉开|打开)(?:了)?(?:房|大|这扇|那扇)?门$/.test(action) && !/上锁|锁住|锁着|卡住|封死|阻拦/.test(scene)))
    return direct(action, 'pass', '门锁没有形成阻碍，开门也不会引起警觉', 'agi', '顺利打开门');
  return undefined;
}

function clueIn(scene: string, rule: RegExp | undefined) {
  if (!rule) return;
  const hit = rule.exec(scene);
  if (!hit) return;
  const prefix = scene.slice(Math.max(0, hit.index - 9), hit.index);
  if (/(?:未|不|没|没有|并无|缺少|失去|卸下|脱下|放弃|无)(?:是|获得|穿着?|带着?|携带|配备|使用|任何|得到|身穿)?(?:的)?$/.test(prefix)) return;
  return hit[0];
}

function obstacle(rule: Rule, scene: string): [Difficulty, string] {
  const social = rule.attr === 'cha';
  const levels: [Difficulty, RegExp][] = [
    ['几乎不可能', /神级机关|传说级封印|神级禁制|世界级难题/],
    ['极难', /大师级|宗师级|多重封印|重重机关|天罗地网|顶级防盗|致命剧毒|戒备森严|绝壁/],
    ['困难', /精密|复杂|严密|严加看守|重兵把守|高度警戒|严阵以待|高墙|峭壁|湍急|湍流|剧毒|猛烈|大面积坍塌/],
    // 只有需要克服物理阻力的行动受材质影响。地板是合金，不会让检查车轮更困难。
    ...(['蛮力', '开锁'].includes(rule.skill) ? [['困难', /厚重|坚固|合金|精钢|加固/] as [Difficulty, RegExp]] : []),
    ['简单', /简陋|松动|老旧|破旧|残破|矮墙|低矮|浅沟|薄木|粗制|无人看守|疏于防备|轻微毒/],
  ];
  if (social) {
    if (/死敌|不共戴天|誓死|背叛信仰|背叛至亲/.test(scene)) return ['极难', '请求触及对方的核心立场'];
    if (clueIn(scene, /敌对|仇视|警惕|不信任|不友好|不愿意配合|戒备|反感|怀疑|严令|不肯让步|态度强硬|冷淡|违背职责/)) return ['困难', '对方有明确的抵触或顾虑'];
    if (clueIn(scene, /友好|亲密|信任|愿意配合|态度热情|有意让步/)) return ['简单', '对方已有合作意愿'];
    return ['普通', '对方仍需权衡请求与自身利益'];
  }
  for (const [difficulty, pattern] of levels) {
    const clue = clueIn(scene, pattern);
    if (!clue) continue;
    if (rule.skill === '潜行' && difficulty==='困难' && /严密|看守|警戒|戒备|把守/.test(clue)) return [difficulty, '警戒严密，可避开视线的空隙很少'];
    if (rule.skill === '开锁' && /精密|复杂/.test(clue)) return [difficulty, '锁芯构造精密，稍有偏差就无法转动'];
    if (rule.skill === '抗毒' && /剧毒/.test(clue)) return [difficulty, '剧毒会迅速发作，需要及时抵抗'];
    return [difficulty, '现场难度依据为「' + clue + '」'];
  }
  return ['普通', rule.save ? '危险已经迫近，需要及时应对' : '尝试有实际代价，未发现特殊障碍'];
}

function classify(action: string, context: string, lead = ''): StoryIntent | undefined {
  const tags = parseCheckTags(action);
  action = stripCheckTags(action).trim();
  if (!action || refusal.test(action) || /^(?:如果|要是|假如|假设|听说|听他讲|我想象|我回忆起)/.test(action)) return;
  if (/(?:交给|留给|交由|留待|由)(?:当地|本地|地方)(?:人|居民|部门|官员|卫队|警察|警卫|查验队|警务人员)?(?:另案|自行|继续|负责|来)?(?:排查|调查|检查|搜查|查找)/.test(action) &&
      !/(?:我|自己|亲自)(?:去|来|再|先)?(?:排查|调查|检查|搜查|查找)/.test(action)) return;
  if (/^(?:我)?(?:先|顺便|再|只)?(?:查看|检查|核对|看看|确认)(?:一下)?(?:自己|自身|我的?)?的?(?:双手活动和)?(?:实际|当前|剩余)?(?:生命(?:值)?|能量|血量|状态栏?|面板|属性|HP|MP|EP)(?:[、和与及/](?:生命值?|能量|血量|HP|MP|EP))?(?:读数|数值|条|上限|变化)?$/i.test(action)) return;
  if (routinePayment(action) || /^(?:我)?(?:请问|询问|问问|查看|解释|讨论|怎么|如何|什么是|我想知道|要不要|需不需要).{0,10}(?:豁免|检定|被动察觉|被动调查|被动洞悉)/.test(action) ||
      /(?:不想|不去|不要|不再|不打算|没打算|并未|并不|放弃|取消|拒绝|停止|没|不)(?:尝试|继续|进行|使用|去)?(?:审讯|拷问|交涉|结盟|谈判|表演|演奏|驯服|游说|威吓|撒谎|欺骗|追踪|侦查|侦察|观察|察觉|洞悉|被动|.{1,3}(?:检定|豁免))/.test(action)) return;
  const scene = context + '。' + action;
  let rule = declared(action) ?? rules.find(r => typeof r.match === 'function' ? r.match(action) : r.match.test(action));
  if (rule?.skill === '耐力' && /毒雾|毒气|瘴气|毒烟/.test(context.slice(-60))) rule = rules.find(r => r.skill === '抗毒');
  // 上文的“静寂无声”只描述环境。开门意图只看本轮，警戒条件仍看整个近景。
  const needsStealth = doorAction.test(action) && (
    rule?.skill === '潜行' || stealthyOpening(action, lead) ||
    /警戒|警报|警惕|戒备|守卫|把守|巡逻|看守|监视/.test(activeObstacles(scene))
  );
  const fixed = certain(action, scene, rule, needsStealth);
  if (fixed) return fixed;
  if (needsStealth && /推开|打开|开门|拉开/.test(action) && /门/.test(action)
    && (!rule || rule.skill === '蛮力') && !/强行|硬闯|用力/.test(action)) rule = rules.find(r => r.skill === '潜行');
  if (directAttack.test(action) && (!rule || (rule.attr !== 'cha' && !rule.save && rule.skill !== '蛮力')))
    return direct(action, 'external', '攻击、伤害和战斗状态由战斗系统结算');
  if (!rule) {
    if (ordinary.test(action) || !tags.length) return;
    const tag = tags[0];
    return { action, kind: 'check', attr: tag.attrKey, difficulty: tag.difficulty, skill: '',
      reason: '使用选项附带的检定提示', good: '达成这项具体行动的直接目标', bad: '这次尝试未达成目标，需要换一种办法' };
  }
  const [difficulty, reason] = obstacle(rule, scene);
  const advantage = clueIn(scene, rule.edge) ?? clueIn(scene, /队友协助|同伴协助|同伴帮忙|队友帮忙|有人协助|准备充分/);
  const disadvantage = clueIn(scene, rule.burden) ?? clueIn(scene, /身受重伤|身负重伤|身受重创|精疲力竭|极度疲惫|严重分心/);
  const physical = rule.skill === '蛮力';
  const wood = physical && /门/.test(action) && /(?:普通|薄|破旧|老旧|简陋)(?:的)?木门/.test(scene) && !/加固|铁皮|强化|封印/.test(scene);
  // 隔门交涉的受话人可能只有剧情姓名，尚未建档。只采用明确紧邻引语且在近景出现的名字。
  const spoken = rule.attr === 'cha' && /(?:游说|说服|威吓|劝说|威胁|欺瞒)([\p{L}·]{2,8})\s*[:：]?\s*\uE000/u.exec(action);
  const target = wood ? '普通木门' : spoken && context.includes(spoken[1]) ? spoken[1]
    : action.match(/领主|城主|国王|女王|俘虏|囚犯|嫌犯|商会会长|会长|掌柜|守卫|卫兵|哨兵|守军|典狱长|店主|商人|摊主|商贩|首领|队长|士兵|头目|平民|普通人|契约者|敌人|对手|巨人|强者/)?.[0];
  const tierClue = target && action.split(target, 1)[0].match(/(?:巅峰绝强|巅峰至强|无上之境|绝强|至强|[一二三四五六七八九]阶|普通人|平民|凡人)(?=的?(?:普通|精锐|巡逻)?$)/)?.[0];
  const targetTier = wood || target === '平民' || target === '普通人' ? '普通人' : tierClue;
  return {
    action, kind: rule.save ? 'save' : 'check', attr: rule.attr, skill: rule.skill, difficulty,
    good: rule.good, bad: rule.bad, cost: rule.cost, reason, advantage, disadvantage,
    target, targetTier, physical,
  };
}

/** 只从本次输入提取动作。近景能补充现场条件，不能让先前发生过的动作重新掷骰。 */
export function detectStoryIntents(text: string, context = ''): StoryIntent[] {
  if (isStorySystemTurn(text)) return [];
  const actions: StoryIntent[] = [];
  // 引号内的动词不当作新动作。若引号外明确发起交涉，仍保留原话供论点、动机和底线判断。
  const quotes: string[] = [];
  const speech = (s: string) => s.replace(/\uE000(\d+)\uE001/g, (_match, index) => quotes[Number(index)] ?? '');
  const social = (r?: StoryIntent) => r?.kind === 'check' && ['游说', '说服', '威吓', '谈判', '欺骗', '欺瞒'].includes(r.skill);
  const argument = /(?:承诺|保证|筹码|威胁|出示|亮出|展示|解释|表明|阐明|希望|提出|换取|作为交换|共同|消除|保护|保障|说出|指出|强调|当众|愿意|提供|争取|以此|援引|\uE000)/;
  const pieces = text
    .replace(/“[^”]*”|「[^」]*」|"[^"]*"/g, quote => '\uE000' + (quotes.push(quote) - 1) + '\uE001')
    .split(/(?:[，,。；;！？!?\n]+|接着|随后|然后|而是|转而|同时|并且|(?<!不)再(?=撬|推|说服|潜|检查|调查|搜|打开|砍价|拆|爬|翻|攻击|劝|威胁)|并(?=撬|潜|说服|检查|调查|搜|砍价|拆|攻击))/);
  let lead = '';
  for (const piece of pieces) {
    const action = piece.trim();
    if (!action) continue;
    const intent = classify(action, context.slice(-320) + '。' + lead, lead);
    const prev = actions.at(-1);
    if (!intent) {
      if (prev && social(prev) && argument.test(action) && !refusal.test(action)) {
        prev.action += '，' + speech(action);
      } else if (!refusal.test(action)) lead = (lead ? lead + '，' + action : action).slice(-120);
      continue;
    }
    if (social(intent)) {
      intent.action = speech((lead && argument.test(lead) ? lead + '，' : '') + intent.action);
    } else intent.action = intent.action.replace(/\uE000\d+\uE001/g, '').trim();
    lead = '';
    if (prev?.action === intent.action) continue;
    if (prev && social(prev) && social(intent) && argument.test(action) && (!intent.target || intent.target === prev.target)) {
      prev.action += '，' + intent.action;
      continue;
    }
    if (prev && (prev.kind === 'save' || prev.kind === 'pass') && /毒雾|毒气|瘴气|毒烟|落石|箭雨|暗箭/.test(prev.action)
       && /耐力|身法|闪避|抗毒/.test(intent.skill)) {
      prev.action += '，' + intent.action;
      continue;
    }
    if (prev && /运动|身法|潜行/.test(prev.skill) && /运动|身法|潜行/.test(intent.skill)) {
      if (intent.skill === '潜行') {
        const merged = classify(prev.action + '，' + intent.action, context.slice(-320));
        actions[actions.length - 1] = merged?.skill === '潜行' ? merged : intent;
      }
      continue;
    }
    // 先过门禁才能触及门后的目标，本回合只解决最前面的阻碍。
    if (prev && prev.kind !== 'pass' && !/另一个|另一处|独立|与此同时/.test(action) &&
        (/成功后|进去后|进门后|得手后|进屋后|进去再/.test(action) ||
         (prev.skill === '开锁' && /潜行|调查|偷窃/.test(intent.skill)) ||
         (prev.skill === '潜行' && /开锁|调查|偷窃/.test(intent.skill)))) break;
    if (prev && prev.skill === intent.skill && prev.skill && prev.target === intent.target &&
        !/另|第二|右边|右侧|不同|下一/.test(action)) continue;
    actions.push(intent);
    if (actions.length === 2) break;
  }
  return actions;
}
