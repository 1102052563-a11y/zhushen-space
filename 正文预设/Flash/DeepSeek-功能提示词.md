# DeepSeek V4.1 Flash 功能提示词

适配型号为 `deepseek-flash`。系统开头放本功能的判断规则和输出边界，随后拼接原有资料。
共 140 项。每次只选当前任务的一条，游戏会另外提供档案、输入、协议、示例和玩家的自定义要求。整份清单仅供查阅。

在「设置 → 预设中心 → 模型适配」切换版本。可单独导入[正文预设](轮回乐园-DeepSeek.json)。

## 回合正文 · `narrative`

```text
当前状态优先于旧摘要，已结算事实优先于意图。一次行动只写一次后果，承诺不算兑现，尝试不算成功。用对白和动作呈现代价，在下一次主动选择前收笔。结算字段沿用指定格式。
```

## 任务世界结算卡 · `settlement`

```text
以本世界已达成的任务环为准，核对计数、评分、锁定难度和奖励倍率。沿用指定的结算卡格式，失败项不得按完成发奖，同项奖励只记一次。
```

## 回合细纲 · `outline`

```text
每个节点须有起因和可执行动作，资源、时空或人物知情条件不成立就删掉该节点。未知结果保持开放，略去正文和结算。
```

## 联机分头叙事 · `branchNarrative`

```text
大纲锁定行动者、去向和会合点。只写本人可感知的因果，别替队友选择或结算，别提前合并分支。
```

## 剧情指导 · `guidance`

```text
建议要能从现有动机与资源推出。优先处理已经埋下的矛盾，删掉预设胜负和替玩家表态的建议，按要求分条。
```

## 故事弧线规划 · `arcPlan`

```text
首行用“弧名：…”随后连续编号“拍1：…”。前拍结果是后拍条件，每拍只设一个能从后续正文判定的目标，不预写结局。
```

## 当前故事节拍 · `arcBeat`

```text
已完成拍只作前提，后续拍不得提前兑现。指出当前触发条件和阻力，在需要玩家决断处停止，省略成稿和复盘。
```

## 角色心流 · `mindflow`

```text
角色的知情范围取自亲历或告知，猜测保留不确定性。只写这一人的短独白，禁止旁白、代答和数值结算。
```

## 行动选项与小剧场 · `choices`

```text
仅返回已启用且满足触发条件的块。行动选项须彼此可区分且尚未发生，禁重演上文、预支结果或追加选项外结算。
```

## 正文校正 · `polish`

```text
每个 ⟦Pn⟧ 分隔符的原值、位置顺序与次数保持一致。段内可精简句式，不得调换行动者、改动结果或补写结算。
```

## 剧情资料索引 · `storyIndex`

```text
仅返回五数组 json。每类按相关性降序截到 limits，取原 id、去重、无关留 []。同一事实优先取最精确的条目，避免父子摘要重复占位。
```

## 剧情小总结 · `storySmall`

```text
只交给定格式的 json。事实取自正文，意图保留为意图。沿用现有人名和物名，未兑现承诺不能标 done，要求不更新时 threads 必为 []。
```

## 剧情大总结 · `storyLarge`

```text
压缩已有小总结为一个 json。去重按同一事件，后来的状态不能倒写进早期，范围外进展不入档。保留未决线索于 text，不更新伏笔，threads 为 []。
```

## 人物生平压缩 · `memoryCompress`

```text
输出约定的 json。以原角色 ID 对齐待压缩项，重复记述只保留一次，关系反转要留前因和末态。禁止补全未知经历或改动未选项。
```

## 主角演化 · `playerEvolution`

```text
仅结算主角。绝对值和增量同一事实只用一种，已有技能不重复新增，临时效果不写成永久属性。按协议分开 <state> 与 <upstore>，存疑不改。
```

## 物品管理 · `itemEvolution`

```text
同一交易按持有人和物品 ID 对齐，转移只记一次。使用一份仅扣对应数量，未耗尽不得整件销毁。货币与实物分别核账，按约定分块。
```

