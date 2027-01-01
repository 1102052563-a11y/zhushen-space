import { archiveGapPrompt, missingArchiveFields, privateArchiveRule } from '../privateArchive';
import { archiveReplacement, hiddenArchivePath, npcProfileInsert, recoverStaleArchive } from './privateCast';
import { dump } from 'js-yaml';
import * as z from 'zod/mini';
import { chestRow, chestTarget, gearChest } from './chestPaths';
import { stackTarget, tradeStockId } from './stockPaths';
import { readableNumbers } from './readableNumbers';
import { beforeFields, explicitField, locks } from './fieldView';
import { compactOutputRules, factionRegistration } from './protocolGuide';
import { factionLoreRule } from './factionLore';
import { profileReview } from './profileReview';
import { openingProfileRule } from './openingProfile';
import { initialNpcRule } from './npcInitial';
import { mvuTail, readMvuEnvelope } from './envelope';
import { omitNewNpcEchoes, repairPatch } from './repair';
import { isRelaxedMvu, withRelaxedMvu } from './relaxed';
import { text as worldText } from './worldValidation';
import { withoutItemDefaults } from './npcItemTypes';
import { npcPathResolver } from './npcPaths';
import { joinNpcContinuations } from './npcContinuation';
import { entityPathResolver } from './entityPaths';
import { retiredPath } from './retiredFields';
import { internalMvuOperation, publicMvuData, publicMvuPath, publicMvuText } from './publicPaths';
export { publicMvuData } from './publicPaths';

type Data = Record<string, unknown>;

// 络络《手写mvu变量卡》初始模板。变量列表直接渲染 stat_data，避免依赖酒馆宏。
// move 用 from/to，数组追加用 /-。Analysis 只记录本回合发生的可核对事实。
function fullSnapshot(data: Data) {
  return isObject(data.主角) && isObject(data.世界) && isObject(data.杂项) &&
    Array.isArray(data.新增NPC) && Array.isArray(data.返场NPC);
}

// 仅识别完整回合中误省「杂项」的单条追加。坏值仍留在原路径报错，不能牵连有效的入场组。
export function truthAppendAlias(op: unknown, data: Data) {
  if (!isObject(op) || op.op !== 'insert' || (op.path !== '/真相/-' && op.path !== '/stat_data/真相/-') ||
      Object.keys(op).some(k => !['op', 'path', 'value'].includes(k) && !(k === 'op_note' && op[k] === 'omit')) ||
      !fullSnapshot(data) || Object.hasOwn(data, '真相') || !isObject(data.杂项) || !Array.isArray(data.杂项.真相)) return;
  try { worldText(op.value, 512); } catch { return; }
  return { ...op, path: '/杂项/真相/-' };
}

// 正式快照用能直接校验的单个新增操作演示层级。局部变量表不引导添加人物或补发资产。
const npcExample = {
  op: 'insert', path: '/NPC/林川', value: {
    姓名: '林川', 身份: '巡逻员', 类别: '土著', 性别: '男', 阶位: '一阶·Lv.2|巡逻员', 状态: '警戒',
    性格: '谨慎寡言，盘查时先听人把话说完，再挑前后对不上的细节追问。遇到催促反而查得更慢。',
    形态: '人形', 常驻外貌: '身形精瘦，肩窄臂长，右手虎口磨出厚茧。黑发贴着耳根剪短，左眉中段断开，眉骨上横着一道浅白旧疤。',
    职业: '守卫', 背景: '林川曾在城门税房替人誊抄货单，熟悉本地商行的印模。有回夜班，他认出车夫是熟人，没翻看路引背面的旧章，险些放过冒名的货队。调入夜巡队后，他把验印放在了每次放行之前。',
    单位类型: '个体', 生物强度: 'T1·普通', 短期目标: '在下一班岗哨接手前核验证件，把印鉴存疑的路引交给值守官复查。',
    外观: '横起短枪拦路，另一手提灯照向路引|磨旧的褐色皮甲，左臂系着守卫臂章|城门口内侧的石阶旁|精瘦长臂，重心压在前脚|左眉断处的浅疤映着灯光',
    当前动机: '路引上的印泥盖住了旧章边缘，他担心再放过一支冒用商号的车队。',
    年龄: '29', 对主角称呼: '客人', 好感度: 0, 关系: 'B1:初识;林秋:妹妹;周远:夜巡队长', 基础属性: { 力量: 6, 敏捷: 6, 体质: 5, 智力: 5, 魅力: 4 },
    生图标签: '短黑发，断眉，褐色皮甲，岗哨短枪', 附加信息: { 位置: '城门口', 种族: '人类', 所属势力: '夜巡队' },
    外貌详情: '左眉旧疤斜挑向额角，眼窝深，鼻梁平直，唇线紧抿。右手虎口磨着一层浅黄的厚茧，掌心留着常年使枪的粗纹。',
    长期目标: '编出一套夜巡验印手册，让新上岗的守卫也能看清旧印的破绽。',
    自述: '我从前在税房抄单子，吃过一次认人不认印的亏。如今轮到我看守城门，谁的车都得停下来让我照一照路引。',
    范例台词: '客人，把路引翻过来给我瞧瞧。灯下看清这枚印，你就能进城了。',
    原则底线: '熟客也得验过路引再放行。碰到印章不清的，交给值守官核查，绝不收钱通融。',
    技能: [
      { 名称: '拦截', 类型: '主动', 等级: 'Lv.2', 品级: '普通', 目标: '敌方单体', 消耗: '5 EP', 冷却: '2回合', 伤害: '物理攻击105%',
        效果: '目标从正面抢过关口时，横起短枪击打其膝弯，命中后20%概率眩晕1回合。目标已越过枪杆或从身后接近时无法拦截。' },
      { 名称: '换岗示警', 类型: '主动', 等级: 'Lv.1', 品级: '普通', 目标: '最多3名友军', 消耗: '4 EP', 冷却: '3回合',
        效果: '发现有人趁乱闯关，按约定的节奏吹哨，提醒同伴靠拢举盾。听见哨声的友军防御力+8%，持续2回合，隔墙无法传达警讯。' },
      { 名称: '识伪', 类型: '被动', 等级: 'Lv.1', 品级: '普通', 目标: '自身',
        效果: '查验路引时，熟悉的印模使核对效率+10%，辨认字口缺损和边框错位。印迹模糊或未见过原印时，无法据此断定真伪。' },
    ],
    天赋: [{ 名称: '夜视', 品级: 'D', 类型: '感知类', 等级: '觉醒·Lv.1',
        描述: '双眼能很快适应昏暗环境', 来源: '长期巡夜时觉醒', 属性加成: '无', 备注: '需要微弱光源',
        效果: '夜巡时借月光或灯火余晖，能分辨10米内行人的手势和衣襟轮廓。完全无光时无法视物。' },
      { 名称: '沉着', 品级: 'D', 类型: '精神类', 等级: '觉醒·Lv.1', 属性加成: '智力+1',
        描述: '嘈杂环境中也能集中注意力', 来源: '在城门税房当值时觉醒', 备注: '无',
        效果: '平日习惯按顺序核查手中凭证，突遇争执或人群惊叫也能稳住呼吸。镇静并不能弥补缺失的线索。' }],
    物品: [{ 名称: '岗哨短枪', 类型: '武器', 品级: '白色', 攻防: '攻击力+5', 耐久: '12/15', 评分: '9',
      效果: '短枪便于在狭窄门洞内横握，能以枪杆抵住迎面挤来的行人。枪身较短，够不到退至门外的目标。' },
      { 名称: '值勤皮甲', 类型: '防具', 品级: '白色', 攻防: '防御力+3', 耐久: '8/10', 评分: '8',
        效果: '胸背的叠皮能分散推搡和轻击带来的冲力。腋下留有活动空隙，挡不住从缝隙刺入的利器。' },
      { 名称: '守卫臂章', 类型: '饰品', 品级: '白色', 攻防: '防御力+1', 耐久: '6/8', 评分: '4',
        效果: '系在上臂时露出夜巡队的纹样，方便同岗守卫在拥挤处辨认执勤人员。臂章不能代替通行凭证。' },
      { 名称: '巡夜灯', 类型: '工具', 品级: '白色', 数量: 1,
        效果: '将灯罩侧口朝向摊开的路引，灯光能照清近处的印痕和纸纹。照明范围有限，难以看清远处的人脸。' }],
  },
};
const genericExamples = [
  { op: 'replace', path: '/对象/已有键', value: '新值' },
  { op: 'delta', path: '/对象/数值', value: -1 },
  { op: 'insert', path: '/列表/-', value: '新元素' },
  { op: 'remove', path: '/列表/0' },
  { op: 'move', from: '/对象/原键', to: '/对象/目标键' },
];

