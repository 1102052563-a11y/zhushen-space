import { type GrowthGuardCtx } from './npcGrowthGuard';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { isLockedKey, lkNpcField } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { archiveGapPrompt, canUsePrivateArchive, missingArchiveFields, privateArchiveRule, readPrivateArchive } from './privateArchive';
import { currentNpcPrivacyRule, type NpcPresetEntry } from '../store/npcEvoStore';
import { buildRelationGraph } from './relationGraph';
import { usePlayer } from '../store/playerStore';
import { detectCircles, canKnowAbout } from './socialCircle';
import { buildNpcVars, serializeNpcSnapshot, fillVars, npcPromptRoster } from './npcEvolutionHelpers';
import {
  NARRATIVE_FIRST_RULE, BUFF_AS_STATUS_RULE, NPC_AGE_RULE, NPC_DEAD_EXCLUDE_RULE, NPC_ID_RULE,
  SKILL_TALENT_NOTE_RULE, NPC_SKILL_KEEP_RULE, ITEM_GRANTED_SKILL_RULE, SKILL_STABILITY_RULE, SKILL_COMBAT_TAG_RULE,
  NPC_REVIEW_TAG_RULE, NPC_TEAM_AFFILIATION_RULE, TIER_RULE, IMAGE_TAGS_RULE, HPEP_NARRATIVE_ONLY_RULE,
  POINTS_NARRATIVE_RULE, ATTR_POWER_CODEX, NPC_ATTR_GEN_RULE, ATTR_SANITY_RULE, ATTR_CAP_RULE,
  STATUS_COUNTDOWN_TURN_RULE, FIRST_UPDATE_COMPLETE_RULE, EVO_EXACT_REF_RULE, SKILL_TALENT_GUIDE, NPC_COT_RULE,
  ANTI_OMNISCIENCE_RULE, NPC_DECENTER_RULE, NATIVE_LIFE_LOCAL_RULE, NPC_INDEPENDENCE_RULE, DISPOSITION_STAGE_RULE,
  DISPOSITION_DELTA_RULE, NPC_SHIFT_GUARD_RULE, NPC_INNER_VOICE_RULE, NPC_SELF_NARRATION_RULE, NPC_LIFE_STORY_RULE,
  NPC_PRINCIPLES_RULE, NPC_SAMPLE_LINES_RULE, EVO_VERIFY_RULE, SKILL_TIER_RULE, NPC_ENTRY_BIO_RULE,
  ENTRY_NAME_CN_RULE, ENTRY_DEDUP_RULE, CANON_STRENGTH_NO_SCALE_RULE,
} from '../promptRules';
import {
  TALENT_NO_CAP_RULE, TITLE_DIVERSITY_RULE, STATUS_FORMAT_RULE, SKILL_TALENT_ATTR_CAP_RULE,
} from './characterEvolutionRules';
import { getPrompt } from '../store/promptOverrideStore';
import { causalWeightInjection } from './worldEvolution';
import { useSettings } from '../store/settingsStore';
import { worldLoreEvoInjection, currentWorldPeakTier } from './evolutionWorldLore';

// 组装成长闸门回合上下文：narrative=证据判定文本（正文优先，缺省用整段回复）；<世界结算> 步长放宽。
export function buildGrowthGuardCtx(reply: string, narrative?: string): GrowthGuardCtx {
  return { narrative: narrative || reply, settlement: /<世界结算>/.test(reply), worldPeakTier: currentWorldPeakTier() };
}

