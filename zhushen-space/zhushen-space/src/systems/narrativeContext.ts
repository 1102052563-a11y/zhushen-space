import { checkNarrativeSignal } from './narrativeRequest';
import { OUTLINE_GEN_RULE, OUTLINE_FOLLOW_RULE, CAST_BRIEF_RULE, CAST_BRIEF_FOLLOW_RULE } from '../promptRules';
import { useFaction } from '../store/factionStore';
import { panelSummary } from './panelHistory';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { getPrompt, renderPrompt, usePromptOverride } from '../store/promptOverrideStore';
import { useSettings } from '../store/settingsStore';
import { drainSceneNotices, drainGrowthNotices, drainFacilityGranted } from './allocNotice';
import { narrativeLangDirective } from './apiChat';
import { buildBioInjection } from './bioCycle';
import { buildCastHintInjection } from './castHint';
import { buildChannelBuzzInjection } from './channelBuzz';
import { applyCustomInjects } from './customInject';
import { parseLegacyRelations, buildDiplomacyInjection } from './diplomacy';
import { buildEconomyInjection } from './economy';
import { clearFacilityLog } from './facilityBridge';
import { buildInlineCommInjection } from './inlineComm';
import { buildPartyProfiles, mpNarrativeRule } from './mpSnapshot';
import { buildFameInjection } from './paradiseFame';
import { buildPlotGuardInjection } from './plotThreads';
import { expandPromptText, makePromptExpandCtx } from './promptExpand';
import { buildFanficInjection, buildFactInjection, buildCosmosInjection, buildPlayerCoreInjection, buildWorldTimeInjection, buildQuestInjection, buildFacilityInjection, buildCanonWorldInjection, buildSuxiaoTrackInjection, buildOutfitInjection } from './promptInjections';
import { buildRelationGraph } from './relationGraph';
import { buildReputeInjection, defaultRepute } from './reputation';
import { buildRumorInjection } from './rumor';
import { takeSkillUpNote } from './skillUpgrade';
import { detectCircles, buildCircleInjection } from './socialCircle';
import { buildArcInjection } from './storyArc';
import { passActiveWhen } from './promptConditions';
import { ensureWorldDetailFor, buildWorldDetailInjection } from './worldDetail';
import type { NarrativePlan } from './narrativeSources';
import type { NarrativeRecall } from './narrativeRecall';
import type { NarrativeOptions } from './turnSubmission';

type SystemMessage = { role: 'system'; content: string };
type Settings = ReturnType<typeof useSettings.getState>;

interface StoryRequest {
  userText: string;
  opts: NarrativeOptions;
  narrateOnly: boolean;
  mvu?: boolean;
  lastNarrative: string;
  npcIds: ReadonlySet<string>;
  setGrants(names: string[]): void;
  currentWorldRumors(): Parameters<typeof buildRumorInjection>[0];
}