interface PromptOptions {
  factionHint?: string;
  opening?: boolean;
  brief?: boolean;
  json?: boolean;
  current?: string;
  lightIds?: ReadonlySet<string>;
  compact?: boolean;
  compactProtocol?: boolean;
  quiet?: boolean;
}

function originalOutputRules(full: boolean, { json, brief }: PromptOptions) {
  const rules = [
    json ? '只给一个 JSON 对象，唯一字段“更新”填写 JSONPatch 数组。逐项核对经过时间、允许的变化和可核实事实。无变更写 {"更新":[]}。' :
      '回复末尾只给一个完整更新块，不加代码围栏。Analysis 只用一句话记录已发生的结果，不超过 80 个英文单词。紧接着输出完整 JSONPatch 数组，不能停在摘要处。无变更写 No changes. 且 JSONPatch 填 []。',
    'JSONPatch 是按执行顺序排列的严格 JSON 数组。每条只允许一种结构，insert、replace、delta 仅有 op、path、value 三键，remove 仅有 op、path，move 仅有 op、from、to。不加多余键、注释、重复字段或尾逗号。',
    '只写当前变量表允许的差异。路径按 JSON Pointer 以 / 分段，键名中的 ~ 转为 ~0，/ 转为 ~1。父路径必须存在，以下划线开头、已锁定和注明只读的字段一律不提交。新人物也不抄写上限、归属世界和锁定列表，满血满能量时省略 HP 和 EP。',
    'replace 修改已有值，delta 对已有数字加有符号的数值，insert 插入一项，表名后接 /- 表示提交一条完整记录，编号由系统分配。remove 删除已有项，move 从 from 移到 to，仅在对应规则允许时使用。',
    '遵守快照字段类型。按人物、物品和资源各自的范围给出最终值，越界会按实际上下限修正，delta 填有符号的变化量。数字字段用 JSON 数字，布尔值用 true 或 false，文本用单行字符串。示例只示范结构，不照抄人物、数值或路径。',
  ];
  if (full) {
    rules.push(
      '本轮首次确认的人物、宠物、物品、装备、技能、天赋、称号、状态、任务、配方及势力，按各组模板一次写全适用字段和有依据的子条目。已结算的奖励、收支和设施操作不重复登记，未知秘密与未获资产不编造。每项变化只写一次，交易和转交按整笔填写，别另写一次收支。',
      '创建和更新共用同一变量。主角获得物品用 insert /物品/-，装备用 /装备/-，技能用 /技能/-，每次一个完整对象。已有条目按原编号或表中原键逐字段修改，如 delta /物品/I_B1_01/数量。主角身份写 /主角档案/身份。人物用 NPC 字典，宠物和长期召唤物只用宠物表。已有 NPC 用 /NPC/表中原编号/字段，例如 /NPC/C1/好感度。离场人物返场用 replace /NPC/原编号/在场 写 true。不要自造编号或重复建档。',
      brief ? '意外出场的具名新人用 insert /NPC/中文姓名。姓名和路径一致，身份用单一称谓。技能、天赋、物品的数组都写在同一人物的 value 内。'
        : '首次在场的具名人物逐人 insert 到 /NPC/中文姓名，value 是一个对象。姓名与路径一致，身份为单一称谓，动作、穿着、位置、身段、样貌五段合写到“外观”，阶位末尾的身份必须一致。技能、天赋、物品都是 value 内部的数组，绝不能和 op 并列或拆到主角根级。等级用 Lv.1 等字符串，物品数量用正整数。装备、技能、天赋的消耗、冷却、伤害、属性加成、攻防、耐久和评分按模板写成字符串。',
      '禁止写入 /世界/名称（即使为空或仍在乐园，场景移动只写 /世界/地点）、/主角档案/生物强度（自动计算）、/杂项/_世界阶位、主角阶位、生命与法力上限。只在时间推进时写 /世界/时间，沿用原历法和日期，时刻用有效的 HH:mm；乐园中 /杂项/轮回历 与世界时间一致。不可倒退或用相对时长代替时间。',
    );
  }
  return rules;
}