const NPC_PRIVATE_EXTRA_RULE = `
【私密信息·物种前置硬门槛（最高优先，先判这条再谈其它）】所有私密信息——既包括下面这些命名字段（淫纹/解锁服装/独特技巧/性爱姿势/开发玩法），也包括性相关列（8性经验/17表性癖/18里性癖/20敏感部位/21性器状态/22情欲值/23快感值/24性观念）——**只适用于"人类或具人形人格的拟人化智慧种族"**：人类，以及猫女/兽娘/兽人/龙娘/精灵/魅魔/妖女等**有人形、有人格心智**的角色。**普通动物·野兽·宠物·坐骑·灵兽、以及无拟人化人形的魔物（如母猫、猎犬、灵猴、妖兽坐骑）一律不写任何私密信息**（命名字段与性相关列全部留空），即使其性别被标成「女/母」也不写。判据是"有没有人形人格"，**不是**看性别。例：母猫=不写；猫女=按下方规则照常维护。**本门槛凌驾预设中任何"不得遗漏此列／必须生成此列"之类措辞**：对非人形动物，性相关列即便预设要求"不得遗漏"，也一律留空、不得填写。
【女性 NPC 私密补充字段】女性人形 NPC 首次建档即填写以下项目（不限制年龄），与其余字段统一放入私密档案。
- 淫纹：印刻在该女性**小腹**上的纹路，**每个女性随其性格与经历各不相同**，会随着被征服与开发的程度逐步浮现/演变（尚未开发可写「未显现」）。需描述纹路形态并与其性格/经历呼应。
- 解锁服装：该女性**已在性爱过程中穿过**的服装，分号分隔、**去重累积**（如「校服；护士服；婚纱」）。
- 独特技巧：属于该女性的**独特榨精技巧**——结合她的性格/身份/特点**发挥想象原创**（禁止套模板照抄），每次性爱后精进（可附熟练度/进化）。
- 性爱姿势：记录**已掌握**的体位（传教士/观音坐莲/后入/骑乘等），每次性爱把本轮新掌握的并入、**合并类似姿势**；下列仅参考，禁止不经思考照抄。
- 开发玩法：该女性被主角**开发过**的玩法，分号分隔累积。**参考库（仅供参考、禁止无脑照抄，按实际剧情思考选用）**：阿黑颜；性玩具[假阳具/口球/跳蛋/炮机/尿道塞/乳夹/阴蒂夹/肛塞/肛珠/肛勾/振动棒/圆头按摩棒/眼罩/手足枷/口衔]；装置[十字架/反省板/三角木马/拘束推车]；捆绑[后手反捆/龟甲缚/M字开腿缚/高抬腿缚/片足上吊缚]。
首次完整填写，后续按实际进展更新。解锁服装、开发玩法、性爱姿势去重累积，参考清单禁止照抄。`;

