import { generationScope } from './generationDiagnostics';
import { apiChatFallback } from './apiChat';
import { runStateTransaction } from './stateTransaction';
import { useItems } from '../store/itemStore';
import { useDm } from '../store/dmStore';
import { settleDmDeal, normCur as dmNormCur } from './dmTrade';
import { parseEntryJson } from './evolutionRequest';
import { refreshNpcPreferredOwners } from './npcEvolution';
import { dmChain, dmPlayerCard, dmPersonaPrompt, dmHistory } from './socialMessages';
import { threadRequest } from './socialRequest';
import type { DmProposal } from '../store/dmStore';

const dmDealId = () => `D${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/* 玩家发起一笔交易动作 → 人类可读的玩家消息行 */
function dmActionPlayerLine(kind: import('../store/dmStore').DmDealKind, payload: DmProposal, giveName?: string): string {
  const q = (payload.qty && payload.qty > 1) ? ` ×${payload.qty}` : '';
  if (kind === 'buy') return `（我想向你购买：${payload.itemName}${q}）`;
  if (kind === 'sell') return `（我想把我的「${giveName}」${q}${payload.askPrice ? `卖给你，期望 ${payload.askPrice}` : '送给你'}）`;
  if (kind === 'request') return `（我想向你讨要：${payload.itemName}${q}${payload.plea ? `。${payload.plea}` : ''}）`;
  if (kind === 'transfer') return `（我给你转账 ${payload.amount} ${payload.currency || '乐园币'}${payload.note ? `，附言：${payload.note}` : ''}）`;
  return `（我想用我的「${giveName}」${q}换你的「${payload.wantName}」）`;
}

/* 从 AI JSON 取物品（带固定格式字段，供入库）*/
function dmJItem(o: any, fallbackName: string, qty: number): import('../store/dmStore').DmDealItem {
  const x = o || {};
  return {
    name: String(x.name || fallbackName || '物品').slice(0, 40),
    gradeDesc: x.gradeDesc || x.grade || x.quality || undefined,
    category: x.category || undefined, qty: Math.max(1, qty || 1),
    effect: x.effect || undefined, appearance: x.appearance || undefined,
    subType: x.subType || undefined, origin: x.origin || undefined,
    combatStat: x.combatStat || x.attack || x.defense || undefined, durability: x.durability || undefined,
    requirement: x.requirement || undefined, affix: x.affix || undefined,
    score: x.score != null && x.score !== '' ? String(x.score) : undefined, intro: x.intro || undefined,
  };
}
function parsePrice(raw: unknown) {
  const s = String(raw ?? '').trim().replace(/\s*(乐园币|灵魂钱币)$/, '');
  if (!/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)$/.test(s)) return;
  const value = Number(s.replace(/[,，]/g, ''));
  return Number.isSafeInteger(value) ? value : undefined;
}

/* 发起交易：buy/sell/request/barter → AI 报价 → 生成交易卡（或仅回话=拒绝）*/
const dealTasks = {
  buy: 'dmBuy', sell: 'dmSell', transfer: 'dmTransfer', request: 'dmRequest', barter: 'dmBarter',
} as const;

export async function dmPropose(threadId: string, kind: import('../store/dmStore').DmDealKind, payload: DmProposal) {
  const dm = useDm.getState();
  const th = dm.threads[threadId]; if (!th) return;
  const qty = payload.qty ?? 1;
  const amount = payload.amount ?? 0;
  const currency = dmNormCur(payload.currency);
  if (th.kind === 'group' || !threadRequest(th).current()) return;
  if (!Number.isSafeInteger(qty) || qty < 1 || (kind === 'transfer' && (!Number.isSafeInteger(amount) || amount < 1))) {
    dm.addMsg(threadId, { from: 'system', text: '交易数量和转账金额必须为正整数。' });
    return;
  }
  let giveItem: import('../store/dmStore').DmDealItem | undefined;
  if (kind === 'sell' || kind === 'barter') {
    const it = useItems.getState().items.find((x) => x.id === payload.itemId);
    if (!it || it.locked || it.equipped || it.archived || it.quantity < qty) {
      dm.addMsg(threadId, { from: 'system', text: '选中的物品无法交易或数量不足。' });
      return;
    }
    giveItem = { itemId: it.id, addedAt: it.addedAt, name: it.name, gradeDesc: it.gradeDesc, category: it.category, qty, effect: it.effect, appearance: it.appearance, affix: it.affix, score: it.score, subType: it.subType, combatStat: it.combatStat };
  }
  dm.addMsg(threadId, { from: 'player', text: dmActionPlayerLine(kind, payload, giveItem?.name) });
  const request = threadRequest(useDm.getState().threads[threadId]);
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（私信 API 未配置）' }); return; }

  let instr = '';
  if (kind === 'buy') {
    instr = `\n\n主角想【向你购买】物品：「${payload.itemName}」${qty > 1 ? ` ×${payload.qty}` : ''}。请基于你的身份/库存/能力，三选一：