function outputFormat(data: Data, options: PromptOptions): string {
  const { json, brief, lightIds, compact } = options;
  const full = fullSnapshot(data);
  const away = full && isObject(data.在场NPC) && Object.values(data.在场NPC).some(row => isObject(row) && row.在场 === false);
  const rules = full && options.compactProtocol
    ? compactOutputRules(!!json, !!brief) : originalOutputRules(full, options);
  if (full) {
    if (!data.势力) rules.push('势力表虽已省略，仍可按名称建档。' + factionRegistration);
    rules.push(factionLoreRule + '已有档按原编号逐项 replace 空栏，如 /势力/F1/首领。只写表内字段，不添加来源或网址。');
    if (options.factionHint) rules.push(options.factionHint);
    rules.push('确认的世界真相逐条用 insert /杂项/真相/- 追加，每条 value 为一段单行文本。');
    rules.push('新 NPC 的性格详情和能力说明分别写在附加信息的「性格详情」「能力」中，技能另列。记忆用含「内容」的对象数组。');
    if (compact || lightIds?.size) rules.push('人物档案、物品与能力可能只列摘要。未展开的细节仍在原档，不可视为缺失、补发或覆盖。');
    const previous = beforeFields(data);
    const hero = previous.主角档案 !== data.主角档案 || previous.背包 !== data.背包 || previous.装备 !== data.装备 || previous.技能 !== data.技能;
    const npc = previous.在场NPC !== data.在场NPC || previous.宠物 !== data.宠物;
    if (hero || npc) {
      const who = hero ? (npc ? '主角、人物与宠物' : '主角档案、物品、装备与技能') : '表中人物与宠物';
      rules.push(who + (hero ? '略去空白文字、重复的详情与数值。' : '略去空白文字和与效果相同的描述、简介。') +
        '规则允许的空栏已存在，有新事实时按原路径逐项 replace，锁定项不改。' +
        (npc ? '补齐已有 NPC 的性别、外貌详情、生图标签和原则底线时用 replace，追加记忆用 insert。' : ''));
    }
    if (isObject(data.背包) && Object.keys(data.背包).length) {
      rules.push('同名分组按原编号分别记账。部分使用只写一次 delta /物品/原编号/数量 负数，整组用尽才 remove。出售、赠送、转移只写交易事件，每组各填原编号和实际数量，不合并同名库存，不另扣物品或重复收款。');
      rules.push('逐项核对主角本轮实际消耗，物品表内非交易用尽时只写 {"op":"remove","path":"/物品/原编号"}，不保底留 1。还有剩余只扣实际用量。换装、换包、脱下或收起不扣库存。转装进新包的证件、卡片等沿用原编号和数量，不能随旧包一起清零或重复新增。一次性口罩本轮新取用一枚才扣一枚。只写外观、状态或任务进度不会扣库存。');
      if (Array.isArray(data.交易事件))
        rules.push('逐件核对正文末尾的持有人。主角实际归还或转交用转移，赠与用赠送，逐笔 insert /交易事件/- 写交出、原编号、实交数量和对方。只记一次，不再 remove 或扣数量。仅打算、遭拒、临时展示或最终已取回不扣。');
    }
    if (isObject(data.装备) && Object.values(data.装备).some(gearChest) ||
        isObject(data.背包) && Object.values(data.背包).some(chestRow))
      rules.push('宝箱按快照所在表和原编号扣减。装备表中的宝箱全部开启用 remove /装备/原编号，部分开启只对 /装备/原编号/数量 用负数 delta。物品表用 /物品/原编号。每个编号只扣一次，5 个开 2 个写 delta -2，余 3 个，不能 remove。面板已结算的开箱不重复扣箱或发奖。');
    if (isObject(data.任务))
      rules.push('逐项对照正文与任务进度，区分亲见、转述和猜测。拒绝的差事、未选建议和将来打算不写成已做。局部辞工或改道不等于整条任务失败或放弃。');
    if (away)
      rules.push('先逐人核对 NPC 表中在场为 false 的人物。主角回来见他也算返场。若结尾仍当面互动，须另写 replace /NPC/原编号/在场 为 true，只改外观、状态或记忆不会返场。传闻、回忆或远程联系不算返场。');
    if (isObject(data.在场NPC) && Object.keys(data.在场NPC).length)
      rules.push('NPC 自己用尽物品，用 replace /NPC/原编号/物品/物品编号/数量 写 0，部分消耗只扣实际用量。不得复制 _编号，转交不重复扣。新增人物记忆用 insert /NPC/原编号/记忆/-，value 写 {"时间":"本轮时间","地点":"现场","内容":"记忆内容"}，不复制只读记忆表的路径或内部键。');
    if (options.opening) {
      rules[0] = rules[0].replace(/无变更写.*$/, '首轮禁止提交空数组。');
      rules.push(openingProfileRule(data), initialNpcRule);
    } else {
      const review = profileReview(data, lightIds);
      if (review) rules.push(review);
    }
  }
  // 日常示例用占位符，避免提供可直接误写某位真实角色的编号。
  const examples = !full ? genericExamples : brief
    ? [{ op: 'replace', path: '/NPC/原编号/在场', value: away }] : [npcExample];
  return [
    '变量输出格式:', '  rule:',
    ...rules.map(line => '    - ' + JSON.stringify(line)),
    '  format: |-',
    ...(json ? ['    {"更新":['] : [
      '    <UpdateVariable>', '    <Analysis>',
      !full ? '    Record only confirmed changes.' : brief
        ? (away ? '    An existing character is back in the scene.' : '    An existing character left the scene.')
        : '    Lin Chuan appeared at the gate to check documents.',
      '    </Analysis>', '    <JSONPatch>', '    [',
    ]),
    examples.map(op => '      ' + JSON.stringify(op)).join(',\n'),
    ...(json ? ['    ]}'] : ['    ]', '    </JSONPatch>', '    </UpdateVariable>']),
  ].join('\n');
}

// 与教程的 {{format_message_variable::stat_data}} 和子路径共用同一份 YAML 序列化。
// 行动前快照仍保存完整战斗数据。正文、独立更新和变量宏只看同一份可读数值，
// 避免把战斗脚本、推算依据与多份重复公式塞进提示词，或误导模型回写内部对象。
function visibleValue(this: unknown, key: string, value: unknown): unknown {
  if (key !== '_数值' || !isObject(this) || !isObject(value)) return value;
  return readableNumbers(this, value);
}

