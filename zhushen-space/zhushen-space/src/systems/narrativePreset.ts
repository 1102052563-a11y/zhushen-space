import {
  ABYSS_LOCK_RULE, ATTR_POINT_AUTHORITY_RULE, ATTR_POWER_CODEX, buildPerspectiveRule,
  CANON_STRENGTH_NO_SCALE_RULE, COMBAT_SKILL_NUMERIC_RULE, DISPOSITION_STAGE_RULE, EDIT_LANGUAGE_RULE,
  EQUIP_CODEX, FRONTEND_ENHANCE_NO_NARRATE_RULE, LOCAL_CURRENCY_RULE, NATIVE_UNAWARE_RULE,
  NPC_INDEPENDENCE_RULE, PLAYER_MORTALITY_RULE, PLAYER_STATE_EMIT_RULE, PROSE_BLACKLIST_RULE,
  REAL_POINT_LOCK_RULE, VITALS_SETTLEMENT_EMIT_RULE, WORLD_SETTLEMENT_COT_RULE, WORLD_SETTLEMENT_RULE,
} from '../promptRules';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { getPrompt, usePromptOverride } from '../store/promptOverrideStore';
import { useSettings, type TextGenPreset } from '../store/settingsStore';
import { useVariables } from '../store/variableStore';
import { settlementPool } from './partyRoster';
import { MAX_SETTLE_COMPANIONS, selectSettlingCompanions } from './companionSettlement';
import {
  effectiveResource, isAbyssLocked, normalizeTier, realAttrMult,
} from './derivedStats';
import { npcCombatStats } from './combatStats';
import { isCompanionTag, isPetLike, ownerOf } from './petEvolution';
import { assemblePresetMessages, type PresetBudget, type PresetMessages } from './presetMessages';
import { settlementRating, settlementTasks } from './presetSettlement';
import { buildSettlementPlan } from './settlementPlan';
import { settlementChoice, settlementQuote } from './settlementQuote';
import { requestsSettlement } from './settlementIntent';
import { settlementReturnPrompt } from './settlementReturns';
import { expandPromptText, makePromptExpandCtx } from './promptExpand';
import { getSettlementWhitelist } from './settlementSelection';
import { useNpcEvo } from '../store/npcEvoStore';
import { PRESENCE_RULE, TURN_PLAN_RULE } from './turnPlan';
import { isHomeWorld } from './worldScope';
import { realmBrief, realmIdentity } from './realmIdentity';
import { contextForMacros } from './mvu/context';
import { buildMvuSnapshot } from './mvu/snapshot';
import { formatMvuMacro } from './mvu/protocol';

interface NarrativePresetInput {
  mvu?: boolean;
  preset?: TextGenPreset;
  worldInfo: string;
  userInput: string;
  seedContent: string;
  budget?: PresetBudget;
  questKillTierRule: string;
}

type AddRule = (tag: string, label: string, content: string, overrideKey?: string) => void;

// 只改本轮内置规则的输出约定。预算精简版、完整战斗规则与各模型内置预设都可能引用旧协议。
function adaptMvuInstruction(text: string) {
  return text
    .replace(/你的全部输出都是这部小说的正文(?:本身，绝不在正文之外解释、道歉或请示)?。/g,
      '写完小说正文及触发的模块后，必须按本轮变量规则追加唯一的 MVU 更新块。')
    .replace(/掉落一律用 <upstore> 的 createItem[^\n]*/g, '按 MVU 变量规则将普通掉落写入 /物品/-，装备写入 /装备/-，同一掉落只记一次。')
    .replace(/すべてのドロップは、`<upstore>`[^\n]*/g, 'ドロップは MVU の変数更新ルールに従う。')
    .replace(/<(?:state|upstore|edit|状态结算|世界之源)>(?:[／/·]<(?:state|upstore|edit|状态结算|世界之源)>)*/gi, '<UpdateVariable>');
}

