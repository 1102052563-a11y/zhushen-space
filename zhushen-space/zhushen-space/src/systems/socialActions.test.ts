import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChannel } from '../store/channelStore';
import { useDm, type DmDeal } from '../store/dmStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import * as api from './apiChat';
import * as npcApi from './npcEvolutionHelpers';
import { cancelBackground } from './backgroundTasks';
import { dmAccept, dmHaggle, dmPropose } from './socialDeals';
import { dmReply, groupChatReply, eavesdropNpcs } from './socialMessages';
import { dmGenArchive, joinPartyFromPost, inviteToParty } from './socialContacts';
import { refreshChannel } from './socialChannel';
import { EAVESDROP_COST } from './eavesdrop';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));
vi.mock('./npcEvolution', () => ({ refreshNpcPreferredOwners: vi.fn() }));

const restore = [useDm, useItems, useNpc, useMisc, useChannel].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const config = { ...useChannel.getState().channelApi, baseUrl: 'https://example.invalid', apiKey: 'test', model: 'test' };
const blade: InventoryItem = {
  name: '长刀', category: '武器', gradeDesc: '蓝色', effect: '伤害+5', quantity: 1, equipped: false,
  tags: [], id: 'knife1', addedAt: 1,
};
const offer: DmDeal = {
  id: 'one', status: 'pending', kind: 'buy', ts: 1, getItem: { name: '绷带', qty: 1 },
  giveCurrency: { amount: 60, type: '乐园币' },
};
let tid: string;
const messages = () => useDm.getState().threads[tid].messages;
const cards = () => messages().flatMap(m => m.deal ? [m.deal] : []);
function post(deal: DmDeal) { useDm.getState().addMsg(tid, { from: 'npc', text: '请确认', deal }); }
function balance(amount: number) { useItems.setState({ currency: { ...useItems.getState().currency, 乐园币: amount } }); }
let reply: (value: unknown) => void;
beforeEach(() => {
  vi.spyOn(api, 'apiChatFallback').mockImplementation(() => new Promise(resolve => {
    reply = value => resolve({ content: typeof value === 'string' ? value : JSON.stringify(value), api: config });
  }));
  useChannel.setState({
    channelUseSharedApi: false, channelApi: config, messages: [],
    settings: { ...useChannel.getState().settings, enabled: true },
  });
  useNpc.setState({ npcs: {} });
  useItems.setState({ items: [] });
  balance(1000);
  tid = useDm.getState().openThread({ targetName: '阿星' });
});
afterEach(() => {
  vi.useRealTimers();
  cancelBackground();
  vi.restoreAllMocks();
  restore.forEach(reset => reset());
});

it('议价中成交只交割一次，旧报价回包不能再发第二张卡', async () => {
  post(offer);
  const pending = dmHaggle(tid, 'one', '便宜些');
  expect(dmAccept(tid, 'one').ok).toBe(true);
  expect(dmAccept(tid, 'one').ok).toBe(false);
  reply({ accept: true, price: 40, reply: '行' });
  await pending;
  expect(cards().map(c => c.status)).toEqual(['done']);
  expect(useItems.getState().currency.乐园币).toBe(940);
  expect(useItems.getState().items.map(i => i.name)).toEqual(['绷带']);
});

it('正常议价会替换原卡，只有新卡可成交', async () => {
  post(offer);
  const pending = dmHaggle(tid, 'one', '少二十');
  reply({ accept: true, price: 40, reply: '好吧' });
  await pending;
  expect(cards().map(c => c.status)).toEqual(['cancelled', 'pending']);
  expect(dmAccept(tid, 'one').ok).toBe(false);
  expect(dmAccept(tid, cards()[1].id).ok).toBe(true);
  expect(useItems.getState().currency.乐园币).toBe(960);
});

