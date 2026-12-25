import type { InventoryItem } from '../../store/itemStore';
import { MvuValidationError } from './validation';

type Item = Pick<InventoryItem, 'id' | 'name' | 'quantity' | 'durability'>;
export type Removal = 'used' | 'broken' | 'transferred';

function durability(value?: string) {
  const match = /^(\d{1,7})\s*[/／]\s*(\d{1,7})$/.exec(String(value ?? '').trim());
  return match && { current: Number(match[1]), max: Number(match[2]) };
}

/** 旧档可能只写 0 或破损标记。未设置耐久的物品不受影响。 */
export function isBrokenDurability(value?: string): boolean {
  const text = String(value ?? '').trim();
  return durability(text)?.current === 0 || /^(?:0+|(?:已)?(?:破损|损坏|损毁|报废))$/.test(text);
}

// 仅为回收站区分损毁和普通消耗，不根据正文决定是否接受补丁。
const hypothetical = /没有|并未|尚未|未能|仍未|不会|不曾|不打算|拒绝|取消|未遂|失败|如果|假如|倘若|可能|或许|将会|打算|准备|计划|试图|尝试|需要|是否|差点|险些|送去修|待修|维修中|修理中|修复中|(?:未|不|别|勿|想|要|将)(?:曾|再|去)?(?:消耗|服|喝|使用|修|分解|熔|销毁|报废|丢弃|摧毁|损毁)/;
function namesId(text: string, id: string) {
  const i = text.indexOf(id);
  return i !== -1 && !/[\w-]/.test(text.charAt(i - 1)) && !/[\w-]/.test(text.charAt(i + id.length));
}
function evidence(item: Item, narrative: string) {
  return narrative.split(/[。！？!?；;，,\n]/u).flatMap(part => {
    const token = namesId(part, item.id) ? item.id : item.name;
    if (!token || !part.includes(token)) return [];
    const text = part.replaceAll(token, '◆');
    if (hypothetical.test(text) || /^(?:敌人|对方|他|她|队友|同伴|商人)(?:已经|也|刚刚)?(?:喝|服|吞|使用|消耗|分解|销毁)/.test(text.trim())) return [];
    // “用旧剑分解兽骨”不能把工具当成了消耗的原料。
    if (/(?:用|拿|借助)[「【『]?◆[」】』]?(?:来|去)?(?:修|分解|拆解|摧毁|销毁|损毁|消耗)/.test(text)) return [];
    return [text];
  });
}

// 耐久格式已在物品结构中校验。正文只帮助标记回收站原因，扣减数量以 MVU 为准。
const destroyed = /销毁|报废|损毁|毁掉|摧毁|熔毁|彻底毁坏|彻底碎裂|化为(?:齑粉|灰烬|碎片)/;
export function itemRemoval(item: Item, remaining: number, narrative: string, sold: boolean): Removal {
  if (!Number.isSafeInteger(item.quantity) || !Number.isSafeInteger(remaining) || remaining >= item.quantity || remaining < 0) {
    throw new MvuValidationError('扣减数量必须为正整数且不得超过库存');
  }
  if (sold) return 'transferred';
  return remaining === 0 && evidence(item, narrative).some(text => destroyed.test(text)) ? 'broken' : 'used';
}
