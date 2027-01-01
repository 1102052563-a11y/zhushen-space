import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChannel } from '../store/channelStore';
import { useMisc } from '../store/miscStore';
import { genSellQuotes, genShopItems, solicitQuotes } from './marketActions';
import * as api from './apiChat';
import { cancelBackground } from './backgroundTasks';

const initial = useChannel.getState();
const before = useMisc.getState();
const config = { ...initial.channelApi, baseUrl: 'https://example.invalid', model: 'test', apiKey: 'test' };
const post = () => useChannel.getState().addPlayerPost({ channel: 'trade', kind: 'buy', authorName: '主角', content: '收购灵石' });
const quote = (postId: string) => ({ postId, fromName: '道友', price: 15, qty: 2, itemName: '灵石' });
let reply: (value: unknown) => void;
beforeEach(() => {
  vi.spyOn(api, 'apiChatFallback').mockImplementation(() => new Promise(resolve => {
    reply = value => resolve({ content: typeof value === 'string' ? value : JSON.stringify(value), api: config });
  }));
  useChannel.setState({ channelApi: config, channelUseSharedApi: false, messages: [], settings: { ...initial.settings, enabled: true } });
  useMisc.setState({ worldName: '天城', localCurrencyName: '石币' });
});
afterEach(() => {
  vi.restoreAllMocks();
  useChannel.setState(initial, true);
  useMisc.setState(before, true);
});

it('只给本次未成交的帖子补报价，每帖最多四条，不采纳负数、假冒主角或未知来源', async () => {
  const done = post();
  const target = post();
  const job = solicitQuotes();
  const fresh = post();
  useChannel.getState().markFulfilled(done);
  reply({ quotes: [quote(done), quote(fresh), { ...quote(target), fromName: '主角' }, { ...quote(target), price: -1 },
    ...Array.from({ length: 7 }, (_, i) => ({ ...quote(target), fromName: '路人' + i }))] });
  await job;
  const quotes = (id: string) => useChannel.getState().messages.find(m => m.id === id)?.quotes ?? [];
  expect(quotes(target).map(q => q.fromName)).toEqual(['路人0', '路人1', '路人2', '路人3']);
  expect(quotes(done)).toEqual([]);
  expect(quotes(fresh)).toEqual([]);
});

it('取消一轮报价后原接口晚到，不串回档、不释放下一轮刷新标志', async () => {
  const id = post();
  const first = solicitQuotes();
  const finish = reply;
  cancelBackground();
  const second = solicitQuotes();
  finish({ quotes: [quote(id)] });
  await first;
  expect(useChannel.getState().refreshing).toBe(true);
  expect(useChannel.getState().messages[0]?.quotes).toHaveLength(0);
  reply({ quotes: [quote(id)] });
  await second;
  expect(useChannel.getState().refreshing).toBe(false);
  expect(useChannel.getState().messages[0]?.quotes).toHaveLength(1);
});

it('系统回收保留原世界的当地货币，忽略未询价的物品和错误金额', async () => {
  const prices = genSellQuotes(['a', 'b'].map(id => ({ id, name: '货物', gradeDesc: '白色', category: '杂物', qty: 1 })));
  reply({ quotes: [{ id: 'a', price: '32', currency: '石币' }, { id: 'b', price: '-50' }, { id: 'x', price: 5 }] });
  expect(await prices).toEqual({ a: { price: 32, currency: '石币' } });
});

it('补货兼容完整回复中的尾逗号和币种空格，拒绝未知币种及截断回复', async () => {
  const row = '{"name":"铜矿","price":36,"qty":3,"currency":" 乐园币 "}';
  const complete = genShopItems();
  reply('{"items":[' + row + ',' + row.replace('乐园币', '不明币') + ',]}');
  expect(await complete).toEqual([{ name: '铜矿', price: 36, qty: 3, currency: '乐园币' }]);
  const partial = genShopItems();
  reply('{"items":[' + row + ',{"name":"药');
  expect(await partial).toEqual([]);
});

it('补货丢弃空名、负价和非整数数量，切换世界后拒绝整批旧商品', async () => {
  const stock = genShopItems();
  const valid = { name: '围巾', qty: 2, price: 6 };
  reply({ items: [valid, { ...valid, qty: 0.2 }, { ...valid, name: ' ' }, { ...valid, price: -1 }] });
  expect(await stock).toEqual([valid]);
  const late = genShopItems();
  useMisc.setState({ worldName: '旧港' });
  reply({ items: [valid] });
  expect(await late).toEqual([]);
});