export function formatMvuVariable(data: Data, path: string): string {
  const [root, ...keys] = path.trim().split('.');
  if (root !== 'stat_data') return '';
  // 对模型仅暴露一份 NPC 字典。旧模板显式读取 stat_data.在场NPC 等路径仍能得到原值。
  if (keys[0] === '在场NPC') keys[0] = 'NPC';
  if (keys[0] === '主角经历') keys[0] = '经历';
  if (keys[0] === '背包') keys[0] = '物品';
  if ((keys[0] === 'NPC' || keys[0] === '宠物') && keys[2] === '背包') keys[2] = '物品';
  let current: unknown = publicMvuData(explicitField(keys) ? beforeFields(data) : data);
  for (const key of keys) {
    if (!isObject(current) || !Object.hasOwn(current, key)) return '';
    current = visibleValue.call(current, key, current[key]);
  }
  return current !== null && typeof current === 'object'
    ? dump(current, { noRefs: true, lineWidth: -1, replacer: visibleValue }).trimEnd() : String(current ?? '');
}

export function formatMvuMacro(data: Data, path: string): string {
  const key = path.trim();
  if (data._精简说明 && /^stat_data(?:\.(?:NPC|在场NPC|宠物|_离场NPC|背包|物品|装备|技能|天赋|副职业|主角经历|经历|称号|任务|势力))?$/.test(key))
    return '（见本轮变量表）';
  return formatMvuVariable(data, key);
}

// 普通的三层 YAML 规则可以按每层一格缩进。含自定义指令、块文本或旧结构时不调整。
export function compactRuleIndent(text: string): string {
  const lines = text.split('\n');
  if (lines[0] !== '变量更新规则:' || lines.slice(1).some(line =>
    !/^(?:  [^\s:]+:|    (?:type: (?:object|array|任务字典。.*)|check:|\{\})|      - (?![|>]).+)$/.test(line))) return text;
  return lines.map(line => line.replace(/^ {2}(?: {2}){0,2}/, spaces => spaces.slice(spaces.length / 2))).join('\n');
}

function privateArchiveRules(data: Data) {
  const rule = privateArchiveRule('mvu', isObject(data.世界) ? String(data.世界.名称 ?? '') : '');
  const roster = beforeFields(data).在场NPC;
  if (!isObject(roster)) return rule;
  const lines = [rule, '已有 NPC 的生物强度与私密档案都是预设栏，即使空串被省略或只显示 {}，也用 replace，不用 insert。私密档案只提交要补写的字段。'];
  for (const [id, row] of Object.entries(roster)) {
    if (!/^C\d+$/.test(id) || !isObject(row) || row.在场 !== true || !isObject(row.私密档案) || locks(row).has('私密档案')) continue;
    const gaps = archiveGapPrompt(missingArchiveFields(row.私密档案));
    if (gaps) lines.push('/NPC/' + id + '/私密档案 ' + gaps);
  }
  return lines.join(' ');
}

export function buildMvuPrompt(data: Data, rules: string, options: PromptOptions = {}) {
  const current = options.current ?? formatMvuVariable(data, 'stat_data');
  // 旧回合重算也只显示一组变量。移除过去独立的空数组声明，保留其下的写入条件。
  // 详版与精简版都保留这句锚点。只对现行人物规则注入，不改写其他阶段的自定义预设。
  const marker = '私密档案仅按专用规则更新。';
  const expanded = rules.replace(marker, () => privateArchiveRules(data));
  const checks = expanded.replace(/^  新增[^:\n]+:\r?\n    type: array\r?\n    check:\r?\n/gm, '')
    .replace(/^  背包:$/gm, '  物品:').replace(/^  主角经历:$/gm, '  经历:')
    .replace(/^  自定义变量:\r?\n(?:^    .*\r?\n?)*|^.*$/gm, line => line.startsWith('  自定义变量:') ? line : publicMvuText(line))
    .trim().replace(/^---[ \t]*\r?\n/, '');
  return `---
<status_current_variable>
${current}
</status_current_variable>
---
${options.quiet ? compactRuleIndent(checks) : checks}
---
${outputFormat(data, options)}`;
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(`MVU 变量更新失败：${publicMvuText(reason)}`);
}