- "have"：你正好有 → 给售价。
- "source"：你没有，但能从别处弄来再转卖给主角（赚差价，价偏高）。
- "no"：没有也弄不到 → 婉拒。
**只输出 JSON**：{"available":"have|source|no","reply":"你的话(本人口吻,1~2句)","price":数字,"currency":"乐园币|灵魂钱币","item":{"name":"","gradeDesc":"白色/绿色/蓝色/紫色/暗紫色/淡金/金色/暗金/传说级/史诗级/圣灵级/不朽级/起源级/永恒级/创世(按物品强度选合适档)","category":"武器/防具/消耗品/材料/特殊物品...","effect":"含具体数值的效果","appearance":"外观"}}。no 时可省略 price/item。价格贴合轮回乐园颜色品质定价。`;
  } else if (kind === 'sell') {
    instr = `\n\n主角想把自己的【${giveItem?.name || payload.itemName || '物品'}】${qty > 1 ? ` ×${payload.qty}` : ''}（品质：${giveItem?.gradeDesc || '未知'}，效果：${giveItem?.effect || '未知'}）${payload.askPrice ? `卖给你，期望 ${payload.askPrice} 乐园币` : `无偿赠予你`}。请判断你是否收下、愿付多少（可爽快收下并付钱、可还价压价、可白拿道谢、也可嫌弃拒绝）。
**只输出 JSON**：{"accept":true或false,"reply":"你的话","price":你愿支付的数字(0=收下但不付钱/收礼道谢),"currency":"乐园币|灵魂钱币"}。`;
  } else if (kind === 'transfer') {
    instr = `\n\n主角给你【转账】${payload.amount} ${dmNormCur(payload.currency)}${payload.note ? `，附言：「${payload.note}」` : '（没写附言）'}。这是无偿赠予（不是买东西）。
结合你和主角的关系/好感/你的性格与骨气，决定收不收：可以爽快收下道谢、可以推辞两句再收、也可以拒收（不缺钱/有骨气/觉得被施舍/关系不到位……都是理由）。你也可以对这笔钱的用途或主角的心意说点什么。
**只输出 JSON**：{"accept":true或false,"reply":"你的话(本人口吻,1~2句)"}。`;
  } else if (kind === 'request') {
    instr = `\n\n主角向你【索取】物品：「${payload.itemName}」${qty > 1 ? ` ×${payload.qty}` : ''}${payload.plea ? `，并说：「${payload.plea}」` : ''}（多半想白拿）。结合你和主角的关系/好感/性格、以及你是否有，三选一：
- "give"：赠予（白给）。
- "price"：不白给，但可卖给他 → 给价。
- "no"：拒绝（没有，或不愿给）。
**只输出 JSON**：{"decision":"give|price|no","reply":"你的话","price":数字(decision=price时),"currency":"乐园币|灵魂钱币","item":{"name":"","gradeDesc":"","category":"","effect":"","appearance":""}}。give/price 需给 item，no 可省略。`;
  } else {
    instr = `\n\n主角想用自己的【${giveItem?.name || '物品'}】（${giveItem?.gradeDesc || '?'}，效果 ${giveItem?.effect || '?'}）交换你的【${payload.wantName}】。判断这桩交换是否划算、你是否接受、是否需要一方补差价。