/** 检索完成后再消费一次性通报；附加人物信息共用本轮已选名单。 */
export function storyNotices({ userText, opts, narrateOnly, mvu, npcIds, lastNarrative, setGrants, currentWorldRumors }: StoryRequest) {
  // 本回合细纲（玩家已确认·细纲功能）：作为「最高优先·必须遵循」的正文骨架深注入。仅真实正文调用时注入（细纲生成自身/分头草稿不注入）。
  let outlineBlock: { role: 'system'; content: string }[] = [];
  if (!narrateOnly && opts.outline && opts.outline.trim()) {
    // 细纲里若带了 <立场简报>（castBrief 开时 CAST_BRIEF_RULE 会要求它产出），补一条"怎么用简报"的正文侧规则：
    //   锁人格不锁语言、上限不是配额、内心不得写成旁白——否则正文会把简报当剧本照抄、或让名单上每人轮流发言。
    const outlineHasCast = /<立场简报>/.test(opts.outline);
    outlineBlock = [{ role: 'system' as const, content: `${OUTLINE_FOLLOW_RULE}${outlineHasCast ? `\n\n${getPrompt('CAST_BRIEF_FOLLOW_RULE', CAST_BRIEF_FOLLOW_RULE)}` : ''}\n\n<本回合细纲>\n${opts.outline.trim()}\n</本回合细纲>` }];
  }

  // 正文输出语言：仅当界面=越南语且「演化内容用当前语言生成」开关开时，注入「正文散文/对白/名称用越南语，
  //   结构/字段/枚举/模块标题/数字保持中文」指令（深注入·紧贴输入前·高优先）。中文/英文一律返回 '' → 不注入，正文保持原样，不影响其他语言正常使用。
  const _langDir = narrativeLangDirective();
  const langDirBlock: { role: 'system'; content: string }[] = _langDir ? [{ role: 'system' as const, content: _langDir }] : [];

  // 前置须知（注入正文最深处·紧贴输入前·一次性）：① 玩家常驻「前置提示词」(设置里可编辑) ② 本回合「场外操作」通报
  //   （手动加点/合成/强化/花费货币…由前端确定性结算，正文看不到 → 注入告知，防"花到5000正文却记10000"OOC）。
  //   仅真实发送(非 narrateOnly 草稿)时消费场外通报；两者皆空则整块不注入。
  let preludeBlock: { role: 'system'; content: string }[] = [];
  if (!narrateOnly) {
    const preludeTxt = renderPrompt((useSettings.getState().preludePrompt || '').trim());
    const sceneNotices = drainSceneNotices(useItems.getState().currency as unknown as Record<string, number>);
    clearFacilityLog();   // P4·洞察设施区：上一窗口的设施动作已随上回合快照定格，新回合从零记（与通报 drain 同窗口）
    const parts: string[] = [];
    if (preludeTxt) parts.push(`【玩家常驻前置提示词】\n${preludeTxt}`);
    const panel = panelSummary(useItems.getState().panelEvents);
    if (panel && !mvu) parts.push(panel);
    if (sceneNotices.length) parts.push(`【本回合·场外操作（均已由前端确定性结算完成）】\n${sceneNotices.join('\n')}`);
    if (parts.length) preludeBlock = [{ role: 'system' as const, content:
      `<前置须知>\n（最高优先·深度最深的前置须知。其中「场外操作」均已由前端确定性结算完成——你只需**知晓并让后续正文与之保持一致**：货币/物品/点数的最新数值一律以此为准；**切勿据此另行生成奖励/结算、勿质疑、勿重复播报**。「玩家常驻前置提示词」请始终遵循。）\n${parts.join('\n\n')}\n</前置须知>` }];
  }

  // 社交圈：从关系图谱现算社区（零 API·零存档），只注入**名字在近期文本里出现过**的那 1~2 个圈。
  // 价值不在"多一个面板"，而在给 AI 一条可判定的信息传播边界：圈外的事不会自己传进来。
  const circleBlock: { role: 'system'; content: string }[] = (() => {
    try {
      if (npcIds.size < 2) return [];
      const g = buildRelationGraph(Object.values(useNpc.getState().npcs).filter(n => npcIds.has(n.id)), {
        playerName: usePlayer.getState().profile.name || '主角',
        playerTier: usePlayer.getState().profile.tier,
        favorEdges: false,   // 好感边是"主角对某人"的私人关系，不代表两人同圈
      });
      const recent = `${lastNarrative ?? ''}\n${userText}`.slice(-3000);
      return buildCircleInjection(detectCircles(g.nodes, g.edges), recent);
    } catch { return []; }
  })();

  // 势力外交：本世界在场势力之间的八级格局。只在有结构化关系时出块（老档 relations 是自由文本，parse 得出才算）。
  const diploBlock: { role: 'system'; content: string }[] = (() => {
    try {
      const rows = Object.values(useFaction.getState().factions)
        .filter((f) => f.inCurrentWorld && !f.isDestroyed && f.name)
        .map((f) => ({ name: f.name, edges: parseLegacyRelations(f.relations) }));
      const txt = buildDiplomacyInjection(rows);
      return txt ? [{ role: 'system' as const, content: txt }] : [];
    } catch { return []; }
  })();

  // 市井流言：只把「街面上在传什么」喂进正文，**真相不喂**——NPC 因此可能基于错误信息说话/行动，
  // 这正是传闻系统的价值所在（真相只进演化阶段与玩家面板）。够不上「局部焦点」的不占预算。
  const rumorBlock: { role: 'system'; content: string }[] = (() => {
    try {
      const txt = buildRumorInjection(currentWorldRumors());
      return txt ? [{ role: 'system' as const, content: txt }] : [];
    } catch { return []; }
  })();

  // 星图习得（★需入戏交代·与"仅知晓"的场外操作不同）：玩家刚在技能树点亮的技能/天赋 → 让正文用一小段叙述交代主角"如何"习得，治"职业和正文没关联·各玩各的·不知道怎么获得技能"
  let growthBlock: { role: 'system'; content: string }[] = [];
  if (!narrateOnly) {
    setGrants(drainFacilityGranted());   // 本回合设施(开箱/合成)确定性发放并入库之物 → 供物品阶段抑制重复 createItem（防"开箱后正文又生成一批"）
    const gn = drainGrowthNotices();
    if (gn.length) growthBlock = [{ role: 'system' as const, content:
      `<本回合成长·需入戏交代>\n（下列是玩家刚通过面板完成、已由前端确定性发放/入库的【成长或获取】事件。请在本回合正文里用一小段【自然、简短】的叙述把它们交代进剧情：技能/天赋类写主角是**如何习得/觉醒**的——顿悟、苦修有成、传承共鸣、危机中突破、名师点拨皆可；开箱、合成、强化等已经结束，只写结果带来的反应或后续，严禁重演操作、再次扣费或发奖。贴合当前情境与主角处境，让"变强/获得"有来处、有画面，与主角身份呼应。**别逐条罗列、别报数值、别喧宾夺主、勿重复发放**，几笔带过、重在把面板操作和剧情连起来。）\n${gn.join('\n')}\n</本回合成长·需入戏交代>` }];
  }
  return { outlineBlock, langDirBlock, preludeBlock, circleBlock, diploBlock, rumorBlock, growthBlock };
}

