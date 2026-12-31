import { reviewProduct, trackProduct, validateProduct } from './manufacturingReview';
import { resolveForgeApiChain } from './forgeApi';
import { usePlayer } from '../store/playerStore';
import { apiChatFallback } from './apiChat';
import { lenientJsonParse } from './stateParser';
import { SKILL_LEVELUP_PROMPT, SKILL_FUSION_RULE, SKILL_FUSION_NPC_RULE } from '../promptRules';
import { getPrompt } from '../store/promptOverrideStore';   // 预设中心：主提示词 override
import { SUBPROF_MASTERY_LADDER, SUBPROF_MASTERY_PER_SKILLPOINT } from '../store/subProfTreeStore';
import { SKILL_RARITIES, TALENT_RARITIES, normalizeSkillLevel } from './skillLevelNorm';
import type { Skill, Trait } from '../store/characterStore';
import { skillMilestones, milestoneEffect } from './skillMilestones';
import { upgradeEffects } from './skillProgression';

/* ── 乐园币消耗表（用户定稿：基价 ×10）。可在此调价。 ──
   一、升等级：按品级定每级价；到达 10 整数倍那一级(跨分水岭·新增效果)用更高价。
   二、升品级质变：按目标品级 index 定价(技能/天赋共用·都 7 档)。
   三、副职业熟练度：按当前档位定每 +20 熟练度价。 */
const LEVELUP_COIN: Record<string, [normal: number, watershed: number]> = {
  普通: [1000, 5000], 精良: [3000, 15000], 稀有: [8000, 40000], 史诗: [20000, 100000],
  传说: [50000, 250000], 奥义: [150000, 750000], 极境: [400000, 2000000],
};
const RARITY_UP_COIN = [0, 30000, 100000, 300000, 1000000, 3000000, 10000000];   // index 0=最低档·1~6=升到该档的价
const MASTERY_COIN_PER_CHUNK = [4000, 12000, 30000, 80000, 0];                    // 副职业当前档 idx 0新手~4宗师(满)·每 +20 熟练度

/** 升等级·乐园币总价（oldLv→oldLv+points，每级按品级定价；到达 10 整数倍那级用分水岭价）。 */
export function levelUpCoinCost(rarity: string | undefined, oldLv: number, points: number): number {
  const [base, ws] = LEVELUP_COIN[String(rarity ?? '').trim()] ?? LEVELUP_COIN['普通'];
  if (![points, oldLv, oldLv + points].every(Number.isSafeInteger) || points < 0 || oldLv < 0) return Infinity;
  const { count } = skillMilestones(oldLv, oldLv + points);
  const total = (points - count) * base + count * ws;
  return Number.isSafeInteger(total) ? total : Infinity;
}
/** 升品级质变·乐园币总价（curIdx=当前档 index，steps=升几档；技能/天赋通用）。 */
export function rarityUpCoinCost(curIdx: number, steps: number): number {
  let t = 0;
  for (let i = curIdx + 1; i <= curIdx + steps && i < RARITY_UP_COIN.length; i++) t += RARITY_UP_COIN[i];
  return t;
}
function masteryTierIdx(spent: number): number {
  let idx = 0;
  for (let i = SUBPROF_MASTERY_LADDER.length - 1; i >= 0; i--) { if (spent >= SUBPROF_MASTERY_LADDER[i].min) { idx = i; break; } }
  return idx;
}
/** 副职业熟练度·乐园币总价（curSpent=当前熟练度，chunks=投入几段·每段 +SUBPROF_MASTERY_PER_SKILLPOINT·按落入的档定价）。 */
export function masteryCoinCost(curSpent: number, chunks: number): number {
  let t = 0, spent = curSpent;
  for (let c = 0; c < chunks; c++) { t += MASTERY_COIN_PER_CHUNK[masteryTierIdx(spent)] ?? 80000; spent += SUBPROF_MASTERY_PER_SKILLPOINT; }
  return t;
}

