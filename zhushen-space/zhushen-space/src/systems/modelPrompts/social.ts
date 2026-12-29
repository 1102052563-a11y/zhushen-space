/** 同一接口可服务多个任务。每项只补足本次选择、叙事范围和落地格式，不拼入实时数据。 */
export const socialPrompts = {
  npcEvolution: {
    title: 'NPC · 档案演化',
    gemini: '按任务范围核对人物。若允许维护场景，区分实到、离场和远程提及，先匹配旧档再为新人建档。按要求交付 <state>、<upstore>，仅在明确点名时补齐额外人物块。',
    deepseek: '同一 ID 只结算一次，人物未获知的事件不改其关系。若允许维护场景，按结尾现场写进出，回忆和联络不算到场。赋值放 <state>，操作放 <upstore>，无变化保留空标签。缺档补写仅限本轮请求的附加块。',
  },
  npcEvolutionGroup: {
    title: 'NPC · 同场分段演化',
    gemini: '依照末尾名单顺序，为每个编号分别对照其快照和亲历信息。按给定模板逐人交付闭合的 <npc> 段，即便没有变化也保留该段。',
    deepseek: '名单与输出一一对应，id 不串人，技能增量只记一次。无变化段形如 <npc id="编号"><state></state><upstore></upstore></npc>，编号替换为输入原值。',
  },
  npcInitialGear: {
    title: 'NPC · 初始物资',
    gemini: '逐位读 NPC 列表，按当前世界的技术水平和本人职业分配物资。穿戴物按部位放入 equip，随身杂物放入 storage。仅返回 kits 对象。',
    deepseek: 'json 的 kits 数组每个 npcId 一项，装备槽位唯一，同件物品不再进储物。平民以便服和职业工具为主，武备强度与身份相符。各物品都需具体外观。',
  },
  petEvolution: {
    title: '宠物 · 回合演化',
    gemini: '只核对当前名单中的宠物和召唤物。区分剧情状态与数值成长，后者须有本轮主人明确投入。返回各项实际变化的 <state> 和 <upstore>。',
    deepseek: '默认冻结成长值，陪伴或出场不触发加点。主人投入只作为依据，不重复扣费或扣物，不更新主人及其他角色。无变化回 <state></state><upstore></upstore>。',
  },
  petCultivation: {
    title: '宠物 · 主动培养',
    gemini: '围绕培养对象、投入清单和主人意图，写一次有具体过程和结果的培养叙述，随后仅用 <state>、<upstore> 表达这只宠物对应的合理提升。',
    deepseek: '只处理目标 ID，材料限定提升方向和幅度，材料不足则收窄收益。叙述与变更逐项一致，消耗由前端确认，指令中不得再次扣材料或货币。',
  },
  npcChat: {
    title: 'NPC · 当面交谈',
    gemini: '接住玩家最后一句的具体意思，沿用该角色当下能看到的情境和口吻。<对白> 写本人说的话，<交互> 写当下可见动作，给玩家留出下一步。',
    deepseek: '对白和动作分块闭合。玩家意图不等于既成事实，角色可拒绝。仅在有接纳权限且明确同意入团时附 <加入冒险团>，普通客套不触发。',
  },
  npcObserve: {
    title: 'NPC · 即时观测',
    gemini: '依据当前时空和人物已知事件，用第一人称写眼前正在做的一件事。把近况落到可见细节和动作里，在同一镜头内自然收尾，只交付片段。',
    deepseek: '近况定动作，性格定措辞，已知范围限定时局。主角不在镜头内。150～300 字第一人称纯文本，不插入档案字段、任务指令或标题。',
  },
  npcDiary: {
    title: 'NPC · 日记',
    gemini: '从今天亲历的事里选取前后呼应的细节，按日期、天气、第一人称日记的顺序写。让角色用自己的语气记下一件在意的小事。',
    deepseek: '日期与天气各占一行。按本人知情范围记事，每类涂改标记至多一次。只有当日确实收到或捡到实物时才写纪念品行，避免虚构收获。',
  },
  npcEavesdrop: {
    title: 'NPC · 旁听交谈',
    gemini: '让两位当事人从各自近况聊起，前一句带出下一句。只用给定的两个姓名，按照「姓名|台词」逐行交付 8～14 行自然交谈。',
    deepseek: '发言人限定两人原名，各自只知道已掌握的事和刚听到的内容。每行一个半角竖线分隔姓名和话语，省去场景说明、主角台词与系统指令。',
  },
  npcLifeStory: {
    title: 'NPC · 成长小传',
    gemini: '将档案里的出身、早期经历与今天的性格串起来，选能解释其选择的具体转折。按指定人物 ID 仅输出一个闭合的 <小传> 块。',
    deepseek: '人物 ID 与档案一致，时间线从成长经历走向当前性格，旧设中的关键事实不改写。回忆不触发本回合结算，块外不附状态指令。',
  },
  npcRefine: {
    title: 'NPC · 档案精编',
    gemini: '根据原档重排经历，合并同一事件的重复记录，保留承诺、伤势和关系转折。交还完整的 deeds 和 relations，供原档整体替换。',
    deepseek: '输出完整 json，deeds 按时间排列，每项含 time、location、description，未知时间地点填空串。relations 用字符串。只合并同一事件，不删后续变化。',
  },
  npcRestore: {
    title: 'NPC · 快照同步',
    gemini: '对照旧快照与当前档案，保留长期交往史及当前场景状态。仅把允许同步且确需变更的字段写进 updates，用一句话概括变更结果。',
    deepseek: '旧档补长期事实，现档定即时状态，关系数值不下降。只回 json 增量，未改的字段省略。无差异可回 {"thinking":"无需更新","updates":{}}。',
  },
  channelSpectators: {
    title: '频道 · 战报议论',
    gemini: '就战报里确有的一个细节起话头，另一人揪住不同瞬间反驳或求证。允许一句噎回去。只回 2～4 条 posts，角色有称呼有来历。',
    deepseek: '战报就在上面，大家自己看得见。只发看完以后想说的那句话，别把比分改写成解说词。以公布的战果为准，排除玩家。JSON 根字段为 posts，2～4 条，heat 为整数。',
  },
  channelFeed: {
    title: '频道 · 新帖',
    gemini: '把启用的频道当作截取到的一段聊天。陌生人各忙各的，熟人接上未完的事。交易摊主盯着具体用途卖力招揽，有人逮着瑕疵砍价。先后次序写进 messages，出售帖给齐物品外观和报价。',
    deepseek: '接着可见记录往下刷。公屏上各聊各的，几句话发出去时谁也猜不到下一条是什么。别为后面的人埋梗。换了昵称也要换说话的习惯，同一个人再出现就照他前面的口气。新面孔的 job 按网文职业起名，系统公告除外。JSON 根字段为 messages，按时间写已启用频道，排除玩家。replyToName 用同频道已有昵称，sell 给全 offer，chat 不挂单。',
  },
  channelReply: {
    title: '频道 · 回帖',
    gemini: '先看谁在跟谁说话。点名时对方先答，旁人顺着一个有争议的细节凑进来，有人只敲几个字。讨价可还价，不得擅自成交。只交本批 replies。',
    deepseek: '点名时首条 author 逐字用对方昵称。先看两人刚才聊到哪了。对方只是在抱怨就别急着教他怎么做。真来问事，知道多少说多少，不知道也不用凑个办法。只说自己会回的那部分，别替玩家表态。JSON 根字段为 replies。',
  },
  channelFollowup: {
    title: '频道 · 追加评论',
    gemini: '接一句先前被忽略的话，让当事人追问或带着新情况回来。不要反复开场，保持旧昵称与语气，只写新增 replies。',
    deepseek: '往上翻一下，有人回的是前面某半句话，未必接最后一条。把那句当成双方都看过的消息，直接往下聊。别替他们补上结局。沿用旧身份，排除玩家，议价不改挂单。只回新增内容，JSON 根字段为 replies。',
  },
  partyInvite: {
    title: '频道 · 邀请入队',
    gemini: '从对方职业、当前目的和邀请词判断合作意愿。用该契约者的口吻写一两句 reason，让决定和理由一致，接受时给出能担任的 role。',
    deepseek: '受邀者有自己的目的。accept 用布尔值，拒绝则不分配职责。回答示例 {"accept":true,"reason":"你们缺个前排，我来。","role":"坦克"}，具体内容据人设定。',
  },
  contractorProfile: {
    title: '频道 · 契约者建档',
    gemini: '以名号、频道原话和职业为线索补齐档案。保持人物在别处正常活动，六维突出职业差异，随身装备能解释其职业，按档案格式返回。',
    deepseek: '离场者仍健在。json 中 attrs 含全部六维，favor 为 -100 到 100 的整数，items 共 3～6 件，equipped 为布尔值，实际穿戴 1～3 件且槽位合理。',
  },
  dmReply: {
    title: '私信 · 回复',
    gemini: '接着对方最后一句或表情往下聊。上次谈过价就从那口价往下谈，约过时间就说赶不赶得上。给出自己的态度，别重新寒暄。按状态、心声、说的行协议交付。',
    deepseek: '看清最后一条私信在问谁、谁出钱、谁邀谁。沿用原称呼和已谈的条件，没谈妥就留着。每个字段独占一行，至少一条「说:」，消息合计不超过四条。引用保留原话与 => 分隔符。',
  },
  dmInitiate: {
    title: '私信 · 主动来讯',
    gemini: '按本次话题主动发私信。交易从手头缺的或多的东西聊起，组队说清哪件事还缺个搭档，剧情来讯就带来新进展。只有熟人能主动吐槽，挑个具体的小插曲，说到点上就停。只用私信行协议。',
    deepseek: '只写本次主动来讯，旧消息不当新问题。交易分清买卖方向，组队讲明缺口，剧情来讯接续已知的事，吐槽限熟人。别替对方答应。状态、心声各一行，至少一条「说:」自然带出来意，别抄任务说明。',
  },
  groupChat: {
    title: '社交 · 群聊',
    gemini: '围绕最新群消息接话。玩家只旁观时让成员自发聊自己的事。保留成员原名，按「姓名|消息」交付 2～6 行，允许彼此追问或岔开话题。',
    deepseek: '姓名必须命中群成员名单并排除主角。每行用一个半角竖线分隔说话者和消息。群内信息公开，角色不会直接复述私信、心声或档案。',
  },
  dmBuy: {
    title: '私信 · 求购',
    gemini: '针对本次求购物品和数量，区分卖家现货、可代寻和无货。以卖家口吻回应，有货或能代寻时提供对应的物品资料和整笔报价。',
    deepseek: 'json 的 available 只能取 have、source、no。前两者需 item 和非负整数 price，币种单列。无货可回 {"available":"no","reply":"手上没这件。"}。',
  },
  dmSell: {
    title: '私信 · 出售与赠礼',
    gemini: '你是收货方。依据物品用途、卖方开价和双方交情回应这笔出售或赠礼。把是否愿收和你实际愿付的金额分别填入 accept 和 price。',
    deepseek: 'json 中 accept 为布尔值，price 是收货方愿付的非负整数总额，币种单列。收下赠礼且不付款用 accept=true、price=0，拒收用 accept=false。',
  },
  dmRequest: {
    title: '私信 · 索取物品',
    gemini: '以物主视角回应本次请求。考虑物品是否在手、用途和交情，决定赠送、出售或拒绝。愿意给出时附上请求所指物品的完整资料。',
    deepseek: 'json 分支互斥，decision 为 give 时附 item，为 price 时附 item、正整数 price 和 currency，为 no 时仅给拒绝答复。口吻与决定一致。',
  },
  dmTransfer: {
    title: '私信 · 转账回应',
    gemini: '只从收款人的立场回应当前转账和附言。按交情决定是否接受这笔赠予，用一两句自然的话说明态度，保留玩家指定的金额与币种。',
    deepseek: '只回 accept 和 reply，不产生反向转账、商品或新金额。拒绝示例 {"accept":false,"reply":"心意收下，钱你留着。"}。按实际关系决定。',
  },
  dmBarter: {
    title: '私信 · 以物易物',
    gemini: '区分双方各自交出的物品，按品质与用途判断对换是否值得。item 填玩家想换到的物品，写明你的态度和差额由谁补足。',
    deepseek: 'json 的 accept 为布尔值。extraFromPlayer 用有符号整数，正数由玩家补，负数由对方补，平换为零。item 是交给玩家的物品，保留所求原名。',
  },
  dmHaggle: {
    title: '私信 · 议价',
    gemini: '只回应当前交易的最新还价，沿用原物品、付款方向和币种。用对方的语气给出新总价或明确拒绝，与是否愿继续成交保持一致。',
    deepseek: 'price 为还价后的完整金额，用非负整数表示，不能填折扣或差值。accept 表示是否仍愿按该价格交易。只回含 reply、price、accept 的 json。',
  },
  joyGreet: {
    title: '欢愉宫 · 迎宾',
    gemini: '按本次看板娘的人设与迎宾基调，在大厅写一个小动作接一句「」对白，自然邀请客人挑选。只交付简短的第三人称迎宾画面。',
    deepseek: '限定 30～60 字，第三人称动作和「」对白各一次。只写看板娘的招呼，客人的选择留给玩家，不附标题或角色状态。',
  },
  joyChat: {
    title: '欢愉宫 · 包间交谈',
    gemini: '接续包间最后一轮的称呼与情绪，只写本轮回应，保留玩家下一步选择。按既定格式将有依据的状态变化集中到末尾的 <joy> 块。',
    deepseek: '历史只用于维持连续性，旧变化不重算。正文和 <joy> 块分开，状态逐行写，同字段本轮只更新一次，区分绝对值和增减值。',
  },
  training: {
    title: '角色互动 · 调教',
    gemini: '依据目标角色档案和最新输入，延续现有称呼与关系。将角色发言放入 <对白>，可见动作放入 <交互>，本轮确实产生的变化单列在 <调教>。',
    deepseek: '一次只处理当前角色，历史记录不重复结算。对白、交互和调教标签分别闭合，状态块按既定字段逐行赋值，数值变化与文本称呼分开。',
  },
  worldNews: {
    title: '世界 · 见闻',
    gemini: '依据候选清单写本地媒体与论坛视角的见闻，让报道关注后果，回帖体现分歧。仅见表象的事件放入论坛，保留不确定性和对应候选编号。',
    deepseek: 'json 分 news、forums 两组，各至多三条。表象素材只能进 forums，claim 限 rumor 或 mixed。ref 用实际候选 ID。没有合适素材的组给空数组。',
  },
  paradiseSearch: {
    title: '世界 · 乐园检索',
    gemini: '将检索词作为主题，与事实池匹配，按相关度给出当前世界可取得的结果。没有直接命中时明确标示相邻的背景信息，给每条结果注明来源。',
    deepseek: 'json 的 results 含 3～5 条。preview 最多 60 字，详情写入 content。表象只能标 mixed 或 rumor，候选之外仅补日常线索，不增造关键事件。',
  },
  worldPaper: {
    title: '世界 · 本地日报',
    gemini: '对照往期头条和本期公开材料，挑一个未重复的角度作头条。采用符合当下世界的媒体形式，让各栏目语气有别，来信表达不同立场。',
    deepseek: 'json 必须有 headline.title 和 headline.body。期号按故事时间，articles 含 2～4 个不同栏目，letters 含 3～5 封来信。只见表象的事不写成定论。',
  },
  mpGuest: {
    title: '联机 · 来宾视角',
    gemini: '把群像原文改写成指定玩家眼前的这一幕。按要求的人称调整感官和注意力，保留他人的原有行为及对白含义，只交付本人视角的正文。',
    deepseek: '视角可变，行动归属、物品归属、伤势、时空和因果顺序固定。只写本人可感知的细节，不新增同伴内心或行动。输出纯文本。',
  },
  mpEnding: {
    title: '联机 · 隐藏结局',
    gemini: '根据队伍和现有物品，为不同支线设计需要汇合才能完成的收集目标。让道具能在本世界找到，并说明集齐后才会触发的剧情奖励。',
    deepseek: 'json 的 conditions 含 1～2 项，每项 requiredItems 列 2～3 个互异且可精确匹配的道具名。至少留下一个待取得的目标，reward 描述触发结果。',
  },
  mpRender: {
    title: '联机 · 支线正文',
    gemini: '以指定玩家的行动大纲为主线，用该玩家档案中的能力和装备展开细节。沿用指定人称，只交付本人这一段完整正文，停在大纲终点。',
    deepseek: '大纲确定事件与结果，档案限定能力，其他玩家只能按已有交集出现。保持本人视角和叙事人称，不接写下一回合或额外支线。',
  },
  mpBranches: {
    title: '联机 · 分头大纲',
    gemini: '承接最近剧情，把每位玩家的行动放入各自能完成的独立支线。分开场景和发现，保留共享事件的一致性，按给定玩家编号返回 outlines。',
    deepseek: 'json 的 outlines 是对象，键为原始玩家 ID，值为该人的大纲字符串。每人一项，支线事件有实际差别。共享物品、敌人与时间点避免冲突。',
  },
  mpAlign: {
    title: '联机 · 视角校对',
    gemini: '把其他人的正文当作事实参照，只校对标明为本人那一份。保留原文风格和独有见闻，仅修改同场矛盾，直接交付完整的本人正文。',
    deepseek: '同一时刻的地点、伤势、动作和物品归属须相容。不同人的主观感受可不同。无冲突则逐字返回原稿，纯文本只含目标稿件。',
  },
  comicStoryboard: {
    title: '漫画 · 分镜',
    gemini: '把当前段落按要求页数分配成可画的连续页面。依据角色外观锁定服装与位置，每页 page_prompt 都要能单独使用，按所选模式补齐英文 tags。',
    deepseek: 'json 的 pages 按阅读顺序排列，每页需非空 page_prompt 和 2～6 格内容。对话与画面说话人一致，标签模式每页另填 tags，勿遗漏指定页数。',
  },
  comicAdaptation: {
    title: '漫画 · 剧情演绎',
    gemini: '按剧情原有顺序围绕转折划分段落，用外观资料锁定人物。让上一段结束状态衔接下一段开场，在本次总页数范围内分配每段页数。',
    deepseek: '只回演绎 json，segments 每段都有非空 refined_plot。page_count 为单段规格内的整数，总和符合总页数限制。区分关键对白意图和镜头重点。',
  },
  portraitTags: {
    title: '生图 · 人物标签',
    gemini: '锁定资料中这一位主体的形态、发色、眼睛和标志性配饰，按当前衣着补充构图与光线。仅交付一行英文 Danbooru 标签，使用英文逗号分隔。',
    deepseek: '人物固定特征优先，保留形态、辨识点和服装细节。同义词去重，冲突颜色只留档案明确者。15～25 个英文标签，半角逗号分隔，无权重或说明。',
  },
  equipmentTags: {
    title: '生图 · 装备标签',
    gemini: '从装备外观取材，用材质、结构、配色和独特纹饰呈现单件静物。画面中只放这件物品，按要求用一行英文标签交付。',
    deepseek: '外观优先于物品名和品级。12～20 个英文标签，去掉持有者和质量词，固定结尾为 item focus, still life, no humans, simple background。',
  },
  storyImageTags: {
    title: '生图 · 正文标签提取',
    gemini: '从正文里依次选足指定数量的独立瞬间，逐张摘取连续原句作锚点，用角色 DNA 核对可见主体。每张只交付一个 <image> 块，prompt 写英文标签。',
    deepseek: '一图一瞬间一锚点。anchor 必须是正文连续 8～30 字，人数与可见角色一致，DNA 固定外貌，当前穿搭优先。每块按顺序写 anchor、nsfw_rating、prompt。',
  },
  storyImageNatural: {
    title: '生图 · 正文画面描述',
    gemini: '按正文顺序选不同的画面，逐张明确主体位置、动作与光线。对照 DNA 固定角色辨识点，每张 <image> 的中文描述都能独立成图。',
    deepseek: '按指定数量输出闭合的 <image> 块。anchor 逐字取正文连续 8～30 字，nsfw_rating 填 sfw，prompt 写中文单镜头，区分多人动作，不用标签串。',
  },
} as const;