it('转账不能议价，模型也不能改金额和币种', async () => {
  const pending = dmPropose(tid, 'transfer', { amount: 33, currency: '乐园币' });
  reply({ accept: true, price: 900, amount: 999, currency: '灵魂钱币' });
  await pending;
  const [deal] = cards();
  expect(deal.giveCurrency).toEqual({ amount: 33, type: '乐园币' });
  await dmHaggle(tid, deal.id, '改价');
  expect(api.apiChatFallback).toHaveBeenCalledOnce();
  expect(dmAccept(tid, deal.id).ok).toBe(true);
  expect(useItems.getState().currency.乐园币).toBe(967);
});

it('报价绑定原收款人，换人后不能按旧卡扣钱', async () => {
  const pending = dmPropose(tid, 'transfer', { amount: 20 });
  reply({ accept: true });
  await pending;
  const cid = useNpc.getState().createArchivedContractor({ name: '小湖' });
  useDm.getState().patchThread(tid, { targetId: cid, targetName: '小湖' });
  expect(dmAccept(tid, cards()[0].id).ok).toBe(false);
  expect(useItems.getState().currency.乐园币).toBe(1000);
});

it('旧卡无法区分两件同名物品时不会误扣', () => {
  useItems.setState({ items: [blade, { ...blade, id: 'knife2' }] });
  post({ kind: 'sell', id: 'old', status: 'pending', ts: 0, giveItem: { name: blade.name, qty: 1 } });
  expect(dmAccept(tid, 'old').ok).toBe(false);
  expect(useItems.getState().items).toHaveLength(2);
  expect(cards()[0].status).toBe('pending');
});

it('同名装备按选中编号交割，锁定后不会改扣另一件', async () => {
  useItems.setState({ items: [blade, { ...blade, id: 'knife2', addedAt: 2, enhanceLevel: 4 }] });
  const pending = dmPropose(tid, 'sell', { itemId: 'knife2', qty: 1, askPrice: 60 });
  reply({ accept: true, price: 60 });
  await pending;
  const [deal] = cards();
  const items = useItems.getState().items;
  useItems.setState({ items: [blade, { ...items[1], locked: true }] });
  expect(dmAccept(tid, deal.id).ok).toBe(false);
  expect(useItems.getState().items).toHaveLength(2);
  useItems.setState({ items });
  expect(dmAccept(tid, deal.id).ok).toBe(true);
  expect(useItems.getState().items.map(i => i.id)).toEqual(['knife1']);
  expect(Object.values(useNpc.getState().npcs)[0].items?.[0].enhanceLevel).toBe(4);
});

it('对方未收到物品时，回滚玩家背包、货币、建档和卡片状态', () => {
  useItems.setState({ items: [blade] });
  const deal: DmDeal = { ...offer, kind: 'sell', giveItem: { name: '长刀', qty: 1 }, getItem: undefined, getCurrency: offer.giveCurrency, giveCurrency: undefined };
  post(deal);
  vi.spyOn(useNpc.getState(), 'addNpcItem').mockImplementation(() => {});
  expect(dmAccept(tid, deal.id).ok).toBe(false);
  expect(useItems.getState().items).toEqual([blade]);
  expect(useItems.getState().currency.乐园币).toBe(1000);
  expect(useNpc.getState().npcs).toEqual({});
  expect(cards()[0].status).toBe('pending');
});

it('同毫秒删掉再重开同名会话，迟到消息不会写进新会话', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(useDm.getState().threads[tid].createdAt);
  const pending = dmReply(tid, '在吗');
  useDm.getState().removeThread(tid);
  expect(useDm.getState().openThread({ targetName: '阿星' })).toBe(tid);
  reply('我在');
  await pending;
  expect(messages()).toEqual([]);
});

it('群聊保留真实发言人，换档时中断剩余逐条显示', async () => {
  vi.useFakeTimers();
  tid = useDm.getState().createGroupThread('小队', [{ name: '甲' }, { name: '乙' }]);
  const pending = groupChatReply(tid);
  reply('甲|出发吧\n乙|好');
  await vi.advanceTimersToNextTimerAsync();
  cancelBackground();
  await pending;
  expect(messages().map(m => m.senderName)).toEqual(['甲']);
});

