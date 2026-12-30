import { combatScene } from './castLoadoutView';
import { entries, object, type Row } from './contextRows';
import { questRingExample, questRules } from './quests';
import { routeRule, sideRule } from './questGuide';
import { missionGuide } from '../paradiseMission';

// 日常只接受含义明确的完整短句。未知指令、接续选择、复合动作和正文转折保留原说明。
const routine = /^(?:我|你|主角)?(?:在原地|原地|就地|暂时|先|稍微|安静地|静静地|停下来|坐下|坐下来|在营地|在客栈|在房间里){0,3}(?:休息|歇息|歇脚|小憩|放松|坐坐|坐|发呆|看风景|闲聊|聊聊天|聊家常|散步|赏景|看看风景|看看窗外)(?:了)?(?:一会儿?|一下|片刻|一阵子?)?$/;
const conversation = /^(?:我|你)?(?:跟|与|和|向|找)(.{1,24}?)(?:闲聊|聊聊天|聊家常|打个招呼|问好|寒暄)(?:了)?(?:一会儿?|几句|一下|片刻)?$/;
const pending = /(?:敌袭|战斗中|受伤|中毒|倒计时|即将到期|限时任务|任务发布|任务更新|任务完成|待交付|等待确认|是否接受|是否购买|是否支付|是否领取|是否进入|轮到你|出手|开价|报价|成交|贩卖|欠款|通缉|伏击|遭遇|突袭|杀来|攻击|交战)/;

export function quietTurn(data: Row, input: string, story: string, recent: string) {
  if (!input.trim() || data._面板已结算 || combatScene(input, story, recent) || pending.test(recent.slice(-320))) return false;
  const actors = [...entries(data.在场NPC), ...entries(data.宠物)].filter(([, r]) => r.在场 !== false);
  if ([object(data.主角), ...actors.map(([, r]) => r)].some(r => r.战斗中 || /交战中|战斗中|濒死/.test(String(r.状态)))) return false;
  const calm = (line: string) => {
    const text = line.trim().replace(/[。.!！]+$/u, '');
    if (text.length > 64) return false;
    if (routine.test(text)) return true;
    const name = conversation.exec(text)?.[1];
    return !!name && actors.some(([id, r]) => name === id || name === r.姓名);
  };
  return calm(input) && (!story.trim() || calm(story));
}

// 仅在当前没有任务也没有入场主线提示时省去对已有任务的重复解释。
// 逐字核对当前内置模板，保留保护开关、时限、结算边界及新任务的全部字段。
export function quietQuestGuide(part: string, data: Row) {
  if (!Object.hasOwn(data, '任务') || Object.keys(object(data.任务)).length) return part;
  const normalized = part.replaceAll('\r\n', '\n');
  if (![true, false].some(guarded => normalized === questRules(guarded, false))) return part;
  const [name, type, check, , guard] = normalized.split('\n');
  return [
    name, type, check, guard,
    '      - 进度用 replace /任务/T_编号/进度。完成本环填 true，可附本环评级、总结。后续达成用含序号的对象数组，可附总结、评级，无须摘录证据。终态为已完成、已失败或已放弃，可附评级。奖励登记不代表到账，不重复发奖。',
    '      - insert /任务/任务名 每次一项，必填名称、描述，编号自动分配。乐园或无任务世界记为跨世界。类型主线、支线或隐藏，默认及紧急任务为支线。可附终局、进度、状态、评级、分环，首环自动激活。' + questRingExample + '每环必填目标，可附提示和可选（布尔值）。',
    '      - ' + missionGuide() + '新任务可填奖励、惩罚，每环也可填。',
    '      - ' + routeRule + sideRule,
    '      - 任务与分环均可附奖励、惩罚、开始时间、截止时间。截止须晚于开始，按正文填同历法绝对时间或自开始起的分钟、小时、天数，紧急任务亦可，未公布省略。文本用安全单行。',
  ].join('\n');
}

// 只替换第六轮内置短说明中完整相同的句子。穿戴开关、品级清单、量化要求和额外限制原样保留。
const shortLines = new Map([
  ['只消耗一份且有剩余对 /物品/编号/数量 用 delta -1，用尽只写 remove /物品/原编号，不带 value。数量为非负整数，不超库存，仅可堆叠物品可增量。',
    '有余量用 delta /物品/编号/数量，如 -1。用尽只写 remove /物品/原编号。数量非负整数，不超库存，仅可堆叠品可增量。'],
  ['计划、报价和未消耗的试用不扣。成交按交易记一次，不重复扣减。整件移除不改详情。',
    '计划、报价、未消耗试用不扣。成交只记交易，整件移除不改详情。'],
  ['物品与装备不可跨组改类型。锁定物品、已锁定、已装备、锁定字段和下划线字段只读。',
    '物品与装备不可跨组改类型。锁定物品、已锁定、已装备及锁定字段只读。'],
  ['磨损只改耐久，不扣数量。耐久 0/上限表示破损，自动卸下保留，修好前不可穿戴。锁定装备和槽位不可动。',
    '磨损只改耐久，0/上限时破损并自动卸下保留，修好才能穿。锁定装备和槽位不可动。'],
  ['仅成交交付、分解消耗或报废才减数量，用尽写 0。待售不扣，交易不重复扣。不改已装备字段。',
    '仅成交交付、分解消耗或报废才扣一次，用尽写 0。待售不扣，已装备只读。'],
  ['实获新装备 insert /装备/-，必填名称、类型、品级、效果，不填 ID 或数量。仅允许且确实穿戴才写适用槽位，不确定时省略。',
    '实获才 insert /装备/-，必填名称、类型、品级、效果，不填 ID 或数量。仅允许且确实穿戴才写确定的槽位。'],
  ['永久技能按原编号更新，名称和锁定字段只读。升级不重复结算。明确失去时只改遗忘为 true。',
    '永久技能按原编号改，名称和锁定字段只读。升级只结算一次，明确失去只设遗忘为 true。'],
  ['实际习得才 insert /技能/-，必填名称、等级、品级、类型、效果。使用技能不新建。',
    '习得才 insert /技能/-，必填名称、等级、品级、类型、效果。使用不新建。'],
  ['主角本轮实际成交才逐笔 insert /交易事件/-。询价、未兑现、面板、交易行或频道已结算的不写，不重复改钱包或物品。',
    '主角本轮成交才逐笔 insert /交易事件/-。询价、未兑现及面板、交易行、频道已结算的不写，钱包和物品不重复改。'],
]);

export function quietLoadoutGuide(part: string) {
  return part.split('\n').map(line => {
    const replacement = line.startsWith('      - ') && shortLines.get(line.slice(8));
    return replacement ? '      - ' + replacement : line;
  }).join('\n');
}