## 物品补漏 · `itemRepair`

```text
已成功落账的获得、转账、消耗不得重放。先核实持有人和剩余量，仅为缺失的结果补指令。没有缺项时交空块。
```

## 主角与物品对账 · `audit`

```text
以当前快照为基准求最小差额，禁止重算整回合。重名物先核对归属、堆叠和存放位置。只有同一来源重复登记才纠重。
```

## 状态诊断 · `stateDoctor`

```text
同一键至多一条补丁。仅确定差额时用增减，确定末值时才赋值。保留“补丁”和“依据”行首标记，证据不足就跳过。
```

## 名单预筛 · `roster`

```text
只交 json，如 {"selected":[]}。元素仅用名单原名，按本次筛选条件去重。拒绝凭相似称谓捏造或混并对象。
```

## 势力登场判断 · `factionEntry`

```text
只交 json。首领、目标、世界与规模共同核验别名，回归复用原 ID，新组织从给定可用 ID 顺排。空结果为 {"entries":[],"exits":[]}。
```

## 势力演化 · `faction`

```text
组织和个人分开判定。别名指向已有势力时复用 ID，普通冲突不等于宣战，首领败亡不等于势力覆灭。无事实变化交空块。
```

## 冒险团演化 · `team`

```text
临时同行不算建团，口头邀请不算入团。成员按 ID 去重，离队与死亡分开处理。无成立或变化依据时只交规定空块。
```

## 领地演化 · `territory`

```text
借住与路过不产生所有权，规划不算完工。每个收益须能追溯建筑或契约，同一批物资只入账一次，无变化按约定留空。
```

## 副职业演化 · `professionProgress`

```text
以已实践的配方为单位去重，阅读、持有材料和准备制作都不计成功。职业等级和解锁归配方树，本次不改。
```

## 万族演化 · `cosmosEvolution`

```text
仅交约定的 json 对象。实体沿用既有标识，同一事件只结算一次，未发生纪元更替时 eras 为 []，digest 不新增正文以外的事实。
```

## 任务演化 · `questEvolution`

```text
推进需全部要件有证据，接受、出发、接近目标均不算完成。不可臆造 T_ 编号或重复发奖。无变化只交 <upstore></upstore>。
```

## 任务推进复核 · `questReview`

```text
仅交 verdicts 的 json 对象。每个 i 对应一项主张，不漏不重。引文与目标不符或缺少必要结果则 pass 为 false，按特殊表态规则单独判定。
```

## 世界与杂项演化 · `worldEvolution`

```text
世界时间按实际跨度推进。传言不等于已证实事件，角色预测不算灾变。任务交独立阶段，本次仅交规定的杂项指令和触发块。
```

## 杂项结算与小总结合并 · `worldWithSummary`

```text
同次返回两部分。<upstore> 只写本轮变量，历史材料不得重复结算。闭合指令块后追加唯一 <storySummary>，内部仅放给定格式的 json 对象。
```

## 别名核对 · `alias`

```text
仅交 json。音近、职业相同或同姓都不足以合并。无法确认同一实体时可用 {"canonical":"__NEW__","confidence":"low"}，明确同一对象才标 high。
```

## 候选项选择 · `enumPick`

```text
仅交 json，choice 必须逐字匹配可选值之一，禁止用编号代替名称或拼接两个选项。
```

## 在线内容翻译 · `localize`

```text
输出 json 数组，逐项一对一映射。保留重复项和空字符串，转义引号与换行。术语遵从给定词表，禁止将数组封进对象。
```

## 结构化提取 · `structured`

```text
只返回合法 json。按 schema 校验必填键、值类型、枚举与边界。数字和布尔值不加引号，缺失项按约定表示。
```

## NPC · 登场判断 · `npcEntry`

```text
提及、回忆不算入场，同人异名优先 reentry。新人的阶位与强度按身份和实绩定，勿跟随主角抬高。只回 json 对象，空集合按原字段类型保留。
```

## NPC · 档案演化 · `npcEvolution`

