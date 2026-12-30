import { entries, object, type Row } from './contextRows';
import type { VerifiedPatch } from './protocol';
import { cnNum } from '../calendar';
import type { PanelEntry } from '../panelHistory';

type Handover = { partner: string; type: '赠送' | '转移' };
const roles = /伙计|店小二|店主|掌柜|车夫|车匠|侍者|守卫|守军|门卫|摊主|老板|信使|队友|同伴|商人|村长|老人|小贩|士兵|向导/gu;
const negative = /[?？]|曾经|昨日|昨天|上次|回想|想起|如果|假如|倘若|只是|打算|计划|准备|试图|差点|险些|正要|想要|将要|即将|打听|是否|不肯|不愿|拒绝|拒收|推回|退回|退还给你|塞回你|又拿回|又收回|并未|尚未|未能|没有|未曾|取消|未遂|失败|暂借|暂交|借给|暂存|保管|展示|查看|检查|看看|预付|买卖|卖给|收款|付钱|换取|(?:不|没|别|勿|未|想|要)(?:再|去|曾|能|肯)?(?:把|将|送|递|还|归|退|转|赠|给|交|接|收)/u;
const returnVerb = /^(?:交还|归还|退还|还给|送还|交给|交到|交出|转交|转赠|赠送|赠给|赠予|赠与|送给|移交|递给|递到)了?给?/u;
const receive = /(?:接过|接下|接住|收下|收走|收好|收起|拿走|收回)/u;
const reversed = /(?:还|退|递回|交回|塞回|送回|交还|归还|退还)(?:了?给了?|了?给?回)(?:你|我|主角|契约者)|(?:递|塞|送|放|交)回(?:到|了)?(?:你|我|主角|契约者)|(?:你|我|主角|契约者)[^。,]{0,22}(?:拿回|取回|收回|收进怀|收进包|重新系回)|反悔|临时改口|作罢/u;
const standard = (name: string) => name.normalize('NFKC').replace(/\s/g, '');
const simple = (name: string) => standard(name).replace(/\([^()]*\)$/, '').replace(/^(?:半|一)[领张枚件把块条本封瓶袋卷副]/, '');
const units = /^([一二两三四五六七八九十\d]+)[领张枚件把块条本封瓶袋卷副颗个支份包串粒株]$/;

function matchesAmount(prefix: string, stock: unknown, quantity: number, crafted: boolean) {
  const amount = prefix.replace(/^(?:那|这|手中|手里|随身|仅有|自己的|的)*/u, '');
  // 工坊成品可能叠进旧库存。只有同一编号刚入库一件时，才可按来源短语识别这一件。
  if (crafted && quantity === 1 && /^刚(?:刚|才)?在工坊(?:制作|合成|制成|炼制|打造)的$/u.test(amount)) return true;
  if (!amount || amount === '半领') return quantity === 1 && stock === 1;
  const numeral = units.exec(amount)?.[1];
  return !!numeral && cnNum(numeral.replace(/两/g, '二')) === quantity;
}

// 只有完整姓名或明确的现场称谓能代表接收方。仍把姓名交给交易模块核实同名、离场、锁与容量。
function recipient(text: string, names: string[]) {
  const matches = names.filter(n => text.includes(n));
  if (matches.length) return matches.length === 1 ? matches[0] : undefined;
  const titles = text.match(roles);
  if (titles?.length !== 1) return;
  const possible = names.filter(name => name.includes(titles[0]));
  return possible.length === 0 ? titles[0] : possible.length === 1 ? possible[0] : undefined;
}

// 交给“钱百川的随从”并不等于交给钱百川。“交给钱百川之前”也不是完成动作。
// 接收对象必须占满目标短语，只容许明确的方位、语气词，不按人名子串或前缀匹配。
function directRecipient(target: string, names: string[]) {
  const name = target.replace(/(?:的?(?:手上|手中|手里|掌心|手边|跟前|面前|眼前))?了?$/u, '');
  if (names.includes(name)) return names.filter(s => s === name).length === 1 ? name : undefined;
  const title = name.replace(/^(?:这|那)(?:名|个|位)?/u, '');
  if (title.match(roles)?.[0] !== title || names.some(s => s.includes(title))) return;
  return title;
}

