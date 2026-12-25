/** 此处只负责无图物品的外形。判定不更改物品分类、战斗数值或装备槽。 */
export const weaponKinds = [
  'sword', 'greatsword', 'katana', 'scimitar', 'dagger', 'twin', 'rapier', 'gunblade', 'claw',
  'axe', 'hammer', 'scythe', 'lance', 'halberd', 'chain',
  'bow', 'crossbow', 'gun', 'pistol', 'revolver', 'sniper', 'shotgun', 'heavy',
  'staff', 'wand', 'orb', 'chakram', 'fan',
] as const;
export type WeaponKind = typeof weaponKinds[number];

export interface RelicIdentity {
  category?: string;
  name?: string;
  subType?: string;
  equipSlot?: string;
  appearance?: string;
  description?: string;
}

type Rule = readonly [WeaponKind, RegExp];
const specific: readonly Rule[] = [
  // 复合兵器先于其组成词。常见别称、简繁和英文缩写也用于导入的异世界物品。
  ['gunblade', /枪刃|枪剑|刃枪|剑枪|铳剑|铳刃|枪刀|刀枪一体|gunblade/i],
  ['chakram', /环刃|刃环|刃轮|飞轮|圆月轮|轮刃|轮锯|乾坤圈|风火轮|飞盘|chakram/i],
  ['twin', /双(?:持|手各持|生|把|刃)?(?:短刀|刀|短剑|剑|刃(?!斧|剑|矛|长枪)|匕首|匕|短刃)|对刃|对剑|对刀|一对.{0,3}(?:短剑|匕首|弯刀)|dual\s*(?:blades?|daggers?|swords?)/i],
  ['chain', /链枷|链锤|流星锤|锁链|锁镰|链镰|九节鞭|长鞭|软鞭|链刃|flail|whip/i],
  ['claw', /手爪|指爪|利爪|爪刃|爪套|拳刃|钢爪|铁爪|爪刺|腕刃|虎爪|狼爪|指虎|claws?|knuckles?/i],
  ['greatsword', /巨剑|重剑|阔剑|大剑|双手剑|巨刃|斩马剑|巨型.{0,3}剑|great\s*sword|claymore/i],
  ['rapier', /刺剑|细剑|细身剑|花剑|西洋剑|轻剑|迅捷剑|军刺|rapier/i],
  ['katana', /太刀|打刀|武士刀|日轮刀|日本刀|居合刀|野太刀|唐刀|直刀|katana|tachi/i],
  ['scimitar', /弯刀|弧刀|弯刃|马刀|圆月刀|弧月刃|军刀|朴刀|战刀|雁翎刀|scimitar|saber|sabre/i],
  ['dagger', /匕首|短匕|短剑|短刀|飞刀|袖剑|短刃|刺刀|苦无|蝴蝶刀|dagger|knife/i],
  ['halberd', /战戟|大戟|戟|偃月刀|关刀|薙刀|叉戟|halberd|trident/i],
  ['axe', /战斧|板斧|斧头|双刃斧|巨斧|长斧|劈斧|斧(?:$|[·（(])|battleaxe|\baxe\b/i],
  ['hammer', /战锤|铁锤|重锤|巨锤|大锤|锻锤|钉锤|狼牙棒|战槌|锤$|hammer|mace/i],
  ['scythe', /镰刀|战镰|长镰|巨镰|镰刃|镰$|scythe/i],
  ['crossbow', /弩|crossbow/i],
  ['bow', /长弓|短弓|猎弓|强弓|复合弓|反曲弓|弓箭|战弓|弓身|弓$|longbow|shortbow|\bbow\b/i],
  // 精确枪械名优先于长枪。只有模糊的「枪」留到末尾。
  ['revolver', /左轮|转轮手枪|六发转轮|revolver/i],
  ['sniper', /狙击|狙击铳|狙击步枪|反器材|精确射手|狙枪|重狙|大狙|巴雷特|sniper|\bAWP\b/i],
  ['shotgun', /霰弹|散弹|喷子|双管猎枪|散射枪|猎枪|shotgun/i],
  ['heavy', /机炮|火炮|重炮|加农炮|手炮|炮筒|火箭筒|榴弹发射|轨道炮|重机枪|加特林|转管机枪|多管机枪|炮$|cannon|minigun|launcher/i],
  ['pistol', /手枪|手铳|短铳|自动手枪|短铳枪|沙漠之鹰|沙鹰|格洛克|pistol|handgun|glock/i],
  ['gun', /步枪|冲锋枪|机枪|突击枪|磁轨枪|激光枪|火枪|火铳|步铳|自动枪|枪托|弹匣|弹膛|扳机|枪管|枪口|枪机|rifle|carbine|shot\s*rifle|\bsmg\b/i],
  ['lance', /长枪|长柄枪|龙枪|骑枪|战枪|银枪|缨枪|尖枪|投枪|枪矛|枪尖|枪头|矛|长矛|长槊|标枪|spear|lance|pike/i],
  ['fan', /铁扇|折扇|羽扇|团扇|战扇|芭蕉扇|扇刃|扇$|\bfan\b/i],
  ['wand', /魔杖|短杖|手杖|魔棒|咒棒|短法杖|wand/i],
  ['orb', /法球|魔球|能量球|宝珠|魔珠|水晶球|星球仪|浮游球|\borb\b/i],
  ['staff', /法杖|权杖|长杖|节杖|巫杖|祭杖|锡杖|杖$|staff|scept(?:er|re)/i],
];
const general: readonly Rule[] = [
  ['sword', /剑|剑刃|剑身|长剑|单手剑|sword/i],
  ['katana', /刀|长刀|刀身/],
  ['gun', /枪械|火器|枪|铳|firearm|\bgun\b/i],
  ['bow', /弓/],
  ['staff', /法器|法棒/],
  ['sword', /刃/],
];

function label(value?: string) {
  return typeof value === 'string' ? value.slice(0, 650).normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
}
const lookup = (text: string, rules: readonly Rule[]) => text ? rules.find(([, re]) => re.test(text))?.[0] : undefined;
const protectedItem = /宝箱|武器箱|礼盒|装配图|图纸|配方|碎片|残片|零件|碎屑|技能书|技能卷轴|秘籍|秘典|法典|手册|卷轴|古籍|挂坠|吊坠|项链|护符|徽章|胸针|戒指|指环|扳指|护腕|头盔|战甲|胸甲|护甲|沙漏|钥匙|药剂|药水|药瓶|(?:剑鞘|刀鞘|枪套|弓袋|弓弦|刀柄|剑柄|弹匣|子弹|矢袋|吊饰|戒)(?:$|[+·（(\s])/;

/** 先检查物品身份。具体细分类优先，粗略的「枪械、剑」等允许名称进一步细分。 */
export function detectWeapon({category, name, subType, appearance, description}: RelicIdentity): WeaponKind | undefined {
  const cat = label(category), type = label(subType), title = label(name);
  if (/防具|饰品|消耗品|宝石|材料|载具|丹药|灵药|功法|符箓|工具|技能书/.test(cat)) return;
  if (protectedItem.test(title) || protectedItem.test(type)) return;
  if (/盾|靴|护胫|手甲|手套|拳套|臂甲|面具|头甲/.test(title + ' ' + type) && !/剑盾|枪盾/.test(title + ' ' + type)) return;
  const direct = lookup(type,specific) ?? lookup(title,specific);
  if (direct) return direct;
  const generic = lookup(type,general) ?? lookup(title,general);
  // 只有粗类时允许细化，但不拿「附加火枪伤害」等说明覆盖明确武器。
  if (generic && !/^(?:枪械|火器|剑|刀|弓|枪|剑类|冷兵器|法器)$/.test(type || title)) return generic;
  if (cat && cat !== '武器' && cat !== '法宝') return generic;
  for (const text of [label(appearance), label(description)]) {
    const hint = lookup(text,specific) ?? lookup(text,general);
    if (hint && (!generic || generic === hint
      || (generic === 'gun' && ['pistol','revolver','sniper','shotgun','heavy'].includes(hint))
      || (generic === 'sword' && ['greatsword','rapier','gunblade','twin'].includes(hint))
      || (generic === 'staff' && ['orb','wand'].includes(hint)))) return hint;
  }
  if (generic) return generic;
  if (cat === '法宝') return 'staff';
  if (cat === '武器' || title === '破晓') return 'sword';
}
