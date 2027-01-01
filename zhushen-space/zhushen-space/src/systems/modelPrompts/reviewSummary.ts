import type { ReviewTask } from './checked';

// 记录只引用这些静态项目和正式回复的统计，不复制输入、内部推理、动态档案或模型配置。
export const reviewTopics = {
  settlement: '任务各环状态、回归奖励与已入账项目',
  choices: '当前可行动作、角色所知与支线边界',
  storyIndex: '事件线索、同名人物与记忆编号',
  storySmall: '行动顺序、物品去向与未兑现承诺',
  storyLarge: '跨回合转折、人物立场与最终归属',
  memoryCompress: '共同经历、各自知情范围与未了约定',
  playerEvolution: '回合得失、加成来源与重复扣款',
  itemEvolution: '物品编号、持有人与数量变化',
  itemRepair: '漏记物品、已入账操作与剩余持有量',
  advisor: '可用时间、手头资源与选择代价',
  stateDoctor: '异常时点、回执与当前快照',
  roster: '实际在场、提及和已离场人物',
  factionEntry: '所在地、组织层级与出入场条件',
  faction: '消息来源、组织资源与决策权限',
  team: '正式成员、临时分队与团仓归属',
  territory: '土地使用权、工程进度、投入与产出',
  professionProgress: '实际操作、配方和熟练度增量',
  cosmosEvolution: '纪元跨度、族群资源与跨族影响',
  worldEvolution: '实际耗时、世界时钟与任务归属',
  worldWithSummary: '本轮变化、历史摘要与任务末态',
  alias: '称谓、共同经历与同名冲突',
  enumPick: '否定条件、候选值与精确拼写',
  localize: '变量占位符、专名与段落顺序',
  structured: '字段来源、数据类型和列表顺序',
  npcEvolution: '事件参与者、知情范围与档案变化',
  npcEvolutionGroup: '在场名单、各人行动与物品归属',
  npcInitialGear: '人物生计、活动场景和装备来源',
  petEvolution: '各宠物的指令、物品与状态变化',
  petCultivation: '培养前状态、原有能力和提升幅度',
  npcChat: '当前对话意图、已知信息与关系',
  npcObserve: '近况、可见细节与当前时点',
  npcDiary: '作者身份、世界日期与物品收送',
  npcEavesdrop: '双方所知、说话人和可听范围',
  npcLifeStory: '年龄、经历顺序与师承关系',
  npcRefine: '人物指代、事件重复与前后结果',
  npcRestore: '档案身份、事件对应与冲突信息',
  channelSpectators: '公开战报与观众猜测',
  channelFeed: '发帖顺序、回复对象与当时可见内容',
  channelReply: '原话、发言人和引用关系',
  channelFollowup: '已答内容与新增追问',
  partyInvite: '空缺职责、受邀者能力与当前条件',
  contractorProfile: '展示过的能力与身份依据',
  dmReply: '本轮问题、既有答复与承诺',
  dmInitiate: '联络动机、当前时点与关系进展',
  groupChat: '说话人、公开信息与私人近况',
  dmBuy: '购买规格、数量和总价',
  dmSell: '收货需求、实际出货量与报价',
  dmRequest: '索要数量、物品所有人与意愿',
  dmTransfer: '转账方向、附言和收取意愿',
  dmBarter: '双方交付物、数量与估值',
  dmHaggle: '原价、砍价幅度与最终报价',
  joyGreet: '当班人物身份与招呼场景',
  joyChat: '既有互动、当前意图与约定',
  training: '角色意愿、关系和当前状态',
  worldNews: '报道来源、时间与可证事实',
  paradiseSearch: '查询对象、地点与时间范围',
  worldPaper: '上期头条、本期时间和新增进展',
  mpGuest: '来宾视角、代词和知情范围',
  mpEnding: '队伍持有物、分配与重复结算',
  mpRender: '角色视角、实际行动和能力归属',
  mpBranches: '各分支起点、耗时和会合条件',
  mpAlign: '同一事件的时空位置与参与者',
  comicStoryboard: '相邻画格顺序、人物朝向与动作衔接',
  comicAdaptation: '关键选择、直接后果与段落顺序',
  portraitTags: '当前形态、可见特征与标签',
  equipmentTags: '外形、材质、结构与磨损',
  storyImageTags: '动作原句、场景位置与标签',
  storyImageNatural: '画面时点、人物位置与动作关系',
  achievement: '已有事迹、达成条件与稀有度',
  cosmosRoster: '稀缺资源、各族动机与关系目标',
  gemCustom: '镶嵌部位、属性对象与数值单位',
  skillTreePlan: '节点前置、分支方向与联动',
  skillTreeFill: '技能目标、距离和触发条件',
  skillTreeRewrite: '原节点用途与指定改动',
  starAwaken: '组成节点与联动触发场景',
  starCore: '原物品品级、微星与终阶加成',
  skillTreeUpgrade: '原节点作用对象与升级增量',
  recipeQualia: '相同投料下的产量和效果',
  recipeTreePlan: '专精分工与委托用途',
  recipeTreeFill: '工艺步骤、材料与产出',
  recipeDraft: '自研配方档位、材料限额与成品用途',
  recipeTreeRewrite: '指定改动、原用途与保留项',
  titleFusion: '来源称号、触发场景和效果叠加',
  titleNew: '已完成事迹、身份与授予依据',
  worldSelection: '篇章、切入时间与人物状态',
  gemSet: '成员数量、套装档位与叠加条件',
  teamJoin: '引荐人、团队档案与加入条件',
  arenaLadder: '实际名次、分档与边界',
  arenaOpponent: '对手阶位、名次与能力强度',
  arenaReward: '奖励档位、实物数量和重复发放',
  attrTalent: '候选差异、适用场景与效果强度',
  chestOpen: '宝箱来源、槽位、品级与评分区间',
  combatSummary: '行动先后、受伤对象与战斗结果',
  craftSuit: '套装部位、件数与叠加收益',
  craftProduct: '投料、配方用途、成败和词缀预算',
  craftPet: '精魂来源、宠物种族与能力数量',
  creationItems: '开局身份、物品来源与持有量',
  creationCompanions: '随行缘由、人物关系与初始状态',
  diceJudge: '骰面、极值和最终判定',
  diceFull: '关键动作、失败代价与判定条件',
  diceClassify: '实际行动、假设与检定类型',
  diceSuggest: '失败风险、关键环节与难度',
  dispatchBoard: '委托阶位、奖励档位与任务条件',
  dispatchReport: '出勤成员、行动结果与归队状态',
  equipAscend: '目标品级、基础属性与强化增益',
  equipCraft: '工艺类型、原有词缀与改动范围',
  equipProcess: '加工结果、可用操作与材料',
  equipUpgrade: '强化历史峰值、跨档数、原词缀与宝石',
  equipBanter: '单次成败、整轮结果与当前等级',
  manualQuest: '最终目标、任务环与完成条件',
  shopSupply: '经营范围、进货偏好与商品',
  shopRestock: '角色阶位、商品用途与补货范围',
  shopRecycle: '回收编号、物品品级与估值',
  marketQuotes: '交易方向、买卖双方与逐帖报价',
  monument: '档案时间顺序和代表事迹',
  outfitEquipped: '当前穿戴、可见轮廓与材质',
  outfitExtract: '人物指代、换装顺序与归属',
  raidBoss: '首领身份、图标与出场威胁',
  skillLevel: '持有人、目标等级、普通或黄金升级与旧能力',
  skillFusion: '来源能力、触发联动、产物类型与持有人',
  worldView: '切入时点、遗留事实和世界状态',
  professionQuest: '职业专长、配方与当地需求',
  worldCodex: '作品版本、篇章与同名人物',
  chaosRecord: '原有走向、实际结局与改动来源',
  chaosWorld: '历次改动、地点与人物连续性',
  worldSummary: '入场至离场时序与事件结果',
  mvuUpdate: '更新前快照、操作路径、物品与货币流向',
  mvuRefine: '指定对象、空缺字段与原有归属',
  variableRepair: '失败原因、修复范围与已生效操作',
  variableContinue: '截断位置、转义与重复片段',
  talentRepair: '缺失名称、已有天赋和重复能力',
  storyIntent: '实际动作、假设、引用与否定',
  combatBinding: '主被动类型、触发事件与数值单位',
  guide: '可见征兆、当前位置与可选方向',
  outline: '角色动机、线索来源与关键抉择',
  sequence: '各幕先后、前提与行动后果',
  simulate: '同一起点、分支资源与失败代价',
  revise: '已做选择、失效前提与保留的约定',
  auto: '本轮原句、触发条件与完成状态',
} satisfies Record<ReviewTask, string>;