// 旧内置预设同时要求输出审查过程和严格 JSON/标签，容易多出第二个根块。
// 只替换已知指令，保留规则内容、上下文、用户自定义字段和原存档。
function cleanEvolutionRules(text: string): string {
  return text
    .replace(/【先想清楚再动手·NPC 演化思维链（强制）】输出任何 <state>\/<upstore> 指令\*\*之前\*\*，先输出一个 <think>…<\/think> 块，[^\n]*?逐条作答：/g,
      '【演化校验】仅核对本轮涉及的目标，不输出检查记录。')
    .replace('thinking 中必须写“技能 numeric profile 判定”', '核对技能 numeric profile')
    .replaceAll('每轮NPC演化都必须在 <thinking> 中独立完成', '每轮NPC演化均需独立核对')
    .replace('审查必须写清：①当前基线', '核对项目包括①当前基线')
    .replace('，但 <thinking> 必须写明“好感度审查：无变化，维持X”', '')
    .replace(/<参考思维>\s*这是本轮主模型的思考过程，[^\n]+\s*<\/参考思维>/g, '')
    .replace(/# 【思考流程】\r?\n<thinking>/g, '# 【核对规则】仅用于决定实际变动，不输出检查记录。')
    .replace('【NPC 世界因子 COT 审视】本规则必须写入 NPC 重点演化 <thinking>，不得只在提示词正文读取世界因子后跳过推理。', '')
    .replace('## 世界因子审视（必须输出）', '## 世界因子适用范围')
    .replace('最终 <thinking> 中必须出现“世界因子审视：”小节，并给出上述结论。', '')
    .replace('只在 thinking 中确认，不重复输出。', '无需重复输出。')
    .replace('禁止只在 thinking 中写“伪装已失效/已归档/已暴露”，却不在 <state> 输出清空指令。', '伪装已失效、归档或暴露时，在 <state> 输出相应清空指令。')
    .replace('必须先在思维链列出四段式证据链', '以直接证据判定')
    .replace('### 2.6 技能事件同步审计（必须输出结论）', '### 2.6 技能事件同步条件')
    .replace('本轮无变化。必须写明不输出理由。', '本轮无变化。')
    .replaceAll('thinking 中必须输出：', '仅核对以下项目：')
    .replace('否则继承旧穿着并在思维链说明「继承」', '否则继承旧穿着')
    .replace('8. 思维链必须逐项给出：[16-动作]', '8. 仅核对以下字段，不输出清单。[16-动作]')
    .replace('必须在思维链中逐项输出以下自检结论，不能只写「无变化」而不说明理由：', '输出前核对以下项目，不附说明。')
    .replace('自检补充（必须输出结论）：', '补充检查项目')
    .replace(/(若发现混写，先修正标签再输出。)\s*<\/thinking>/g, '$1')
    .replace('1. 【强制】必须输出完整思维链<thinking>…</thinking>，不输出思维链的响应视为无效。', '1. 只返回当前任务要求的块，不附检查记录。')
    .replace('，并在思维链中说明应由 beast 阶段维护', '，由 beast 阶段维护');
}

export function cleanSocialInstructions(task: string, text: string, role?: string): string {
  if (task !== 'npcEvolution' && task !== 'npcEvolutionGroup'
    && task !== 'petEvolution' && task !== 'petCultivation') return text;
  if (role === 'assistant') return text;
  // 只处理最后一段固定要求。正文中的标签、玩家引言或较早的历史指令仍保持原样。
  const start = text.lastIndexOf('\n---\n**先输出一个 <think>…</think> 思考块**，');
  if (role !== 'system' && start >= 0 && task !== 'npcEvolutionGroup' && task !== 'petCultivation') {
    const tail = text.slice(start);
    if (tail.slice('\n---\n'.length).includes('\n')) return text;
    const instructions = tail
      .replace(/\*\*先输出一个 <think>…<\/think> 思考块\*\*，(?:按系统提示里的「NPC 演化思维链」[^\n]*?|逐项自检（尤其"是否有主人投入才允许动数值"）)；\*\*随后\*\*/, '');
    if (instructions === tail) return text;
    return text.slice(0, start) + instructions
      .replace('除 <think> 与该 JSON 外', '除该 JSON 外')
      .replace('除 <think> / <state> / <upstore>', '除 <state> / <upstore>');
  }
  if (role === 'user') return text;
  return cleanEvolutionRules(text);
}