interface BaseContext {
  userText: string;
  plan: NarrativePlan;
  recall: NarrativeRecall;
  buildWorldviewInjection(): SystemMessage[];
  signal: AbortSignal;
}

interface OutlineContext extends BaseContext {
  settings: Pick<Settings, 'outlineWordTarget' | 'outlinePrompt' | 'outlineBias'>;
  buildCastBlock(userText: string, npcIds: ReadonlySet<string>): string;
}

/** 细纲有单独的系统指令和完整世界详情，不构造正文专属的规则、通报或调试副本。 */
export async function assembleOutline({ userText, plan, recall, buildWorldviewInjection, signal, settings, buildCastBlock }: OutlineContext) {
  checkNarrativeSignal(signal);
  const { recent, memory, structRest, structPlayer } = recall;
  const { worldInfoText, wbDepthInjections, blocks: { depthInjections } } = plan;
  await ensureWorldDetailFor(useMisc.getState().worldName || '');
  checkNarrativeSignal(signal);
  const wt = settings.outlineWordTarget || 0;
  const wtLine = wt > 0 ? `约 ${wt} 字（可上下浮动约 10%）` : '贴合本回合体量自行把握（一般 1500~2500 字，重头戏可更长）';
  const outlineBase = renderPrompt(settings.outlinePrompt?.trim() || OUTLINE_GEN_RULE).replace('{{wordTarget}}', wtLine);
  const outlineBiasTxt = (settings.outlineBias || '').trim();   // 「创作偏好/倾向」·追加在内置提示词后·只改内容侧重不动格式
  // 角色立场简报：**追加**在细纲提示词后（代码注入铁则）——玩家把 outlinePrompt 整段自定义了也照样生效。
  // 细纲仅补所选角色的立场，不允许额外扩充名单。
  const outlineCast = buildCastBlock(userText, recall.npcIds);
  const outlineSys = outlineBase
    + (outlineBiasTxt ? `\n\n【本作者的创作偏好 / 细纲倾向（务必遵循——但**只影响"这一拍写什么、往哪偏、侧重什么、什么调性"**；绝不改变上面规定的输出格式/层级/字段/结构）】\n${outlineBiasTxt}` : '')
    + (outlineCast ? `\n\n${getPrompt('CAST_BRIEF_RULE', CAST_BRIEF_RULE)}` : '')
    + (worldInfoText ? `\n\n<世界书信息>\n${worldInfoText}\n</世界书信息>` : '');
  const outlineDepth = [...depthInjections, ...wbDepthInjections].sort((a, b) => b.depth - a.depth).map((inj) => ({ role: inj.role, content: inj.content }));
  const outlineHistory = [
    ...recent,                                       // 最近原文楼层
    ...memory,                                       // <剧情记忆>
    ...structRest,                                   // <人物与物品>
    ...(outlineCast ? [{ role: 'system' as const, content: outlineCast }] : []),   // 本回合已选人物的立场
    ...buildPlayerCoreInjection(),                   // <主角核心>
    ...buildOutfitInjection(recall.npcIds),                       // <钦定穿搭>（细纲/规划层同样要认穿搭）
    ...buildWorldTimeInjection(),                    // <当前时空>
    ...buildBioInjection(),                          // 🌸 生理周期底色（细纲/规划层同样要认状态）
    ...buildQuestInjection(true),                    // <当前任务>（细纲生成=规划层·任务线仅作背景参考）
    ...buildCosmosInjection(),                       // <万族态势>
    ...buildFanficInjection(),                        // <同人设定·已锁定>
    ...buildFactInjection(),                          // <事实锚点·已锁定>
    ...structPlayer,                                 // <主角相关资料>
    ...outlineDepth,                                 // 世界书/预设 position=4 深度注入（纯信息）
    ...buildWorldviewInjection(),                     // <本世界·世界观骨架>
    ...buildWorldDetailInjection({ mode: 'full' }),   // <本世界·世界详情·完整版> 细纲=规划层：拿全档案（含后续阶段+隐藏剧情）做全局规划，正文只拿分层节选——规划者知全局、叙事者只知眼前
    ...buildCanonWorldInjection(),                    // 🛤 <原著路线·本站剧本>（细纲规划也须感知原著惯性）
    ...buildSuxiaoTrackInjection(),                   // 🛤 <苏晓轨道>
    { role: 'user' as const, content: userText },
  ];
  return { system: outlineSys, history: outlineHistory, effectivePrefill: '', prefilledOpenThink: false };
}