// 独立模式的正文不生成变量。只替换内置结算约定，保留掉落依据、动作及作品设定。
function adaptMvuStory(text: string) {
  return text
    .replace(/掉落一律用 <upstore> 的 createItem[^。\n]*。?/g, '明确写清掉落物名称、数量及实际归属。')
    .replace(/すべてのドロップは、`<upstore>`[^\n]*/g, 'ドロップの内容と持ち主を本文に明記する。')
    .replace(/（注：本条只管小说正文；<state>[^）\n]*）/g, '')
    .replace(/按前端协议保留本轮触发的模块和 <state>[^。\n]*。只在对应标签内写指令[^。\n]*。/g, '变量由独立请求处理，不输出结算标签。')
    .replace(/[^。！？\n]+[。！？]?/g, sentence =>
      /<\/?(?:state|upstore|edit|状态结算|世界之源|UpdateVariable)>/i.test(sentence)
        ? '只写本轮剧情和可核实的变化，变量交由独立请求处理。' : sentence);
}

/** 每次组装只建一个展开上下文，前面条目的 setvar 能影响后续条目，不能带到下一次调用。 */
export function buildNarrativePreset(input: NarrativePresetInput): PresetMessages {
  const { preset, worldInfo, userInput, seedContent, budget } = input;
  const name = usePlayer.getState().profile?.name || '主角';
  const context = makePromptExpandCtx({ user: name, char: name, lastUserMessage: userInput, seedContent });
  if (input.mvu) {
    let data: Record<string, unknown> | undefined;
    context.macroCtx.formatMessageVariable = path => formatMvuMacro(data ??= contextForMacros(buildMvuSnapshot(userInput), userInput), path);
  }
  return assemblePresetMessages({
    preset, worldInfo, budget,
    adaptBuiltin: input.mvu ? (useSettings.getState().mvuSeparate ? adaptMvuStory : adaptMvuInstruction) : undefined,
    expand: text => expandPromptText(text, context),
    rules: append => {
      addNarrativeRules(input, (tag, label, content, key) => {
        const full = key ? getPrompt(key, content) : content;
        const custom = !!key && !!usePromptOverride.getState().overrides[key]?.trim();
        append(tag, label, full, custom);
      });
    },
  });
}