function isObject(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 诊断只展示受限长度的字段和路径，不转述模型给的 value、操作名或 Zod 原始消息。
function fieldLabel(key: string) {
  return /^(?:[\p{Script=Han}\w~.#·-]{1,28})$/u.test(key) &&
    !/^(?:sk[-_]|bearer|token|api[-_]?key)/i.test(key) ? key : '…';
}
export function patchLabel(index: number, item: unknown) {
  const path = (v: unknown) => {
    if (typeof v !== 'string' || !v.startsWith('/')) return '（路径缺失或无效）';
    if (v.length > 180) return '（路径过长）';
    return '/' + publicMvuPath(v).slice(1).split('/').map(fieldLabel).join('/');
  };
  const location = !isObject(item) ? '' : item.op === 'move'
    ? ' from ' + path(item.from) + ' → to ' + path(item.to) : ' ' + path(item.path);
  return 'JSONPatch 第' + (index + 1) + '条' + location;
}

function checkKey(key: string) {
  check(!key.startsWith('_') && key !== 'prototype' && key !== 'constructor', '路径或值包含只读或保留字段 ' + fieldLabel(key));
}

// 整体替换、删除和移动也不能间接改掉只读字段。检查写入值中的嵌套键及溢出数值。
function checkValue(value: unknown) {
  if (typeof value === 'number') check(Number.isFinite(value), '数值超出范围');
  if (Array.isArray(value)) value.forEach(checkValue);
  else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      checkKey(key);
      checkValue(item);
    }
  }
}

export function pointer(path: unknown): string[] {
  check(typeof path === 'string' && path.startsWith('/') && !/~(?![01])/.test(path), 'JSON Pointer 路径无效');
  return path.slice(1).split('/').map(token => {
    const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
    checkKey(key);
    return key;
  });
}

function arrayIndex(list: unknown[], key: string, insert: boolean): number {
  if (insert && key === '-') return list.length;
  check(/^(0|[1-9]\d*)$/.test(key), '数组索引格式错误，收到 ' + fieldLabel(key));
  const index = Number(key);
  check(index < list.length || (insert && index === list.length), '数组索引越界，索引 ' + fieldLabel(key) + '，数组长度 ' + list.length);
  return index;
}

type Action = 'replace' | 'delta' | 'insert' | 'remove' | 'move';

function apply(data: Data, keys: string[], action: Action, value?: unknown): unknown {
  let node: unknown = data;
  for (const key of keys.slice(0, -1)) {
    if (Array.isArray(node)) node = node[arrayIndex(node, key, false)];
    else {
      check(isObject(node) && Object.hasOwn(node, key), '父路径不存在，无法读取字段 ' + fieldLabel(key));
      node = node[key];
    }
  }
  const key = keys[keys.length - 1];
  const insert = action === 'insert' || action === 'move';
  const next = (old: unknown) => {
    checkValue(old);
    if (action === 'replace') return archiveReplacement(keys, old, value);
    if (action !== 'delta') return value;
    check(typeof old === 'number' && typeof value === 'number' && Number.isFinite(old + value), 'delta 需要已有数字和有限数值增量');
    return old + value;
  };

  if (Array.isArray(node)) {
    const index = arrayIndex(node, key, insert);
    if (insert) node.splice(index, 0, value);
    else {
      const updated = next(node[index]);
      if (action === 'remove') return node.splice(index, 1)[0];
      node[index] = updated;
    }
  } else {
    check(isObject(node), '父路径不是对象或数组');
    const exists = Object.hasOwn(node, key);
    if (action === 'insert') check(!exists, 'insert 不能覆盖已有键 ' + fieldLabel(key) + '，更新已有字段请用 replace');
    if (!insert) check(exists, '目标路径不存在，请核对字段 ' + fieldLabel(key));
    const old = exists ? node[key] : undefined;
    const updated = next(old);
    if (action === 'remove') {
      delete node[key];
      return old;
    }
    node[key] = updated;
  }
}

// 只对快照中的完整分组翻译路径。补录、补档由各自的白名单处理。
function resolveOperations(patch: unknown, data: Data, notes?: string[], positions?: number[]) {
  if (!Array.isArray(patch)) return patch;
  const resolve = Array.isArray(data.新增NPC) && Array.isArray(data.返场NPC) ? npcPathResolver(data) : undefined;
  const entity = entityPathResolver(data, pointer);
  return patch.map((op, position) => {
    const index = positions?.[position] ?? position;
    if (!isObject(op)) return op;
    // 旧卡常回填阶位。仅让这条原样进入 repairPatch 判断是否可忽略，剩余操作仍须经过只读校验。
    if (fullSnapshot(data) && op.op === 'replace' && op.path === '/杂项/_世界阶位') return op;
    try {
      const truth = isRelaxedMvu() && truthAppendAlias(op, data);
      if (truth) {
        notes?.push('第' + (index + 1) + '条：真相追加路径补全为 /杂项/真相/-');
        op = truth;
      }
      // 一些模型把快照的短期记忆列表当成追加入口。只转换原编号下的一条新增记录，
      // 不开放 _记忆 本身，不允许索引、覆盖、删除或向其他记忆层写入。
      if (resolve && fullSnapshot(data) && op.op === 'insert' && isObject(op.value) &&
          typeof op.path === 'string' && /^\/(?:stat_data\/)?(?:NPC\/C\d{1,12}|宠物\/[CG]\d{1,12})\/_记忆\/shortTerm\/-$/.test(op.path))
        op = { ...op, path: op.path.replace('/_记忆/', '/记忆/') };
      if (resolve && fullSnapshot(data)) omitNewNpcEchoes(op, data, msg => notes?.push('第' + (index + 1) + '条：' + msg));
      if (typeof op.path === 'string' && /^\/(?:stat_data\/)?(?:NPC|人物档案库)\//.test(op.path)) {
        pointer(op.path);
        // 具名条目解析前仍递归校验保留字段。追加物品只略过精确的默认列。
        if (resolve && fullSnapshot(data) && op.op === 'insert' && isObject(op.value) &&
            /^\/(?:stat_data\/)?NPC\/C\d{1,12}\/(?:新增)?物品\/-$/.test(op.path)) {
          let value = withoutItemDefaults(op.value, true, msg => notes?.push('第' + (index + 1) + '条：' + msg));
          // 已有人物追加物品时，空槽位不能据“已装备”猜测部位或顶替旧装备。
          if (isRelaxedMvu() && value.已装备 === true && value.槽位 === '' &&
              !('部位' in value || '装备槽' in value) && ['防具', '武器', '饰品'].includes(String(value.类型))) {
            value = { ...value };
            delete value.已装备;
            notes?.push('第' + (index + 1) + '条：新增 NPC 物品未给出槽位，仅入包，不替换装备');
          }
          if (value !== op.value) op = { ...op, value };
        }
        if (Object.hasOwn(op, 'value')) checkValue(op.value);
      }
      const entry = entity?.(op) ?? op;
      const row = resolve?.(entry, message => notes?.push('第' + (index + 1) + '条：' + message)) ?? entry;
      const resolved = internalMvuOperation(row, data, pointer);
      if (typeof row.path === 'string' && typeof resolved.path === 'string' && resolved.path !== row.path &&
          /^\/世界\/当地货币名?$/.test(resolved.path))
        notes?.push('第' + (index + 1) + '条：' + row.path + '与' + resolved.path + '使用同一钱包');
      return resolved;
    }
    catch (e) {
      check(false, patchLabel(index, op) + '，' + (e instanceof Error ? e.message.replace(/^MVU (?:变量|人物)更新失败：/, '') : '变量路径不正确'));
    }
  });
}

// MVU Zod 扩展了 JSON Patch 的操作集。先校验结构，再针对本次游戏快照验证路径与具体数值。
const patchSchema = z.array(z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal(['insert', 'replace']), path: z.string(), value: z.unknown() }),
  z.strictObject({ op: z.literal('delta'), path: z.string(), value: z.number() }),
  z.strictObject({ op: z.literal('remove'), path: z.string() }),
  z.strictObject({ op: z.literal('move'), from: z.string(), to: z.string() }),
]));

function structureProblem(patch: unknown, issue: { code: string; path: PropertyKey[]; keys?: string[] }, indices?: number[]) {
  const [position, field] = issue.path;
  if (!Array.isArray(patch) || typeof position !== 'number') return 'JSONPatch 必须是合法的操作数组，最外层使用方括号';
  const item = patch[position];
  const prefix = patchLabel(indices?.[position] ?? position, item) + '，';
  if (!isObject(item)) return prefix + '每条操作必须是 JSON 对象';
  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys?.slice(0, 3).map(fieldLabel).join('、') || '未知字段';
    const hint = item.path === '/新增NPC/-' ? '。人物字段和子表都放在 value 内' : '';
    return prefix + '含多余字段 ' + keys + hint;
  }
  if (field === 'op') return prefix + '字段 op 仅允许 insert、replace、delta、remove、move';
  if (typeof field !== 'string') return prefix + '请检查操作名、字段和类型';
  if (!Object.hasOwn(item, field)) return prefix + '缺少 ' + fieldLabel(field) + ' 字段';
  if (field === 'value' && item.op === 'delta') return prefix + '字段 value 必须是有限数字，delta 不接受带引号的数值或单位';
  return prefix + '字段 ' + fieldLabel(field) + ' 必须是 JSON Pointer 路径字符串';
}

