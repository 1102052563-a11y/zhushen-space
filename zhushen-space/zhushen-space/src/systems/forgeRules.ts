import { gradeToNum, ITEM_GRADES, maxAffixEntriesFor, splitAffixEntries, type InventoryItem } from '../store/itemStore';
import type { AscendPreview, NameChoice } from './equipAscend';
import { gearStatFields, scaleGearStats } from './gearStatFields';
import { generatedCombatStat, gradeGrowth, weaponBudget } from './combatEquipment';
import { attributeBonus } from './attrBonus';

const LEGEND = ITEM_GRADES.indexOf('传说级') + 1;
export const bindsTrueName = (targetRank: number) => targetRank >= LEGEND;

export function ascendedName(it: InventoryItem, selected: string, targetRank: number) {
  if (it.forgeName?.locked) return it.forgeName;
  const aliases = Array.from(new Set([...(it.forgeName?.aliases ?? []), it.name])).filter(n => n !== selected);
  return { original: it.forgeName?.original || it.name, aliases, locked: bindsTrueName(targetRank) };
}

const EPIC = ITEM_GRADES.indexOf('史诗级') + 1;
const byGrade = [
  '以本体的工艺极限为界，留下可辨识的器名。',
  '只改变一种具体交锋条件，必须写明何时无效。',
  '可以辨认残留的意志，需接触媒介，误判有代价。',
  '从材质记忆或损耗入手，明确能保全什么、必须舍弃什么。',
  '追溯一个能力的来源，明确印记、施术者或距离约束。',
  '延续一条已经成立的性质，写明对手何时能切断它。',
  '遵循本件原有来历和世界边界，不能凭空改写战果。',
];

function purpose(it: InventoryItem) {
  const body = [it.subType, it.forgeName?.original || it.name, it.equipSlot].join(' ');
  if (/镐|锄|钓竿|采集|勘探|开采/.test(body)) return '工具写接触材料与采集代价，不附加伤害';
  if (/靴|履|鞋|足部|脚部/.test(body)) return '足部写步伐、立足地形与失足条件';
  if (/头盔|头部|面甲|护目/.test(body)) return '头部写视野与感知盲区';
  if (/盾|护腕|臂甲|手套/.test(body)) return '手臂或盾牌写受力方向、卸力与反震';
  if (it.category === '防具') return '防具写覆盖部位、来袭方向及未受保护的部位';
  if (it.category === '饰品') return '饰品写感知、预警或代偿，说明依附的媒介';
  if (/枪械|手枪|步枪|弩|弓|狙击/.test(body)) return '远程武器写弹道、弹药、瞄准与遮挡';
  if (it.category === '武器') return '武器按实际形制写接触点、力道、破绽或消耗';
  return '延续原用途及其失效条件';
}

export function forgeGuide(it: InventoryItem, rank = gradeToNum(it.gradeDesc), naming = false) {
  return [
    '【本件装备约束】' + ITEM_GRADES[rank - 1] + '。' + purpose(it) + '。',
    byGrade[rank - LEGEND] || '以当前材料、结构和用途为限，低阶不写毁天灭地的能力。',
    '旧词缀保持原名。新词缀各写一项，写明作用对象、触发条件、能力边界或代价。禁止超级、至尊等装饰前缀和越级注水。',
    rank >= EPIC && '新词缀禁叠层、刷冷却、无条件必杀。不要虚构系统自动执行的技能、数值或永久资源。用“仅在…时…，若…则无效”这样的具体条件。',
    naming && (it.forgeName?.locked ? '真名已锁，name 原样照抄。' :
      'name 只提供一个贴合本体的新候选器名，2 至 12 字，不加品级、强化等级、前缀或后缀。通报和描述不提新名，不宣布已经改名。'),
  ].filter(Boolean).join('\n');
}

const vanity = /超级|至尊|绝世无双|究极|无敌版|神级|超神|王者版|豪华版|典藏版|顶配/;
export function nameProposal(it: InventoryItem, suggested: unknown, rank: number, tendency = '') {
  const original = it.forgeName?.original || it.name;
  const locked = !!it.forgeName?.locked;
  const raw = typeof suggested === 'string' ? suggested.normalize('NFKC').trim().replace(/^[「『《【]|[」』》】]$/g,'') : '';
  const candidate = !locked && raw !== it.name && raw !== original && /^[\p{L}][\p{L}·]{1,11}$/u.test(raw)
    && !vanity.test(raw) && !/传说级|史诗级|圣灵级|不朽级|轮回级|强化|重铸|进阶|未命名|候选|原名|^无$/.test(raw)
    && !(rank < LEGEND && /弑神|创世|灭世|屠神|神罚|诸神|永恒|终焉/.test(raw))
    && !raw.endsWith(it.name) && !raw.startsWith(it.name) ? raw : undefined;
  const renamed = !!candidate && /改名|更名|重命名|换个名|新名字|命名为/.test(tendency) && !/不改名|不更名|保留原名/.test(tendency);
  return { original, locked, canLock: !locked && bindsTrueName(rank), currentName: it.name,
    candidate, renamed, name: renamed ? candidate! : it.name };
}