/** 保持注入顺序，是否精简与如何分组统一交给预算处理。 */
function addNarrativeRules({ budget, userInput, questKillTierRule, mvu }: NarrativePresetInput, addRule: AddRule) {
  // MVU 的三段提示词在历史之后注入，不能同时要求两种结算格式。
  if (!mvu) addRule('主角状态输出', '前端规则 · 主角状态输出', PLAYER_STATE_EMIT_RULE);
  if (!mvu && budget?.active && useSettings.getState().smartEvolution &&
      !useVariables.getState().variables.some(v => v.key === 'evolve')) {
    const npc = useNpcEvo.getState().settings;
    const presence = npc.enabled && npc.strategy === 'B' && npc.scheduling.targetMode === 'auto' &&
      !useVariables.getState().variables.some(v => v.key === 'presence');
    addRule('演化检查', '前端规则 · 本轮演化', presence ? TURN_PLAN_RULE + '\n' + PRESENCE_RULE : TURN_PLAN_RULE);
  }
  if (!mvu) addRule('编辑语言', '前端规则 · 统一编辑语言 <edit>', EDIT_LANGUAGE_RULE);
  addRule('属性点真相', '前端规则 · 属性点唯一真相', ATTR_POINT_AUTHORITY_RULE);
  addRule('强化设施不叙述', '前端规则 · 强化操作全在前端·正文不写前往强化中心', FRONTEND_ENHANCE_NO_NARRATE_RULE);
  addRule('实力忠于设定不拔高', '前端规则 · 实力忠于设定·不随主角水涨船高', CANON_STRENGTH_NO_SCALE_RULE);
  addRule('配角独立人格反谄媚', '前端规则 · 配角有独立人格·不围着主角转', NPC_INDEPENDENCE_RULE, 'NPC_INDEPENDENCE_RULE');
  addRule('对主角态度四轴渐进', '前端规则 · 对主角态度四轴·渐进不跳级', DISPOSITION_STAGE_RULE, 'DISPOSITION_STAGE_RULE');
  addRule('文风黑名单', '前端规则 · 文风黑名单·陈词滥调禁令', PROSE_BLACKLIST_RULE, 'PROSE_BLACKLIST_RULE');
  if (!mvu) addRule('HP_EP结算输出', '前端规则 · HP/EP 结算输出', VITALS_SETTLEMENT_EMIT_RULE);
  addRule('主角会死亡', '前端规则 · 主角会死·非不死之身', PLAYER_MORTALITY_RULE);

  const { worldName, contractors, worldTier } = useMisc.getState();
  const home = !worldName?.trim() || isHomeWorld(worldName);
  const player = usePlayer.getState().profile;
  addRule('所属乐园', '前端数据 · 乐园归属与设施', realmBrief(player.homeParadise, worldName, player.location, requestsSettlement(userInput)));
  addSceneData(addRule, mvu);
  addRule('击杀阶位上限', '前端规则 · 击杀阶位上限', questKillTierRule);
  if (contractors?.count && !home) {
    addRule('其他契约者人口', '前端数据 · 本世界其他契约者', `【本世界·其他契约者】本世界现存约 **${contractors.count} 名**其他契约者${contractors.note ? `（${contractors.note}）` : ''}，各自在本世界执行任务。**本世界不是单机**——可自然安排主角遇见/听闻他们：交易、结盟、火并、情报交换、榜单/悬赏、目睹某契约者陨落或撤离等，让世界有"人气"与竞争感；数量多则更热闹、骤减则更肃杀。
- **克制出场（别乱入·别硬塞）**：多数回合根本不必让其他契约者露面；只在剧情自然需要时才带出、一次一两个、点到为止，**别喧宾夺主、别每回合硬塞、别为凑热闹而无端新增角色**。${worldTier ? `
- **★阶位相称铁则（本世界锁定难度：${worldTier}）**：能在本世界"活着执行任务"的其他契约者，其阶位应与本世界难度**大致相称（约 ${worldTier} 上下）**——本世界的凶险本身就是筛子，远低于本世界难度者根本活不下来。**绝不能乱入远低于本世界阶位的契约者**（如本世界 ${worldTier}、却冒出个一阶契约者在旁悠闲围观 / 吐槽 / 挑衅主角——既违背轮回乐园设定、又极度出戏、破坏沉浸）。
- **万一确需写低阶契约者，必须交代合理性且态度自洽**：要么是刚被投放就濒死 / 仓皇逃命 / 躲藏苟活的倒霉蛋，要么已是尸体 / 残躯 / 前人遗骸；面对**明显强于自己**的主角，低阶者只会**恐惧、逃避、噤声、谄媚或求饶**，**绝不会像没事人一样窥视、嘲讽、点评一个远比自己强大的存在**——那是找死。（此为「弱者对强者」态度，与「强者对弱者不屑」互为镜像。）` : ''}`);
  }
  if (requestsSettlement(userInput)) addSettlementRules(addRule, userInput);
  if (/装备|武器|防具|饰品|法宝|宝石|掉落|战利品|宝箱|开箱|打造|锻造|锻冶|合成|缴获|搜刮|结算任务/.test(userInput)) {
    addRule('装备生成总纲', '装备世界书 · 生成总纲（本回合触发）', EQUIP_CODEX, 'EQUIP_CODEX');
  }

  const povSel = useSettings.getState().narrativePov;
  if (povSel && povSel !== 'off') {
    const povName = usePlayer.getState().profile?.name || '主角';
    const povRule = buildPerspectiveRule(povSel, povName);
    addRule('叙事人称', '前端规则 · 叙事人称（' + povSel + '）', povRule);
  }
  const profile = usePlayer.getState().profile;
  if (realAttrMult(profile?.tier, profile?.level) < 5) {
    addRule('四阶前禁真实属性', '前端规则 · 四阶前禁真实属性', REAL_POINT_LOCK_RULE);
  }
  if (isAbyssLocked(profile)) {
    addRule('五阶前禁深渊', '前端规则 · 五阶前禁「深渊」词', ABYSS_LOCK_RULE);
  }
  if (!home) {
    addRule('土著不知契约者', '前端规则 · 任务世界土著不识破契约者身份',
      NATIVE_UNAWARE_RULE.replace('由轮回乐园降临', '由所属乐园降临'));
    addRule('当地货币报酬', '前端规则 · 任务世界本地报酬走当地货币', LOCAL_CURRENCY_RULE);
  }
  addRule('战斗技能与数值', '前端规则 · 战斗·技能运用+数值合理性', COMBAT_SKILL_NUMERIC_RULE);
  addRule('属性战力量化表', '前端规则 · 属性↔战力↔生物强度档 校准基准', ATTR_POWER_CODEX, 'ATTR_POWER_CODEX');
}