```text
同一 ID 只结算一次，人物未获知的事件不改其关系。赋值放 <state>，操作放 <upstore>，无变化保留空标签。缺档补写仅限本轮请求的附加块。
```

## NPC · 同场分段演化 · `npcEvolutionGroup`

```text
名单与输出一一对应，id 不串人，技能增量只记一次。无变化段形如 <npc id="编号"><state></state><upstore></upstore></npc>，编号替换为输入原值。
```

## NPC · 初始物资 · `npcInitialGear`

```text
json 的 kits 数组每个 npcId 一项，装备槽位唯一，同件物品不再进储物。平民以便服和职业工具为主，武备强度与身份相符。各物品都需具体外观。
```

## 宠物 · 回合演化 · `petEvolution`

```text
默认冻结成长值，陪伴或出场不触发加点。主人投入只作为依据，不重复扣费或扣物，不更新主人及其他角色。无变化回 <state></state><upstore></upstore>。
```

## 宠物 · 主动培养 · `petCultivation`

```text
只处理目标 ID，材料限定提升方向和幅度，材料不足则收窄收益。叙述与变更逐项一致，消耗由前端确认，指令中不得再次扣材料或货币。
```

## NPC · 当面交谈 · `npcChat`

```text
对白和动作分块闭合。玩家意图不等于既成事实，角色可拒绝。仅在有接纳权限且明确同意入团时附 <加入冒险团>，普通客套不触发。
```

## NPC · 即时观测 · `npcObserve`

```text
近况定动作，性格定措辞，已知范围限定时局。主角不在镜头内。150～300 字第一人称纯文本，不插入档案字段、任务指令或标题。
```

## NPC · 日记 · `npcDiary`

```text
日期与天气各占一行。按本人知情范围记事，每类涂改标记至多一次。只有当日确实收到或捡到实物时才写纪念品行，避免虚构收获。
```

## NPC · 旁听交谈 · `npcEavesdrop`

```text
发言人限定两人原名，各自只知道已掌握的事和刚听到的内容。每行一个半角竖线分隔姓名和话语，省去场景说明、主角台词与系统指令。
```

## NPC · 成长小传 · `npcLifeStory`

```text
人物 ID 与档案一致，时间线从成长经历走向当前性格，旧设中的关键事实不改写。回忆不触发本回合结算，块外不附状态指令。
```

## NPC · 档案精编 · `npcRefine`

```text
输出完整 json，deeds 按时间排列，每项含 time、location、description，未知时间地点填空串。relations 用字符串。只合并同一事件，不删后续变化。
```

## NPC · 快照同步 · `npcRestore`

```text
旧档补长期事实，现档定即时状态，关系数值不下降。只回 json 增量，未改的字段省略。无差异可回 {"thinking":"无需更新","updates":{}}。
```

## 频道 · 战报议论 · `channelSpectators`

```text
战报中的人数、回合与胜负固定，允许褒贬分歧。json 只回 posts，heat 为整数，author 不用玩家身份，content 各有具体依据。
```

## 频道 · 新帖 · `channelFeed`

```text
json 以 messages 为根字段。channel 取启用键，author 排除玩家。sell 帖的 offer 按物品类型补全效果、外观、数量与币种，其他帖子不附虚假报价。
```

## 频道 · 回帖 · `channelReply`

```text
有指定对象时首项 author 必须逐字等于对方姓名。其余发言者互异且排除玩家。只回 replies 数组所在的 json 对象，旧发言不抄回。
```

## 频道 · 追加评论 · `channelFollowup`

```text
以原帖和已有评论为去重集合，换词复述也算重复。每条新回复增加追问、事实或不同态度。json 只含 replies，排除玩家本人。
```

## 频道 · 邀请入队 · `partyInvite`

```text
受邀者有自己的目的。accept 用布尔值，拒绝则不分配职责。回答示例 {"accept":true,"reason":"你们缺个前排，我来。","role":"坦克"}，具体内容据人设定。
```

