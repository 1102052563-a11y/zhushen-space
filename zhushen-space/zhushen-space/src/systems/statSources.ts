/** 同一件装备或能力经常在数值栏、词缀和描述中复述同一项加成。先划定生效范围，
 * 再由各属性按自身的数值单位合并。不同物品、套装档位和独立宝石可以叠加。 */
export interface BonusSource {
  name?: string;
  effect?: string;
  desc?: string;
  attrBonus?: string;
  combatStat?: string;
  affix?: string;
  condBonus?: boolean;
  skillType?: string;
  numeric?: Record<string, unknown>;
  gems?: { statText?: string }[];
  sourceLabel?: string;
  appliedStatus?: boolean;
}

const trigger = /使用后|使用时|服用|发动|激活后|需激活|开启|施放|释放|引导|蓄力|触发|命中[时后]|击中[时后]|受击|受到[^，。；\n]{0,10}(伤害|攻击|致命|重创)(?!减免|减少|降低)|进入[^，。；\n]{0,10}状态|状态[:：]|「[^」]{1,14}」状态|期间|持续\s*\d+\s*(秒|分钟|小时|回合|天|轮)|冷却|\bCD\b|每日[^，。；\n]{0,8}(注满|重置|刷新|重构)|低于|高于|不足|击杀|每回合|濒死|攻击时|防御时|战斗开始|进入战斗|暴击[时后]|叠加至|\d+\s*[%％]\s*(?:的)?(?:概率|几率)|仅在|限时|临时/i;
const gemPattern = /【镶嵌加成[：:]([^】]*)】/gu;

export function stripConditionalAttrSegments(text?: string): string {
  if (!text) return '';
  // 同一条限时词缀常有多个分号分隔的收益，不能把后半段拆出来当成常驻。
  return String(text).split(/\n+|(?=【)|(?<=。)/).map(s => {
    const i = s.search(trigger);
    if (i < 0) return s.trim();
    const before = s.slice(0, i);
    return /[；;，,]\s*$/.test(before) && !/^(?:持续|期间|冷却|限时)/.test(s.slice(i)) ? before.trim() : '';
  }).filter(Boolean).join('\n');
}

export function isActiveAbility(it: BonusSource) {
  const n = it.numeric;
  if (n?.kind === 'skill' && n.activeProfile) return n.activeProfile !== 'passive';
  return /主动|奥义|施放/.test(it.skillType ?? '') && !/被动|常驻/.test(it.skillType ?? '');
}

export function bonusTexts(it: BonusSource, gear: boolean) {
  const active = !gear && isActiveAbility(it);
  const clean = (value: unknown) => {
    if (typeof value !== 'string') return '';
    return it.appliedStatus ? value.trim() : stripConditionalAttrSegments(value);
  };
  const n = it.numeric;
  const bonus = typeof it.attrBonus === 'string' ? it.attrBonus.trim() : '';
  const primary = active ? '' : clean(bonus || n?.attrBonus);
  if (active) return { primary, fields: [], gems: [] as string[] };
  const lines = Array.isArray(n?.statLines) ? n.statLines : [];
  const effect = String(it.effect ?? '');
  const fields = (gear ? [it.combatStat, it.affix, effect.replace(gemPattern, ''), ...lines] : [effect, it.desc, ...lines])
    .map(clean).filter(Boolean);
  // 有孔位记录时以当前镶嵌为准，旧档仅有缓存文本时再从标记恢复。
  const gems = !gear ? [] : (Array.isArray(it.gems)
    ? it.gems.map(g => clean(g?.statText))
    : [...effect.matchAll(gemPattern)].flatMap(m => m[1].split(/[;；]/).map(clean))).filter(Boolean);
  return { primary, fields, gems };
}

/** 同物品跨字段的同值回显只算一次，保留同一字段内多个独立条目。 */
export function distinctTerms<T>(fields: T[][], key: (term: T) => string): T[] {
  const seen = new Map<string, number>();
  const out: T[] = [];
  for (const field of fields) {
    const counts = new Map<string, number>();
    for (const term of field) {
      const id = key(term);
      const n = (counts.get(id) ?? 0) + 1;
      counts.set(id, n);
      if (n <= (seen.get(id) ?? 0)) continue;
      seen.set(id, n);
      out.push(term);
    }
  }
  return out;
}
