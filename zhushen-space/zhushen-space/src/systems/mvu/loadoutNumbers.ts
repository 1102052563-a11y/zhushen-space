import { ITEM_GRADES } from '../../store/itemStore';
import { targetScoreFor } from '../equipAscend';
import { parseRealmParts } from '../npcGrowthGuard';
import { INITIAL_TALENT_LEVEL, normalizeSkillLevel, SKILL_RARITIES, TALENT_RARITIES } from '../skillLevelNorm';
import type { AbilityBasis } from './abilityNumbers';
import type { Data } from './castFields';

type Npc = { realm?: string; profession?: string };
export function abilityBasis(owner: Npc & { tier?: string; attrs?: { int: number; str: number; agi: number } }): AbilityBasis {
  const { attrs, profession = '' } = owner;
  const caster = /术士|法师|牧师|祭司|魔导|巫师|咒师|召唤师/.test(profession);
  const physical = /战士|剑士|枪手|武者|弓手|格斗|刺客/.test(profession);
  return { tier: Math.max(1, parseRealmParts(owner.realm || owner.tier || '').tierIdx + 1),
    affinity: caster || !physical && attrs && attrs.int > Math.max(attrs.str, attrs.agi) ? 'magic' : 'physical' };
}
const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const empty = (v: unknown) => v === undefined || (typeof v === 'string' && !v.trim());
function fill(row: Data, defaults: Data) {
  const result = { ...row };
  for (const [k, v] of Object.entries(defaults)) if (empty(row[k]) && v !== undefined) result[k] = v;
  return result;
}

// 不把战斗中触发的短期加成复制成永久面板值。原效果整段保留，原有明确数值优先。
const temporary = /触发|命中|受击|暴击时|攻击时|使用后|激活|临时|限时|期间|每回合|持续\s*\d+|冷却|低于|高于|不足|叠加|概率|几率/;
const attributes = /(?:力量|敏捷|体质|智力|魅力|幸运)\s*[+-]\s*\d+(?!\d|\s*[.％%])/g;
function permanentBonus(source: string) {
  if (temporary.test(source)) return;
  const values = source.match(attributes);
  if (values?.length) return [...new Set(values)].join('、');
}

function equipment(row: Data, numbers: Data, source: string) {
  const category = text(row.类型);
  if (!['武器', '防具', '饰品', '法宝'].includes(category)) return row;
  const rank = ITEM_GRADES.findIndex(s => s === row.品级) + 1;
  if (!rank) return row;
  const g = typeof numbers.grade === 'number' && Number.isInteger(numbers.grade) &&
    numbers.grade > 0 && numbers.grade <= ITEM_GRADES.length ? numbers.grade : rank;
  const lines = Array.isArray(numbers.statLines) ? numbers.statLines.map(text) : [];
  const body = [source, ...lines].join('。');
  const stats = body.split(/[。；\n]/).filter(s => !temporary.test(s)).flatMap(s =>
    s.match(/(?:物理|法术|魔法)?(?:攻击力|防御力|护甲|魔抗|法抗)\s*[:：]?\s*\+?\s*\d+(?:\s*[-~～至]\s*\d+)?(?!\d|\s*[.％%~～至-])/g) ?? []);
  const magic = /法杖|短杖|魔杖|法器|魔典|法术|魔法/.test(text(row.名称) + text(row.细分类型));
  // computeDerived 读到攻防后就不再按装备品质估算；只取本体主通道，不再额外叠加六维。
  const base = category === '武器' ? (magic ? '法术攻击力+' : '物理攻击力+') + g * 8
    : category === '防具' ? '物理防御力+' + g * 6
    : category === '法宝' ? '法术攻击力+' + g * 4 : '法术防御力+' + g * 2;
  const max = 10 + g * 5;
  const durability = body.match(/耐久(?:度)?[：:\s]*(\d+\/\d+)/)?.[1];
  const score = body.match(/评分[：:\s]*(\d+)/)?.[1];
  return { ...fill(row, {
    攻防: stats.length ? [...new Set(stats)].join('，') : /无攻防|不提供攻防/.test(body) ? undefined : base,
    耐久: durability ?? (/无耐久|无限耐久|永不磨损/.test(body) ? undefined : max + '/' + max),
    评分: score ?? String(targetScoreFor(g)),
  }), 数值: fill(numbers, { grade: g }) };
}