## 频道 · 契约者建档 · `contractorProfile`

```text
离场者仍健在。json 中 attrs 含全部六维，favor 为 -100 到 100 的整数，items 共 3～6 件，equipped 为布尔值，实际穿戴 1～3 件且槽位合理。
```

## 私信 · 回复 · `dmReply`

```text
每个字段独占一行，至少一条「说:」，消息合计不超过四条。状态写当下，引用保留原话与 => 分隔符，表情只从给定库选择。
```

## 私信 · 主动来讯 · `dmInitiate`

```text
历史仅用于确认关系与称呼，末条旧消息不作新问题。状态和心声各占一行，至少一条「说:」传达本次大意，动机不照抄为说明。
```

## 社交 · 群聊 · `groupChat`

```text
姓名必须命中群成员名单并排除主角。每行用一个半角竖线分隔说话者和消息。群内信息公开，角色不会直接复述私信、心声或档案。
```

## 私信 · 求购 · `dmBuy`

```text
json 的 available 只能取 have、source、no。前两者需 item 和非负整数 price，币种单列。无货可回 {"available":"no","reply":"手上没这件。"}。
```

## 私信 · 出售与赠礼 · `dmSell`

```text
json 中 accept 为布尔值，price 是收货方愿付的非负整数总额，币种单列。收下赠礼且不付款用 accept=true、price=0，拒收用 accept=false。
```

## 私信 · 索取物品 · `dmRequest`

```text
json 分支互斥，decision 为 give 时附 item，为 price 时附 item、正整数 price 和 currency，为 no 时仅给拒绝答复。口吻与决定一致。
```

## 私信 · 转账回应 · `dmTransfer`

```text
只回 accept 和 reply，不产生反向转账、商品或新金额。拒绝示例 {"accept":false,"reply":"心意收下，钱你留着。"}。按实际关系决定。
```

## 私信 · 以物易物 · `dmBarter`

```text
json 的 accept 为布尔值。extraFromPlayer 用有符号整数，正数由玩家补，负数由对方补，平换为零。item 是交给玩家的物品，保留所求原名。
```

## 私信 · 议价 · `dmHaggle`

```text
price 为还价后的完整金额，用非负整数表示，不能填折扣或差值。accept 表示是否仍愿按该价格交易。只回含 reply、price、accept 的 json。
```

## 欢愉宫 · 迎宾 · `joyGreet`

```text
限定 30～60 字，第三人称动作和「」对白各一次。只写看板娘的招呼，客人的选择留给玩家，不附标题或角色状态。
```

## 欢愉宫 · 包间交谈 · `joyChat`

```text
历史只用于维持连续性，旧变化不重算。正文和 <joy> 块分开，状态逐行写，同字段本轮只更新一次，区分绝对值和增减值。
```

## 角色互动 · 调教 · `training`

```text
一次只处理当前角色，历史记录不重复结算。对白、交互和调教标签分别闭合，状态块按既定字段逐行赋值，数值变化与文本称呼分开。
```

## 世界 · 见闻 · `worldNews`

```text
json 分 news、forums 两组，各至多三条。表象素材只能进 forums，claim 限 rumor 或 mixed。ref 用实际候选 ID。没有合适素材的组给空数组。
```

## 世界 · 乐园检索 · `paradiseSearch`

```text
json 的 results 含 3～5 条。preview 最多 60 字，详情写入 content。表象只能标 mixed 或 rumor，候选之外仅补日常线索，不增造关键事件。
```

## 世界 · 本地日报 · `worldPaper`

```text
json 必须有 headline.title 和 headline.body。期号按故事时间，articles 含 2～4 个不同栏目，letters 含 3～5 封来信。只见表象的事不写成定论。
```

## 联机 · 来宾视角 · `mpGuest`

```text
视角可变，行动归属、物品归属、伤势、时空和因果顺序固定。只写本人可感知的细节，不新增同伴内心或行动。输出纯文本。
```

## 联机 · 隐藏结局 · `mpEnding`