function indirectActor(text: string, names: string[]) {
  return [...names, ...text.match(roles) ?? []].some(name => text.includes(name + '的'));
}

// 只使用已经发生的叙事，不从玩家意图、可选行动、任务说明、模型的备注或对话里推断成交。
// “递到跟前”尚未交付，需在相邻的叙事中找到同一件物品被接收的事实。
export function confirmedHandover(before: Row, id: string, narrative: string, quantity = 1, events: readonly PanelEntry[] = []): Handover | undefined {
  const item = object(object(before.背包)[id]);
  if (typeof item.名称 !== 'string' || !item.名称) return;
  const full = standard(item.名称), base = simple(full);
  const others = entries(before.背包).filter(([key]) => key !== id)
    .flatMap(([, row]) => [standard(String(row.名称 ?? '')), simple(String(row.名称 ?? ''))]);
  const unique = (name: string) => name.length >= 2 && !others.some(other => other.includes(name));
  const short = base.slice(-2);
  const aliases = [id, ...[full, base].filter(unique)];
  const names = [...entries(before.在场NPC), ...entries(before.宠物)]
    .flatMap(([, actor]) => typeof actor.姓名 === 'string' && actor.姓名 ? [actor.姓名] : []);
  const hero = String(object(before.主角).姓名 ?? '');
  const batches = events.filter(event => event.source === '合成入库')
    .flatMap(event => event.items.filter(change => change.id === id && change.name === item.名称 && change.delta > 0));
  const crafted = batches.length === 1 && batches[0].delta === 1 && batches[0].left === item.数量;
  const prose = standard(narrative.replaceAll('◆', '').replace(/^\s*(?:>|tips:|【任务|选项[:：]).*$/gimu, '')
    .replace(/[“‘"「『][^”’"」』\n]*[”’"」』]/gu, '').replace(/\n/g, '。'));
  const sentences = prose.match(/[^。!?;]+[?]?/gu) ?? [];
  const mark = (s: string) => aliases.reduce((line, alias) => line.replaceAll(alias, '◆'), s);
  const results: Handover[] = [];
  for (const [i, raw] of sentences.entries()) {
    let sentence = mark(raw);
    if (negative.test(sentence.split(',')[0]) || sentence.endsWith('?')) continue;
    // 长名称出现在前一句，主角紧接着用“牌子”等指代。泛称必须能唯一回指并有收取动作。
    const linked = !sentence.includes('◆') && unique(short);
    if (linked) {
      if (i > 0 && mark(sentences[i - 1]).includes('◆') && /牌$/.test(short)) sentence = sentence.replace('牌子', '◆');
      sentence = sentence.replace(short, '◆');
    }
    if (!sentence.includes('◆')) continue;
    const rest = sentences.slice(i + 1, i + 3).join('。');
    if (/拒收|拒绝|没有(?:接|收)|不肯(?:接|收)|(?:没|不|未)(?:接|收)|推回|退回|又收回|又拿回|塞回你|退还给你|退给你/.test(sentence + rest)) continue;
    // 紧邻的归还动作可以省略物名；间隔较远时要求再次指明同一件物品。
    if (reversed.test(sentence + '。' + rest) || sentences.slice(i + 3).some(s =>
      reversed.test(s) && (mark(s).includes('◆') || unique(short) && s.includes(short)))) continue;
    const self = hero && sentence.startsWith(hero) ? '你' + sentence.slice(hero.length) : sentence;
    const fromPlayer = self.match(/^(?:你|我|主角|契约者)(?:已经?|当面|亲手|随后|随即|终于|直接|又|便|也|郑重地?)*(?:把|将)?([^,◆]{0,10})◆(?:卷好|收好|包好|装好|双手|亲手|当面|直接|正式|重新|原样|如数|顺手|一并)*([^,]+)/u);
    if (fromPlayer && matchesAmount(fromPlayer[1], item.数量, quantity, crafted && !linked)) {
      const tail = fromPlayer[2];
      const verb = tail.match(returnVerb)?.[0];
      if (!verb || negative.test(tail)) continue;
      const target = tail.slice(verb.length);
      const partner = directRecipient(target, names);
      if (!partner || /自己|给你|给我|你的|我的|请|代为|替人/.test(target)) continue;
      if (linked || /递|跟前|面前|眼前|手边/.test(tail)) {
        const receipt = mark([sentence.slice(sentence.indexOf(tail) + tail.length), rest].join('。'));
        const proof = receipt.split(/[。,]/).some(part => {
          if (negative.test(part) || !receive.test(part) || indirectActor(part, names)) return false;
          const receiver = recipient(part, names);
          if (receiver && receiver !== partner) return false;
          return part.includes('◆') || unique(short) && part.includes(short) ||
            receiver === partner && /(?:接过|接下|收下|收好|收起|收走)了?$/.test(part);
        });
        if (!proof) continue;
      }
      results.push({ partner, type: /送给|赠/.test(verb) ? '赠送' : '转移' });
    } else if (!linked && !negative.test(sentence) && item.数量 === 1 && quantity === 1) {
      // “管通铺的伙计……伸手接过你递来的旧苇席”明确指向玩家，不能把旁人的交接扣给玩家。
      const incoming = sentence.match(/^(.{1,64}?)(?:接过|收下|接下|接住)了?(?:你|我)(?:亲手)?(递来|递过来|交还|归还|转交|赠送|送来|送给他|送给她)的(?:那|这)?(?:一[领张枚件把块条本封瓶袋卷副]|半领)?◆/u);
      if (!incoming || indirectActor(incoming[1], names) || /^(你|我|他|她)|看见|看着|目送|听说|告诉|吩咐|让|要求/.test(incoming[1])) continue;
      const partner = recipient(incoming[1], names);
      if (partner) results.push({ partner, type: /赠|送给/.test(incoming[2]) ? '赠送' : '转移' });
    }
  }
  return results.length === 1 ? results[0] : undefined;
}

// 仅为同一条已校验的扣减补全交接语义。无原操作不推断扣减；不改原回复、序号或交易金额。
export function inferHandovers(before: Row, next: Row, narrative: string, patch: VerifiedPatch, repairs: string[], events?: readonly PanelEntry[]) {
  const deals = next.交易事件;
  if (!Array.isArray(deals) || deals.length || patch.operations.some(op => op.op !== 'move' && op.path.startsWith('/交易事件'))) return;
  for (const op of patch.operations) {
    if (op.op !== 'replace' && op.op !== 'delta') continue;
    const id = /^\/背包\/(I_B1_\d+)\/数量$/.exec(op.path)?.[1];
    if (!id || patch.operations.some(o => o !== op && o.op !== 'move' && o.path.startsWith('/背包/' + id + '/'))) continue;
    const old = object(object(before.背包)[id]), row = object(object(next.背包)[id]);
    if (typeof old.数量 !== 'number' || typeof row.数量 !== 'number' || row.数量 < 0 || row.数量 >= old.数量 ||
        old.已锁定 || old.已装备 || old._已收纳 || old.锁定字段) continue;
    const quantity = old.数量 - row.数量;
    if (!Number.isSafeInteger(quantity) || (op.op === 'delta' ? op.value !== -quantity : op.value !== row.数量)) continue;
    const transfer = confirmedHandover(before, id, narrative, quantity, events);
    if (!transfer) continue;
    deals.push({ 类型: transfer.type, 对方: transfer.partner, 交出: [{ 编号: id, 数量: quantity }] });
    repairs.push('已按正文核对交接 · ' + old.名称 + ' ×' + quantity + ' → ' + transfer.partner);
  }
}