/* ════════════════════════════════════════════
   技能升级（乐园设施·技能点 / 黄金技能点）systems/skillUpgrade.ts
   - 技能点：1 点 = +1 级（品级不变）；每跨 10 级分水岭(到 Lv.10/20/…) 新增一个效果，平时只涨数值。
   - 黄金技能点：1 点 = 升 1 个品级（质变·必给强力新效果·读全信息丰富演化·可联网）。
   - 复用「装备强化所」的 API（resolveApiChain('enhance')）；提示词 SKILL_LEVELUP_PROMPT（含技能/天赋世界书 + 升级 COT）。
   - 前端确定性兜住"点数↔等级/品级"映射，AI 只负责生成升级后的效果文案。
   - 付费、写入与正文只读回执由 skillTraining 在同一事务内完成。
════════════════════════════════════════════ */

// 技能品级 7 档 / 天赋评级 D~SSS（与世界书一致）——真身在 skillLevelNorm（stateParser 也要用，放那边免循环依赖），此处原样再导出，调用方不用改
export { SKILL_RARITIES, TALENT_RARITIES } from './skillLevelNorm';

/** 从 level 字符串解析当前等级数字（"入门·Lv.15"→15；"Lv.EX"→满级按 10；缺省 1）。 */
export function parseLevelNum(level?: string): number {
  const s = String(level ?? '');
  if (/Lv\.?\s*EX/i.test(s)) return 10;
  const m = s.match(/Lv\.?\s*(\d+)/i) || s.match(/(\d+)\s*级/);
  const n = m ? parseInt(m[1], 10) : 1;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** 把 level 串里的 Lv 数字换成 n（保留"入门·"这类前缀；没有 Lv 段就补 ·Lv.n）。 */
export function withLevelNum(oldLevel: string | undefined, n: number): string {
  const s = String(oldLevel ?? '');
  if (/Lv\.?\s*(?:EX|\d+)/i.test(s)) return s.replace(/Lv\.?\s*(?:EX|\d+)/i, `Lv.${n}`);
  return s ? `${s}·Lv.${n}` : `Lv.${n}`;
}

/** 是否跨过 10 级分水岭：升级区间 (oldLv, newLv] 内含 10 的整数倍。 */
export function crossesWatershed(oldLv: number, newLv: number): boolean {
  return Math.floor(newLv / 10) > Math.floor(oldLv / 10);
}

/** 旧档天赋可能带 +/− 浮动。工坊以主档报价，不修改原条目上的显示评级。 */
export function workshopRank(rarity: string | undefined, isTalent: boolean): number {
  const r = String(rarity ?? '').trim();
  if (!isTalent) return SKILL_RARITIES.indexOf(r);
  const value = r.normalize('NFKC').toUpperCase().replace(/^([A-D]|S{1,3})\s*[+−-]$/, '$1');
  return TALENT_RARITIES.indexOf(value);
}

/** 当前品级在阶梯中的序号（找不到→0）。 */
export function rarityIndex(rarity: string | undefined, isTalent: boolean): number {
  return Math.max(0, workshopRank(rarity, isTalent));
}

/** 升 steps 档品级（封顶最高档）。 */
export function bumpRarity(rarity: string | undefined, isTalent: boolean, steps: number): string {
  const ladder = isTalent ? TALENT_RARITIES : SKILL_RARITIES;
  const i = Math.min(ladder.length - 1, rarityIndex(rarity, isTalent) + Math.max(1, steps));
  return ladder[i];
}

export interface SkillUpgradeOpts {
  entry: Skill | Trait;        // 当前条目完整信息
  isTalent: boolean;
  mode: 'normal' | 'golden';   // normal=技能点升等级；golden=黄金技能点升品级·质变
  points: number;              // 本次投入点数
  newLevelNum: number;         // normal：升级后的等级数字
  crossed: boolean;            // normal：本次是否跨 10 级分水岭
  newRarity: string;           // golden：升级后的目标品级
  customInput: string;         // 主角自定义要求（可空）
  /** 升级对象；不传=主角（原行为）。P3：随从/宠物用**自身技能点**升级（随从结算×0.5 发的点终于有汇）。 */
  owner?: { id: string; name: string; tier?: string; identity?: string; tag?: string };
}

export interface SkillUpgradeResult {
  apply: Record<string, any>;  // 直接写回 updateSkill/updateTrait 的字段（已确定性强制 name/等级/品级）
  raw: any;                    // AI 原始返回（调试）
}

/** 调「装备强化所」API 生成升级后的技能/天赋；前端强制点数↔等级/品级映射。 */
export async function generateSkillUpgrade(o: SkillUpgradeOpts): Promise<SkillUpgradeResult> {
  const chain = resolveForgeApiChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
    throw new Error('请在「变量管理 → 技能强化」选择共用接口，或配置正文接口。');
  }

  const entry: any = o.entry;
  const prof: any = usePlayer.getState().profile ?? {};
  const kind = o.isTalent ? '天赋' : '技能';
  const oldRarity = entry.rarity ?? (o.isTalent ? 'D' : '普通');

  const oldLevel = parseLevelNum(entry.level);
  if (!Number.isSafeInteger(o.points) || o.points <= 0 ||
      o.mode === 'normal' && (o.newLevelNum !== oldLevel + o.points || !Number.isSafeInteger(o.newLevelNum)))
    throw Error('升级目标与投入点数不一致');
  const steps = skillMilestones(oldLevel, o.newLevelNum);
  const modeBlock = o.mode === 'normal'
    ? [
        `【升级方式】普通升级（技能点）·本次投入 ${o.points} 技能点 → 等级 ${withLevelNum(entry.level, parseLevelNum(entry.level))} ⇒ Lv.${o.newLevelNum}`,
        `【是否跨 10 级分水岭】${steps.count
          ? '是。一次完整返回 ' + steps.label + ' 的全部 ' + steps.count + ' 项质变，每个节点各新增一项独立机制，按顺序填入 milestones。effect 只写原有全部效果的强化版，不重复写新增机制。'
          : '否 —— 保留原句和所有属性加成，只提高既有数值，纯描述能力只增强原效果措辞。禁止新增机制、层数、消耗或冷却，不补写原来没有的字段。'}`,
        `【品级】保持不变（${oldRarity}）——普通升级只升等级、绝不升品级`,
      ].join('\n')
    : [
        `【升级方式】黄金升级（黄金技能点·品级质变）·本次投入 ${o.points} 黄金技能点 → 品级 ${oldRarity} ⇒ ${o.newRarity}（升 ${o.points} 档）`,
        `【要求】这是**质变**：必须给予**强力的全新效果/机制**（大幅进化、有记忆点）；读全部原信息后在其基础上**丰富演化**，原有内核与全部已有加成一律保留再叠加；若接口支持联网请先 Google 检索该技能蓝本，让质变更专业还原`,
      ].join('\n');

  const who = o.owner && o.owner.id !== 'B1' ? o.owner : null;
  const userMsg = [
    who
      ? `【角色·主角的${who.tag || '随从'}】${who.name}[${who.id}]　阶位:${who.tier || '—'}　职业/身份:${who.identity || '—'}（升级对象是这名随从，不是主角本人；效果措辞以其为主语）`
      : `【角色】${prof.name || '主角'}　阶位:${prof.tier || '—'}　职业:${prof.identity || '—'}`,
    modeBlock,
    `【当前${kind}·完整信息（JSON）】\n${JSON.stringify(entry, null, 1)}`,
    `【主角的自定义要求】${o.customInput.trim() || '（未填写 —— 由你按该' + kind + '的主题/流派与技能/天赋世界书，自拟一个贴切且强力的升级方向）'}`,
    `请严格按系统要求（尤其"普通升级 vs 黄金质变"的区分、"只增不减·保留原有全部内容再往上叠"、"体现投入点数后的能力提升"），**只输出升级后的完整 ${kind} JSON object**。`,
  ].join('\n\n');

  const requirement = o.mode === 'normal' && steps.count
    ? '\n【本次 JSON 补充格式】正文对象必须额外带顶层字段 "milestones":[{"level":整十级数字,"effect":"该节点新效果"}]。实际节点为 ' + steps.label + '，共 ' + steps.count + ' 个，逐一列全，不能合并。effect 主字段仅保留及强化旧效果。本要求优先于旧版单项格式。'
    : o.mode === 'normal'
      ? '\n【普通升级】effect 按原分句逐项填写，不增加新机制。已有【Lv.数字】标记按原行保留，标记里的数字不能改。保留所有量词与单位、消耗和冷却，逐项增强既有数值。只有文字的能力在原句中细化具体优势。'
      : '';
  const response = await apiChatFallback(chain, [
    { role: 'system', content: getPrompt('SKILL_LEVELUP_PROMPT', SKILL_LEVELUP_PROMPT) + requirement },
    { role: 'user', content: userMsg },
  ], { promptTask: 'skillLevel', timeoutMs: 150000 });
  return validateProduct(response, `${kind}${o.mode === 'golden' ? '黄金质变' : '普通升级'}未通过校验，本次未扣费。`, content => {

    // 解析 JSON object
    let s = String(content ?? '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const i = s.indexOf('{'), j = s.lastIndexOf('}');
    if (i >= 0 && j > i) s = s.slice(i, j + 1);
    const raw: any = lenientJsonParse(s);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('AI 返回的不是有效 JSON 对象（可重试；思考型模型/上下文过长/被安全过滤都可能）');
    }

    // 确定性强制：name 不变；普通=品级不变+目标等级；黄金=目标品级
    const breakthrough = o.mode === 'golden' || crossesWatershed(parseLevelNum(entry.level), o.newLevelNum);
    const apply: Record<string, any> = { ...upgradeEffects(entry, raw, breakthrough), name: entry.name };
    if (o.mode === 'normal') {
      if (steps.count) apply.effect = milestoneEffect(entry.effect ?? '', raw, steps);
      apply.rarity = oldRarity;
      // 顺手治旧数据：老条目的 level 里可能混着品级（"传说·Lv.1"），而 withLevelNum 只换数字、会把它一路带下去
      const level = breakthrough && typeof raw.level === 'string' && raw.level.trim() ? raw.level : entry.level;
      const base = o.isTalent ? level : normalizeSkillLevel(level, undefined).level;
      apply.level = withLevelNum(base, o.newLevelNum);
    } else {
      apply.rarity = o.newRarity;
      apply.level = typeof raw.level === 'string' && raw.level.trim() ? raw.level : o.isTalent ? `${o.newRarity}·觉醒` : `Lv.1`;
    }
    // 清理：天赋不该带技能专属机读字段
    if (o.isTalent) { delete apply.combat; delete apply.skillType; delete apply.cooldown; delete apply.cost; delete apply.target; delete apply.damage; delete apply.tags; }

    trackProduct(apply, response.traceId);
    const ladder = o.isTalent ? TALENT_RARITIES : SKILL_RARITIES;
    reviewProduct(apply,
      `${who ? '随从' : '主角'}${kind}·${o.mode === 'golden' ? '黄金质变' : '普通升级'}，按 ${o.points} 点生成，保留原名称。`,
      o.mode === 'normal'
        ? `等级 Lv.${parseLevelNum(entry.level)} → Lv.${o.newLevelNum}，${entry.rarity == null ? '补入默认品级' : '保留原品级'}，${breakthrough ? '跨过' : '未跨过'}十级分水岭。`
        : `按目标品级生成${ladder.includes(o.newRarity) ? '，目标为 ' + o.newRarity : ''}。结算时再核对持有者和余额。`);
    return { apply, raw };
  });
}