**只输出 JSON**：{"accept":true或false,"reply":"你的话","extraFromPlayer":数字(主角额外补给你的钱;负数=你补给主角;0=平换),"currency":"乐园币|灵魂钱币","item":{"name":"${payload.wantName}","gradeDesc":"","category":"","effect":"","appearance":""}}。`;
  }
  const sys = dmPersonaPrompt(th) + `\n\n【主角面板】${dmPlayerCard()}` + instr;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, ...dmHistory(useDm.getState().threads[threadId]!, 8)], { promptTask: dealTasks[kind], timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const j: any = parseEntryJson(content) || {};
    if (kind === 'sell' && ((j.price != null || payload.askPrice) && parsePrice(j.price) == null) && (j.accept === true || j.accept === 'true')) {
      dm.addMsg(threadId, { from: 'system', text: '未收到有效报价，请重新询价。' });
      return;
    }
    const reply = String(j.reply || j.note || '……').slice(0, 400);
    const cur = dmNormCur(j.currency);
    const ts = Date.now();
    let deal: import('../store/dmStore').DmDeal | null = null;
    if (kind === 'transfer') {
      // 💸 转账：金额/币种由玩家定死（AI 只决定收不收——数值前端说了算，AI 改不了）；拒收=只回话不出卡
      if (j.accept === true || j.accept === 'true') {
        deal = { id: dmDealId(), kind: 'transfer', giveCurrency: { amount, type: currency }, note: reply, source: 'free', status: 'pending', ts };
      }
    } else if (kind === 'buy') {
      const av = String(j.available || '').toLowerCase();
      const p = parsePrice(j.price) ?? 0;
      if ((av === 'have' || av === 'source') && parsePrice(j.price) != null && (j.item || p > 0)) deal = { id: dmDealId(), kind: 'buy', giveCurrency: { amount: p, type: cur }, getItem: dmJItem(j.item, payload.itemName || '', qty), note: reply, source: av === 'source' ? 'source' : 'have', status: 'pending', ts };
    } else if (kind === 'sell') {
      if (j.accept === true || j.accept === 'true') { const p = parsePrice(j.price) ?? 0; deal = { id: dmDealId(), kind: 'sell', giveItem: giveItem, getCurrency: p > 0 ? { amount: p, type: cur } : undefined, note: reply, source: 'free', status: 'pending', ts }; }
    } else if (kind === 'request') {
      const d = String(j.decision || '').toLowerCase();
      if (d === 'give') deal = { id: dmDealId(), kind: 'request', getItem: dmJItem(j.item, payload.itemName || '', qty), note: reply, source: 'free', status: 'pending', ts };
      else if (d === 'price') { const p = parsePrice(j.price) ?? 0; if (p > 0) deal = { id: dmDealId(), kind: 'buy', giveCurrency: { amount: p, type: cur }, getItem: dmJItem(j.item, payload.itemName || '', qty), note: reply, source: 'have', status: 'pending', ts }; }
    } else {
      if (j.accept === true || j.accept === 'true') { const extra = Number(j.extraFromPlayer ?? 0); if (!Number.isSafeInteger(extra)) return; deal = { id: dmDealId(), kind: 'barter', giveItem: giveItem, getItem: dmJItem(j.item, payload.wantName || '', 1), giveCurrency: extra > 0 ? { amount: extra, type: cur } : undefined, getCurrency: extra < 0 ? { amount: -extra, type: cur } : undefined, note: reply, status: 'pending', ts }; }
    }
    if (deal) { deal.targetId = th.targetId; deal.targetName = th.targetName; }
    dm.addMsg(threadId, { from: 'npc', text: reply, deal: deal ?? undefined });
  } catch (e: any) {
    responseCheck.fail(e); if (!request.current()) return; dm.addMsg(threadId, { from: 'system', text: `（对方没有回应：${(e?.message ?? '').slice(0, 40)}）` }); }
}

/* 讨价还价：AI 重新报价 → 旧卡作废、生成新交易卡（或不卖了）*/
export async function dmHaggle(threadId: string, dealId: string, text: string) {
  const dm = useDm.getState();
  const th = dm.threads[threadId]; if (!th) return;
  const deal = th.messages.find((m) => m.deal?.id === dealId)?.deal;
  if (!deal || deal.status !== 'pending' || deal.kind === 'transfer' || !threadRequest(th).current()) return;
  const pending = () => useDm.getState().threads[threadId]?.messages.find(m => m.deal?.id === dealId)?.deal === deal;
  dm.addMsg(threadId, { from: 'player', text: `（讨价还价）${text}` });
  const request = threadRequest(useDm.getState().threads[threadId]);
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（私信 API 未配置）' }); return; }
  const curField: 'give' | 'get' = deal.giveCurrency ? 'give' : deal.getCurrency ? 'get' : (deal.kind === 'sell' ? 'get' : 'give');
  const curAmt = deal.giveCurrency?.amount ?? deal.getCurrency?.amount ?? 0;
  const curType = deal.giveCurrency?.type ?? deal.getCurrency?.type ?? '乐园币';
  const give = deal.giveItem ? `${deal.giveItem.name}${(deal.giveItem.qty ?? 1) > 1 ? `×${deal.giveItem.qty}` : ''}` : '';
  const get = deal.getItem ? `${deal.getItem.name}` : '';
  const sys = dmPersonaPrompt(th) + `\n\n当前这桩交易：${give ? `主角交出 ${give}；` : ''}${get ? `主角获得 ${get}；` : ''}涉及金额 ${curAmt} ${dmNormCur(curType)}。主角讨价还价说：「${text}」。你可以让步降价/抬价、坚持原价、或干脆不做这桩买卖。