interface StoryContext extends BaseContext {
  settings: Pick<Settings, 'skipNarrativeThinking' | 'forceNarrativeThinking'>;
  narrateOnly: boolean;
  notices: ReturnType<typeof storyNotices>;
  turn: number;
  takeMindflow(): Promise<string> | null;
}

/** 等待超时后不再追加这次推演。已取得结果或取消时释放定时器。 */
async function readMindflow(pending: Promise<string> | null, signal: AbortSignal): Promise<SystemMessage[]> {
  if (!pending || signal.aborted) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void;
  const timeout = new Promise<string>(resolve => {
    cancel = () => resolve('');
    timer = setTimeout(cancel, 20000);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    const content = await Promise.race([pending, timeout]);
    return content ? [{ role: 'system', content }] : [];
  } catch { return []; }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel!);
  }
}

export async function assembleStory(input: StoryContext) {
  const { userText, plan, recall, narrateOnly, notices, buildWorldviewInjection, signal, turn } = input;
  checkNarrativeSignal(signal);
  const { budget, blocks, guidanceBlock, wbDepthInjections, matchCtx } = plan;
  const { sysPrompt, examples, prefill, depthInjections, tail, worldbook } = blocks;
  const { recent, memory, structRest, structPlayer } = recall;
  const { outlineBlock, langDirBlock, preludeBlock, circleBlock, diploBlock, rumorBlock, growthBlock } = notices;
  const { skipNarrativeThinking, forceNarrativeThinking } = input.settings;
  const effectivePrefill = skipNarrativeThinking
    ? ('</think>\n' + (prefill ?? '')).trimEnd()
    : (forceNarrativeThinking && !/^\s*<think\b/i.test(prefill ?? ''))
      ? ('<think>\n' + (prefill ?? '')).trimEnd()
      : prefill;
  // 本轮是否以「<think> 开标签」预填充（强制思维链 / 预设自带 <think> prefill）——供流式期间把思考隐藏、只显示 </think> 之后的正文
  const prefilledOpenThink = /^\s*<think\b/i.test(effectivePrefill || '');
  const mpPartyBlock = buildPartyProfiles();   // 联机房主：同行真人队友档案(技能/天赋/职业/装备/性格/外观/种族)
  // 分头三段式渲染(narrateOnly)：只写本人这一支，压过"分别回应每个人"的多人规则——否则每人都写全全部支线→彼此版本冲突
  const mpRuleBlock = narrateOnly
    ? '【分头三段式·只写你自己这一支（最高优先，压过多人正文规则）】本回合请**只写【你操控的主角本人】这一条支线的完整正文**：聚焦你自己的所见、所历、所感，写满字数。**绝对不要**代写、附上、或另起段落去写其他队友的独立支线（例如「【分头行动·XX的独行支线】」那种段落）——他们各自会用自己的 AI 生成自己那份。提到其他队友时只写"你这一侧此刻能看到/知道的"，不要替他们叙述其独处时发生了什么，更不要擅自决定你俩是否汇合（严格以你收到的行动大纲为准）。'
    : mpNarrativeRule();        // 联机专用正文规则（建房时房主可选启用）
  const skillUpNote = narrateOnly ? '' : takeSkillUpNote();
  // 世界详情库 ·剧情 档案预取：在任务世界才拉（首回合下载 manifest+分片 ~几百KB，之后内存缓存秒回；超时 5s 放行本回合、下回合再试）
  await ensureWorldDetailFor(useMisc.getState().worldName || '');
  checkNarrativeSignal(signal);
  const mindflowMsgs = narrateOnly ? [] : await readMindflow(input.takeMindflow(), signal);
  checkNarrativeSignal(signal);
  const worldDetails = buildWorldDetailInjection({
    ctxText: [...recent.slice(-3).map((m) => m.content), userText].join('\n').slice(-4000),
    maxScale: budget?.maxWorldScale,
  });
  const depthBlock = ({ depth, role, content }: (typeof wbDepthInjections)[number]) => ({ depth, message: { role, content } });
  const presetBlocks = depthInjections.map(depthBlock);
  const bookBlocks = wbDepthInjections.map(depthBlock);
  const depthBlocks = [...presetBlocks, ...bookBlocks].sort((a, b) => b.depth - a.depth).map(x => x.message);
  const history = [
    ...examples,
    ...(worldbook && !worldbook.post ? [{ role: worldbook.role, content: worldbook.content }] : []),   // <世界书> marker 在前历史 → 楼层前（罕见，ST 预设）
    ...recent,                                       // 最近原文楼层（与 system+示例 一起构成「稳定前缀」→ 利于 DeepSeek 等前缀缓存命中）
    // ↓↓ 缓存优化（2026-06-23）：把每回合都变的「记忆/档案/世界书」从聊天记录之前挪到之后——
    //    放在稳定前缀外、贴近生成处；既让长前缀可缓存（命中↑成本/延迟↓），又因「贴近生成」对相关性更好。
    ...memory,                                       // <剧情记忆> system 块（如有）
    ...structRest,                                   // <人物与物品>档案
    ...(mpRuleBlock ? [{ role: 'system' as const, content: mpRuleBlock }] : []),     // <联机正文规则>
    ...(mpPartyBlock ? [{ role: 'system' as const, content: mpPartyBlock }] : []),   // <同行队友>
    ...buildPlayerCoreInjection(),                    // <主角核心>
    ...buildOutfitInjection(recall.npcIds),                        // <钦定穿搭> 👗衣柜权威穿搭+AI换装指令（正文/生图同源）
    ...buildWorldTimeInjection(),                     // <当前时空>
    ...buildBioInjection(),                           // 🌸 在场角色生理周期底色（可选模块·默认关·空=零token）
    ...buildQuestInjection(!!(guidanceBlock.length || outlineBlock.length)),   // <当前任务>（本回合有剧情指导/细纲→任务线让位给它）
    ...buildCosmosInjection(),                        // <万族态势>
    ...buildFacilityInjection(),                      // <设施近况> 产业（长期足迹·全空不出块）
    ...buildInlineCommInjection(),                    // 📨 <乐园终端·主动来讯> 离场白名单NPC可附<通讯>意图块（开关+冷却+名单空=零块）
    ...buildFanficInjection(),                        // <同人设定·已锁定>
    ...buildFactInjection(),                          // <事实锚点·已锁定>
    ...structPlayer,                                 // <主角相关资料> 浅注入：紧贴最近正文/用户输入
    ...(skillUpNote ? [{ role: 'system' as const, content: skillUpNote }] : []),   // 技能升级·一次性结算通知（仅告知点数已用掉）
    ...guidanceBlock,                                // <剧情指导> 本回合写作建议
    ...buildArcInjection(),                          // 🧭 <故事弧线> 当前拍幕后指令（借鉴story-oracle·缓存注入零额外调用·过拍/退出即撤）
    ...(worldbook && worldbook.post ? [{ role: worldbook.role, content: worldbook.content }] : []),   // <世界书+RAG> 无 marker → 楼层后（稳定前缀外·缓存友好）；marker 后历史亦此
    ...tail.map((t) => ({ role: t.role, content: t.content })),   // <后历史预设块> chatHistory marker 之后的预设块（破限/格式/规则等）→ 真实楼层之后（仿 fanren post-history）
    ...depthBlocks,
    ...buildWorldviewInjection(),                     // <本世界·世界观骨架> 当前所在世界的世界志 → 就近注入（正文最深处）
    ...worldDetails,   // <本世界·世界详情> 分层注入：常驻核心+进度门控剧情线+按近期正文打分的相关节选（切入点不注；ctx=最近楼层+本回合输入）
    ...buildCanonWorldInjection(),                    // 🛤 <原著路线·本站剧本> 原著时间轴/规则/任务参照 + 原著惯性铁则（仅模式开启且身在站内）
    ...buildSuxiaoTrackInjection(),                   // 🛤 <苏晓轨道> 同世界猎杀者白夜的状态卡 + 演绎铁则
    ...buildPlotGuardInjection(turn), // <伏笔催收>+<世界真相·重申> 按回合追踪未决线索+ 周期真相强化（见 systems/plotThreads）
    ...buildFameInjection(),                          // <乐园声望> 跨世界名声（竞技场/烙印/深渊/团/历次通关的纯派生汇总·见 systems/paradiseFame）
    ...buildReputeInjection(usePlayer.getState().profile.repute ?? defaultRepute(), useMisc.getState().worldName || ''),   // <本世界名声> 四维·不同圈子看不同维度（见 systems/reputation）
    ...circleBlock,                                   // <社交圈> 关系图谱的社区检测派生层：谁和谁消息互通 + 防超距（见 systems/socialCircle）
    ...buildEconomyInjection(useMisc.getState().economy),   // <本世界经济> 相位/大宗行情/经济事件 → 物价与生计描写有依据（见 systems/economy）
    ...diploBlock,                                    // <势力外交> 本世界势力间的八级格局 + 玩家可用的调解/挑拨/代行杠杆（见 systems/diplomacy）
    ...rumorBlock,                                    // <市井流言> 只给"街面上在传什么"，**不给真相** → NPC 可基于错信息行动（见 systems/rumor）
    ...buildChannelBuzzInjection(),                   // 📡 <广场舆论> 公共频道热帖氛围（借鉴Zsd论坛·仅氛围参考+禁续写双护栏·0条=零块·见 systems/channelBuzz）
    ...buildCastHintInjection(3, recall.npcIds),                      // <角色动向提示> 轨道A 后台织出的"谁可能回来/谁刚走"→ 导演提示（背景事实非剧本·见 systems/castHint）
    ...mindflowMsgs,                                  // 🫀 <角色心流·导演注> 逐角色独立推演的第一人称心流（借鉴SoulLink·默认关·fail-open·见 systems/mindflow）
    ...preludeBlock,                                  // <前置须知> 玩家常驻前置提示词 + 本回合场外操作通报 → 最深处·紧贴输入前（深度最深·权重最高）
    ...growthBlock,                                    // <本回合成长·需入戏交代> 玩家刚点亮的星图技能/天赋 → 正文叙述主角如何习得（治职业与正文脱节）
    ...outlineBlock,                                   // <本回合细纲> 玩家确认的施工蓝图 → 最深处·最高优先，正文严格遵循（细纲功能）
    ...langDirBlock,                                   // 【输出语言＝越南语】仅界面=越南语+开关开时注入（正文散文/名称用越南语·结构枚举保持中文）；其他语言此块为空
    { role: 'user' as const, content: userText },
    ...(effectivePrefill ? [{ role: 'assistant' as const, content: effectivePrefill }] : []),   // 末尾预填充（prefill 块 / 跳过思维链）
  ];
  const inputAndPrefill = history.slice(effectivePrefill ? -2 : -1);

  // 🎯 自定义注入（预设中心·P1·借鉴 ST-PT @INJECT 思想）：玩家条目按位置插入最终 history。
  //   最后一步应用、与预设内部 injection_position/order 体系不混算；prefill 由 protectTail 保住末位；
  //   activeWhen 不满足 / 内容展开为空 / 正则未命中 = 该条静默跳过。细纲(isOutline)走自己的 outlineHistory，不受影响。
  try {
    const _injList = usePromptOverride.getState().injects ?? [];
    if (_injList.some((j) => j && j.enabled)) {
      const _injCtx = makePromptExpandCtx({
        user: usePlayer.getState().profile?.name || '主角',
        char: usePlayer.getState().profile?.name || '主角',
        lastUserMessage: userText,
        seedContent: matchCtx,   // seed: 口径与世界书激活一致（输入+近10楼）
      });
      applyCustomInjects(history, _injList, {
        expand: (t) => expandPromptText(t, _injCtx, false, true),   // 玩家文本：不清残留+未知变量原样保留
        cond: (x) => passActiveWhen(x, _injCtx.conditions),
        protectTail: effectivePrefill ? 1 : 0,
      });
    }
  } catch (e) { console.warn('[自定义注入] 应用失败（忽略·不阻断正文）', e); }
  budget?.fit(sysPrompt, history, recent, {
    '示例': examples, '剧情记忆': memory, '主角档案': structPlayer, '人物与物品': structRest, '世界详情': worldDetails,
    '剧情规划': [...guidanceBlock, ...outlineBlock],
    '玩家输入与预填': inputAndPrefill,
    '预设深度注入': presetBlocks.map(x => x.message),
    '世界书与检索': bookBlocks.map(x => x.message),
  });
  return { system: sysPrompt, history, effectivePrefill, prefilledOpenThink };
}

export type ModelContext = Awaited<ReturnType<typeof assembleStory>> | Awaited<ReturnType<typeof assembleOutline>>;