/* ════════════════════════════════════════════
   技能 / 天赋 融合（乐园设施·技能熔炉）systems/skillUpgrade.ts
   - 把某角色 2+ 个已有 技能/天赋 投入熔炉，熔铸成 1 个全新条目；来源可技能/天赋混合。
   - **对象可以是主角，也可以是任意 NPC / 随从 / 宠物 / 召唤物**（opts.owner；不传=主角，行为与旧版一致）。
     非主角时追加 SKILL_FUSION_NPC_RULE：强度锚定换成该角色自己的阶位/生物强度、不越主人、形态守恒。
     UI 单一实现见 components/SkillFusionBox.tsx（主角面板与 NPC 详情共用）。
   - 混合模式前端抽取产物，定向模式由面板指定。AI 只负责生成指定类型。
   - 复用「装备强化所」API；提示词 SKILL_FUSION_RULE（含技能/天赋世界书 + 融合铁则）。
   - skillFusion.ts 核验角色、来源与锁定状态，再一次性登记结果和可撤回的收据。
════════════════════════════════════════════ */

export type FuseKind = 'skill' | 'talent';
export interface FuseSource { kind: FuseKind; entry: Skill | Trait; }

/** 熔铸对象（缺省=主角 B1，读 playerStore）。NPC/宠物/召唤物 传自己的档案 → 强度锚定换成它自己的阶位/生物强度。 */
export interface FusionOwner {
  id: string;            // 'B1' | C/G 编号
  name: string;
  tier?: string;         // 阶位（含 Lv）
  identity?: string;     // 职业 / 身份
  tag?: string;          // npcTag：契约者/土著/随从/宠物/召唤物（主角不填）
  bioStrength?: string;  // 生物强度档（NPC 侧的强度锚）
  bodyType?: string;     // 形态（召唤物形态守恒）
  ownerName?: string;    // 主人显示名（随从/宠物/召唤物）
}