function operation(data: Data, item: z.infer<typeof patchSchema>[number]) {
  const { op } = item;
  if (op === 'move') {
    const from = pointer(item.from);
    const to = pointer(item.to);
    check(!hiddenArchivePath(from) && !hiddenArchivePath(to), '不得移动私密档案');
    check(to.length <= from.length || !from.every((key, i) => key === to[i]), '不能移到自身的子路径');
    const moved = apply(data, from, 'remove');
    apply(data, to, 'move', moved);
  } else if (op === 'remove') {
    check(!hiddenArchivePath(pointer(item.path)), '不得删除私密档案');
    apply(data, pointer(item.path), op);
  } else {
    check(Object.hasOwn(item, 'value'), '缺少 value 字段');
    checkValue(item.value);
    apply(data, pointer(item.path), op, item.value);
  }
}

export type VerifiedPatch = { operations: z.infer<typeof patchSchema>; indices?: number[] };
export type PatchContext = {
  debitEcho?: (id: string, name: unknown, qty: number, delta: number) => boolean;
  separateStory?: string;
  entryStory?: string;
  native?: boolean;
  /** 原生宽松只改变剧情判断，不放开锁定和事务校验。 */
  relaxed?: boolean;
  strict?: boolean;
  /** 自动放行：校验无法自动修正时跳过出错部分，不把整批更新挂起。 */
  lenient?: boolean;
  separate?: boolean;
  preview?: (patch: VerifiedPatch) => void;
};

/** 补录和局部数据仍遵守严格协议。正式回合允许恢复确定的标签差异，独立模块仍须整组通过。 */
export function parseMvuReply(text: string, data: Data,
  validate?: (operations: readonly z.infer<typeof patchSchema>[number][]) => void, notes?: string[], context?: PatchContext): Data {
  const mode = validate || !fullSnapshot(data) ? 'strict' : context?.separate ? 'separate' : 'joint';
  const envelope = readMvuEnvelope(text, mode);
  const result = applyMvuPatch(envelope.patch, data, validate, notes, context);
  if (envelope.note && notes) notes.unshift(envelope.note);
  return result;
}

