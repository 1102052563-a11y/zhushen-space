import { entries, object, type Row } from './contextRows';
import type { VerifiedPatch } from './protocol';
import { cnNum } from '../calendar';
import { isStackableCat } from '../../store/itemStore';
import type { PanelEntry } from '../panelHistory';
import { ordinaryAdd } from './inventory';
import { storyFacts } from '../storyFacts';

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
export function confirmedHandover(before: Row, id: string, narrative: string, quantity = 1,
  events: readonly PanelEntry[] = [], singleDebit = false): Handover | undefined {
  const item = object(object(before.背包)[id]);
  if (typeof item.名称 !== 'string' || !item.名称) return;
  const full = standard(item.名称), base = simple(full);
  const others = entries(before.背包).filter(([key]) => key !== id)
    .flatMap(([, row]) => [standard(String(row.名称 ?? '')), simple(String(row.名称 ?? ''))]);
  const unique = (name: string) => name.length >= 2 && !others.some(other => other.includes(name));
  const short = base.slice(-2);
  const aliases = [full, base].filter(unique);
  // 同名库存只发生一笔明确编号的扣减时，可用全称和实交数量核对。简称仍须唯一。
  if (singleDebit && full.length >= 2 && !others.some(other => other !== full && other.includes(full)) &&
      !aliases.includes(full)) aliases.unshift(full);
  const names = [...entries(before.在场NPC), ...entries(before.宠物)]
    .flatMap(([, actor]) => typeof actor.姓名 === 'string' && actor.姓名 ? [actor.姓名] : []);
  const hero = String(object(before.主角).姓名 ?? '');
  const batches = events.filter(event => event.source === '合成入库')
    .flatMap(event => event.items.filter(change => change.id === id && change.name === item.名称 && change.delta > 0));
  const crafted = batches.length === 1 && batches[0].delta === 1 && batches[0].left === item.数量;
  const prose = standard(narrative.replaceAll('◆', '').replace(/^\s*(?:>|tips:|【任务|选项[:：]).*$/gimu, '')
    .replace(/[“‘"「『][^”’"」』\n]*[”’"」』]/gu, '').replace(/\n/g, '。'));
  const sentences = prose.match(/[^。!?;]+[?]?/gu) ?? [];
  const mark = (s: string) => {
    const ids = s.match(/(?<![\w-])I_B1_\d+(?![\w-])/g);
    if (!ids) return aliases.reduce((line, alias) => line.replaceAll(alias, '◆'), s);
    if (ids.some(key => key !== id)) return '';
    // 编号若紧随名称须合并成一个对象，不能把 I_B1_11 当作 I_B1_110。
    return s.replaceAll(full + '(' + id + ')', '◆').replaceAll(full + '【' + id + '】', '◆')
      .replaceAll(full + id, '◆').replaceAll(id + full, '◆').replaceAll(id, '◆');
  };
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

// 返场人只把东西递到主角面前、仍在等答复，此时双方都没有交割。只认本轮
// 唯一的纯赠送、逐件对应的新增物品。交割不明、钱货混写等仍由原交易流程核对。
export function unacceptedOffer(before: Row, next: Row, target: string,
  goods: { 编号: string; 数量: number }[], story: string, patch: VerifiedPatch) {
  const fresh = next.新增物品;
  if (!Array.isArray(fresh) || !fresh.length || fresh.length !== goods.length ||
      !Array.isArray(next.新增装备) || next.新增装备.length) return;
  const ids = Object.entries(object(before._离场NPC)).filter(([, name]) => name === target);
  if (ids.length !== 1 || !Array.isArray(next.返场NPC) || !next.返场NPC.includes(ids[0][0]) ||
      [...entries(before.在场NPC), ...entries(before.宠物)].some(([, n]) => n.姓名 === target)) return;
  const operations = patch.operations.filter(op => op.op === 'move' ||
    /^\/(?:新增物品|交易事件|装备|背包|新增装备|主角\/(?:乐园币|灵魂钱币)|世界\/当地货币)(?:\/|$)/.test(op.path));
  if (operations.length !== goods.length + 1 || operations.some(op => op.op !== 'insert' ||
      !['/新增物品/-', '/交易事件/-'].includes(op.path))) return;
  const names: string[] = [];
  for (const [i, row] of fresh.entries()) {
    const item = ordinaryAdd.safeParse(row);
    if (!item.success || item.data.数量 !== 1 || item.data.名称.length < 2 ||
        !goods.some(g => g.编号 === '/新增物品/' + i && g.数量 === 1)) return;
    names.push(standard(item.data.名称));
  }
  if (names.some((name, i) => names.some((other, j) => i !== j && other.includes(name)))) return;
  const hero = String(object(before.主角).姓名 ?? '');
  const prose = standard(storyFacts(story)
    .replace(/^\s*\**【候选行动】[\s\S]*$/mu, '')
    .replace(/^[ \t]*>.*$/gmu, '').replace(/[“‘"「『][^”’"」』\n]*[”’"」』]/gu, '')
    .replace(/\n/g, '。'));
  const sentences = prose.split(/[。!?;]/u);
  const offered = sentences.findIndex(sentence => {
    const source = sentence.lastIndexOf(standard(target));
    if (source < 0) return false;
    const line = sentence.slice(source + target.length);
    const at = line.lastIndexOf('递到');
    return at > 0 && !negative.test(line) && names.every(name => line.slice(0, at).includes(name)) &&
      ['你', hero].some(who => who && /^(?:的)?(?:面前|眼前|跟前)/u.test(
        line.startsWith('递到' + who, at) ? line.slice(at + 2 + who.length) : ''));
  });
  if (offered < 0) return;
  const rest = sentences.slice(offered).join('。');
  if (!/(?:静候|等待|等着|等候)[^。,]{0,12}(?:表态|答复|回应|决定)/u.test(rest) ||
      /接过|接下|接住|接到|接了|收下|收走|收好|收起|收进|收到|签收|拿过|拿走|拿到|落入|装进|放进|揣|入袋|入手|入库|入账|到账|交到[^。,]{0,12}手/u.test(rest)) return;
  return target + '递到面前，仍在等候答复 · ' + names.join('、') + '，未接收，双方钱物未变';
}

// 一整套证物有时同时写了整叠移除和“一份”转移。只有物品原档已列明整套件数，
// 正文又明确全数点交、点名封存且有同一接收方的实物收执，才按已声明的整叠扣减核对。
// 仅调整候选事件的计量，背包、收执、原始指令、金额和双方交割校验照旧。
function sealedEvidence(before: Row, next: Row, story: string, patch: VerifiedPatch, repairs: string[]) {
  if (!Array.isArray(next.交易事件) || !next.交易事件.length || !Array.isArray(next.新增物品)) return;
  const statements = standard(story).split(/[。！？!?｜|]/u);
  if (!statements.some(s => !negative.test(s) && /(?:全套|全部|所有|整套)证(?:物|据)已[^。,]{0,32}(?:点交|移交|交接|交付)/u.test(s))) return;
  const receipts = next.新增物品.map(object).filter(row => row.数量 === 1 && typeof row.名称 === 'string' &&
    /收执|回执|收据/.test(row.名称) && story.includes(row.名称));
  if (receipts.length !== 1) return;
  const instructions = patch.operations.filter(op => op.op !== 'move' && op.path.startsWith('/交易事件'));
  if (instructions.length !== next.交易事件.length || instructions.some(op => op.op !== 'insert' || op.path !== '/交易事件/-')) return;
  for (const entry of next.交易事件.map(object)) {
    const partner = entry.对方;
    if (entry.类型 !== '转移' || entry.收到 || entry.货币 || entry.金额 || typeof partner !== 'string' || !partner ||
        !Array.isArray(entry.交出) || entry.交出.length !== 1) continue;
    const transfer = object(entry.交出[0]), id = transfer.编号;
    if (transfer.数量 !== 1 || typeof id !== 'string' || !/^I_B1_\d+$/.test(id)) continue;
    const old = object(object(before.背包)[id]), n = old.数量;
    if (old.已锁定 || old.已装备 || old._已收纳 || old.锁定字段 ||
        typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 1 || object(object(next.背包)[id]).数量 !== 0 ||
        !Array.isArray(old.标签) || !old.标签.some(tag => tag === '证据' || tag === '证物')) continue;
    const name = old.名称;
    if (typeof name !== 'string' || name.length < 2 ||
        entries(before.背包).filter(([, row]) => row.名称 === name).length !== 1) continue;
    const removal = patch.operations.filter(op => op.op !== 'move' && op.path.startsWith('/背包/' + id + '/'));
    if (removal.length !== 1 || removal[0].op !== 'replace' || removal[0].path !== '/背包/' + id + '/数量' || removal[0].value !== 0) continue;
    const batch = /^([一二两三四五六七八九十\d]+)([块枚个片件张份封本瓶支袋卷])/u.exec(String(old.效果 ?? ''));
    if (!batch || cnNum(batch[1].replace(/两/g,'二')) !== n) continue;
    const mentions = statements.filter(s => s.includes(standard(name)));
    const counts = new RegExp('([一二两三四五六七八九十\\d]+)' + batch[2], 'gu');
    if (mentions.some(s => negative.test(s) || reversed.test(s) ||
        /部分|留[下存]|自留|留在|另有|退回|取回|仅交|只交|一半|其一|并非|未封存|未加封/.test(s) ||
        [...s.matchAll(counts)].some(m => cnNum(m[1].replace(/两/g,'二')) !== n))) continue;
    if (!mentions.some(s => s.includes(standard(partner)) && s.includes(standard(String(receipts[0].名称))) &&
        /封存|加封|封缄/.test(s.slice(s.indexOf(standard(name)))))) continue;
    transfer.数量 = n;
    repairs.push('已按整套证物点交与封存收执核对 · ' + name + ' ×' + n + ' → ' + partner + '，整叠只交出一次');
  }
}

// 仅为同一条已校验的扣减补全交接语义。无原操作不推断扣减；不改原回复、序号或交易金额。
export function inferHandovers(before: Row, next: Row, narrative: string, patch: VerifiedPatch, repairs: string[], events?: readonly PanelEntry[]) {
  sealedEvidence(before, next, narrative, patch, repairs);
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
    const name = typeof old.名称 === 'string' ? standard(old.名称) : '';
    const singleDebit = old._编号 === id && old.数量 > 1 && isStackableCat(String(old.类型)) && !!name &&
      !entries(before.背包).some(([key, other]) => key !== id && typeof other.名称 === 'string' &&
        standard(other.名称) === name && object(object(next.背包)[key]).数量 !== other.数量);
    const transfer = confirmedHandover(before, id, narrative, quantity, events, singleDebit);
    if (!transfer) continue;
    deals.push({ 类型: transfer.type, 对方: transfer.partner, 交出: [{ 编号: id, 数量: quantity }] });
    repairs.push('已按正文核对交接 · ' + old.名称 + ' ×' + quantity + ' → ' + transfer.partner);
  }
}