// 这里只描述实际收到的结果。是否采纳、保存或发放由消费方在同一条记录追加。
export function responseShape(text: string, shortened: boolean) {
  if (shortened) return '回复过长，记录只保留首尾，未统计完整结构。';
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trimEnd();
  if (!body) return '没有可核对的正式文本。';
  if (body.startsWith('[') || body.startsWith('{')) {
    try {
      const value = JSON.parse(body);
      if (Array.isArray(value)) return '收到 JSON 数组，共 ' + value.length + ' 项。';
      const ops = value.ops ?? value.operations ?? value.操作;
      if (Array.isArray(ops)) return '回复中列出 ' + ops.length + ' 项操作，实际变更以结算结果为准。';
      return '收到 JSON 对象，含 ' + Object.keys(value).length + ' 个顶层字段。';
    } catch { /* 带标题、混排或未闭合的输出交由原解析器判断。 */ }
  }
  const blocks = body.match(/<(?:upstore|state|updatevariable|jsonpatch)\b[^<>]*>/gi)?.length ?? 0;
  if (blocks) {
    const commands = body.match(/^[ \t]*[a-zA-Z][\w.]*[ \t]*(?:\(|[+-]?=)/gm)?.length ?? 0;
    return '回复含 ' + blocks + ' 个更新块起始标签' + (commands ? '，识别到 ' + commands + ' 行指令' : '') + '。';
  }
  return '收到正式文本，共 ' + body.split(/\r?\n/).filter(line => line.trim()).length + ' 个非空行。';
}

export function requestReview(key: ReviewTask, text: string, shortened: boolean, failed: boolean) {
  const topic = reviewTopics[key];
  if (!topic) return;
  const lines = ['核对范围包括' + topic + '。'];
  if (!failed) lines.push(responseShape(text, shortened));
  return lines;
}