// 只为能辨明倾向的常驻能力选一个属性。装备名、职业和主动招式不能凭空改变六维。
function attribute(name: string) {
  if (/力量|巨力|蛮力|臂力|怪力/.test(name)) return '力量';
  if (/耐性|耐力|体质|体魄|坚韧|重心|强健/.test(name)) return '体质';
  if (/心算|智力|智识|精神|感知|辨识|辨方|记忆|方位|细心|听觉|视觉|敏锐|直觉|洞察|字形/.test(name)) return '智力';
  if (/敏捷|速度|迅捷|灵巧|身法|平衡|协调|手稳|节律|距离感/.test(name)) return '敏捷';
  if (/魅力|亲和|口才|识客|善记人名/.test(name)) return '魅力';
  if (/幸运|运气|气运/.test(name)) return '幸运';
}
function bonus(row: Data, source: string, cap: number, npc?: Npc) {
  if (!empty(row.属性加成)) return row.属性加成;
  const explicit = permanentBonus(source);
  if (explicit) return explicit;
  if (cap <= 0 || temporary.test(source) || /[+\-％%]\s*\d*|无属性|不增加|仅在|只有|限定|上限/.test(source)) return;
  const key = attribute(text(row.名称));
  const tier = npc?.realm ? parseRealmParts(npc.realm).tierIdx + 1 : 1;
  if (key) return key + '+' + Math.min(cap, Math.max(1, tier));
}

function talent(row: Data, numbers: Data, source: string, npc?: Npc) {
  const rank = TALENT_RARITIES.indexOf(text(row.品级));
  if (rank < 0 && row.品级 !== '负面') return row;
  const attr = rank < 0 ? row.属性加成 : bonus(row, source, [1, 1, 2, 2, 3, 4, 5][rank], npc);
  const profile = text(row.类型) || (/能量|魔力|法力/.test(text(row.名称)) ? '能量类' : '技巧类');
  return { ...fill(row, { 类型: profile, 等级: INITIAL_TALENT_LEVEL, 属性加成: attr }),
    数值: fill(numbers, { rarity: text(row.品级).toLowerCase(), profile, intensity: text(attr) || text(row.品级) + '级' }) };
}

function impact(source: string) {
  const multiplier = source.match(/(?:物理|法术|魔法)(?:攻击力?|伤害)(?:的)?\s*[×x*]?\s*\d+(?:\.\d+)?\s*[%％]/)?.[0];
  if (multiplier) return multiplier.replace('％', '%');
  const reverse = source.match(/(\d+(?:\.\d+)?)\s*[%％]\s*(?:的)?(物理|法术|魔法)(?:攻击|伤害)/);
  if (reverse) return reverse[2] + '攻击' + reverse[1] + '%';
  const fixed = source.match(/(?:造成|附加)\s*(\d+)\s*点?(?:固定)?伤害|固定(?:伤害)?[：:\s]*(\d+)\s*点?伤害/);
  if (fixed) return '+' + (fixed[1] ?? fixed[2]) + '固定';
}