it('建档期间不能重复创建角色，迟到档案不能复活已死亡角色', async () => {
  const pending = dmGenArchive(tid);
  await dmGenArchive(tid);
  expect(Object.keys(useNpc.getState().npcs)).toHaveLength(1);
  const id = useDm.getState().threads[tid].targetId!;
  useNpc.getState().upsertNpc(id, { isDead: true });
  reply({ favor: 99, realm: '高阶' });
  await pending;
  expect(useNpc.getState().npcs[id].isDead).toBe(true);
  expect(useNpc.getState().npcs[id].favor).not.toBe(99);
});

it('招募帖直接加入与迟到的邀请回包互斥', async () => {
  useChannel.getState().addMessages([{ channel: 'team', kind: 'recruit', authorName: '阿星', content: '找队友' }]);
  const msg = useChannel.getState().messages[0];
  const pending = inviteToParty(msg, '同行');
  expect(joinPartyFromPost(msg)).toBeTruthy();
  expect(joinPartyFromPost(msg)).toBe('');
  reply({ accept: true, role: '治疗' });
  expect((await pending).accept).toBe(false);
  expect(Object.values(useNpc.getState().npcs).filter(n => n.partyMember)).toHaveLength(1);
});

it('换档立即解除频道刷新占用，旧回包不能释放新进度的刷新标记', async () => {
  const refresh = () => refreshChannel({ current: 3 }, async () => {}, true);
  const previous = refresh();
  expect(useChannel.getState().refreshing).toBe(true);
  const oldReply = reply;
  cancelBackground();
  expect(useChannel.getState().refreshing).toBe(false);
  const current = refresh();
  oldReply([]);
  await previous;
  expect(useChannel.getState().refreshing).toBe(true);
  reply([]);
  await current;
  expect(useChannel.getState().refreshing).toBe(false);
});

it('频道发帖上下文过滤幕后事件、其他世界，线索只露出表象', async () => {
  const entry = { identifier: 'events', name: '事件', content: '${recent_events}', enabled: true, role: 'system' };
  useChannel.setState({ settings: { ...useChannel.getState().settings, entries: [entry] } });
  const event = { time: '早晨', location: '城门', worldName: '白城' };
  useMisc.setState({ worldName: '白城', worldEvents: [
    { ...event, id: 'W1', desc: '幕后主使', visibility: 'hidden' },
    { ...event, id: 'W2', desc: '地下密谋', visibility: 'trace', publicTrace: '封路告示' },
    { ...event, id: 'W3', desc: '异界悬赏', worldName: '紫都' },
    { ...event, id: 'W4', desc: '庆典开幕' },
  ] });
  const pending = refreshChannel({ current: 1 }, async () => {}, true);
  const prompt = vi.mocked(api.apiChatFallback).mock.calls[0][1][0].content;
  reply({ messages: [] });
  await pending;
  expect(prompt).toContain('封路告示');
  expect(prompt).toContain('庆典开幕');
  expect(prompt).not.toMatch(/幕后主使|地下密谋|异界悬赏/);
});

it('窃听在有效回包后扣费，旧进度的失败不能给新进度退款', async () => {
  const ids = ['甲', '乙'].map(name => useNpc.getState().createArchivedContractor({ name }));
  const chat = vi.spyOn(npcApi, 'npcChatCompletion').mockResolvedValue('甲|走吧\n乙|好的');
  const pending = eavesdropNpcs(ids[0], ids[1]);
  expect(useItems.getState().currency.乐园币).toBe(1000);
  cancelBackground();
  balance(800);
  expect((await pending).ok).toBe(false);
  expect(useItems.getState().currency.乐园币).toBe(800);
  expect((await eavesdropNpcs(ids[0], ids[1])).ok).toBe(true);
  expect(chat).toHaveBeenCalledTimes(2);
  expect(useItems.getState().currency.乐园币).toBe(800 - EAVESDROP_COST);
});
