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

// 只取本件物品所处的分句。设想、报价、否定句和未执行的指令不构成扣除或修理凭据。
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

export function validateDurability(item: Item, value: string, narrative: string) {
  const previous = durability(item.durability), next = durability(value);
  if (!next || next.max <= 0 || next.current > next.max) throw new MvuValidationError('耐久必须为当前值/上限，当前值不得超过上限');
  if (previous && previous.max !== next.max) throw new MvuValidationError('已有物品的耐久上限不可改写');
  if (next.current > (previous?.current ?? (isBrokenDurability(item.durability) ? 0 : next.current)) &&
      !evidence(item, narrative).some(text => /修复|修好|修补|修理|维修|修缮|修整|耐久(?:度)?(?:已)?(?:回满|恢复|回升|补满)/.test(text))) {
    throw new MvuValidationError('恢复耐久需要本轮正文明确写出该物品已修复');
  }
}

const destroyed = /销毁|报废|损毁|毁掉|摧毁|熔毁|彻底毁坏|彻底碎裂|化为(?:齑粉|灰烬|碎片)/;
const consumed = /分解|献祭|熔炼|拆解|消耗|耗尽|耗光|用光|用尽|用掉|用完|丢弃|丢掉|扔掉|舍弃/;
const spent = /服用|服下|吞下|吞服|吞掉|吃下|吃掉|喝下|喝掉|喝光|饮下|饮尽|饮用|注射|涂抹|喂服|使用|捏碎|撕碎|投入|炼制|炼化|耗去|耗掉|扣除|花掉|烧掉|引爆|点燃|燃尽|包扎/;

// 输入只能帮助区分同类物品。必须在正文实际服用时才能把泛称绑定到唯一编号。
const genericDose = /((?:服用|服下|吞下|吞服|喝下|喝掉|喝光|饮下|饮尽|饮用|注射)(?:了)?(?:这|那)?(?:[一二两三四五六七八九十\d]+)?(?:瓶|支|颗|剂|粒)?[「【『]?)(?:药剂|药水|药液|丹药|药丸|药)(?=$|[」】』。！？!?；;，,\n\s])/gu;
export function resolveDose(narrative: string, input: string, items: readonly InventoryItem[]) {
  const medicines = items.filter(it => it.category === '丹药' || it.category === '灵药' || (it.category === '消耗品' &&
    /药|丹|针剂|血瓶|蓝瓶/.test(it.name + (it.subType ?? '')) && !/火药|炸药|弹药/.test(it.name)));
  const selected = medicines.filter(it => namesId(input, it.id) || input.includes(it.name));
  const target = selected.length === 1 ? selected[0] : medicines.length === 1 ? medicines[0] : undefined;
  if (!target || medicines.some(it => it !== target && narrative.includes(it.name))) return narrative;
  return narrative.replace(genericDose, (_, action: string) => action + target.id);
}

function explicitCount(text: string) {
  const m = /(\d+|[一二两三四五六七八九十]+)(?:瓶|支|颗|份|枚|块|张|个|把|件|剂|包|粒|根|卷|组|片|单位)(?:的)?[「【『]?◆/.exec(text)
    ?? /◆[」】』]?\s*[×xX*-]\s*(\d+)/.exec(text);
  if (!m) return;
  const n = m[1].replace('两', '二');
  if (/^\d+$/.test(n)) return Number(n);
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s);
  const [tens, ones] = n.split('十');
  return ones === undefined ? digit(tens) : 10 * (tens ? digit(tens) : 1) + digit(ones);
}

/** 交易已按编号和方向核准。在这里认领扣减，不能再按剧情重复扣除。 */
export function itemRemoval(item: Item, remaining: number, narrative: string, sold: boolean, gear: boolean): Removal {
  if (!Number.isSafeInteger(item.quantity) || !Number.isSafeInteger(remaining) || remaining >= item.quantity || remaining < 0) {
    throw new MvuValidationError('扣减数量必须为正整数且不得超过库存');
  }
  if (sold) return 'transferred';
  // 无正文时兼容旧的背包直接结算入口，装备移除仍须提供明确依据。
  if (!gear && !narrative.trim()) return 'used';
  const amount = item.quantity - remaining;
  for (const text of evidence(item, narrative)) {
    if (/(?:消耗|耗尽|耗光|用完|用尽|用光|扣除)[^◆，。]{0,8}(?:耐久|次数|充能|能量|魔力|法力|体力)|◆(?:的)?(?:耐久|次数|充能)/.test(text) && !destroyed.test(text)) continue;
    const n = explicitCount(text);
    if (n !== undefined && n !== amount) continue;
    if (n === undefined && amount > 1 && !/全部|所有|剩下|剩余|用光|用尽|用完|耗尽|耗光|殆尽|悉数/.test(text)) continue;
    if (destroyed.test(text)) return 'broken';
    if (consumed.test(text) || (!gear && spent.test(text))) return 'used';
  }
  throw new MvuValidationError('扣除「' + item.name + '」需要本轮已成交、实际消耗或明确损毁的依据，数量须与正文相符');
}
