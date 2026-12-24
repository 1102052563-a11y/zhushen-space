import { CODEX_GLOBAL_RULE } from '../../worldCodexModules';
import {
  ARENA_LADDER_RULE, ARENA_OPPONENT_RULE, CHAOS_RECORD_PROMPT, CHAOS_WORLD_GEN_PROMPT,
  CHEST_OPEN_RULE, CRAFT_RULE, EQUIP_SET_RULE, EQUIP_ASCEND_RULE, EQUIP_CRAFT_RULE,
} from '../../promptRules';
import { WORLD_GEN_PROMPT } from '../../worldGenPrompt';

// Gemini 在上下文末尾重申本次任务。DeepSeek 在稳定前缀中明确边界和接收端字段。
export const gamePrompts = {
  achievement: {
    title: '成就解锁',
    gemini: '从主角档案找一件已发生、与已解锁列表语义不同的事。把可验证的达成动作写进 condition，只给这一条成就。',
    deepseek: '成就按事迹去重，换个名字也算重复。普通经历按常规稀有度计。仅一个 JSON 对象，hidden 用布尔值，category 与 type 分开填。',
  },
  cosmosRoster: {
    title: '宇宙阵营名册',
    gemini: '围绕指定题材建立六类势力，写清一个资源争夺点和牵涉各方。让强弱、兴衰与动向一致，关系目标都能在名册找到。',
    deepseek: 'entities 共 20~30 项，名称唯一。priority 用 0/1/2，顶层才排 rank。relations.target 逐字引用其他实体名，同一对势力的关系不能互相矛盾。',
  },
  gemCustom: {
    title: '自定义宝石',
    gemini: '把设计要求落实到可镶嵌的部位和一个明确属性，按品级写游戏可识别的加成。即使只设计一颗也返回数组。',
    deepseek: '宝石 JSON 数组中 slot 只能用部位枚举，attr 写归属关键词，effect 写能生效的数值如「暴击率+3%」。不把套装效果算进单颗。',
  },
  skillTreePlan: {
    title: '技能树骨架',
    gemini: '紧扣玩家最后给的职业和专精数。首招引出两条可连用的招式路线，招牌承接一线，终结技融合两线。按要求选择是否给共通主干，最后只交付路线名称 JSON。',
    deepseek: '单个 JSON。branches 长度等于指定专精数，每项含 name、desc、attr、practice[6]、medium[5]、major、capstone。主干式另填 trunk 的 attr、practice[3] 和 medium[2]。省略 nodes。',
  },
  skillTreeFill: {
    title: '技能树详写',
    gemini: '对照本批名单，用先修动作与专精方向衔接机制。每个名字对应一种独立用法，desc 写一句实用提示，effect 写触发、收益和限制。按原 id、原名给出本批结果。',
    deepseek: 'skills 与输入 id 一一对应。每项只带 skill 或 trait 之一，name 不变，attrBonus 为空字符串。先修只作参照。主动技能 combat 与数值、冷却、消耗一致。',
  },
  skillTreeRewrite: {
    title: '技能节点改写',
    gemini: '按本次要求改选中节点。用流派信息检查连招方向，保留结构位置与未要求改变的设计。只回传选中项。',
    deepseek: 'nodes 只覆盖所选 id，各一次。minor 给 ptAttr，技能节点只给 skill 或 trait 之一。不额外生成相邻节点或重连前置。',
  },
  starAwaken: {
    title: '星座觉醒',
    gemini: '把星座名称与组成节点的共同特点转化为一个新触发机制，让觉醒与现有招式能配合。只交付一份完整奖励。',
    deepseek: '只给一个天赋或技能本体，name 必须在 JSON 顶层，不能再包 trait 或 skill。被动按天赋格式，主动需有 skillType 等技能字段。',
  },
  starCore: {
    title: '星核炼成',
    gemini: '把物品最有辨识度的效果分别落实为周边微星加成与终端能力。两者共享主题，强度跟随原品级。',
    deepseek: '顶层必须有 core，并在 skill、trait 中二选一。core.ptAttr 仅允许六维英文键和正数，填每颗微星的加成，不能填总和。',
  },
  skillTreeUpgrade: {
    title: '技能树节点升级',
    gemini: '以给定完整条目为底稿，按本次要求强化一档。优先让已有主效果更实用，沿用原名与能力类型，返回完整新条目。',
    deepseek: 'name 严格相同，level 只升一档。遵守所属阶位上限，默认只增强原有主效果。按原技能或天赋结构给一个完整 JSON 对象。',
  },
  recipeQualia: {
    title: '配方质变',
    gemini: '保留原配方名称，选至少两个可感知的改善方向。把产量、品质或效果的具体变化直接写进新配方，材料成本要能承受。',
    deepseek: '同名配方整体返回，tier 最多升一档。产量、品质、效果、新产物中至少两项明确改善。materials 与 output 分开，不能只给变更说明。',
  },
  recipeTreePlan: {
    title: '副职业星图骨架',
    gemini: '沿用玩家给出的手艺，按成品用途区分专精。每支安排两种基础制品，第一种可升级成招牌，第二种给宗师制品提供材料或工艺。只交付专精与名称 JSON。',
    deepseek: '只给 JSON。顶层 title、core、recipeLabel、category、branches。专精数与要求一致，每支含 name、desc、practice[4]、medium[2]、major、capstone。省略 nodes、材料数量和效果。',
  },
  recipeTreeFill: {
    title: '配方批量详写',
    gemini: '本批每张配方沿用已有名称和编号。列清材料用量，让前一阶段产物能用于进阶制作，并写明成品的使用效果和限制。',
    deepseek: 'recipes 中每个 id 恰好一次，配方放在 recipe 内。tier 与 kind 对齐，materials 有名称和数量，output 有成品名与用途，禁止低阶原料直接造顶级产物。',
  },
  recipeTreeRewrite: {
    title: '配方节点改写',
    gemini: '只对所选节点落实玩家提出的修改。兼顾同流派材料来源和产物用途，保持其他路线、位置和编号不变。',
    deepseek: 'nodes 仅含所选 id，逐项完整返回。minor 只写基本功，其他节点给 recipe。材料、档位、产物同阶，不能附送主职业技能或六维。',
  },
  titleFusion: {
    title: '称号熔铸',
    gemini: '提取每枚来源称号的独特能力，融合为一枚更强称号。另在 bonusEffect 写一个以往都没有的新机制，明确触发条件。',
    deepseek: '输入多枚，输出单个 JSON 对象。最高品级上调一档，SSS 封顶。effect 保留各来源精华，bonusEffect 必填且须有全新用途。',
  },
  titleNew: {
    title: '称号生成',
    gemini: '从档案里找一个能长期代表主角的身份或事迹，避开已有称号的近义改写。让名字、来源与效果指向同一件事。',
    deepseek: '一枚称号对应一条可查的 source，只有匹配事迹才给 S 以上。荣誉称号可用 "effect":""，不能把短期状态写成长效增益。',
  },
  worldSelection: {
    title: '任务世界候选',
    gemini: '按指定世界清单逐一生成世界卡。保留原作巅峰战力，用合适的时间点、地点和任务难度匹配目标阶位。只给等长数组。',
    deepseek: '清单名称与数量锁定，逐项对应。世界顶点允许超阶，任务按可介入强度设计。休闲世界按单人规则，奖励跟随难度，禁止虚构查证。',
  },
  gemSet: {
    title: '宝石套装',
    gemini: '按玩家主题设计一套新套装，先避开已有名称。选能相互配合的宝石属性，为三档解锁分别设计可识别且递进的加成。',
    deepseek: '外层 JSON 数组只有一项。members 用属性池关键词，tiers 中 need 依次为 2、4、6。bonus 含可计算词条，如「减伤5%」。',
  },
  teamJoin: {
    title: '加入冒险团',
    gemini: '沿用引荐人所属团队，补齐能互相配合的成员、权限和团史。把主角放在普通新成员位置，团长由团中 NPC 担任。',
    deepseek: '只给一个 <冒险团> 块，内部一个 JSON 对象。沿用已有 C-id，陌生人不编编号。引荐人、团长与 B1 均在名单内，兼任者只列一次。',
  },
  arenaLadder: {
    title: '竞技场排行榜',
    gemini: '照待生成名次逐位设计选手，结合场地与阶位拉开职业风格。保持相邻排名实力相近，只交付这批名次的数组。',
    deepseek: 'rank 使用输入名次的数字原值，非数组序号。每个名次恰好一次，按排名区间和阶位上限共同约束 strength，避免低位超配。',
  },
  arenaOpponent: {
    title: '竞技场对手侦察',
    gemini: '用对手的名号和职业串起招式、装备与天赋。以本人的阶位和名次为准，设计能搭配的能力组合，返回完整档案。',
    deepseek: '单个 JSON 对象。保留既定身份，attrs 填六维数值。items、skills、traits 各用本类品级体系，按名次和阶位共同限强。',
  },
  arenaReward: {
    title: '竞技场奖励',
    gemini: '按奖励档位限定件数和品级，结合竞技场类型与主角阶位挑选实用奖励。播报要与实际奖励匹配。',
    deepseek: 'items 数量和每件 gradeDesc 必须落在给定范围内。未标注附称号时省略 title，禁止另算币种、排名或额外奖励。',
  },
  attrTalent: {
    title: '属性突破天赋',
    gemini: '围绕本次突破的单一属性给四个可供选择的被动天赋。每项有独立的触发情境和具体效果，让玩家能看出取舍。',
    deepseek: '恰好四项的 JSON 数组，rarity 均取本批等级。普通档用有限加成，真实档才允许规则质变。四项不能共用同一机制只换数值。',
  },
  chestOpen: {
    title: '宝箱开启',
    gemini: '对照宝箱来历和每个产出槽挑选战利品，用名称、外观与简介体现主题。逐槽填完整字段，直接返回有序数组。',
    deepseek: '一槽一件，slot 自 1 连续且唯一。gradeDesc 只取单一品级，不能超过对应槽上限。玩家倾向只定方向，数组长度与槽数一致。',
  },
  combatSummary: {
    title: '战斗衔接正文',
    gemini: '按 BATTLE_RECORD 的关键事件接写战斗。用环境与动作表现伤势和战术变化，落到记录中的实际处置，直接衔接后续剧情。',
    deepseek: '结果、状态、处置以战报为准。KO 不等于死亡，中止不能判胜。只写可见后果，不再结算生命、掉落和经验，不输出标签。',
  },
  craftSuit: {
    title: '套装制造',
    gemini: '把材料主题贯穿各件外观和套装效果。按整套预算分配单件强度，按给定档位逐步解锁组合收益。只给一个套装对象。',
    deepseek: '顶层 set 与 pieces，pieces 每槽一件，从 slot 1 起。tiers 的 need 逐档照抄，bonus 包含可生效词条如「力量+2」。不能把整套预算重复给每件。',
  },
  craftProduct: {
    title: '物品合成',
    gemini: '围绕投入材料、门类工艺与倾向设计各槽产物。让成品来历可辨，按槽分配词缀和品级。直接给与槽数相同的数组。',
    deepseek: '按 slot 从 1 连续输出。先守槽位上限与失败结果，再按材料和词缀预算定强度。数值、词缀、效果分栏，勿把配方原料当新增产物。',
  },
  craftPet: {
    title: '宠物合成',
    gemini: '用精魂和材料塑造宠物种族、性情与招牌能力。根据本次宠物规格逐槽返回活物，分别写出完整技能与天赋。',
    deepseek: '产出数组按 slot 对齐。锁定给定阶位、生物强度和品阶。宠物顶层 attrBonus 留空，skills 与 talents 都必须是非空数组，不能写成装备词缀。',
  },
  creationItems: {
    title: '开局携带物品',
    gemini: '按开局身份、经历与玩家要求挑选能解释来历的随身物品。未指定数量时选 2 至 5 件，完整描述外观、用途与限制。',
    deepseek: '开局 JSON 数组，每件有独立 name、category 和 gradeDesc。通常取白绿蓝低阶，数值与来历匹配，不能因高阶愿望直接突破开局上限。',
  },
  creationCompanions: {
    title: '开局随行人物',
    gemini: '为主角设计开局就相识的随行者。用共同经历交代同行动机，给每人独立的第一人称自述。强度适合开局。',
    deepseek: 'JSON 人物数组，默认 1 至 2 人，最多 4 人。realm 用阶位|职业，strength 指定生物档。禁止自行填写六维。background 说明与主角关系。',
  },
  diceJudge: {
    title: '骰点判定',
    gemini: '以本次掷点和对应规则裁定一次行动。只给该次的等级、成败、简短判据与匹配的后果，保留真实失败风险。',
    deepseek: '不重掷。d20 自然 1/20、百分骰 ≤5/≥96 优先。其余按阈值和允许调整幅度定级。success 用布尔值，与 level 和后果一致。',
  },
  diceFull: {
    title: '全权骰点判定',
    gemini: '根据行动是否存在真实风险决定是否检定。需检定时只使用面板中对口的能力和这次的骰点，给出一次裁决。',
    deepseek: '无风险时只回 {"needRoll":false}。有风险才估算对口修正，d20 与 d100 分开计算，不重复加成。既定骰点与极值规则不可改。',
  },
  diceClassify: {
    title: '行为分类',
    gemini: '只摘取玩家本次行动中确实需要检定的部分。将行为本身的难度与目标阶级分开填，最多两项，结果留给系统。',
    deepseek: '闲聊和必成行动回 {"behaviors":[]}。其余按行为语义选属性，最多两项。difficulty 不含目标强度，targetTier 单列，不掷骰、不判成败。',
  },
  diceSuggest: {
    title: '检定参数建议',
    gemini: '找出这次行动的关键能力，依据角色当前面板判断相对难度。只引用真正能帮助本次行动的已有技能。',
    deepseek: 'attr 六选一，用英文键。difficulty 用规定中文枚举，skill 无匹配填空字符串。只给一组参数与短依据，不产生掷点或裁决。',
  },
  dispatchBoard: {
    title: '派遣委托',
    gemini: '按给定槽表编排一批可派人执行的委托。每项说明具体目标和适合的队伍，奖励要能追溯到任务地点与风险。',
    deepseek: '数组与槽表等长。slot 从 1 逐一对应，slots 指派遣人数。每项须有完整 reward，品级服从本槽上限，arch 仅用枚举键。',
  },
  dispatchReport: {
    title: '派遣战报',
    gemini: '以已定结算为结局，用队员各自遭遇解释转折和代价。写到每位出勤者，把结尾落在归来时的状态。',
    deepseek: '出勤名单与结算锁定。主角未随队，不能出场。伤亡、评级、战利品逐项一致，缺失收益不补发。第三人称纪实，不附清单或结算指令。',
  },
  equipAscend: {
    title: '装备品级进阶',
    gemini: '按已锁定的目标档位升华原装备。让旧词缀与外观保留辨识度，把新变化写进通报。只交付这一件的完整结果。',
    deepseek: '只升一档。combatStat 用未强化的 +0 基准，原词缀保留并增强，至多新增一条。省略 gradeDesc、score、enhanceLevel，系统另行写入。',
  },
  equipCraft: {
    title: '装备词缀加工',
    gemini: '按系统判定为该装备写一条词缀。结合主用途和工艺履历确定可见变化，重铸或升华时延续被选中的词缀。',
    deepseek: '结果类型已锁定。只给 affix 和 notice 两个字符串。affix 含一个词缀的名字、触发、效果与时限，避开重复机制，不重判成败。',
  },
  equipProcess: {
    title: '自创工艺',
    gemini: '把构想整理成可执行的工艺。稳定工艺给一个结果，多结果工艺说明收益与风险，费用和消耗匹配实际收益。',
    deepseek: '一个 JSON 定义，base 固定 custom。outcomes 非空，kind 只用允许值，weight 为正整数。potCost 取 0~14 整数，costRatio 用小数。',
  },
  equipUpgrade: {
    title: '强化收尾',
    gemini: '对照装备卡与本次强化跨度，升级已有词缀并补齐应新增的条目。镶嵌加成照抄。只发一条指定装备的更新指令。',
    deepseek: '新增条数为新旧等级分别整除 3 的差值。仅在 <upstore> 中给一次 updateItem，原样复用 itemId 和 name，patch 只含 affix、effect 两个字符串。',
  },
  equipBanter: {
    title: '强化师对话',
    gemini: '从强化实况里挑一处最值得说的变化，让这位强化师按自己的脾气当面回应。直接开口，一两句收住。',
    deepseek: '身份限定为指定强化师。强化结果只读，不许代玩家作答或承诺新奖励。只写符合性格的一两句口语，不带角色前缀、旁白或指令。',
  },
  manualQuest: {
    title: '手动生成主线',
    gemini: '围绕当前世界冲突和玩家倾向设计逐环推进的目标。让主角专长有实际用途，服从世界难度。只提交这一条主线。',
    deepseek: '仅用 <upstore> 包一条 set，照抄给定 id。kind 为主线，含 finale 和 6~12 个完整 rings。currentRing 为 1，首环 active，其余 planned。',
  },
  shopSupply: {
    title: '玩家店铺进货',
    gemini: '围绕这家店的定位和本次进货偏好挑货。按用途和价格拉开选择，适合招募的店才加入随从，给全商品资料。',
    deepseek: '一个对象含 items、companions，两类合计约 6~12 件。无对应品类时用空数组。物品和随从分别按各自结构标价，不能把同一货品列两次。',
  },
  shopRestock: {
    title: '系统商店补货',
    gemini: '围绕当前角色能实际使用的装备、消耗品和材料搭配十件商品。拉开预算与用途，让每件的价格能由品质和效果解释。',
    deepseek: 'items 恰好 10 项，每项给全物品字段。price 用数字，currency 单列。按品级定价，同功能换名不能重复计件。',
  },
  shopRecycle: {
    title: '系统回收估价',
    gemini: '逐行读取待售清单里的物品、品级、效果与数量，给出同一估价标准下的回收报价。保留所有原始编号。',
    deepseek: 'quotes 与输入逐项对应，id 原样照抄，同名不同 id 不合并。按市价折算合理回收价，price 为数字，currency 用允许币种。',
  },
  marketQuotes: {
    title: '交易频道报价',
    gemini: '每帖看清货况与已有报价。卖家抓用途极力推销，接住上家没说的短板。买家会挑毛病还价，也有人怕别人抢先。把每个交易者的一句原话放在 note，别代玩家拍板。',
    deepseek: 'json 根字段 quotes，按剩余名额新增，postId 原样。求购帖卖家以实际物品效果推销，出售帖买家按货况砍价，换物的 price 只计找补。note 与实价同向，排除玩家和重复出价，不确认交易。',
  },
  monument: {
    title: '丰碑生平与结语',
    gemini: '只围绕眼前这份档案写生平。用具体的一次选择或代价串起经历，结语回到人物本身，避免补写未经历的结局。',
    deepseek: '按原格式依次使用 ===生平总结=== 和 ===结语===，各出现一次。生平按实际经历组织，结语凝练，不添加新战绩、死因或未来命运。',
  },
  outfitEquipped: {
    title: '装备转穿搭',
    gemini: '沿已装备清单从头到脚整理可见衣着与武器佩戴方式。英文标签与中文描述对应，省去表情、场景和战斗数值。',
    deepseek: '仅单个 JSON 对象。desc 写中文，tags 为逗号分隔的英文串。未注明的颜色材质不补，属性、技能特效、画师和主体标签均排除。',
  },
  outfitExtract: {
    title: '正文提取穿搭',
    gemini: '在最近正文定位目标人物，以最后一次换装后的实际状态为准。排除他人的衣服和比喻，缺乏着装证据时不猜。',
    deepseek: '按角色和时间筛选，已换下的衣物不算。没有任何衣着信息时回 {"desc":"","tags":""}。有证据时 desc 写中文，tags 只含英文服装词。',
  },
  raidBoss: {
    title: '组队讨伐首领',
    gemini: '用主题生成一个首领形象，让名字、登场台词与难度对应的机制互相呼应。台词只说一句，词缀选自给定清单。',
    deepseek: '只给 name、emoji、intro、affixes。名字 4~8 字，emoji 一个。affixes 从六个英文键里去重选择，可为空数组，不自造技能或战斗数据。',
  },
  skillLevel: {
    title: '技能与天赋升级',
    gemini: '对照本次升级方式、目标等级与持有者，保留旧效果并明确体现投入带来的提升。只返回该角色升级后的完整条目。',
    deepseek: '普通升级保品级，未跨分水岭只提数值，跨越才加新机制。黄金升级按指定品级质变。旧条目原有效果均保留，不另造技能。',
  },
  skillFusion: {
    title: '技能与天赋熔铸',
    gemini: '把各来源的独特能力融合为一次能实际触发的联动，符合指定持有者的身份。只生成系统选定类型的一份成果。',
    deepseek: '产物类型服从系统指定，即使来源类型不同。技能、天赋分别用对应品级和字段。合并重复机制，结果为单个完整 JSON 对象，不虚构检索。',
  },
  worldView: {
    title: '世界观骨架',
    gemini: '按目标世界卡组织各方势力、关键人物与冲突。若有上次记录，从遗留局势继续，保留主角的名声与已造成的后果。',
    deepseek: '世界名与目标同名，使用规定中文键。已发生的改变优先于原作默认事件，身亡者不能无故复活，计划不能写成事实。只给世界观 JSON。',
  },
  professionQuest: {
    title: '职业专属任务',
    gemini: '结合职业树、配方和目标世界，设计 2 至 4 个有具体场景的专属目标。完成后才发奖励，展示条目与结构化任务逐项一致。',
    deepseek: '中文条目后接唯一 <职业任务> 块，块内为 JSON 数组。每项有 name、desc、reward，名称及奖励与展示文字对应。此处不直接发放。',
  },
  worldCodex: {
    title: '世界资料考据',
    gemini: '只回答所选资料模块。限定目标作品的原著正史，先交代读者理解所需的背景。未核实的细节要标明，禁止虚构搜索结果。',
    deepseek: '范围锁定目标作品和当前模块。正史、改编、同人不可混用。缺乏可靠信息就标为未确认，不编引文或检索记录。直接给模块正文。',
  },
  chaosRecord: {
    title: '混沌影响记录',
    gemini: '对照离世总结与本世界经历，找出主角真正改变结局的节点。写明原有走向、实际改动与后果，普通参与不能算作改写。',
    deepseek: '每条偏移点都要有原著基线与正文证据。结果未变则不计入，无法确认的走向别虚构。按规定中文字段返回一个记录对象。',
  },
  chaosWorld: {
    title: '混沌世界卡',
    gemini: '将所选前任记录的后果融入同一个世界现状。让切入点、势力和任务体现遗留影响，视角落在本次进入的角色。',
    deepseek: '同一影响先去重，冲突记录需自洽，不能让同一人物同时存亡。只给一张含 name 的世界卡，priorLegacy 与 plotDrift 各写相应内容。',
  },
  worldSummary: {
    title: '离世总结',
    gemini: '以本次世界正文为经历依据、结算记录为奖励依据，离世数据用最后快照。写清下次进入时最需要接续的人物关系与未决局势。',
    deepseek: '仅本次离世生成一个 WorldSummary。尝试不算完成，许诺不算已获。继承要点须与事件、人物结局及离世定格一致，不重复计奖。',
  },
} as const;