export interface SkillFusionOpts {
  sources: FuseSource[];   // 参与熔铸的技能/天赋（≥2）
  outKind: FuseKind;       // 前端指定的产物类型（技能/天赋）
  customInput: string;     // 自定义倾向（可空）
  owner?: FusionOwner;     // 熔铸对象；不传=主角（原行为）
}
export interface SkillFusionResult {
  apply: Record<string, any>;  // 写回 addSkill/addTrait 的字段（不含 id/addedAt；已强制类型 schema）
  outKind: FuseKind;
  raw: any;
}

/** 技能产物继承最高技能等级，纯天赋转化从 Lv.1 起步。 */
export function inheritedSkillLevel(sources: FuseSource[]) {
  return Math.max(1, ...sources.filter(s => s.kind === 'skill').map(s => parseLevelNum(s.entry.level)));
}
export async function generateSkillFusion(o: SkillFusionOpts): Promise<SkillFusionResult> {
  const chain = resolveForgeApiChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
    throw new Error('请在「变量管理 → 技能强化」选择共用接口，或配置正文接口。');
  }

  const prof: any = usePlayer.getState().profile ?? {};
  const isPlayer = !o.owner || o.owner.id === 'B1';
  const who = isPlayer ? (prof.name || '主角') : o.owner!.name;
  const outLabel = o.outKind === 'skill' ? '技能' : '天赋';
  const list = o.sources.map((s, i) => {
    const e: any = s.entry;
    return `${i + 1}. 【${s.kind === 'skill' ? '技能' : '天赋'}】${e.name}\n${JSON.stringify(e, null, 1)}`;
  }).join('\n\n');

  // 熔铸对象抬头：主角保持原格式（零回归）；NPC/宠物/召唤物 换成带标签·主人·生物强度的抬头，强度锚定随之换人
  const ownerHead = isPlayer
    ? `【角色】${who}　阶位:${prof.tier || '—'}　职业:${prof.identity || '—'}　等级:Lv.${prof.level ?? '—'}`
    : [`【熔铸对象·非主角】${who}[${o.owner!.id}]`,
      o.owner!.tag && `　标签:${o.owner!.tag}`,
      `　阶位:${o.owner!.tier || '—'}`,
      o.owner!.identity && `　职业/身份:${o.owner!.identity}`,
      o.owner!.bioStrength && `　生物强度档:${o.owner!.bioStrength}`,
      o.owner!.bodyType && `　形态:${o.owner!.bodyType}`,
      o.owner!.ownerName && `　主人:${o.owner!.ownerName}`,
    ].filter(Boolean).join('') + `\n（产物的品级/数值一律锚定**这一位**的阶位与生物强度，不是主角的；也不得超过其主人同类能力的水准）`;

  const userMsg = [
    ownerHead,
    `【参与熔铸的技能/天赋（共 ${o.sources.length} 个·含完整信息）】\n${list}`,
    `【本次熔铸产物类型】＝ **${outLabel}**（前端已确定，务必只产出「${outLabel}」类型的 JSON；技能与天赋可互相熔铸转化）`,
    o.outKind === 'skill' ? `技能等级锁定为 Lv.${inheritedSkillLevel(o.sources)}，按此等级生成效果，必须填写新名称和非空 effect。` : '天赋必须填写新名称和非空 effect。',
    `【${isPlayer ? '主角' : who}的自定义倾向】${o.customInput.trim() || '（未填写 —— 由你按各来源的共性主题与流派，自拟一个贴切且强力的熔铸方向）'}`,
    `【联网检索·必做】请先调用联网搜索（Google Search / 内置检索工具）检索各来源技能/天赋及同类经典游戏·小说·神话·动漫中相近技能天赋的机制与效果设计，博采众长以丰富本次熔铸产物的机制与效果库，再消化为贴合轮回乐园的原创效果（不照搬他作专有名词/数值，也不得借此突破品级与 attrBonus 上限；接口不支持联网时凭已有知识写到最丰富）。`,
    `请把以上 ${o.sources.length} 个来源熔铸成**一个**全新的、属于 ${who} 的「${outLabel}」，严格按系统要求（先联网检索充实效果库、融会贯通再质变、忠于设定不浮夸、只输出 JSON 本体）。`,
  ].join('\n\n');

  const sysPrompt = getPrompt('SKILL_FUSION_RULE', SKILL_FUSION_RULE)
    + (isPlayer ? '' : '\n\n' + getPrompt('SKILL_FUSION_NPC_RULE', SKILL_FUSION_NPC_RULE));   // 非主角才追加（换锚点/不越主人/形态守恒）
  const response = await apiChatFallback(chain, [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: userMsg },
  ], { promptTask: 'skillFusion', timeoutMs: 150000 });
  return validateProduct(response, `熔铸结果未通过校验，未采纳新的${outLabel}。`, content => {

    // 解析 JSON object
    let s = String(content ?? '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const i = s.indexOf('{'), j = s.lastIndexOf('}');
    if (i >= 0 && j > i) s = s.slice(i, j + 1);
    const raw: any = lenientJsonParse(s);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.name !== 'string' || !raw.name.trim()) {
      throw new Error('AI 返回的不是有效 JSON 对象（可重试；思考型模型/上下文过长/被安全过滤都可能）');
    }

    // 前端强制产物类型 schema：清理不属于该类型的机读字段、补默认档
    const apply: Record<string, any> = { ...raw, name: String(raw.name).trim() };
    for (const key of ['id', 'addedAt', 'numeric', 'duelRules', 'locked', 'fusionLocked', 'owner', 'ownerId', 'charId']) delete apply[key];
    if (o.outKind === 'talent') {
      delete apply.combat; delete apply.skillType; delete apply.cooldown; delete apply.cost; delete apply.target; delete apply.damage; delete apply.tags; delete apply.numeric;
      if (!apply.rarity) apply.rarity = 'B';
      if (!apply.source) apply.source = `技能熔炉·${o.sources.map((x) => (x.entry as any).name).join('+')}`;
    } else {
      if (!apply.rarity) apply.rarity = '稀有';
      apply.level = 'Lv.' + inheritedSkillLevel(o.sources);
    }

    trackProduct(apply, response.traceId);
    const skills = o.sources.filter(s => s.kind === 'skill').length;
    const defaults = [!raw.rarity && '品级'].filter(Boolean);
    reviewProduct(apply,
      `${isPlayer ? '主角' : '其他角色'}熔铸，来源为 ${skills} 个技能和 ${o.sources.length - skills} 个天赋，产物为 1 个${outLabel}。`,
      '不沿用模型提供的编号或添加时间。' + (defaults.length ? defaults.join('和') + '已采用默认值。' : '') +
        (o.outKind === 'talent' ? '天赋已排除技能专有字段。' : '技能等级按素材继承为 ' + apply.level + '。'));
    return { apply, outKind: o.outKind, raw };
  });
}