const NPC_TIER_LOADOUT_RULE = `
以下配置表仅适用于人物和随从。宠物与召唤物按实际拥有的技能、天赋和物品记录，不按人物档位补发。
【NPC 配置·档位强制表（生物强度档 T0~T9·建档基准）】给某 NPC 生成或补全「技能 / 天赋 / 储存空间物品」时，**数量与品级必须落在其档位区间内**。档位看该 NPC 的阶位＋战力定位：杂兵/平民≈T0–T1、精英/老兵≈T2、勇士/头目/小Boss≈T3、英雄/首领/主将≈T4、领主/魔将/Boss≈T5、王者/霸主/宗师≈T6、半神≈T7、真神≈T8、源初/神话/主神≈T9。
| 档 | 技能数 | 天赋数 | 物品数 | 技能品级(封顶) | 天赋品级(封顶) | 物品品级(封顶) |
|----|----|----|----|----|----|----|
| T0 杂鱼 | 1–2 | 0–1 | 0–2 | 普通 | D | 白色~绿色 |
| T1 兵卒 | 1–3 | 0–1 | 0–2 | 普通~精良 | D~C | 白色~蓝色 |
| T2 精英 | 2–3 | 1–2 | 1–3 | 精良~稀有 | C~B | 绿色~蓝色 |
| T3 勇士 | 2–4 | 1–2 | 1–3 | 稀有~史诗 | C~B | 蓝色~紫色 |
| T4 英雄 | 6–8 | 2–6 | 4–8 | 史诗 | B~A | 紫色~暗紫色 |
| T5 领主 | 6–10 | 4–6 | 4–8 | 史诗~传说 | A~S | 暗紫色~淡金 |
| T6 王者 | 8–10 | 4–6 | 4–10 | 传说~奥义 | S~SS | 金色~暗金 |
| T7 半神 | 8–12 | 4–8 | 6–10 | 奥义 | SS | 暗金~传说级 |
| T8 真神 | 10–14 | 6–8 | 6–12 | 奥义~极境 | SS~SSS | 史诗级~不朽级 |
| T9 源初 | 10–16 | 6–10 | 6–12 | 极境 | SSS | 圣灵级~创世 |
（注：T4 起数量较 T3 翻倍，对应"英雄级及以上"。）
铁则：
① **品级是封顶不是保底**：可低于封顶，**严禁越级**——低档 NPC 绝不能持有超出其档位的技能/天赋/物品品级（杜绝"杂兵爆神装/极境技能"）。三套品级阶梯：技能7档 普通<精良<稀有<史诗<传说<奥义<极境；天赋7档 D<C<B<A<S<SS<SSS；物品15档 白色<绿色<蓝色<紫色<暗紫色<淡金<金色<暗金<传说级<史诗级<圣灵级<不朽级<起源级<永恒级<创世。
② **数量是建档基准、非终身死锁**：剧情确有「觉醒/夺宝/传承/融合」等明确证据时，可再用 add 突破区间（与天赋解除上限规则共存）；无证据则按区间配齐、不要为凑数硬堆。
③ **形态修正**：野兽/虫群/无智(纯本能)形态——储存物品数=0(无背包携带)、技能取下限且多为天生本能、天赋0–1；凡人/平民——0 战斗技能、0 天赋、物品仅限白色~绿色的生活杂物。
④ **HP/EP 上限由前端按档位机械计算（体质×20 / 智力×15 再乘档位倍率，T4起翻倍），你写的 maxHp/maxMp 会被前端重算覆盖、不必纠结其数值**；你只需把六维、技能、天赋、物品按上表配齐。
⑤ **每一条都要按固定格式逐项填全·严禁偷懒只给名字**：凡新增的技能/天赋/物品（无论是首次建档还是后续给已有 NPC 新增的），**必须一次性把固定格式的每个字段都填上**，不得只写一个名字、不得留空、不得"以后再补"——
　· 技能（add skill）：名称｜等级｜类型(主动/被动/奥义/光环/领域…)｜品级(技能7档之一)｜消耗｜目标(单体/群体/自身/范围)｜效果｜伤害(数值化)｜层级｜属性加成｜描述｜标签，逐项填全。
　· 天赋（addTalent）：名称｜等级｜品级(D~SSS)｜来源(觉醒/血脉传承/顿悟…)｜效果｜属性加成｜描述，逐项填全。
　· 物品（createItem/储存空间）：名称｜数量｜品质(物品15档之一)｜类型(大类+细分)｜攻击力或防御力｜属性加成｜评分｜词缀｜效果｜描述｜外观｜获取途径，逐项填全（同【物品固定格式铁则】，评分/品级/grade 三者自洽）。
　名称、效果、描述都要贴合该 NPC 的身份/世界观与其所在档位的品级，**禁止占位式糊弄**（如"技能一""强力一击""神秘物品""效果待定"）。宁可少给一条，也不要给一条只有名字的空壳。`;

/* 👥 信息可达性（systems/socialCircle）：把「这个 NPC 能不能知道关于谁的事」**前端算好**再喂给演化 AI。
   这是 ANTI_OMNISCIENCE / NPC_DECENTER 之外的第三道——那两条是提示词层的"别全知"，
   这条是**可判定的**：按关系图谱算最短路，超出信息半径的直接点名列出"他不可能知道这些人的事"。
   只对有档案的目标角色出块；圈子/跳数算不出来就返回空串（宁可不拦，不误拦）。 */