// 只改本功能完整命中的内置规则。拼接的装备世界书、玩家倾向和自定义预设保持原文。
// 默认格式中旧的草稿标签会干扰只取一个 JSON 的解析器，改为直接输出结果。
function gameRule(task: string): string | undefined {
  switch (task) {
    case 'arenaLadder': return ARENA_LADDER_RULE;
    case 'arenaOpponent': return ARENA_OPPONENT_RULE;
    case 'worldSelection': return WORLD_GEN_PROMPT;
    case 'worldCodex': return CODEX_GLOBAL_RULE;
    case 'chaosRecord': return CHAOS_RECORD_PROMPT;
    case 'chaosWorld': return CHAOS_WORLD_GEN_PROMPT;
    case 'chestOpen': return CHEST_OPEN_RULE;
    case 'craftSuit': return EQUIP_SET_RULE;
    case 'craftPet':
    case 'craftProduct': return CRAFT_RULE;
    case 'equipAscend': return EQUIP_ASCEND_RULE;
    case 'equipCraft': return EQUIP_CRAFT_RULE;
  }
}

function compactGameRule(task: string, rule: string): string {
  switch (task) {
    case 'arenaLadder':
    case 'arenaOpponent':
      return rule.replace(/【第一步·思维链[\s\S]*?【第二步·输出】<think> 之后输出/, '【输出】只输出')
        .replace('除 <think> 段外无其它文字', '无其它文字')
        .replace(/：若该功能要求"只输出 JSON 本体\/不写思维链"[^\n]+/, '。');
    case 'worldCodex':
      return rule.replace('【强制搜索】', '【资料核实】')
        .replace('生成前必须调用 Google 搜索工具（types.GoogleSearch() / Google_Search）', '有搜索工具时使用工具，无工具则注明未联网核实。依据可用资料');
    case 'worldSelection':
      return rule.replace(/【生成前思考[^\n]+\n正式输出前[^\n]+/, '【世界卡一致性要求】')
        .replace(/【输出格式】先输出一对 <thinking>[^\n]*?紧接着输出/, '【输出格式】直接输出')
        .replace('除该思考块外，JSON', 'JSON')
        .replace('先按切入点铁则用 googlesearch 核对', '先用世界书和可用资料核对');
    case 'chaosRecord':
    case 'chaosWorld':
      return rule.replace(/【生成前思考[^\n]+\n/, '')
        .replace(/【输出格式】先输出 <thinking>[^\n]*?紧接着输出/, '【输出格式】只输出');
    default: {
      // 保留套装搭配和可解析的加成词条，以及合成所需的品级边界。
      const constraints = task === 'craftSuit'
        ? (rule.match(/④ 部件搭配：[^\n]+\n⑤ 套装效果推演：[^\n]+/)?.[0] ?? '') + '\n'
        : task === 'craftProduct' || task === 'craftPet'
          ? '结合门类工艺判断材料契合度，产物与最高材料品级相差至多一档，优先遵守产出槽锁定的上限及失败结果。\n'
          : '';
      return rule.replace(/【第一步·(?:合理性)?思维链[\s\S]*?【第二步·输出[^\n]+?紧接着输出/, () => constraints + '【输出】只输出')
        .replace(/8\. 【思维链必须前置】[^\n]+\n/, '')
        .replace('；<开箱推演> 结束后直接紧跟数组本体', '');
    }
  }
}

const workshopStep: Partial<Record<keyof typeof gamePrompts, string>> = {
  chestOpen: '开箱', craftSuit: '套装', craftPet: '合成', craftProduct: '合成',
  equipAscend: '进阶', equipCraft: '工艺',
};

export function cleanGameInstructions(task: string, text: string, role?: string): string {
  const rule = gameRule(task);
  if (!rule || role === 'assistant') return text;
  if (role !== 'user' && text.startsWith(rule)) return compactGameRule(task, rule) + text.slice(rule.length);
  if (role === 'system') return text;

  // 下列末行由前端固定追加。仅替换末行的输出引导，保留动态槽数和字段。
  const step = workshopStep[task as keyof typeof gamePrompts];
  if (!step) return text;
  const end = text.lastIndexOf('\n');
  if (end < 0 || !text.startsWith('请先在 <' + step + '推演> 里', end + 1)) return text;
  return text.slice(0, end + 1) + text.slice(end + 1)
    .replace(/^请先在 <[^>]+> 里(?:按六步)?推演（≥\d+ ?字[^）]*），再紧接着输出(?=长度为 \d+ 的 JSON 数组|\*\*单个 JSON object\*\*)/, '请直接输出');
}