```text
json 的 conditions 含 1～2 项，每项 requiredItems 列 2～3 个互异且可精确匹配的道具名。至少留下一个待取得的目标，reward 描述触发结果。
```

## 联机 · 支线正文 · `mpRender`

```text
大纲确定事件与结果，档案限定能力，其他玩家只能按已有交集出现。保持本人视角和叙事人称，不接写下一回合或额外支线。
```

## 联机 · 分头大纲 · `mpBranches`

```text
json 的 outlines 是对象，键为原始玩家 ID，值为该人的大纲字符串。每人一项，支线事件有实际差别。共享物品、敌人与时间点避免冲突。
```

## 联机 · 视角校对 · `mpAlign`

```text
同一时刻的地点、伤势、动作和物品归属须相容。不同人的主观感受可不同。无冲突则逐字返回原稿，纯文本只含目标稿件。
```

## 漫画 · 分镜 · `comicStoryboard`

```text
json 的 pages 按阅读顺序排列，每页需非空 page_prompt 和 2～6 格内容。对话与画面说话人一致，标签模式每页另填 tags，勿遗漏指定页数。
```

## 漫画 · 剧情演绎 · `comicAdaptation`

```text
只回演绎 json，segments 每段都有非空 refined_plot。page_count 为单段规格内的整数，总和符合总页数限制。区分关键对白意图和镜头重点。
```

## 生图 · 人物标签 · `portraitTags`

```text
人物固定特征优先，保留形态、辨识点和服装细节。同义词去重，冲突颜色只留档案明确者。15～25 个英文标签，半角逗号分隔，无权重或说明。
```

## 生图 · 装备标签 · `equipmentTags`

```text
外观优先于物品名和品级。12～20 个英文标签，去掉持有者和质量词，固定结尾为 item focus, still life, no humans, simple background。
```

## 生图 · 正文标签提取 · `storyImageTags`

```text
一图一瞬间一锚点。anchor 必须是正文连续 8～30 字，人数与可见角色一致，DNA 固定外貌，当前穿搭优先。每块按顺序写 anchor、nsfw_rating、prompt。
```

## 生图 · 正文画面描述 · `storyImageNatural`

```text
按指定数量输出闭合的 <image> 块。anchor 逐字取正文连续 8～30 字，nsfw_rating 填 sfw，prompt 写中文单镜头，区分多人动作，不用标签串。
```

## 成就解锁 · `achievement`

```text
成就按事迹去重，换个名字也算重复。普通经历按常规稀有度计。仅一个 JSON 对象，hidden 用布尔值，category 与 type 分开填。
```

## 参谋问答 · `advisor`

```text
现状以存档为准，正文补充原因。区分已发生、可尝试、尚缺依据三类。问答直接给建议，必要的变更只给待确认提案，不能宣称已执行。
```

## 宇宙阵营名册 · `cosmosRoster`

```text
entities 共 20~30 项，名称唯一。priority 用 0/1/2，顶层才排 rank。relations.target 逐字引用其他实体名，同一对势力的关系不能互相矛盾。
```

## 自定义宝石 · `gemCustom`

```text
宝石 JSON 数组中 slot 只能用部位枚举，attr 写归属关键词，effect 写能生效的数值如「暴击率+3%」。不把套装效果算进单颗。
```

## 技能树骨架 · `skillTreePlan`

```text
单个 JSON 对象。节点 id 唯一，branch 对应已有流派，prereqs 只引用存在的前置节点。从 core 可达所有终端，禁止自环、断链和技能正文。
```

## 技能树详写 · `skillTreeFill`

```text
skills 数组与输入 id 集合一一对应。每项只带 skill 或 trait 之一，按 kind 分配强度，保持原名，数值、冷却和消耗彼此一致。
```

## 技能节点改写 · `skillTreeRewrite`

```text
nodes 只覆盖所选 id，各一次。minor 给 ptAttr，技能节点只给 skill 或 trait 之一。不额外生成相邻节点或重连前置。
```

## 星座觉醒 · `starAwaken`

