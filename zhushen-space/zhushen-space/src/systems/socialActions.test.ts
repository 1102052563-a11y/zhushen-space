import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChannel } from '../store/channelStore';
import { useDm, type DmDeal } from '../store/dmStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { usePromptOverride } from '../store/promptOverrideStore';
import * as api from './apiChat';
import * as npcApi from './npcEvolutionHelpers';
import { cancelBackground } from './backgroundTasks';
import { dmAccept, dmHaggle, dmPropose } from './socialDeals';
import { dmReply, groupChatReply, eavesdropNpcs, runInlineCommPhase } from './socialMessages';
import { generateNpcDiary } from './npcDiary';
import { dmGenArchive, joinPartyFromPost, inviteToParty } from './socialContacts';
import { refreshChannel } from './socialChannel';
import { EAVESDROP_COST } from './eavesdrop';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));
vi.mock('./npcEvolution', () => ({ refreshNpcPreferredOwners: vi.fn() }));

const restore = [useDm, useItems, useNpc, useMisc, useChannel, useSettings, usePromptOverride].map(store => {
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

function incoming() {
  useMisc.setState({ turnCount: 5 });
  useSettings.getState().setInlineComm({ on: true, everyN: 3 });
  return runInlineCommPhase({ current: '天色晚了。' });
}
it('随机来讯在接口成功前不建会话，沿用自定义预设和私信回复格式，同轮不重复生成', async () => {
  usePromptOverride.getState().setOverride('DM_INITIATE_RULE', '开口直说来意');
  const pending = incoming();
  await runInlineCommPhase({ current: '第二次结算' });
  expect(api.apiChatFallback).toHaveBeenCalledOnce();
  expect(useDm.getState().order).toEqual([tid]);
  const [, prompt, opts] = vi.mocked(api.apiChatFallback).mock.calls[0];
  expect(opts?.promptTask).toBe('dmInitiate');
  expect(prompt[0].content).toContain('开口直说来意');
  expect(prompt[0].content).not.toContain('财富 乐园币1000');
  expect(prompt.at(-1)?.content).toMatch(/关系：初次联系\n话题：(交易|组队)/);
  reply('状态：缺钱｜码头｜等船\n心声：急着周转\n说：有个旧护腕，你要么？\n贴：不存在的表情包\n说：有个旧护腕，你要么？');
  await pending;
  const state = useDm.getState();
  expect(state.order).toHaveLength(2);
  const created = state.threads[state.order[0]];
  expect(created.unread).toBe(1);
  expect(created.messages).toMatchObject([{ from: 'npc', replyTo: null, incoming: expect.stringMatching(/交易|组队/),
    turn: 5, text: '有个旧护腕，你要么？', meta: { thought: '急着周转' } }]);
  expect(created.messages[0].deal).toBeUndefined();
  expect(useItems.getState().currency.乐园币).toBe(1000);
  expect(useNpc.getState().npcs).toEqual({});
});

it.each(['关闭', '切换存档', '心声', '错误格式', '空回复'])('来讯期间%s时不留下空会话或未读', async mode => {
  const pending = incoming();
  if (mode === '关闭') useSettings.getState().setInlineComm({ on: false });
  if (mode === '切换存档') cancelBackground();
  reply(mode === '心声' ? '状态：担忧\n心声：不该发这条消息' : mode === '错误格式' ? '[]' : mode === '空回复' ? '' : '说：晚点再说。');
  await pending;
  expect(useDm.getState().order).toEqual([tid]);
  expect(messages()).toEqual([]);
});

it('剧情指定人选优先，读取本人档案与私信历史，生成期间被玩家插话则丢弃', async () => {
  const id = useNpc.getState().createArchivedContractor({ name: '阿星', tag: '契约者' });
  const rec = useNpc.getState().npcs[id];
  useNpc.setState({ npcs: { [id]: { ...rec, isFriend: true, sampleLines: '急什么，船又没开。', shortGoal: '赶上早班船' } } });
  const dm = useDm.getState();
  dm.patchThread(tid, { targetId: id });
  const replyTo = dm.addMsg(tid, { from: 'player', text: '下次别坐慢船了。', turn: 2 });
  dm.addMsg(tid, { from: 'npc', text: '我试试。', replyTo });
  useMisc.setState({ turnCount: 5 });
  useSettings.getState().setInlineComm({ on: true });
  const pending = runInlineCommPhase({ current: '<通讯>私信|阿星|吐槽|又误了船</通讯>' });
  expect(api.apiChatFallback).toHaveBeenCalledOnce();
  const prompt = vi.mocked(api.apiChatFallback).mock.calls[0][1];
  expect(prompt[0].content).toContain('急什么，船又没开。');
  expect(prompt[0].content).toContain('赶上早班船');
  expect(prompt[1].content).toContain('别坐慢船');
  expect(prompt.at(-1)?.content).toMatch(/关系：熟人\n话题：剧情来讯\n缘由：吐槽 又误了船/);
  dm.addMsg(tid, { from: 'player', text: '我来接你了。', turn: 5 });
  reply('说：又要在码头吹风了。');
  await pending;
  expect(messages()).toHaveLength(3);
  expect(useDm.getState().order).toEqual([tid]);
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

it('日记、群聊发言、表情包和潜水各自读取本功能的独立接口或路由', async () => {
  const endpoint = (id: string, temperature = 0.5) => ({
    ...config, id, name: id, modelId: id, enabled: true, temperature, topP: 0.8,
  });
  useSettings.setState({
    apiLibrary: [endpoint('other'), endpoint('diary', 0), endpoint('chat', 0.3), endpoint('backup')],
    apiRoutes: { npcObserve: ['other'], channel: ['other'], mvu: ['other'], text: ['other'] },
    npcDiaryApi: endpoint('manual-diary'), groupChatApi: endpoint('manual-chat'),
  });
  const id = useNpc.getState().createArchivedContractor({ name: '黎舟' });
  tid = useDm.getState().createGroupThread('小队', [{ id, name: '黎舟' }, { name: '白芷' }]);
  const send = vi.mocked(api.apiChatFallback);
  expect(send).not.toHaveBeenCalled();
  send.mockImplementation(async (chain, _, options) => ({
    api: chain[0], content: options?.promptTask === 'npcDiary' ? '码头的雾终于散了。我把那张船票放进贴身的口袋，等天亮就去找掌舵的人。' : '',
  }));
  for (const routed of [false, true]) {
    if (routed) {
      useSettings.getState().setApiRoute('npcDiary', ['diary', 'backup']);
      useSettings.getState().setApiRoute('groupChat', ['chat']);
    }
    expect((await generateNpcDiary(id)).ok).toBe(true);
    await groupChatReply(tid, '到哪了？');
    await groupChatReply(tid, '招手', { kind: 'sticker' });
    await groupChatReply(tid);
    expect(send.mock.calls.map(([, , opts]) => opts?.promptTask)).toEqual(['npcDiary', 'groupChat', 'groupChat', 'groupChat']);
    for (const [chain, , opts] of send.mock.calls) {
      const diary = opts?.promptTask === 'npcDiary';
      expect(chain.map(a => a.modelId)).toEqual(routed ? (diary ? ['diary', 'backup'] : ['chat'])
        : [diary ? 'manual-diary' : 'manual-chat']);
      expect(opts?.extra).toBeUndefined();
      expect(chain.map(a => opts?.extraForApi?.(a))).toEqual(!routed ? [{ temperature: 0.5, top_p: 0.8 }]
        : diary ? [{ temperature: 0, top_p: 0.8 }, { temperature: 0.5, top_p: 0.8 }] : [{ temperature: 0.3, top_p: 0.8 }]);
    }
    send.mockClear();
  }
});

it('未配日记或群聊时不使用 MVU、正文、频道或观测接口，失效路由不回退旧地址', async () => {
  const legacy = { ...config, id: 'old', name: 'old', modelId: 'old', enabled: true };
  useSettings.setState({
    mvuUseSharedApi: false, mvuApi: legacy, groupChatApi: legacy, npcDiaryApi: { ...config, modelId: ' ' },
    apiLibrary: [legacy], apiRoutes: { groupChat: ['missing'], npcObserve: ['old'], channel: ['old'], text: ['old'] },
  });
  const id = useNpc.getState().createArchivedContractor({ name: '黎舟' });
  tid = useDm.getState().createGroupThread('小队', [{ id, name: '黎舟' }, { name: '白芷' }]);
  const result = await generateNpcDiary(id);
  expect(result.ok).toBe(false);
  expect(result.msg).toContain('NPC 日记的「API 设置」');
  await groupChatReply(tid, '出发');
  expect(messages()).toEqual([expect.objectContaining({ from: 'system', text: expect.stringContaining('群聊的「API 设置」') })]);
  expect(api.apiChatFallback).not.toHaveBeenCalled();
});

it('群聊保留真实发言人，换档时中断剩余逐条显示', async () => {
  vi.useFakeTimers();
  useSettings.setState({ groupChatApi: { ...config, modelId: 'group' } });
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