function infoReachInjection(charId?: string, targets?: readonly NpcRecord[]): string {
  if (!charId) return '';
  try {
    const npcs = useNpc.getState().npcs;
    const me = npcs[charId];
    if (!me?.name) return '';
    const g = buildRelationGraph(Object.values(npcs), {
      playerName: usePlayer.getState().profile.name || '主角',
      playerTier: usePlayer.getState().profile.tier,
      favorEdges: false,
    });
    const circles = detectCircles(g.nodes, g.edges);
    // 只检查"本轮在场 + 最近活跃"的其他角色，别把整张花名册都算一遍
    const others = (targets ?? Object.values(npcs))
      .filter((n) => n.id !== charId && n.name && !n.isDead && !n.frozenAt && (n.onScene || (n.lastSeenTurn ?? 0) > 0))
      .slice(0, 12);
    const unreachable = others
      .filter((n) => !canKnowAbout(g.nodes, g.edges, circles, charId, n.id).ok)
      .map((n) => n.name);
    if (!unreachable.length) return '';
    return `\n【信息可达性·前端已按人际链路算出（硬约束）】${me.name} 与下列角色之间**没有可用的信息链路**（既不同圈、也无二度人脉）：`
      + `${unreachable.slice(0, 8).join('、')}。\n`
      + `→ 本轮**绝不允许**写 ${me.name} 知道、听说、议论、或因这些人的近况而行动。对他而言，那些事根本不存在。`;
  } catch { return ''; }
}

// 仅正式 NPC 演化可读本次目标的私密快照。通用快照也用于小传、宠物等请求，不在其中拼接。
export function npcPrivateArchivePrompt(targets: readonly NpcRecord[], narrative: string, allowNew: boolean): string {
  const rows = targets.filter(canUsePrivateArchive).map(n => {
    if (isLockedKey(lkNpcField(n.id, 'privateArchive'))) return n.id + ' 私密档案已锁定，不输出。';
    const existing = readPrivateArchive(n);
    const missing = missingArchiveFields(existing);
    for (const key of missing) delete existing[key];
    return n.id + ' 已有私密档案 ' + JSON.stringify(existing) + ' ' +
      (archiveGapPrompt(missing) || '仅更新本轮有事实依据的变化。');
  });
  if (!allowNew && !rows.length) return '';
  const rule = privateArchiveRule('regular', [useMisc.getState().worldName, narrative].join('\n'));
  return '\n' + [NPC_PRIVATE_EXTRA_RULE, rule, ...rows].join('\n');
}