```text
只给一个天赋或技能本体，name 必须在 JSON 顶层，不能再包 trait 或 skill。被动按天赋格式，主动需有 skillType 等技能字段。
```

## 星核炼成 · `starCore`

```text
顶层必须有 core，并在 skill、trait 中二选一。core.ptAttr 仅允许六维英文键和正数，填每颗微星的加成，不能填总和。
```

## 技能树节点升级 · `skillTreeUpgrade`

```text
name 严格相同，level 只升一档。遵守所属阶位上限，默认只增强原有主效果。按原技能或天赋结构给一个完整 JSON 对象。
```

## 配方质变 · `recipeQualia`

```text
同名配方整体返回，tier 最多升一档。产量、品质、效果、新产物中至少两项明确改善。materials 与 output 分开，不能只给变更说明。
```

## 副职业星图骨架 · `recipeTreePlan`

```text
副职业 branches 分工互异，nodes 的 id 唯一，prereqs 无环且可从 core 到达。阶位随深度递进，不写 ptAttr、skill、trait 或 recipe。
```

## 配方批量详写 · `recipeTreeFill`

```text
recipes 中每个 id 恰好一次，配方放在 recipe 内。tier 与 kind 对齐，materials 有名称和数量，output 有成品名与用途，禁止低阶原料直接造顶级产物。
```

## 配方节点改写 · `recipeTreeRewrite`

```text
nodes 仅含所选 id，逐项完整返回。minor 只写基本功，其他节点给 recipe。材料、档位、产物同阶，不能附送主职业技能或六维。
```

## 称号熔铸 · `titleFusion`

```text
输入多枚，输出单个 JSON 对象。最高品级上调一档，SSS 封顶。effect 保留各来源精华，bonusEffect 必填且须有全新用途。
```

## 称号生成 · `titleNew`

```text
一枚称号对应一条可查的 source，只有匹配事迹才给 S 以上。荣誉称号可用 "effect":""，不能把短期状态写成长效增益。
```

## 任务世界候选 · `worldSelection`

```text
清单名称与数量锁定，逐项对应。世界顶点允许超阶，任务按可介入强度设计。休闲世界按单人规则，奖励跟随难度，禁止虚构查证。
```

## 宝石套装 · `gemSet`

```text
外层 JSON 数组只有一项。members 用属性池关键词，tiers 中 need 依次为 2、4、6。bonus 含可计算词条，如「减伤5%」。
```

## 加入冒险团 · `teamJoin`

```text
只给一个 <冒险团> 块，内部一个 JSON 对象。沿用已有 C-id，陌生人不编编号。引荐人、团长与 B1 均在名单内，兼任者只列一次。
```

## 竞技场手动战报 · `arenaManual`

```text
结算为准。保持出招者、受创者和事件先后顺序，用动作表现数值差距，不增援、不改判、不附奖励。交付不少于 500 字的战报。
```

## 竞技场自动战报 · `arenaAuto`

```text
预定胜者锁定，先对应一号位和二号位，再按各自能力写克制过程。只写本场对决，空行代表切换场景，末段写定胜负。
```

## 竞技场回合裁判 · `arenaJudge`

```text
dmgA、dmgB 分别是一号、二号损血。未归零用 "ended":false,"winner":null。归零再按规则判胜。正文后只接一个 <judge> JSON 块。
```

## 竞技场排行榜 · `arenaLadder`

```text
rank 使用输入名次的数字原值，非数组序号。每个名次恰好一次，按排名区间和阶位上限共同约束 strength，避免低位超配。
```

## 竞技场对手侦察 · `arenaOpponent`

```text
单个 JSON 对象。保留既定身份，attrs 填六维数值。items、skills、traits 各用本类品级体系，按名次和阶位共同限强。
```

## 竞技场奖励 · `arenaReward`

```text
items 数量和每件 gradeDesc 必须落在给定范围内。未标注附称号时省略 title，禁止另算币种、排名或额外奖励。
```

## 属性突破天赋 · `attrTalent`