**只输出 JSON**：{"reply":"你的话(口吻)","price":新的金额数字,"accept":true或false(是否仍愿意按此成交)}。`;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }], { promptTask: 'dmHaggle', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    if (!pending()) return;
    const j = parseEntryJson(content);
    const rejected = j?.accept === false || j?.accept === 'false';
    const price = parsePrice(j?.price);
    if (!rejected && (price == null || !(j?.accept === true || j?.accept === 'true'))) {
      dm.addMsg(threadId, { from: 'system', text: '未收到有效报价，原交易仍可成交。' });
      return;
    }
    const reply = String(j?.reply || '……').slice(0, 400);
    runStateTransaction('私信议价', () => {
      dm.updateDeal(threadId, dealId, { status: 'cancelled' });
      if (rejected || price == null) { dm.addMsg(threadId, { from: 'npc', text: reply }); return; }
      const nd: import('../store/dmStore').DmDeal = { ...deal, id: dmDealId(), note: reply, status: 'pending', ts: Date.now() };
      if (curField === 'give') nd.giveCurrency = { amount: price, type: curType };
      else nd.getCurrency = price > 0 ? { amount: price, type: curType } : undefined;
      dm.addMsg(threadId, { from: 'npc', text: reply, deal: nd });
    });
  } catch (e: any) {
    responseCheck.fail(e); if (!request.current()) return; dm.addMsg(threadId, { from: 'system', text: `（没有回应：${(e?.message ?? '').slice(0, 40)}）` }); }
}

/* 成交：确定性结算（扣货币/物品、对方收到的物品入其储存空间）*/
export function dmAccept(threadId: string, dealId: string): { ok: boolean; error?: string } {
  const dm = useDm.getState();
  const th = dm.threads[threadId]; if (!th) return { ok: false, error: '会话不存在' };
  const deal = th.messages.find((m) => m.deal?.id === dealId)?.deal;
  if (!deal || deal.status !== 'pending') return { ok: false, error: '该交易不可成交' };
  const r = settleDmDeal(th, deal);
  if (!r.ok) { dm.addMsg(threadId, { from: 'system', text: `成交失败：${r.error}` }); return r; }
  refreshNpcPreferredOwners();
  return { ok: true };
}