function scopedNpcRule(entry: NpcPresetEntry, allowPrivate: boolean): string {
  const { identifier, content } = entry;
  if (identifier === 'npc-columns-male' || /^## NPC第8列性经验详解（男性NPC）/m.test(content)) return '';
  if (!allowPrivate) {
    if (identifier === 'npc-columns-female' || identifier === 'npc-columns-private-extra') return '';
    // 原预设把画像提示也放在这组，所有角色都需要这条公开规则。
    if (identifier === 'npc-columns-nsfw') return content.match(/^\| 19 \| 画像提示 .*$/m)?.[0] ?? '';
  }
  // 兼容内置预设和已保存的旧副本，沿用原来的编号校验，只放开第 13 列的姓名目标。
  return currentNpcPrivacyRule(content)
    .replace('更新人物关系时，必须只使用「现有角色ID列表」中已存在的角色ID',
      '第13列已建档者只用「现有角色ID列表」的原编号，未建档者只写姓名')
    .replaceAll('格式"角色ID:关系"', '格式"角色ID:关系"或"未建档姓名:关系"')
    .replace('"13":"B1:陌生人", "15":0', '"13":"B1:陌生人;林秋:妹妹;周远:师父", "15":0');
}

export function buildNpcPhaseSystemPrompt(
  entries: NpcPresetEntry[],
  narrative: string,
  charId?: string,
  entryCreatedIds?: Set<string>,
  petTail?: string,   // 宠物/召唤物演化：追加在完整 NPC 规则尾之后（如 PET_EVOLUTION_RULE·不自行成长）
  targets?: readonly NpcRecord[],  // 限定批次可见的角色，避免预设宏展开全员档案
  withScene = false,
): string {
  const vars = buildNpcVars(narrative, targets);
  const rec = charId ? useNpc.getState().npcs[charId] : undefined;
  const onSceneIds = (targets ?? npcPromptRoster()).filter((r) => r.onScene && !r.isDead).map((r) => r.id);
  const batch = targets && targets.length > 1 && !petTail;
  vars.character_id = charId ?? (batch ? '当前分段角色编号' : targets ? vars.focus_list : onSceneIds.join(', ') || vars.next_available_npc_id);
  // 注入目标角色当前档案，让重点演化"继续"既有角色而非重新生成（尤其是姓名），对齐原版 ${character_snapshot}
  if (rec) {
    vars.character_snapshot = serializeNpcSnapshot(rec);
    vars.npc_biography = rec.background ?? '';
  }
  vars.scene_type = charId ? (rec?.onScene ? 'onscene' : 'offscene') : (onSceneIds.length > 0 ? 'onscene' : 'offscene');
  vars.is_offscene = charId ? String(!rec?.onScene) : String(onSceneIds.length === 0);
  vars.is_entry_created_target = String(!!(charId && entryCreatedIds?.has(charId)));

  const allowPrivate = !petTail && (withScene || (rec ? canUsePrivateArchive(rec) : targets?.some(canUsePrivateArchive) ?? true));
  return entries
    .filter((e) => e.enabled && e.source !== 'entrySharedRules')
    .map((e) => fillVars(scopedNpcRule(e, allowPrivate), vars))
    .filter(Boolean)
    .join('\n\n')
    + '\n首次建档在第13列写全已有主要关系，后续只报本人知情且实际改变的关系或数值。关系文字、好感和四项态度分别判断，同一维度只报一次，初次印象缺省由本地声誉计算。'
    + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + BUFF_AS_STATUS_RULE + '\n' + NPC_AGE_RULE + '\n' + TALENT_NO_CAP_RULE + '\n' + TITLE_DIVERSITY_RULE + '\n' + NPC_DEAD_EXCLUDE_RULE + '\n' + NPC_ID_RULE + '\n' + SKILL_TALENT_NOTE_RULE + '\n' + NPC_SKILL_KEEP_RULE + '\n' + ITEM_GRANTED_SKILL_RULE + '\n' + SKILL_STABILITY_RULE + '\n' + SKILL_COMBAT_TAG_RULE + '\n' + NPC_REVIEW_TAG_RULE +'\n' + NPC_TEAM_AFFILIATION_RULE + '\n' + TIER_RULE + '\n' + IMAGE_TAGS_RULE + '\n' + HPEP_NARRATIVE_ONLY_RULE + '\n' + POINTS_NARRATIVE_RULE + '\n' + getPrompt('ATTR_POWER_CODEX', ATTR_POWER_CODEX) + '\n' + NPC_ATTR_GEN_RULE + '\n' + ATTR_SANITY_RULE + '\n' + ATTR_CAP_RULE + '\n' + STATUS_FORMAT_RULE + '\n' + STATUS_COUNTDOWN_TURN_RULE + '\n' + NPC_TIER_LOADOUT_RULE + '\n' + SKILL_TALENT_ATTR_CAP_RULE + '\n' + FIRST_UPDATE_COMPLETE_RULE + '\n' + EVO_EXACT_REF_RULE + '\n' + SKILL_TALENT_GUIDE + '\n' + getPrompt('NPC_COT_RULE', NPC_COT_RULE) + '\n' + ANTI_OMNISCIENCE_RULE + '\n' + getPrompt('NPC_DECENTER_RULE', NPC_DECENTER_RULE) + (targets ? (petTail ? '' : targets.map(r => infoReachInjection(r.id, targets)).join('')) : infoReachInjection(charId)) + '\n' + NATIVE_LIFE_LOCAL_RULE + '\n' + getPrompt('NPC_INDEPENDENCE_RULE', NPC_INDEPENDENCE_RULE) + '\n' + getPrompt('DISPOSITION_STAGE_RULE', DISPOSITION_STAGE_RULE) + '\n' + DISPOSITION_DELTA_RULE + '\n' + getPrompt('NPC_SHIFT_GUARD_RULE', NPC_SHIFT_GUARD_RULE) + '\n' + getPrompt('NPC_INNER_VOICE_RULE', NPC_INNER_VOICE_RULE) + causalWeightInjection() + worldLoreEvoInjection()
    // 门控：仅当该 NPC 已有背景、却还没第一人称自述时，才追加"生成自述"规则（一次性·省 token）
    + (rec && rec.background && !rec.selfNarration ? '\n' + getPrompt('NPC_SELF_NARRATION_RULE', NPC_SELF_NARRATION_RULE) : '')
    // 门控：成长小传（从小到大的来历+性格成因）。**错开一回合**——等自述/原则/台词那批生成完了下次再要，
    // 免得同一次回复里塞四个长块；小传本身是一次性长文，之后只注一行"已生成"标记，绝不进每回合注入。
    + (rec && rec.background && rec.selfNarration && !rec.lifeStory ? '\n' + getPrompt('NPC_LIFE_STORY_RULE', NPC_LIFE_STORY_RULE) : '')
    // 门控：已有背景但缺 原则底线 / 范例台词 → 本轮一并生成（反谄媚·治同质化的锚点，一次性·省 token）
    + (rec && rec.background && !rec.principles ? '\n' + NPC_PRINCIPLES_RULE : '')
    + (rec && rec.background && !rec.sampleLines ? '\n' + NPC_SAMPLE_LINES_RULE : '')
    + (petTail ? '\n' + petTail : '');
}

// 场景和人物共用一个响应，规则只加在允许建档的 NPC 请求，不影响宠物或手动单人刷新。
export function sceneRules(): string {
  // 阶位·生物强度战力图鉴（builtinKey='twb-power'）：建档专用参照系，强制全量注入本书所有启用条目（不看蓝/绿灯）。
  // 整本书禁用或被删则优雅留空——治"杂兵虚高"的对照表来自这里，可在「正文世界书」列表里编辑、改即生效。
  const codexInjection = (() => {
    const book = useSettings.getState().textWorldBooks.find((b) => b.builtinKey === 'twb-power');
    if (!book || book.enabled === false) return '';
    const body = book.entries.filter((e) => e.enabled !== false).map((e) => e.content.trim()).filter(Boolean).join('\n\n');
    return body ? `\n\n【阶位·生物强度战力图鉴（建档参照系·定阶位/等级/生物强度档前务必逐条对照）】\n${body}` : '';
  })();
  // 阶位·战力表现图鉴（来自正文世界书 twb-novel·常驻蓝灯条目）：建档每次强制读取，据破坏力/战力表现定阶位+等级。
  const tierPowerInjection = (() => {
    const book = useSettings.getState().textWorldBooks.find((b) => b.builtinKey === 'twb-novel');
    const e = book?.entries.find((x) => x.enabled !== false && (x.comment || '').includes('阶位·战力表现图鉴'));
    return e?.content?.trim() ? `\n\n${e.content.trim()}` : '';
  })();
  return [EVO_VERIFY_RULE, SKILL_TIER_RULE, NPC_ENTRY_BIO_RULE, ENTRY_NAME_CN_RULE,
    ENTRY_DEDUP_RULE, CANON_STRENGTH_NO_SCALE_RULE, codexInjection, tierPowerInjection].filter(Boolean).join('\n');
}