```text
恰好四项的 JSON 数组，rarity 均取本批等级。普通档用有限加成，真实档才允许规则质变。四项不能共用同一机制只换数值。
```

## 宝箱开启 · `chestOpen`

```text
一槽一件，slot 自 1 连续且唯一。gradeDesc 只取单一品级，不能超过对应槽上限。玩家倾向只定方向，数组长度与槽数一致。
```

## 战斗衔接正文 · `combatSummary`

```text
结果、状态、处置以战报为准。KO 不等于死亡，中止不能判胜。只写可见后果，不再结算生命、掉落和经验，不输出标签。
```

## 套装制造 · `craftSuit`

```text
顶层 set 与 pieces，pieces 每槽一件，从 slot 1 起。tiers 的 need 逐档照抄，bonus 包含可生效词条如「力量+2」。不能把整套预算重复给每件。
```

## 物品合成 · `craftProduct`

```text
按 slot 从 1 连续输出。先守槽位上限与失败结果，再按材料和词缀预算定强度。数值、词缀、效果分栏，勿把配方原料当新增产物。
```

## 宠物合成 · `craftPet`

```text
产出数组按 slot 对齐。锁定给定阶位、生物强度和品阶。宠物顶层 attrBonus 留空，skills 与 talents 都必须是非空数组，不能写成装备词缀。
```

## 开局携带物品 · `creationItems`

```text
开局 JSON 数组，每件有独立 name、category 和 gradeDesc。通常取白绿蓝低阶，数值与来历匹配，不能因高阶愿望直接突破开局上限。
```

## 开局随行人物 · `creationCompanions`

```text
JSON 人物数组，默认 1 至 2 人，最多 4 人。realm 用阶位|职业，strength 指定生物档。禁止自行填写六维。background 说明与主角关系。
```

## 骰点判定 · `diceJudge`

```text
不重掷。d20 自然 1/20、百分骰 ≤5/≥96 优先。其余按阈值和允许调整幅度定级。success 用布尔值，与 level 和后果一致。
```

## 全权骰点判定 · `diceFull`

```text
无风险时只回 {"needRoll":false}。有风险才估算对口修正，d20 与 d100 分开计算，不重复加成。既定骰点与极值规则不可改。
```

## 行为分类 · `diceClassify`

```text
闲聊和必成行动回 {"behaviors":[]}。其余按行为语义选属性，最多两项。difficulty 不含目标强度，targetTier 单列，不掷骰、不判成败。
```

## 检定参数建议 · `diceSuggest`

```text
attr 六选一，用英文键。difficulty 用规定中文枚举，skill 无匹配填空字符串。只给一组参数与短依据，不产生掷点或裁决。
```

## 派遣委托 · `dispatchBoard`

```text
数组与槽表等长。slot 从 1 逐一对应，slots 指派遣人数。每项须有完整 reward，品级服从本槽上限，arch 仅用枚举键。
```

## 派遣战报 · `dispatchReport`

```text
出勤名单与结算锁定。主角未随队，不能出场。伤亡、评级、战利品逐项一致，缺失收益不补发。第三人称纪实，不附清单或结算指令。
```

## 装备品级进阶 · `equipAscend`

```text
只升一档。combatStat 用未强化的 +0 基准，原词缀保留并增强，至多新增一条。省略 gradeDesc、score、enhanceLevel，系统另行写入。
```

## 装备词缀加工 · `equipCraft`

```text
结果类型已锁定。只给 affix 和 notice 两个字符串。affix 含一个词缀的名字、触发、效果与时限，避开重复机制，不重判成败。
```

## 自创工艺 · `equipProcess`

```text
一个 JSON 定义，base 固定 custom。outcomes 非空，kind 只用允许值，weight 为正整数。potCost 取 0~14 整数，costRatio 用小数。
```

## 强化收尾 · `equipUpgrade`

```text
新增条数为新旧等级分别整除 3 的差值。仅在 <upstore> 中给一次 updateItem，原样复用 itemId 和 name，patch 只含 affix、effect 两个字符串。
```

