import { describe, it, expect, beforeEach } from 'vitest';
import { useItems } from '../store/itemStore';
import { drainSceneNotices } from './allocNotice';
import { acceptQuote, buyFromListing, parseChannelPrice, postSellBundle, postSellItem, postWantToBuy } from './channelTrade';
import { useChannel, type ChannelQuote, type ChannelMessage } from '../store/channelStore';

/* 公共频道交易 → 场外通报：治"频道里把东西卖了/买了，正文却不知道"OOC。
   买/卖除了确定性扣加货币(adjustCurrency 自带货币通报)，还要 pushSceneNotice 一条"你在广场买下/卖出 X"的行为通报。 */
const listing = (over: Partial<ChannelMessage> = {}): ChannelMessage => ({
  id: 'm1', channel: 'trade', kind: 'sell', authorName: '铁匠老王', byPlayer: false,
  content: '出售一把好刀',
  offer: { itemName: '星陨匕首', category: '武器', gradeDesc: '蓝色', effect: '锋利', price: '500', currency: '乐园币', qty: 1 },
  ...over,
} as any);

describe('channelTrade · 频道交易场外通报', () => {
  const bag = () => useItems.getState();
  const quote: ChannelQuote = { id: 'q1', fromName: '店主', price: 100, currency: '乐园币' };
  const published = (id: string, q: ChannelQuote) => {
    const saved = useChannel.getState().messages.find(m => m.id === id)!;
    const post = { ...saved, quotes: [q] };
    useChannel.setState({ messages: [post] });
    return post;
  };
  beforeEach(() => {
    drainSceneNotices();
    useItems.setState({ items: [], panelEvents: [] });
    useChannel.setState({ messages: [listing()] });
    bag().setCurrency({ 乐园币: 10000, 灵魂钱币: 0 });
  });

  it('buyFromListing 成功 → 推送"你在广场买下 X"场外通报（+货币通报）', () => {
    const r = buyFromListing(useChannel.getState().messages[0]);
    expect(r.ok).toBe(true);
    expect(bag().items[0]).toMatchObject({ name: '星陨匕首', quantity: 1 });
    expect(bag().currency.乐园币).toBe(9500);
    expect(bag().panelEvents).toMatchObject([{ source: '频道购买', coins: [{ delta: -500 }], items: [{ delta: 1 }] }]);
    const notices = drainSceneNotices({ 乐园币: 9500 } as any).join('\n');
    expect(notices).toContain('买下【星陨匕首】');
    expect(notices).toContain('契约者广场');
    expect(notices).toContain('乐园币');   // adjustCurrency 的货币通报也在
  });

  it('货币不足 → 不成交、不推送频道交易通报', () => {
    useItems.getState().setCurrency({ 乐园币: 100 });
    const r = buyFromListing(useChannel.getState().messages[0]);
    expect(r.ok).toBe(false);
    expect(drainSceneNotices().filter((n) => n.includes('频道交易')).length).toBe(0);
  });
  it('旧弹窗不能买到替换的商品，也不能用旧帖重复成交', () => {
    const row = useChannel.getState().messages[0];
    expect(buyFromListing(listing()).ok).toBe(false);
    expect(buyFromListing(row).ok).toBe(true);
    expect(buyFromListing(row).ok).toBe(false);
    expect(bag().items).toHaveLength(1);
    expect(bag().panelEvents).toHaveLength(1);
    expect(bag().currency.乐园币).toBe(9500);
  });

  it('写入成交标记失败，回退收支、通报及实际背包，旧帖可重试', () => {
    const row = useChannel.getState().messages[0];
    const stop = useChannel.subscribe(() => { stop(); throw Error('模拟故障'); });
    try { expect(buyFromListing(row).ok).toBe(false); } finally { stop(); }
    expect(bag().items).toEqual([]);
    expect(bag().panelEvents).toEqual([]);
    expect(bag().currency.乐园币).toBe(10000);
    expect(drainSceneNotices()).toEqual([]);
    expect(buyFromListing(row).ok).toBe(true);
  });

  it('求购、出售、换物各自只结算一份，已锁定商品及过期报价不扣款', () => {
    const q = { ...quote, itemName: '药水', qty: 3, category: '消耗品' };
    const buy = published(postWantToBuy({ itemName: '药水' }), q);
    expect(acceptQuote(buy, { ...q, price: 1 }).ok).toBe(false);
    expect(acceptQuote(buy, q).ok).toBe(true);
    expect(acceptQuote(buy, q).ok).toBe(false);
    const medicine = bag().items[0];
    const sale = published(postSellItem(medicine, { qty: 1 }), quote);
    bag().updateItem(medicine.id, { locked: true });
    expect(acceptQuote(sale, quote).ok).toBe(false);
    expect(bag().items[0].quantity).toBe(3);
    bag().updateItem(medicine.id, { locked: false });
    expect(acceptQuote(sale, quote).ok).toBe(true);
    const swap = { ...q, barter: true, price: 0, itemName: '药草', qty: 2 };
    const post = published(postSellItem(bag().items[0], { qty: 2 }), swap);
    expect(acceptQuote(post, swap).ok).toBe(true);
    expect(bag().items).toMatchObject([{ name: '药草', quantity: 2 }]);
    expect(bag().currency.乐园币).toBe(10000);
    expect(bag().panelEvents).toMatchObject([
      { source: '频道求购', coins: [{ delta: -100 }], items: [{ delta: 3 }] },
      { source: '频道出售', coins: [{ delta: 100 }], items: [{ delta: -1 }] },
      { source: '频道换物', coins: [], items: [{ delta: -2 }, { delta: 2 }] },
    ]);
  });

  it('套装内重复编号先合并校验，库存不足整单不结算', () => {
    expect(buyFromListing(useChannel.getState().messages[0]).ok).toBe(true);
    const row = { item: bag().items[0], qty: 1 };
    const order = published(postSellBundle([row, row], {}), quote);
    expect(acceptQuote(order, quote).ok).toBe(false);
    expect(bag().items).toHaveLength(1);
    expect(bag().panelEvents).toHaveLength(1);
    expect(bag().currency.乐园币).toBe(9500);
  });

  it('只接受明确整数售价，不拼接多段数字', () => {
    expect(parseChannelPrice('2,500 乐园币')).toBe(2500);
    for (const price of ['2 件 500', '100-300', '-5', '3.5', Infinity, NaN]) expect(parseChannelPrice(price)).toBe(0);
  });
});
