import type { InventoryItem } from '../../store/itemStore';
import { cnNum } from '../calendar';
import { isChest } from '../chestEngine';
import { isEquippableCategory } from '../equipSlots';
import { MvuValidationError } from './validation';
import { isRelaxedMvu } from './relaxed';

type Item = Pick<InventoryItem, 'id' | 'name' | 'quantity' | 'durability'>;
export type Removal = 'used' | 'broken' | 'transferred';
export class MissingConsumptionEvidence extends MvuValidationError {
  constructor(message:string, readonly itemId?:string) { super(message); }
}

function durability(value?: string) {
  const match = /^(\d{1,7})\s*[/／]\s*(\d{1,7})$/.exec(String(value ?? '').trim());
  return match && { current: Number(match[1]), max: Number(match[2]) };
}

/** 旧档可能只写 0 或破损标记。未设置耐久的物品不受影响。 */
export function isBrokenDurability(value?: string): boolean {
  const text = String(value ?? '').trim();
  return durability(text)?.current === 0 || /^(?:0+|(?:已)?(?:破损|损坏|损毁|报废))$/.test(text);
}

// 正文只用于识别明确冲突、区分破损或损毁。成交以交易模块已核准的编号为准。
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

const destroyed = /销毁|报废|损毁|毁掉|摧毁|熔毁|彻底毁坏|彻底碎裂|化为(?:齑粉|灰烬|碎片)/;
const dismantled = /分解|拆解|献祭|熔炼|消耗掉|耗尽|丢弃|丢掉|扔掉|扔[进到入](?:了)?(?:垃圾桶|垃圾箱|废物桶)|舍弃|粉碎|碎成|断成|失去|遗失|被夺|被抢|赠给|赠予|交还/;
const retained = /耐久|破损|磨损|充能|仍在|还在|握紧|攻击|挥动|使用|卖掉|出售|售出|待售|报价/;
const dose = /服用|服下|吞下|吞服|喝下|喝掉|喝光|饮下|饮尽|饮用|注射/;

// 泛称药剂只在玩家点明某一件、或背包中只有一种可选药剂时核销。
export function checkDose(item: InventoryItem, items: InventoryItem[], narrative: string, input: string) {
  if (!/药|丹|针剂|血瓶|蓝瓶/.test(item.name + (item.subType ?? '')) || narrative.includes(item.name) ||
    namesId(narrative, item.id)) return;
  const generic = narrative.split(/[。！？!?；;，,\n]/u).filter(s => /(?:药剂|药水|药液|丹药|药丸)/.test(s) &&
    (dose.test(s) || /展示|看着|查看/.test(s)));
  if (!generic.length) return;
  const medicines = items.filter(it => ['丹药', '灵药', '消耗品'].includes(it.category) && it.quantity > 0 &&
    /药|丹|针剂|血瓶|蓝瓶/.test(it.name + (it.subType ?? '')) && !/火药|炸药|弹药/.test(it.name));
  if (!medicines.includes(item)) return;
  const selected = medicines.filter(it => namesId(input, it.id) || input.includes(it.name));
  const candidates = selected.length ? selected : medicines;
  if (candidates.length !== 1 || candidates[0] !== item || !generic.some(s => dose.test(s) && !hypothetical.test(s))) {
    throw new MvuValidationError('扣除药剂时无法确认实际使用的编号');
  }
}

const medicine = (it: InventoryItem) => ['丹药','灵药','消耗品'].includes(it.category) &&
  /药|丹|针剂|血瓶|蓝瓶/.test(it.name + (it.subType ?? '')) && !/火药|炸药|弹药/.test(it.name);