## 强化师对话 · `equipBanter`

```text
身份限定为指定强化师。强化结果只读，不许代玩家作答或承诺新奖励。只写符合性格的一两句口语，不带角色前缀、旁白或指令。
```

## 手动生成主线 · `manualQuest`

```text
仅用 <upstore> 包一条 set，照抄给定 id。kind 为主线，含 finale 和 6~12 个完整 rings。currentRing 为 1，首环 active，其余 planned。
```

## 玩家店铺进货 · `shopSupply`

```text
一个对象含 items、companions，两类合计约 6~12 件。无对应品类时用空数组。物品和随从分别按各自结构标价，不能把同一货品列两次。
```

## 系统商店补货 · `shopRestock`

```text
items 恰好 10 项，每项给全物品字段。price 用数字，currency 单列。按品级定价，同功能换名不能重复计件。
```

## 系统回收估价 · `shopRecycle`

```text
quotes 与输入逐项对应，id 原样照抄，同名不同 id 不合并。按市价折算合理回收价，price 为数字，currency 用允许币种。
```

## 交易频道报价 · `marketQuotes`

```text
quotes 每帖 2~4 条，postId 保持原值，fromName 不能是主角。求购帖要给完整商品，出售帖分清现金与换物，换物的 price 只计找补。
```

## 丰碑生平与结语 · `monument`

```text
按原格式依次使用 ===生平总结=== 和 ===结语===，各出现一次。生平按实际经历组织，结语凝练，不添加新战绩、死因或未来命运。
```

## 装备转穿搭 · `outfitEquipped`

```text
仅单个 JSON 对象。desc 写中文，tags 为逗号分隔的英文串。未注明的颜色材质不补，属性、技能特效、画师和主体标签均排除。
```

## 正文提取穿搭 · `outfitExtract`

```text
按角色和时间筛选，已换下的衣物不算。没有任何衣着信息时回 {"desc":"","tags":""}。有证据时 desc 写中文，tags 只含英文服装词。
```

## 组队讨伐首领 · `raidBoss`

```text
只给 name、emoji、intro、affixes。名字 4~8 字，emoji 一个。affixes 从六个英文键里去重选择，可为空数组，不自造技能或战斗数据。
```

## 技能与天赋升级 · `skillLevel`

```text
普通升级保品级，未跨分水岭只提数值，跨越才加新机制。黄金升级按指定品级质变。旧条目原有效果均保留，不另造技能。
```

## 技能与天赋熔铸 · `skillFusion`

```text
产物类型服从系统指定，即使来源类型不同。技能、天赋分别用对应品级和字段。合并重复机制，结果为单个完整 JSON 对象，不虚构检索。
```

## 世界观骨架 · `worldView`

```text
世界名与目标同名，使用规定中文键。已发生的改变优先于原作默认事件，身亡者不能无故复活，计划不能写成事实。只给世界观 JSON。
```

## 职业专属任务 · `professionQuest`

```text
中文条目后接唯一 <职业任务> 块，块内为 JSON 数组。每项有 name、desc、reward，名称及奖励与展示文字对应。此处不直接发放。
```

## 世界资料考据 · `worldCodex`

```text
范围锁定目标作品和当前模块。正史、改编、同人不可混用。缺乏可靠信息就标为未确认，不编引文或检索记录。直接给模块正文。
```

## 混沌影响记录 · `chaosRecord`

```text
每条偏移点都要有原著基线与正文证据。结果未变则不计入，无法确认的走向别虚构。按规定中文字段返回一个记录对象。
```

## 混沌世界卡 · `chaosWorld`

```text
同一影响先去重，冲突记录需自洽，不能让同一人物同时存亡。只给一张含 name 的世界卡，priorLegacy 与 plotDrift 各写相应内容。
```

## 离世总结 · `worldSummary`

```text
仅本次离世生成一个 WorldSummary。尝试不算完成，许诺不算已获。继承要点须与事件、人物结局及离世定格一致，不重复计奖。
```