export function chosenName(p: AscendPreview, choice?: NameChoice) {
  if (p.locked || choice === 'current') return p.currentName;
  if (choice === 'original') return p.original;
  if (choice === 'candidate') return p.candidate || p.currentName;
  return p.name;
}

// 未变过的旧词条保持原样。仅校验本次新写入的部分，避免旧档被迫重铸。
export function validateForge(it: InventoryItem, affix?: string, rank = gradeToNum(it.gradeDesc)) {
  const old = new Set(splitAffixEntries(it.affix));
  const added = splitAffixEntries(affix).filter(a => !old.has(a));
  for (const entry of added) {
    const normalized = entry.normalize('NFKC');
    if (vanity.test(normalized) || /无条件(?:抹杀|秒杀|必杀|无敌)|无限(?:叠加|复活|增[长幅])|必定秒杀|[1-9]\d{3,}\s*%/.test(normalized))
      throw Error('词缀有夸张前缀或越界效果，请按装备本身重新生成。');
    if (rank < EPIC) continue;
    if (/叠层|层数|每层|叠加|叠满|(?:叠|积累|积攒|获得|上限|满|最多|累积|至)\s*[一二三四五六七八九十\d]+\s*层|(?:刷新|重置|缩减|清空|返还|减少|无|重设|降低|缩短|减免|重启|刷).{0,9}(?:冷却|CD)|(?:冷却|CD).{0,9}(?:重置|清零|缩减|缩短|刷新|降低|减少|归零|[-−]\d)/i.test(normalized))
      throw Error('史诗级及以上词缀应体现部位和使用条件，不能依赖叠层或刷新冷却。');
    const detail = normalized.replace(/^(?:【[^】]+】|\[[^\]]+\]|[^:]+:)\s*:?\s*/, '');
    if (detail.length < 8 || !/若|除非|仅|须|当|时|在|前|后|内|每|只|无法|不能|无效|消耗|代价|需|对|接触|触及|遇到|直至/.test(detail))
      throw Error('高阶词缀缺少明确的作用条件或能力边界，请补充后再试。');
  }
}

// 进阶可深化旧词条，至多加一条。旧档已经超出上限时保留原词条，禁止继续扩容。
export function ascendedAffixes(it: InventoryItem, reply: unknown, rank: number) {
  const entries = splitAffixEntries(it.affix);
  const key = (line: string) => (line.match(/^[【\[]([^】\]]+)[】\]]/)?.[1] || line.split(/[:：]/,1)[0]).trim();
  const slots = new Map(entries.map((line,i) => [key(line),i]));
  const limit = Math.min(entries.length + 1, maxAffixEntriesFor(rank));
  for (const line of splitAffixEntries(reply)) {
    const name = key(line);
    if (!name || line.length > 300 || /^(?:无|暂无|null|undefined)$/i.test(line)) continue;
    const index = slots.get(name);
    if (index !== undefined) entries[index] = line;
    else if (entries.length < limit) { slots.set(name,entries.length); entries.push(line); }
  }
  const result = entries.join('\n') || undefined;
  validateForge(it,result,rank);
  return result;
}

// 已有攻防按相邻档价值比例调整 +0 基数。只有基础值参与，绝不叠乘当前强化倍率。
export function ascendedBase(it: InventoryItem, proposed: string, rank: number, tier: string) {
  const current = it.combatStat || '';
  const growth = gradeGrowth(rank);
  const derived = scaleGearStats(current, growth);
  if (derived) return derived;
  if (!proposed || /^(?:无|不适用|暂无|—|-)$/.test(proposed.trim())) return undefined;
  const target = ITEM_GRADES[rank - 1];
  const initial = generatedCombatStat(tier, it.category, target, [it.name,it.subType,proposed].join(' '));
  if (initial) return initial;
  const fields = gearStatFields(proposed);
  if (!fields.length || fields.some(x => x.hi > weaponBudget(tier, target) || x.lo > x.hi || x.lo <= 0))
    throw Error('进阶攻防不合法，请提供未强化的基础攻防。');
  return proposed;
}

// 词缀与效果中的常驻属性使用和角色面板相同的解析规则，拦截越级注水。
// 已有高值按实际旧值留出一档增长量，未改动的老装备不受新预算影响。
export function checkForgeBonus(it: InventoryItem, next: Partial<InventoryItem>, rank = gradeToNum(it.gradeDesc)) {
  const read = (item: InventoryItem) => attributeBonus({ ...item, condBonus:false, gems:[], numeric:undefined },true);
  const old = read(it), updated = read({...it,...next});
  for (const kind of ['flat','pct'] as const) {
    for (const [key,value] of Object.entries(updated[kind])) {
      const before = old[kind][key as keyof typeof old.flat] ?? 0;
      const budget = kind === 'flat' ? rank * rank : 100;
      if (Math.abs(value) > Math.max(budget, Math.ceil(Math.abs(before) * gradeGrowth(rank))))
        throw Error('本次新属性超出品级范围，请降低属性幅度后再试。');
    }
  }
}