// 模型有时同时回填只读总值和基础增量。仅在同一已学配方、唯一增量、计算完全相符时
// 忽略总值。增量仍须通过视图权限、面板收据和副职业校验，不从总值反推收益。
function recipeEchoes(ops: unknown[], data: Data) {
  const entries = new Map<string, { total?: number; index?: number; expected?: number; ambiguous?: boolean }>();
  for (const [i, op] of ops.entries()) {
    if (!isObject(op) || typeof op.path !== 'string') continue;
    const path = op.path.replace(/^\/stat_data\//, '/');
    const match = /^\/副职业\/([^/~]+)\/配方\/([^/~]+)\/(_熟练度|基础增量)$/.exec(path);
    if (!match) continue;
    const [, job, name, field] = match;
    const prof = isObject(data.副职业) && Object.hasOwn(data.副职业, job) && data.副职业[job];
    if (!isObject(prof) || !isObject(prof.配方) || !Object.hasOwn(prof.配方, name)) continue;
    const recipe = prof.配方[name];
    if (!isObject(recipe) || recipe.基础增量 !== 0 || typeof recipe._熟练度 !== 'number' ||
        typeof prof._成长倍率 !== 'number' || !(prof._成长倍率 > 0)) continue;
    const key = path.slice(0, path.lastIndexOf('/'));
    if (!entries.has(key)) entries.set(key, {});
    const row = entries.get(key)!;
    if (op.op !== 'replace' || Object.keys(op).length !== 3 || typeof op.value !== 'number' || !Number.isSafeInteger(op.value)) {
      row.ambiguous = true;
    } else if (field === '基础增量' && row.expected === undefined && op.value >= 3 && op.value <= 20) {
      row.expected = Math.min(100, recipe._熟练度 + Math.round(op.value * prof._成长倍率));
    } else if (field === '_熟练度' && row.index === undefined) {
      row.total = op.value;
      row.index = i;
    } else row.ambiguous = true;
  }
  const omit = new Set<number>();
  for (const row of entries.values()) {
    if (!row.ambiguous && row.index !== undefined && row.total === row.expected) omit.add(row.index);
  }
  return omit;
}

// 计时及最近在场回合由客户端维护。仅在同一条目有唯一的可写操作时忽略回填，
// 不允许单独改时钟、按名称匹配或跨角色借用依据。模型给出的数字从不写入。
function omitDerivedEchoes(ops: unknown[], data: Data, notes: string[], positions?: number[]) {
  const recipeTotals = recipeEchoes(ops, data);
  const changed = new Map<string, boolean>();
  const echoes = new Map<number, string>();
  for (const [i, op] of ops.entries()) {
    if (!isObject(op) || typeof op.path !== 'string') continue;
    const path = op.path.replace(/^\/stat_data\//, '/');
    const exact = op.op === 'replace' && Object.hasOwn(op, 'value') && Object.keys(op).length === 3;
    const seen = /^\/NPC\/(C\d{1,12})\/(在场|_最近在场回合)$/.exec(path);
    if (seen) {
      const [, id, field] = seen;
      const row = isObject(data.在场NPC) && Object.hasOwn(data.在场NPC, id) && data.在场NPC[id];
      if (!isObject(row) || typeof row.在场 !== 'boolean' || !Object.hasOwn(row, '_最近在场回合')) continue;
      if (field === '在场') changed.set(id, !changed.has(id) && exact && typeof op.value === 'boolean');
      else if (exact && typeof op.value === 'number' && Number.isSafeInteger(op.value) && op.value >= 0) echoes.set(i, id);
      continue;
    }
    const match = /^\/(?:(NPC|宠物)\/(C\d{1,12}|G\d{1,12})\/)?限时状态\/(ST_(?:B1|[CG]\d{1,12})_\d{1,12})\/(时长|_起始分钟|_到期分钟|_开始回合|_持续回合)$/.exec(path);
    if (!match) continue;
    const [, root, id, key, field] = match;
    const cast = root === 'NPC' ? data.在场NPC : data.宠物;
    const owner = !root ? data : isObject(cast) && Object.hasOwn(cast, id) && cast[id];
    const table = isObject(owner) && owner.限时状态;
    const row = isObject(table) && Object.hasOwn(table, key) && table[key];
    if (!isObject(row) || row._编号 !== key || !Object.hasOwn(row, field)) continue;
    const target = path.slice(0, path.lastIndexOf('/'));
    if (field === '时长') {
      changed.set(target, !changed.has(target) && exact && typeof op.value === 'string' &&
        !!op.value.trim() && op.value.trim() !== row.时长);
    } else if (exact && (Number.isSafeInteger(op.value) || op.value === null)) echoes.set(i, target);
  }
  if (!echoes.size && !recipeTotals.size) return;
  const retained: number[] = [];
  const patch = ops.filter((op, i) => {
    const index = positions?.[i] ?? i;
    const target = echoes.get(i);
    if (recipeTotals.has(i) && isObject(op)) {
      notes.push('第' + (index + 1) + '条：忽略只读熟练度 ' + op.path + '，仅按同一配方的基础增量结算');
      return false;
    }
    if (target && changed.get(target) && isObject(op)) {
      notes.push('第' + (index + 1) + '条：忽略只读计时字段 ' + op.path +
        (target.startsWith('C') ? '，最近在场回合由本地按实际见面记录' : '，客户端按本轮时钟和新时长重新计时'));
      return false;
    }
    retained.push(index);
    return true;
  });
  return { patch, positions: retained };
}

// 已经通过唯一更新块校验。拆分校验时，始终用原始 JSONPatch 序号定位问题。
export function applyMvuPatch(raw: unknown, data: Data,
  validate?: (operations: readonly VerifiedPatch['operations'][number][]) => void, notes?: string[],
  context?: PatchContext, positions?: number[]): Data {
  // 新插入对象可能被后续操作继续修改，每次预检独占一份值，禁止污染原始补丁或下一次预检。
  let patch: unknown = structuredClone(raw);
  const resolvedNotes: string[] = [];
  const fixes = validate ? undefined : withRelaxedMvu(context?.relaxed ?? isRelaxedMvu(), () => {
    if (fullSnapshot(data) && Array.isArray(patch)) {
      if (isRelaxedMvu()) patch.forEach((op, i) => {
        if (isObject(op) && op.op_note === 'omit' && Object.hasOwn(op, 'op_note')) {
          delete op.op_note;
          resolvedNotes.push('第' + ((positions?.[i] ?? i) + 1) + '条：忽略格式备注 op_note，仍逐项校验原操作');
        }
      });
      const joined = joinNpcContinuations(patch, data, resolvedNotes, positions);
      const derived = isRelaxedMvu() && omitDerivedEchoes(joined?.patch ?? patch, data, resolvedNotes, joined?.positions ?? positions);
      const filtered = derived || joined;
      if (filtered) ({ patch, positions } = filtered);
    }
    patch = resolveOperations(patch, data, resolvedNotes, positions);
    if (fullSnapshot(data)) return repairPatch(patch, data, context?.separateStory, context?.entryStory);
  });
  if (fixes) patch = fixes.patch;
  const original = positions;
  const indices = original && fixes?.indices ? fixes.indices.map(i => original[i]) : original ?? fixes?.indices;
  const validated = patchSchema.safeParse(patch);
  if (!validated.success) check(false, structureProblem(patch, validated.error.issues[0], indices));
  validate?.(validated.data);
  // remove 只表达原编号整件用尽。保留候选行直到库存事务核准用量、交易、字段锁和回收记录。
  // 先校验严格的两键结构，再转换内部操作。原始回复、分组下标及通用 JSON Patch 均不变。
  if (!validate && fullSnapshot(data)) {
    const removed = new Set<string>();
    const stacks = new Set<string>();
    const chests = new Set<string>();
    for (const [i, op] of validated.data.entries()) {
      if (op.op === 'insert' && op.path === '/交易事件/-' && isObject(op.value)) {
        for (const side of ['交出', '收到']) {
          const lines = op.value[side];
          if (Array.isArray(lines)) for (const line of lines) if (isObject(line) && typeof line.编号 === 'string')
            line.编号 = tradeStockId(data, line.编号);
        }
      }
      if (op.op === 'move' || op.op === 'insert') continue;
      const stack = stackTarget(data, op.path);
      if (stack && (op.op === 'remove') === (stack.path === stack.base)) {
        const index = indices?.[i] ?? i, label = patchLabel(index, op);
        check(stack.valid, label + '，物品原编号重复、不符或库存无效');
        check(!stacks.has(stack.id), label + '，同一堆物品只能提交一次数量变更，请勿重复扣减');
        stacks.add(stack.id);
        if (stack.alias) {
          const qty = Number(stack.row.数量);
          const left = op.op === 'remove' ? 0 : op.op === 'delta' ? qty + op.value : op.value;
          const echo = typeof left === 'number' && (op.op === 'delta' && left < 0 || op.op === 'replace' && left === qty) &&
            context?.debitEcho?.(stack.id, stack.row.名称, qty, left - qty);
          check(stack.available && typeof left === 'number' && Number.isSafeInteger(left) && (left >= 0 && left < qty || echo),
            label + '，错表扣减需要可用的物品原编号和有效的扣减数量');
          op.path = stack.path;
          resolvedNotes.push('第' + (index + 1) + '条：按物品表原编号 ' + stack.id +
            (echo ? ' 核对面板回执' : ' 扣减 ' + (qty - left) + '，余 ' + left));
        }
      }
      const box = chestTarget(data, op.path);
      if (box && (op.op === 'remove') === (box.path === box.base)) {
        const index = indices?.[i] ?? i, label = patchLabel(index, op);
        check(!box.duplicate, label + '，物品和装备编号重复，无法确认宝箱');
        check(box.valid, label + '，请核对宝箱原编号和库存');
        check(!chests.has(box.id), label + '，同一宝箱编号不能重复扣减，请合计本轮用量');
        chests.add(box.id);
        const qty = Number(box.row.数量);
        const left = op.op === 'remove' ? 0 : op.op === 'delta' ? qty + op.value : op.value;
        const echo = typeof left === 'number' && (op.op === 'delta' && left < 0 || op.op === 'replace' && left === qty) &&
          context?.debitEcho?.(box.id, box.row.名称, qty, left - qty);
        check(typeof left === 'number' && Number.isSafeInteger(left) && (left >= 0 || echo),
          label + '，宝箱余量须为非负整数，扣减不能超过库存');
        if (box.alias || left < qty) {
          check(box.available, label + '，已装备、锁定或收纳的宝箱不可扣减');
          check(left < qty || echo, label + '，跨表仅允许按原编号扣减宝箱');
          op.path = box.path;
          if (box.alias) resolvedNotes.push('第' + (index + 1) + '条：' +
            (box.table === '装备' ? '宝箱在装备表中，按原编号 ' : '宝箱在物品表中，按原编号 ') +
            box.id + (echo ? ' 核对开箱回执' : ' 扣减 ' + (qty - left) + '，余 ' + left));
        }
      }
      if (op.op !== 'remove') continue;
      const cast = /^\/(在场NPC|宠物)\/([CG]\d{1,12})\/背包\/(I_\2_\d+)$/.exec(op.path);
      const gear = /^\/装备\/(I_B1_\d+)$/.exec(op.path);
      if (gear) {
        // 特殊物品（如宝箱）也会列入装备表。只核销原编号，绝不删除整行的只读资料。
        const item = isObject(data.装备) && data.装备[gear[1]];
        const label = patchLabel(indices?.[i] ?? i, op);
        check(isObject(item) && item._编号 === gear[1] && typeof item.数量 === 'number' &&
          Number.isSafeInteger(item.数量) && item.数量 > 0, label + '，请核对装备原编号和库存');
        check(!item.已装备 && !item.已锁定 && !item._已收纳 && !item.锁定字段,
          label + '，已装备、锁定或收纳的物品不能整件移除');
        if (!box?.alias) resolvedNotes.push('第' + ((indices?.[i] ?? i) + 1) + '条：装备表物品用尽，按原编号将数量归零');
      } else if (cast) {
        const [, group, id, itemId] = cast;
        const roster = data[group];
        const actor = isObject(roster) ? roster[id] : undefined;
        const bag = isObject(actor) && actor.在场 === true ? actor.背包 : undefined;
        const item = isObject(bag) ? bag[itemId] : undefined;
        const label = patchLabel(indices?.[i] ?? i, op);
        check(isObject(item) && item._编号 === itemId && typeof item.数量 === 'number' &&
          Number.isSafeInteger(item.数量) && item.数量 > 0, label + '，请核对在场人物和本人持有的物品编号');
        check(!item.已装备 && !item.已锁定, label + '，已装备或锁定的物品不能整件移除');
        resolvedNotes.push('第' + ((indices?.[i] ?? i) + 1) + '条：人物物品用尽，按原持有者和原编号将数量归零');
      } else if (!isObject(data.背包) || !/^\/背包\/[^/]+$/.test(op.path)) continue;
      check(!removed.has(op.path), patchLabel(indices?.[i] ?? i, op) + '，同一物品不能重复移除');
      removed.add(op.path);
    }
    if (removed.size) validated.data.forEach((op, i) => {
      if (op.op === 'remove' && removed.has(op.path)) {
        validated.data[i] = { op: 'replace', path: op.path + '/数量', value: 0 };
        return;
      }
      const paths = op.op === 'move' ? [op.from, op.to] : [op.path];
      check(!paths.some(path => {
        const parent = /^\/(?:(?:在场NPC|宠物)\/[^/]+\/背包|装备)\/[^/]+/.exec(path)?.[0];
        return parent && removed.has(parent);
      }), patchLabel(indices?.[i] ?? i, op) + '，整件移除不能同时改写该物品');
      check(!paths.some(path => removed.has(path.replace(/\/数量$/, ''))),
        patchLabel(indices?.[i] ?? i, op) + '，整件移除不能重复修改数量');
    });
  }
  const preview = context?.preview && structuredClone(validated.data);
  const result = structuredClone(data);
  validated.data.forEach((item, index) => {
    try {
      if (fullSnapshot(data)) {
        const paths = item.op === 'move' ? [item.from, item.to] : [item.path];
        check(!paths.some(retiredPath), '精简版已移除此变量，未写入存档');
      }
      if (!validate && (context?.relaxed ?? isRelaxedMvu()) && item.op === 'replace') {
        const fill = recoverStaleArchive(result, item.path, item.value);
        if (fill) {
          item = { ...item, value: fill };
          if (preview) preview[index] = { ...item, value: structuredClone(fill) };
          resolvedNotes.push('第' + ((indices?.[index] ?? index) + 1) +
            '条：整份档案与已记录的历史冲突，保留原值，仅补空栏 ' + Object.keys(fill).length + ' 项');
        }
      }
      if (!validate && item.op === 'insert') {
        const resolved = npcProfileInsert(data, result, item.path, item.value);
        check(resolved !== 'blocked', '已有 NPC 档案的 insert 与原值或锁定状态冲突');
        if (resolved === 'replace') {
          // 修正动词之后仍走原有的字段、锁、强度范围和档案合并校验。保留模型原文与原下标。
          item = { ...item, op: 'replace' };
          if (preview) preview[index] = { ...item, value: structuredClone(item.value) };
          resolvedNotes.push('第' + ((indices?.[index] ?? index) + 1) + '条：NPC 已有' +
            (item.path.endsWith('/生物强度') ? '生物强度' : '私密档案') + '栏，按 replace 补空或保留相同值');
        }
      }
      operation(result, item);
    }
    catch (error) {
      const reason = error instanceof Error && error.message.startsWith('MVU 变量更新失败：')
        ? error.message.slice('MVU 变量更新失败：'.length) : '操作失败，请检查路径或字段嵌套';
      check(false, patchLabel(indices?.[index] ?? index, item) + '，' + reason);
    }
  });
  if (preview) context?.preview?.({ operations: preview, indices });
  if (resolvedNotes.length) notes?.push(...resolvedNotes);
  if (fixes && notes) for (const note of fixes.notes) notes.push(original
    ? note.replace(/^第(\d+)条/, (_, n) => '第' + (original[Number(n) - 1] + 1) + '条') : note);
  return result;
}

// 包括格式不合法、重复和截断的更新块，便于玩家核对实际模型输出。不要重新序列化 JSON。
export function mvuCode(text: string): string {
  return mvuTail(text);
}

/** 正文、流式预览与重放共用。隐藏尚未闭合的块以及刚收到一部分的起始标签。 */
export function stripMvuUpdates(text: string): string {
  const tail = mvuTail(text);
  if (tail.startsWith('\x60\x60\x60') || tail.startsWith('\\<')) return text.slice(0, -tail.length).trimEnd();
  const cleaned = text.replace(/<UpdateVariable(?=[\s>]|$)[\s\S]*?(?:<\/UpdateVariable\s*>|$)/gi, '')
    .replace(/(?:<Analysis\s*>[\s\S]*?<\/Analysis\s*>\s*)?<JSONPatch(?=[\s>]|$)[\s\S]*$/i, '');
  const partial = cleaned.match(/<[a-z]+$/i)?.[0];
  if (partial && ['<updatevariable>', '<analysis>', '<jsonpatch>'].some(tag => tag.startsWith(partial.toLowerCase()))) {
    return cleaned.slice(0, -partial.length).trimEnd();
  }
  return cleaned === text ? text : cleaned.trimEnd();
}