function skill(row: Data, numbers: Data, source: string, npc?: Npc) {
  const rank = Math.max(0, SKILL_RARITIES.indexOf(normalizeSkillLevel(row.等级, row.品级).rarity ?? ''));
  const name = text(row.名称), kind = text(row.类型);
  const info = name + '。' + source;
  const passive = /被动|常驻/.test(kind);
  const amount = impact(source);
  const damage = text(row.伤害);
  const attack = !!amount || (!!damage && !/^(无|0|无伤害)$/.test(damage)) ||
    /斩击|突刺|速射|射击|火球|挥砍|猛击|重拳|穿刺|劈砍|轰击|剑气|造成[^。，；]{0,12}伤害/.test(info);
  const profile = text(numbers.activeProfile) || (passive ? 'passive'
    : /治疗|疗伤|治愈|回复生命|恢复生命|回血|回春/.test(info) ? 'heal'
    : /护盾|格挡|结界|防御姿态|护身架势|侧步卸力/.test(info) ? 'guard'
    : /无伤害|不造成伤害|无法造成伤害|辅助|净化|驱散|增益/.test(info) ? 'support'
    : attack ? 'attack' : 'utility');
  const targetText = text(row.目标) || source;
  const enemy = profile === 'attack';
  const ally = /友方|友军|队友|伤者|伤员/.test(targetText) || (profile === 'heal' && !/敌/.test(targetText));
  const count = targetText.match(/(?:至多|最多|上限)?\s*([1-9]\d?)\s*(?:名|个)(?:敌人|目标|单位|队友|友军)/)?.[1];
  const area = /群体|所有敌人|全体|范围内|所有友军/.test(targetText) || Number(count) > 1 ||
    (typeof numbers.maxTargets === 'number' && numbers.maxTargets > 1) || /^(allEnemy|allAlly|all)$/.test(text(numbers.targetMode));
  const mode = text(numbers.targetMode) || (passive || /^(自身|自己)$/.test(targetText) ? 'self'
    : ally ? (area ? 'allAlly' : 'ally') : enemy || /敌方|敌人/.test(targetText) ? (area ? 'allEnemy' : 'enemy') : 'self');
  const target = mode === 'self' ? '自身' : mode === 'allEnemy' ? '敌方群体' : mode === 'allAlly' ? '友方群体'
    : mode === 'enemy' ? '敌方单体' : mode === 'ally' ? '友方单体' : '指定目标';
  const cost = source.match(/(?:消耗|耗费|花费)[：:\s]*(\d+)\s*点?\s*(?:EP|MP|蓝量|法力|魔力|能量)/i)?.[1]
    ?? source.match(/(?:EP|MP|蓝量|法力|魔力|能量)(?:消耗|耗费)[：:\s]*(\d+)(?!\d|\s*[.％%])/i)?.[1];
  const cd = source.match(/(?:冷却(?:时间)?|CD)[：:\s]*(\d+)\s*(?:个)?(?:回合|轮)/i)?.[1];
  const magic = /法术|魔法|魔力|火球|冰锥|咒|元素|雷电/.test(info) ||
    (!/物理|拳|箭|弓|刀|剑/.test(info) && /法师|术士/.test(npc?.profession ?? ''));
  // EP 使用战斗引擎的七档基础值；实际扣费仍由 effectiveSkillCost 结合蓝量上限确定。
  const base = profile === 'utility' ? 1 : [5, 8, 10, 14, 18, 24, 30][rank];
  return { ...fill(row, {
    目标: target,
    消耗: (cost ?? (passive || /无消耗|不消耗/.test(source) ? 0 : base)) + ' EP',
    冷却: (cd ?? (passive || /无冷却/.test(source) ? 0 : 1 + Math.floor(rank / 2))) + '回合',
    伤害: enemy && !passive ? amount ?? (magic ? '法术攻击' : '物理攻击') + (100 + 20 * rank) + '%' : undefined,
    属性加成: passive ? bonus(row, source, [0, 1, 1, 2, 3, 4, 5][rank], npc) : undefined,
  }), 数值: fill(numbers, { grade: 1 + Math.floor(rank / 2), activeProfile: profile, targetMode: mode,
    targetScope: area ? 'area' : 'single', maxTargets: count ? Number(count) : area ? undefined : 1 }) };
}

/** 仅用于 NPC 新条目。保留已有值和无效字段，让协议层照常报告类型错误。 */
export function withNpcLoadoutNumbers(group: string, row: Data, npc?: Npc): Data {
  if (row.数值 !== undefined && (!row.数值 || typeof row.数值 !== 'object' || Array.isArray(row.数值))) return row;
  const source = [row.效果, row.描述].map(text).filter(Boolean).join('。');
  const numbers = (row.数值 ?? {}) as Data;
  if (group === '新增物品') return equipment(row, numbers, source);
  if (group === '新增技能') return skill(row, numbers, source, npc);
  if (group === '新增天赋') return talent(row, numbers, source, npc);
  return row;
}