// 总结和扩展档案统一由剧情索引选择。结算另需在场角色的编号与实时 HP/EP，不传离场角色详情。
function addSceneData(addRule: AddRule, mvu = false) {
  const known = Object.values(useNpc.getState().npcs).filter(r =>
    !r.isDead && !r.archived && !r.frozenAt && r.name && r.name !== r.id &&
    (!mvu || r.onScene || !isPetLike(r)));
  const present = known.filter(r => r.onScene);
  // 与战斗及浮窗保持一致，按当前装备、技能、天赋和阶位重算上限，旧档没有六维时才用缓存。
  try {
    const onSceneNpcs = present;
    if (!mvu && onSceneNpcs.length) {
      const characters = useCharacters.getState().characters;
      const lines = onSceneNpcs.map((r) => {
        const nm = String(r.name).split('|')[0].trim();
        if (!r.attrs) return `${nm} 当前HP：${r.hp ?? r.maxHp ?? '?'}/${r.maxHp ?? '?'} 当前EP：${r.mp ?? r.maxMp ?? '?'}/${r.maxMp ?? '?'}`;
        const nc = characters[r.id];
        const { maxHp: mh, maxEp: me } = npcCombatStats(r, nc?.skills, nc?.traits);
        return `${nm} 当前HP：${effectiveResource(r.hp, r.maxHp, mh)}/${mh} 当前EP：${effectiveResource(r.mp, r.maxMp, me)}/${me}`;
      }).join('\n');
      const vitalsCtx = `【在场 NPC 当前 HP/EP（结算基准·必须逐个列入上面的 <状态结算>，一个都不能漏）】\n${lines}\n— 本回合谁受伤/掉蓝就在此基础上扣；若有**休息/疗伤/治疗/睡眠/返回安全区**等恢复情节，把相关角色**回满或按正文回复量**抬上去；没被波及的照原值列出。最终值写进 <状态结算>。`;
      addRule('在场NPC当前HPEP', '前端数据 · 在场NPC当前HP/EP', vitalsCtx);
    }
  } catch { /* 残缺的旧档可能无法换算血蓝 */ }
  // 主人编号只用于防止宠物或召唤物的状态结算串档。
  try {
    const describe = (r: (typeof known)[number]) =>
      `${r.id}=${String(r.name).split('|')[0].trim()}(${r.npcTag || '标签待定'}${isCompanionTag(r) ? '·主人' + ownerOf(r) : ''}${r.onScene ? '' : '·随行离场'})`;
    const onScene = present.filter((r) => !isCompanionTag(r)).map(describe);
    const companions = present.filter(isCompanionTag).map(describe);
    // 只有主人在场的伙伴可保留一行编号映射。零上限或关闭索引时，不补离场角色。
    const cfg = useSettings.getState().storyConfig;
    if (cfg.mode !== 'off' && cfg.maxNpcs) {
      const owners = new Set(['B1', ...present.map(r => r.id)]);
      companions.push(...known.filter(r => !r.onScene && isCompanionTag(r) && owners.has(ownerOf(r)))
        .slice(0, cfg.maxNpcs).map(describe));
    }
    if (onScene.length || companions.length) {
      if (mvu) {
        addRule('在场角色编号表', '前端数据 · 在场角色编号表',
          '仅用于核对身份，变量路径以当前变量列表为准。B1=主角。\n' + [...onScene, ...companions].join('、'));
        return;
      }
      addRule('在场角色编号表', '前端数据 · 在场角色编号表（指令目标白名单）', `【在场角色编号表（指令目标白名单·防串档）】写 character.<编号>.* / hp.<编号> / mp.<编号> 等任何角色指令时，**编号只准从本表照抄**（对准名字找编号，别凭记忆写）；表里没有的编号一律不许出现——新角色的编号由 NPC 演化分配，正文不要自创。B1=主角（固定编号）。${onScene.length ? `
在场NPC：${onScene.join('、')}` : ''}${companions.length ? `
随行伙伴（随从/宠物/召唤物·跟着主角走）：${companions.join('、')}
⚠宠物/召唤物≠普通NPC：它们已有上面标注的专属编号与主人，状态/HP/EP 更新必须挂在**它自己的编号**上（绝不写到主人或其它 NPC 头上）；它们也**不是**新角色，正文再次出现时沿用原编号，绝不另建新档。` : ''}`);
    }
  } catch { /* 无法生成编号表时跳过 */ }
}