const past = /昨天|昨日|上次|上回|当年|曾经|回忆|想起|记得|之前曾|回想|刚才说|提到|梦见|曾服|曾喝/;
const unused = /没(?:有)?(?:动|用|吃|喝|服|吞|注射)|(?:未|没|不|别|勿|想|要)(?:曾|再|去)?(?:用[光尽完]|(?:消)?耗[光尽]|喝光|吃光)|(?:没|未|不|别|勿|想|要)(?:再)?(?:把|将)|尚未|拿出.{0,12}(?:又|后)?放回|原封不动|没舍得|未曾|本想|正要|即将/;
const otherUser = /(?:队友|同伴|对方|敌人|伤员|商人|守卫|他|她|别人|旁人|队长|向导|给[^，。]{1,6})(?:自己|亲自|刚才|也|已经|又|正|刚刚|的)?(?:喝|吃|服|吞|注射|使用|用掉|饮)|(?:喝|吃|服|吞|饮).{0,6}(?:自己的那|他自己|她自己|队友的|别人的)/;
const consumed = /用掉|用去|用尽|用完|用光|耗光|吃光|耗去|消耗|耗尽|耗掉|使用了?|捏碎|取用|炼制|注入|投入|投进|投掷|引爆|撕开|吃下|吃掉|用药|服药|吃药|包扎|敷上|涂抹|喝了|服了|吞了|饮了/;
const depleted = /(?:所有|全部|剩余|余下|剩下)(?:的)?[「【『]?◆|◆[」】』]?(?:已经?|现已|被你|被我)?(?:全都|全部|统统|彻底|都)?(?:被)?(?:用尽|用完|用光|(?:消)?耗[光尽]|喝光|饮尽|吃光)|(?:用尽|用完|用光|耗光|耗尽|喝光|饮尽|吃光)(?:了)?[「【『]?◆/;

