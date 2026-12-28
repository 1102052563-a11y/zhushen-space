import type { InventoryItem } from '../../store/itemStore';
import { cnNum } from '../calendar';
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
const dismantled = /拆解|献祭|熔炼|丢弃|舍弃|遗失|交还|分解/;
const dose = /(?:喝|饮)(?:下|光|掉|尽|用)|服用|服下|吞下|吞服|注射/;
const medicine = (it: InventoryItem) => ['丹药','灵药','消耗品'].includes(it.category) &&
  /药|丹|针剂|血瓶|蓝瓶/.test(it.name + (it.subType ?? '')) && !/火药|炸药|弹药/.test(it.name);
const past = /昨天|昨日|上次|上回|当年|曾经|回忆|想起|记得|之前曾|回想|刚才说|提到|梦见|曾服|曾喝/;
const unused = /没(?:有)?(?:动|用|吃|喝|服|吞|注射)|尚未|拿出.{0,12}(?:又|后)?放回|原封不动|没舍得|未曾|本想|正要|即将/;
const otherUser = /(?:队友|同伴|对方|敌人|伤员|商人|守卫|他|她|别人|旁人|队长|向导|给[^，。]{1,6})(?:自己|亲自|刚才|也|已经|又|正|刚刚|的)?(?:喝|吃|服|吞|注射|使用|用掉|饮)|(?:喝|吃|服|吞|饮).{0,6}(?:自己的那|他自己|她自己|队友的|别人的)/;
const consumed = /用掉|用去|用尽|用完|耗去|消耗|耗尽|耗掉|使用了?|捏碎|取用|炼制|注入|投入|投进|投掷|引爆|撕开|吃下|吃掉|用药|服药|吃药|包扎|敷上|涂抹|喝了|服了|吞了|饮了/;
const depleted = /(?:所有|全部|剩余|余下|剩下)(?:的)?◆|◆(?:全都|全部|统统)?(?:用尽|用完|耗尽|喝光|饮尽)|(?:用尽|用完|耗尽|喝光|饮尽)(?:了)?◆/;

/** 必须同时有编号补丁和发生在本轮的使用事实。单独的物品名、理由或输入不扣库存。 */
export function confirmConsumption(item: InventoryItem, items: InventoryItem[], narrative: string, input: string, qty: number, playerName = '') {
  const drug = medicine(item);
  const candidates = drug ? items.filter(it => medicine(it) && it.quantity > 0 && !it.archived) : [];
  const named = (it: InventoryItem, s: string) => namesId(s, it.id) || !!it.name && s.includes(it.name);
  const selected = candidates.filter(it => named(it, input));
  const uses: { amount?: number; drink: boolean; all: boolean }[] = [];
  const prose = narrative.replace(/[“‘"][^”’"\n]*[”’"]/gu, '');
  for (const sentence of prose.split(/[。！？!?；;\n]/u)) {
    let blocked = false;
    let target = false;
    let previousSelf = false;
    for (const clause of sentence.split(/[，,]/u)) {
      // 同句紧接着具名主角的制药动作可省略姓名。未指明主角的第三人仍不能扣背包。
      const part: string = previousSelf && item.category === '材料' && /^[他她]取出/.test(clause.trim())
        ? clause.trim().slice(1) : clause;
      previousSelf = !!playerName && part.trim().startsWith(playerName);
      if (/^(?:随后|后来|最终|但(?:是)?|结果|接着|这次|这回)/.test(part.trim())) blocked = false;
      if (past.test(part) || hypothetical.test(part) || unused.test(part) || otherUser.test(part) ||
        /^(?:队友|同伴|敌人|她|他|守卫|对方)/.test(part.trim())) blocked = true;
      if (blocked) continue;
      // 未指明主语的短句可沿用本轮动作。具名第三人的动作不能以玩家的输入替代。
      const prefix = part.trim().split(/喝下|饮下|吞下|服用|服下|注射|吃下|喝了|吞了/)[0];
      if (drug && prefix !== part.trim() && prefix && !/你|我|主角|契约者|自己|一口|仰头|随后|然后|接着|终于|这回|^[又再才先便已将把]+$/.test(prefix) &&
          !(playerName && prefix.includes(playerName)) && !named(item, prefix) &&
          !(uses.length && /^(?:夜里|午后|傍晚|稍后|片刻后|过了一会儿)又$/.test(prefix))) continue;
      const direct = named(item, part);
      const generic = drug && /药剂|药水|药液|药丸|丹药|一瓶药|用药|服药|吃药/.test(part);
      const choices = candidates.filter(it => named(it, part));
      if (direct || choices.length) target = direct;
      if (drug && choices.length > 1 && !namesId(part, item.id)) continue;
      if (!direct && !target && (!generic || choices.length || (selected.length ? selected : candidates).length !== 1 ||
        (selected[0] ?? candidates[0]) !== item)) continue;
      const text = direct ? part.replaceAll(item.name, '◆').replaceAll(item.id, '◆')
        : part.replace(/药剂|药水|药液|药丸|丹药|药/, '◆');
      if (/(?:用|拿|借助)[「【『]?◆[」】』]?(?:来|去)?(?:修|分解|拆解|摧毁|销毁|损毁|消耗)/.test(text)) continue;
      const drink = dose.test(text) || /吃下|喝了|服了|吞了|饮了|使用|涂抹|敷上/.test(text);
      const crafted = item.category === '材料' && /取出[^◆]{0,10}◆[」】』]?(?:用于|用来)?(?:制药|炼药|炼丹|煎药|锻造)/.test(text);
      if (drink || crafted || consumed.test(text) || destroyed.test(text) || dismantled.test(text) || /转化为|归还|退还|交给|递给|送给/.test(text))
        uses.push({ amount: amount(text), drink, all: depleted.test(text) });
    }
  }
  if (!uses.length) throw new MvuValidationError('扣除「' + item.name + '」缺少本轮实际消耗、归属或明确编号，请核对');
  const known = uses.reduce((n, u) => n + (u.amount ?? 0), 0);
  // 一次未说明数量的操作至多支持一件，只有明确用尽整组才能突破这个上限。
  const unspecified = uses.filter(u => u.amount === undefined);
  const max = unspecified.some(u => u.all) ? item.quantity : known + unspecified.length;
  if (known > qty || qty > max)
    throw new MvuValidationError('扣除「' + item.name + '」与本轮实际用量不符');
  return drug && uses.every(u => u.drink);
}

function amount(text: string) {
  const token = /(\d+|[一二两三四五六七八九十]+)(瓶|支|颗|份|枚|块|张|个|把|件|剂|包|粒|根|卷|片)(?:[「【『]?◆|\s*$)/.exec(text)?.[1]
    ?? /◆[」】』]?\s*[×xX*]\s*(\d+)/.exec(text)?.[1];
  if (token) return cnNum(token.replaceAll('两','二'));
}

export function itemRemoval(item: Item, remaining: number, narrative: string, sold: boolean): Removal {
  if (!Number.isSafeInteger(item.quantity) || !Number.isSafeInteger(remaining) || remaining >= item.quantity || remaining < 0) {
    throw new MvuValidationError('扣减数量必须为正整数且不得超过库存');
  }
  if (sold) return 'transferred';
  return remaining === 0 && evidence(item, narrative).some(text => destroyed.test(text)) ? 'broken' : 'used';
}
