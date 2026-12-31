import type { Skill, Trait } from '../store/characterStore';

const number = /\d+(?:\.\d+)?/g;
const compact = (s: string) => s.replace(/\s/g, '').replaceAll('％', '%');
const shape = (s: string) => compact(s).replace(number, '#');

// 数字仍由模型给出。保留原句、单位与字段，避免同一条伤害升级夹带新效果。
function improve(old: string, proposed: string, lower: boolean, reworded: boolean) {
  const values = proposed.match(number) ?? [];
  if (shape(old) !== shape(proposed)) {
    // 单一倍率允许扩写原句，但只取相同单位的唯一倍率。多值重排时不猜对应关系。
    if (!reworded || values.length !== 1 || old.match(number)?.length !== 1) return old;
    const unit = (s: string) => compact(s).match(/\d+(?:\.\d+)?(%|秒|回合|分钟|米|点|倍|次)/)?.[1];
    if (!unit(old) || unit(old) !== unit(proposed)) return old;
  }
  let i = 0;
  return old.replace(number, (value, index) => {
    const next = values[i++];
    // 效果正文里的施放代价也要保护，不能把更高的耗能或更长的冷却当成增强。
    if (!lower && inlineCost.test(old.slice(0, index))) return value;
    if (!Number.isFinite(Number(next)) || /(?:第|Lv\.?|[-−])\s*$/i.test(old.slice(0, index))) return value;
    return (lower ? Number(next) < Number(value) : Number(next) > Number(value)) ? next : value;
  });
}

const inlineCost = /(?:消耗|耗费|花费|耗能|耗蓝|冷却(?:时间)?|代价)(?:为|约|[:：])?\s*$/;

// 旧档可能只在效果末句写消耗。该句含有唯一的数字，前面的能力描述仍可按纯文字规则强化。
function descriptiveEffect(before: string, proposed: string) {
  const first = before.search(number);
  if (first <= 0 || !inlineCost.test(before.slice(0, first))) return before;
  const split = Math.max(before.lastIndexOf('。', first), before.lastIndexOf('；', first), before.lastIndexOf('\n', first)) + 1;
  if (!split || before.match(number)?.length !== 1) return before;
  const end = before.slice(split);
  if (!proposed.endsWith(end)) return before;
  const head = proposed.slice(0, -end.length);
  if (!head.trim() || head.at(-1) !== before[split - 1]) return before;
  return prose(before.slice(0, split), head) + end;
}

const mechanics = /破甲|穿甲|吸血|流血|眩晕|定身|击退|封印|沉默|中毒|灼烧|冰冻|护盾|追击|连击|召唤|免疫|反伤|复活|净化|驱散|暴击|闪避|叠层|冷却|消耗/g;
function prose(old: string, next: string) {
  if (/\d|新增|额外|附带|并且还能/.test(next) ||
      next.split(/[；。\n]/).filter(Boolean).length > old.split(/[；。\n]/).filter(Boolean).length ||
      next.match(mechanics)?.some(word => !old.includes(word))) return old;
  return next;
}

// 先按旧节点拆开，再核对各段原有的数值或文字。等级编号不是属性，漏写的节点仍保留。
function ordinaryEffect(before: string, next: string) {
  const split = (text: string) => text.split(/(【Lv\.\d+】)/i);
  const old = split(before), proposed = split(next);
  const update = (current: string, candidate: string) => {
    if (!current.trim() || !candidate.trim()) return current;
    const value = /\d/.test(current) ? improve(current, candidate, false, true) : prose(current, candidate);
    return value === current ? descriptiveEffect(current, candidate) : value;
  };
  if (old.length === 1 && proposed.length === 1) return update(before, next);
  const sections = new Map<string, string>();
  for (let i = 1; i < proposed.length; i += 2) sections.set(proposed[i], proposed[i + 1].trim());
  return old.map((part, i) => {
    if (i % 2 || !part.trim()) return part;
    const suggestion = i ? sections.get(old[i - 1]) : proposed[0].trim();
    return suggestion ? part.replace(part.trim(), () => update(part.trim(), suggestion)) : part;
  }).join('');
}

/** 只返回升级补丁。角色编号、数值绑定、演练规则等不属于生成结果。 */
export function upgradeEffects(entry: Skill | Trait, raw: Record<string, unknown>, breakthrough: boolean) {
  const patch: Record<string, unknown> = {};
  const old = entry as Partial<Skill & Trait>;
  for (const key of ['effect', 'damage', 'attrBonus', 'layerEffects', 'cost', 'cooldown', 'desc'] as const) {
    const before = old[key];
    const value = raw[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    const next = value.trim();
    if (breakthrough) {
      // 质变可追加属性，但空白、删项与降值不能覆盖已有加成。
      if (key === 'attrBonus' && before) {
        const parts = (text: string) => text.split(/[、,，;；\n]/).map(s => s.trim()).filter(Boolean);
        const proposed = parts(next);
        if (!parts(before).every(attr => proposed.some(p =>
          shape(attr) === shape(p) && compact(improve(attr, p, false, false)) === compact(p)))) continue;
      }
      patch[key] = next;
      continue;
    }
    if (typeof before !== 'string' || !before.trim()) continue;
    const changed = key === 'effect' || (key === 'desc' && !old.effect)
      ? ordinaryEffect(before, next)
      : /\d/.test(before) ? improve(before, next, key === 'cost' || key === 'cooldown', key === 'damage') : before;
    if (changed !== before) patch[key] = changed;
  }
  if (breakthrough) {
    for (const key of ['skillType', 'target', 'tags', 'combat', 'category', 'source', 'layers', 'layerProgress', 'note']) {
      const value = raw[key];
      if (value != null && (typeof value !== 'string' || value.trim()) && (!Array.isArray(value) || value.length)) patch[key] = value;
    }
  } else if (!Object.keys(patch).length) {
    throw Error('本次回复未能强化已有能力，未扣费，请重新生成');
  }
  return patch;
}
