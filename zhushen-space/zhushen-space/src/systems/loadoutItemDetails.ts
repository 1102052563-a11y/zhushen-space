import type { GemSlotKind } from '../store/itemStore';

// 原生物品没有 attrBonus。将旧模板单列的常驻加成并入面板实际读取的 effect，
// 同一条数值已在效果、攻防或词缀中出现时不重复叠加。只处理此次新建，不回写旧存档。
export function itemEffectWithBonus(effect: string, bonus?: unknown, affix?: unknown, combatStat?: unknown): string {
  if (typeof bonus !== 'string' || !bonus.trim()) return effect;
  const text = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
  const previous = [effect, affix, combatStat].map(text);
  const extra: string[] = [];
  for (const entry of bonus.split(/[；;、，,]/)) {
    const key = text(entry);
    if (!key || /^(无|未知|暂无|不适用|[-—]+)$/.test(key)) continue;
    if (previous.some(line => {
      const at = line.indexOf(key);
      if (at < 0) return false;
      const rest = line.slice(at + key.length);
      return !/\d$/.test(key) || !/^[\d.%]/.test(rest);
    })) continue;
    previous.push(key);
    extra.push(entry.trim());
  }
  return [effect, ...extra].filter(Boolean).join('；');
}

// 普通演化仍使用 createItem 的具名字段。编号、锁定、镶嵌记录与工艺不从模型导入。
export function initialItemDetails(item: Record<string, unknown>, command: Record<string, unknown>, isGem: boolean) {
  const asText = (...values: unknown[]) => values.find((v): v is string => typeof v === 'string' && !!v.trim());
  const common = {
    effect: itemEffectWithBonus(String(item['4'] ?? item.effect ?? ''), item.attrBonus ?? item.属性加成, item.affix, item.combatStat),
    acquisition: asText(item.acquisition, command.acquisition, command.reason, item.reason),
    notes: asText(item.notes, command.notes, command.reason, item.reason),
  };
  if (!isGem) return common;
  const slots: GemSlotKind[] = ['武器', '防具', '饰品', '通用'];
  return { ...common, gemSlot: slots.find(slot => slot === item.gemSlot), gemAttr: asText(item.gemAttr), gemSet: asText(item.gemSet) };
}