function addSettlementRules(addRule: AddRule, userInput: string) {
  const realm = realmIdentity(usePlayer.getState().profile.homeParadise);
  const settlementRules = WORLD_SETTLEMENT_RULE
    .replaceAll('专属房间', () => realm.room)
    .replace('你已返回轮回乐园', () => '你已返回' + realm.name);
  addRule('任务世界结算', '前端规则 · 任务世界结算（本回合触发）', settlementRules, 'WORLD_SETTLEMENT_RULE');
  addRule('世界结算思维链', '前端规则 · 世界结算思维链（本回合触发）', WORLD_SETTLEMENT_COT_RULE, 'WORLD_SETTLEMENT_COT_RULE');
  const world = useMisc.getState();
  const { worldName, worldTier } = world;
  const { worldSource, homeParadise } = usePlayer.getState().profile;
  if (worldTier) {
    addRule('本世界锁定难度', '前端数据 · 本世界锁定难度（进世界即定）', `【本世界难度·已锁定】：${worldTier}（进入本世界时即固定的难度/阶位）。结算面板【世界难度】一栏必须填这个锁定难度，奖励档位与难度评估也一律按它来，**不要**按主角结算时的实时阶位另算——主角在世界内变强也不改变本世界的锁定难度。`);
  }
  try {
    const comps = selectSettlingCompanions(settlementPool(), getSettlementWhitelist()).slice(0, MAX_SETTLE_COMPANIONS);   // 玩家弹窗勾选优先，否则自动判定
    if (comps.length) {
      const lines = comps.map((c) => `- ${c.name}（${normalizeTier(c.realm) || c.realm || '阶位未定'}${c.npcTag ? '·' + c.npcTag : ''}）`).join('\n');
      addRule('随从队友结算名单', '前端数据 · 随行随从/队友名单（结算卡逐个点名）',
        `【本世界随行的随从/契约者队友（结算卡「随从/契约者队友结算」一栏须逐个点名、各给一段定性结算）】\n${lines}\n— 仅写以上人员的实际经历，不推断已发点。点数由前端按实收核算。不得点名名单外人员、写具体点数或写 character.C*.* 发点指令。`);
    } else {
      addRule('随从队友结算名单','前端数据 · 本次结算名单为空','本次随行结算名单为空。队友结算一栏只填无，不写同行者获得点数。');
    }
  } catch { /* 无可用的随从名单 */ }
  const plan = settlementChoice(buildSettlementPlan(/^(?:确认|强行)回归[。！!]?$/u.test(userInput.trim())),userInput);
  const result = settlementTasks(world, plan.tasks);
  if (result) addRule('本世界结算统计', '前端数据 · 本世界任务完成统计', result.summary);
  const quote = settlementQuote(plan,usePlayer.getState().profile);
  const net = Object.entries(quote.amounts).map(([k,v])=>k+' +'+v).join('、');
  addRule('本世界综合评级建议', '前端数据 · 本次评级和标准奖励', settlementRating(plan) +
    (plan.complete ? '\n【本次实际指令净额】' + net + '。已包含待付的任务契约，严禁再加一次。属性点已抵扣途中所得 ' +
      quote.attrPaid + ' 与升级赠点 ' + quote.attrFromLevel + '，升级自动附带的技能和潜能也不手写。' : ''));
  // 在构造正文请求时固定回归前的数据。没有已归档的任务、重试或换线路时也使用同一份事实。
  addRule('本世界结算快照', '前端数据 · 回归前存档',
    `衍生世界「${worldName || '未记录'}」，锁定难度「${worldTier || '未记录'}」，回归前已入账世界之源 ${Number.isFinite(worldSource) ? worldSource + '%' : '未记录'}。\n` +
    '本次所属乐园「' + (homeParadise || '未记录') + '」。仅按原任务失败条款与已记录豁免处理，不能据乐园名称自行添加处罚。\n' +
    '正文和面板中的累计值照抄这份记录。0% 也有效，不能根据剧情、评价或奖励倒推、补加世界之源。仅在回归后的入账指令中归零。\n' +
    '主线是否完成以本世界任务完成统计、任务记录和必选环进度为准，不能仅凭世界之源或评级认定失败。\n' +
    '核定奖项只列本次净增，已发放的报酬另列。货币按核定币种写“乐园币 += 整数”或“灵魂钱币 += 整数”，技能点用“技能点 += 整数”。警告或零收益时不得发奖。' +
    '没有实际扣费和治疗指令时不宣布伤势已恢复。同行者成长以同行名单和本地记录为准，未确认入账不写已发放。\n' +
    settlementReturnPrompt());
}