const maskItem = (it: InventoryItem) => /口罩(?:$|[（(【])/.test(it.name);
const maskOther = /队友|同伴|别人|敌人|她|他|巡警|对方/;

// 只有本轮取用一次性口罩才算耗材。泛称“口罩”须在库存或玩家指定范围内唯一。
function woreMask(item: InventoryItem, items: InventoryItem[], prose: string, input: string, playerName: string) {
  const type = [item.name, item.subType, item.effect, item.tags].join(' ').replace(/不可(?:重复|反复)使用/g, '');
  if (/复用|重复使用|反复使用|可清洗|水洗|非一次性|更换滤芯/.test(type) ||
      item.category !== '消耗品' && !/一次性|无纺布|医用外科/.test(type)) return false;
  const masks = items.filter(it => it.quantity > 0 && !it.archived && maskItem(it));
  const requested = masks.filter(it => namesId(input, it.id) || input.includes(it.name));
  for (const sentence of prose.match(/[^。！？!?；;\n]+[？?]?/gu) ?? []) {
    if (/[？?]$/.test(sentence) || past.test(sentence) || hypothetical.test(sentence) || unused.test(sentence) ||
        /重新戴|戴回|摘下|摘掉|放回|原来那|刚才那|口罩(?:了?吗|之?前)|(?:没|未|不|别|勿|想|要)(?:再|去)?(?:取用|戴|换|使用)/.test(sentence)) continue;
    const parts = sentence.split(/[，,]/u).map(s => s.trim());
    for (const [index, part] of parts.entries()) {
      if (!part.includes('口罩') && !namesId(part, item.id)) continue;
      const ids = masks.filter(it => namesId(part, it.id));
      const named = masks.filter(it => part.includes(it.name));
      const candidates = ids.length ? ids : named.length ? named : requested.length ? requested : masks;
      if (candidates.length !== 1 || candidates[0] !== item) continue;
      const actor = part.replace(/^(?:随后|接着|然后)/, '');
      let text = playerName && actor.startsWith(playerName) ? actor.slice(playerName.length) : actor.replace(/^(?:你|我|主角|契约者)/, '');
      if (text === actor && index && maskOther.test(parts[index - 1])) continue;
      text = text.replace(/^(?:先|再|便|也|又|随手|顺手|迅速|伸手)/, '');
      if (!/^(?:戴|佩戴|换上|把|将|从|拆|撕|抽|取|拿|摸|使用|用|拉|掏)/.test(text) ||
          maskOther.test(text) || /给|替|帮|可复用|旧口罩|戴着|仍戴|仍然戴|继续戴/.test(text)) continue;
      text = text.replace(item.id, '◆').replace(item.name, '◆').replace('口罩', '◆').replace(/\s/g, '')
        .replace(/(?:一次性|无纺布|医用|外科|防尘|的)+◆/, '◆')
        // “从整盒五十枚口罩里抽出一枚”中，盒装数量不参与扣减。仍须明确取出一枚并戴上。
        .replace(/(?:◆盒|^从(?:整|这|那|一)?盒(?:(?:\d{1,4}|[一二两三四五六七八九十百千]{1,7})(?:枚|只|个|片|张)(?:装的?)?)?◆)(?:里|中|内)(抽出|取出|拿出|抽)了?(?:一|1)(?:枚|只|个|片|张)/, '$1◆')
        .replace(/(?:(?:一|1)(?:枚|只|个|片|张))?[「【『]?◆[」】』]?/, '◆');
      if (/口罩|◆.*◆|◆[×xX*]\d/.test(text)) continue;
      if (/^(?:佩?戴(?:上|好|妥)?|换上)了?(?:[^◆]{0,10}(?:帽子?|手套)[、和])?◆/.test(text)) return true;
      // “你取出口罩，戴上帽子”不能用后半句的动作核销口罩。
      const take = /(?:取用|使用|拿出|抽出|取出|摸出|掏出|抽|把|将|用|拉起)了?◆/.exec(text);
      if (!take) continue;
      if (/^(?:取用|使用)/.test(take[0])) return true;
      const rest = (text.slice(take.index + take[0].length) || parts[index + 1] || '')
        .replace(/^(?:仔细|小心|随手|迅速|稳稳|慢慢)(?:地)?/, '')
        .replace(/^(戴好|戴妥|戴上)(?:后|并|又)?(?:压紧|压实|捏紧|按紧|调整|拉紧)(?:了)?(?:鼻梁|金属条|鼻夹|耳带).*$/, '$1');
      if (/^(?:再|然后|随即)?(?:(?:戴上|戴好|戴妥)(?:了|去|它)?$|戴(?:在|到)脸上|(?:遮|罩|掩|捂)住(?:了)?(?:口鼻|鼻口|下半张脸))/.test(rest)) return true;
    }
  }
  return false;
}

// 文书交接常由在场人执行。只接受同一句中列明原名、明确完成的焚毁记录。
// 不并入通用损毁词表，否则会绕过归属、数量检查，或误删同段中保留的另一份文件。
function burnedDocument(item: InventoryItem, items: InventoryItem[], prose: string) {
  const title = '《' + item.name + '》';
  if (item.category !== '重要物品' || item.quantity !== 1 || item.locked || item.archived || item.equipped ||
      !item.name || !prose.includes(title) ||
      items.some(it => it !== item && it.quantity > 0 && it.name.trim() === item.name.trim())) return false;
  let burned = false;
  for (const sentence of prose.match(/[^。！？!?；;\n]+[？?]?/gu) ?? []) {
    if (!sentence.includes(title)) continue;
    const line = sentence.trim().replace(/^(?:[-•]\s*)?(?:\*\*)?(?:文档|文书|文件|物品)(?:变动|变化|变更)(?:\*\*)?[：:]\s*/, '');
    const subject = /^《[^《》，,]{1,80}》(?:[与和及、]《[^《》，,]{1,80}》)?/.exec(line)?.[0];
    if (!subject?.includes(title)) continue;
    const action = line.slice(subject.length);
    if (/^(?:仍由|还在|仍在|依然|保留|原封不动|完好无损)/.test(action)) return false;
    if (hypothetical.test(action) || unused.test(action) || /未|没|不|别|勿|想|要|将|转交|交易|出售|交给|送去|代替|副本|传言|声称/.test(action)) continue;
    // 第三人代为处理须有现场动作，不能把「被误传烧毁」也当成物品丢失。
    if (/^(?:均|都|一并)?(?:已经?|现已)(?:于(?:昨夜|今夜|当晚|当日|今日|现场))?(?:被(?:[\p{Script=Han}·]{1,8}(?:当面|当场|当众|亲手))?)?(?:当面|当场|当众|亲手|彻底)?(?:烧毁|焚毁|烧成(?:黑灰|灰烬))了?$/u.test(action)) burned = true;
  }
  return burned;
}

// 只核对明确的本轮开箱事实。原编号优先，同名多堆不按名称分摊，也不从奖励数反推用量。
function openedChest(item: InventoryItem, items: InventoryItem[], prose: string, qty: number) {
  if (item.category !== '特殊物品' && (isEquippableCategory(item.category) || item.category === '宝石') ||
      !isChest(item) || !item.name) return false;
  const unique = items.filter(it => it.name === item.name && it.quantity > 0).length === 1;
  const facts: number[] = [];
  for (const line of prose.replace(/[“‘"][^”’"\n]*[”’"]/gu, '').match(/[^。！？!?；;\n]+[？?]?/gu) ?? []) {
    if (/[？?]$/.test(line)) continue;
    for (const part of line.split(/[，,]/u)) {
      if (past.test(part) || hypothetical.test(part) || /面板|回顾|回执|已经结算|先前|此前|上轮|原先/.test(part)) continue;
      const byId = namesId(part, item.id);
      if (!byId && (!unique || !part.includes(item.name) || /I_B1_\d+/.test(part))) continue;
      const text = part.trim().replaceAll(byId ? item.id : item.name, '◆');
      const match = /^(?:你|我|主角|契约者)?(?:这次|这回|本次|随后|接着|继续|又|再|只|仅|先|亲手|一共|共)*(?:打开|开启|拆开|开封|开)了?(?:其中的?)?\s*(?:(\d+|[一二两三四五六七八九十]+)\s*(?:只|个|份|件|枚))?\s*[「【『]?◆/.exec(text);
      if (!match) continue;
      facts.push(match[1] ? cnNum(match[1].replaceAll('两', '二')) : NaN);
    }
  }
  if (facts.length !== 1 || !Number.isSafeInteger(facts[0])) return false;
  if (qty !== facts[0]) throw new MvuValidationError('宝箱「' + item.name + '」' + item.id +
    ' 本轮开启 ' + facts[0] + ' 个，与扣减数量不符，请按原编号填写实际余量');
  return true;
}

/** 必须同时有编号补丁和发生在本轮的使用事实。单独的物品名、理由或输入不扣库存。 */
export function confirmConsumption(item: InventoryItem, items: InventoryItem[], narrative: string, input: string, qty: number, playerName = '') {
  if (openedChest(item, items, narrative, qty)) return false;
  const drug = medicine(item);
  const candidates = drug ? items.filter(it => medicine(it) && it.quantity > 0 && !it.archived) : [];
  const named = (it: InventoryItem, s: string) => namesId(s, it.id) || !!it.name && s.includes(it.name);
  const selected = candidates.filter(it => named(it, input));
  const uses: { amount?: number; drink: boolean; all: boolean }[] = [];
  const prose = narrative.replace(/[“‘"][^”’"\n]*[”’"]/gu, '');
  const mask = maskItem(item);
  for (const sentence of prose.match(/[^。！？!?；;\n]+[？?]?/gu) ?? []) {
    if (/[？?]$/.test(sentence)) continue;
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
        /(?:没|未|不|别|勿|想|要)(?:再|去)?(?:丢|扔|舍弃|交还|交给|送给)/.test(part) ||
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
      // 仅取用、试戴或撕开包装不代表用尽。一次性口罩在下方单独核对。
      const used = mask ? /用掉|用去|用尽|用完|用光|耗光|耗去|消耗|耗尽|耗掉/.test(text) : drink || crafted || consumed.test(text);
      // 转交由交易模块核对接收方、数量和归属。不能把未完成的归还或赠送再按消耗扣一次。
      if (/赠给|赠予|赠送|转赠|交还|归还|还给|退还|交给|递给|送给|转交/.test(text)) continue;
      if (used || destroyed.test(text) || dismantled.test(text) || /转化为/.test(text))
        uses.push({ amount: amount(text), drink, all: depleted.test(text) });
    }
  }
  if (!uses.length && qty === 1 && burnedDocument(item, items, prose)) return false;
  if (!uses.length && mask && woreMask(item, items, prose, input, playerName))
    uses.push({ amount: 1, drink: false, all: false });
  if (!uses.length) throw new MissingConsumptionEvidence('扣除「' + item.name + '」缺少本轮实际消耗、归属或明确编号，请核对', item.id);
  const known = uses.reduce((n, u) => n + (u.amount ?? 0), 0);
  // 一次未说明数量的操作至多支持一件，只有明确用尽整组才能突破这个上限。
  const unspecified = uses.filter(u => u.amount === undefined);
  const max = unspecified.some(u => u.all) ? item.quantity : known + unspecified.length;
  if (known > qty || qty > max)
    throw new MvuValidationError('扣除「' + item.name + '」与本轮实际用量不符');
  return drug && uses.every(u => u.drink);
}

function amount(text: string) {
  const value = /(?:^|[^零一二两三四五六七八九十\d])(\d+|[一二两三四五六七八九十]+)(?:瓶|支|颗|份|枚|块|张|个|把|件|剂|包|粒|根|卷|片|株)[「【『]?◆/.exec(text)?.[1]
    ?? /◆[」】』]?\s*[×xX*]\s*(\d+)/.exec(text)?.[1]
    // “拿出止血药，喝下了两瓶”前一分句已确定药品，量词后没有名称。
    ?? /(?:喝下|喝掉|喝|服用|服下|服|饮下|饮用|吞下|吞服|吃下|注射|消耗|用去|用掉)(?:了)?(?:其中的?)?(\d+|[一二两三四五六七八九十]+)(?:瓶|支|颗|份|枚|块|张|个|把|件|剂|包|粒|根|卷|片|株)\s*$/.exec(text)?.[1];
  if (value) return cnNum(value.replaceAll('两', '二'));
}

export function checkRepair(item: Item, narrative: string) {
  if (!narrative.trim() || !isBrokenDurability(item.durability)) return;
  const repairs = evidence(item, narrative);
  if (repairs.some(s => /修复|修好|修补|修理|维修|修缮|修整|耐久(?:度)?(?:已)?(?:回满|恢复|回升|补满)/.test(s))) return;
  if (narrative.includes(item.name) && /仍然?破损|未修|修理|修复/.test(narrative)) {
    throw new MvuValidationError('破损装备修复对象或结果与正文不符');
  }
}

export function itemRemoval(item: InventoryItem, items: InventoryItem[], remaining: number, narrative: string,
  sold: boolean, gear = false, durability?: string): Removal {
  if (!Number.isSafeInteger(item.quantity) || !Number.isSafeInteger(remaining) || remaining >= item.quantity || remaining < 0) {
    throw new MvuValidationError('扣减数量必须为正整数且不得超过库存');
  }
  if (sold) return 'transferred';
  if (openedChest(item, items, narrative, item.quantity - remaining)) return 'used';
  // 原生宽松只看明确的数量和当轮耐久，交付仍须走交易模块，不能从回收站再次领取。
  if (isRelaxedMvu()) return remaining === 0 && isBrokenDurability(durability) ? 'broken' : 'used';
  const mentions = evidence(item, narrative);
  if (remaining === 0 && mentions.some(text => destroyed.test(text))) return 'broken';
  // 只否定明确冲突。长名称在正文中常被简称，不能仅因未逐字提及就丢掉按编号更新的物品。
  const identified = narrative.includes(item.name) || namesId(narrative, item.id);
  if (gear && (!narrative.trim() || identified && mentions.every(s => retained.test(s)) &&
    !mentions.some(s => dismantled.test(s) && !/耐久|次数|充能/.test(s)))) {
    throw new MvuValidationError('扣除装备需要已核准的成交、实际分解消耗或明确损毁，磨损只改耐久');
  }
  if (!gear && remaining === 0 && identified) {
    const uses = mentions.filter(s => dose.test(s) || /消耗|用掉|用尽|用完|用光|耗光|吃光|使用|捏碎|取用|炼制|注入/.test(s));
    const amounts = uses.map(amount);
    if (!mentions.length || (!uses.length && mentions.every(s => /还在|展示|查看|仍有/.test(s))) ||
      amounts.length && amounts.every(n => n !== undefined) && amounts.reduce((n, v) => n + v, 0) !== item.quantity) {
      throw new MvuValidationError('扣除整组物品与本轮实际用量不符');
    }
  }
  return 'used';
}
