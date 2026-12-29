import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useChannel, channelRules, DEFAULT_CHANNEL_ENTRIES, migrateChannelPreset, type ChannelMessage } from '../store/channelStore';
import * as api from './apiChat';
import { channelContext, quoteContext } from './channelDialogue';
import { CHANNEL_JOB_RULE } from './channelFlavor';
import { moreChannelReplies, postBattleReportToChannel, refreshChannel, replyToChannelPost } from './socialChannel';
import { socialPrompts } from './modelPrompts/social';
import * as socialRequest from './socialRequest';
import { solicitQuotes } from './marketActions';
import { generationLog } from './generationDiagnostics';
import { cancelBackground } from './backgroundTasks';

vi.mock('./facilityBridge', () => ({ reportFacilityOutcome: vi.fn() }));
vi.mock('./npcEvolution', () => ({ refreshNpcPreferredOwners: vi.fn() }));

const original = useChannel.getState();
const config = { ...original.channelApi, baseUrl: 'https://example.invalid', apiKey: 'test', model: 'test' };
const sale: ChannelMessage = {
  id: 'M_1', postedAt: 2, authorName: '摆摊的', authorJob: '匠人', authorPersona: '精于计较', channel: 'trade', kind: 'sell', content: '雨里也能点火',
  offer: { itemName: '火镰', gradeDesc: '蓝色', price: '320', currency: '乐园币', durability: '45/50', effect: '雨天打火' },
};
beforeEach(() => {
  generationLog.clear();
  useChannel.setState({ messages: [], channelUseSharedApi: false, channelApi: config, settings: { ...original.settings, enabled: true } });
});
afterEach(() => {
  cancelBackground(); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals();
  useChannel.setState(original, true);
  generationLog.clear();
});
function answer(data: object | string) {
  return vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: typeof data === 'string' ? data : JSON.stringify(data), api: config });
}
it.each([5, 6])('v%i 同名预设只有一条自定义时也保留整份预设和开关', presetVersion => {
  const entries = DEFAULT_CHANNEL_ENTRIES.map((e, i) => i === 1 ? { ...e, content: '我自己调整过', enabled: false } : e);
  const preset = { presetName: '内置·公共频道', presetVersion, entries };
  expect(migrateChannelPreset(preset)).toEqual(preset);
});
it('报价不混入公共频道 messages 指令', () => {
  const trade = channelRules(DEFAULT_CHANNEL_ENTRIES, ['trade']);
  expect(trade).toContain('压价');
  expect(trade).not.toMatch(/messages|组队频道/);
  expect(channelRules(DEFAULT_CHANNEL_ENTRIES,['general'],true)).not.toContain('物价核心机制');
});
it('公开记录按频道抽样，出价留言只在报价时读取', () => {
  const mine = { ...sale, byPlayer: true, quotes: [{ id:'q', fromName:'司南', price:297, currency:'乐园币', note:'看在老客户的份上' }] };
  const publicText = channelContext([mine,{...sale,channel:'team',content:'缺奶'}, {...sale,content:'旧交易'}],['trade'],1);
  expect(publicText).toContain('45/50');
  expect(publicText).not.toMatch(/老客户|缺奶|旧交易/);
  expect(quoteContext(mine)).toContain('看在老客户的份上');
});
it('综合频道按时间保留近六条原话和称呼，每个昵称只附一次身份', () => {
  const messages: ChannelMessage[] = ['行了', '还差个手套啊', '我说你那件', '有没', '等下', '老齐 在吗', '更早'].map((content, i) => ({
    id: String(i), postedAt: 7 - i, channel: 'general', kind: 'chat', authorName: '老洪',
    authorJob: '剔骨刀客', authorPersona: '没耐心', content, replyToName: i === 2 ? '老齐' : undefined,
  }));
  const visible = channelContext(messages, ['general']);
  expect(visible.match(/剔骨刀客/g)).toHaveLength(1);
  expect(visible).toContain('老洪→老齐「我说你那件」');
  expect(visible).toContain('老齐 在吗');
  expect(visible.indexOf('老齐 在吗')).toBeLessThan(visible.indexOf('行了'));
  expect(visible).not.toContain('更早');
});
it('只刷新一次，前后接话沿用卖家身份，跟帖不复制挂单，拒绝冒充玩家',async()=>{
  useChannel.setState({messages:[sale]});
  const call=answer({messages:[
    {author:'斜阳',channel:'trade',content:'耐久缺五点呢',kind:'chat',replyToName:'摆摊的'},
    {author:'摆摊的',channel:'trade',content:'我包修一次',replyToName:'斜阳',job:'陌生职业',kind:'sell',offer:{itemName:'另一个'}},
    {author:'玩家',channel:'trade',content:'我要了'},
  ]});
  await refreshChannel({current:2},async()=>{},true);
  expect(call).toHaveBeenCalledTimes(1);
  expect(useChannel.getState().messages).toHaveLength(3);
  expect(useChannel.getState().messages[0]).toMatchObject({authorJob:'匠人',kind:'chat',replyToName:'斜阳',offer:undefined});
  expect(useChannel.getState().messages[2].traded).toBeUndefined();
});
it('被点名者没有回话时保留实际回复人，拒绝冒名，带上商品细节',async()=>{
  vi.useFakeTimers();
  useChannel.setState({messages:[sale]});
  const call=answer({replies:[{author:'路过',content:'他出门了'}]});
  const pending=replyToChannelPost('trade','能再便宜点吗',sale);
  await vi.runAllTimersAsync();
  await pending;
  expect(useChannel.getState().messages[0].authorName).toBe('路过');
  expect(call.mock.calls[0][1][0].content).toContain('45/50');
});
it('DeepSeek 四类频道请求都带职业命名与说话规则，回帖与追评延续同一人的口吻和职业', async () => {
  useChannel.setState({ channelApi: { ...config, modelId: 'deepseek-chat', protocol: 'openai' } });
  vi.spyOn(socialRequest, 'waitForReply').mockResolvedValue();
  const author = '半袋米';
  const job = '回声猎手';
  const persona = '惜字，爱较真';
  const responses = [
    { messages: [{ channel: 'general', author, job, persona, content: '东门谁丢的铃铛' }] },
    { replies: [{ author, content: '几颗？' }] },
    { replies: [{ author, job: '斥候', content: '等会 又响了一声' }] },
    { posts: [{ author: '小满', job: '折光剑客', content: '一回合？' },
      { author: '小满', job: '剑士', content: '哦 看串行了' }] },
  ];
  const prompts: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    prompts.push(body.messages[0].content);
    return Response.json({ choices: [{ message: { content: JSON.stringify(responses.shift()) } }] });
  });
  const messages = () => useChannel.getState().messages;
  await refreshChannel({ current: 1 }, async () => {}, true);
  expect(messages()[0]).toMatchObject({ authorName: author, authorJob: job, authorPersona: persona });
  await replyToChannelPost('general', '好像是我的', messages()[0]);
  const post = messages().find(m => m.byPlayer)!;
  expect(messages()[0]).toMatchObject({ replyTo: post.id, authorJob: job, content: '几颗？' });
  await moreChannelReplies(post);
  expect(messages()[0]).toMatchObject({ replyTo: post.id, authorJob: job, authorPersona: persona, content: '等会 又响了一声' });
  postBattleReportToChannel('arena', { arena: '竞技场', a: '小林', b: '老张', result: 'A胜', rounds: 11 });
  await vi.waitFor(() => expect(messages()[0].content).toBe('哦 看串行了'));
  expect(messages().slice(0, 2).map(m => m.authorJob)).toEqual(['折光剑客', '折光剑客']);
  expect(prompts).toHaveLength(4);
  const tasks = ['channelFeed', 'channelReply', 'channelFollowup', 'channelSpectators'] as const;
  tasks.forEach((task, i) => {
    expect(prompts[i]).toContain(socialPrompts[task].deepseek);
    expect(prompts[i]).toContain(CHANNEL_JOB_RULE);
    expect(prompts[i]).toContain('【频道里的人怎么说话】');
    expect(prompts[i].includes('【这一屏在聊什么】')).toBe(task === 'channelFeed');
  });
  expect(prompts[2]).toContain(job);
  expect(prompts[2]).toContain(persona);
  expect(prompts[2]).toContain('东门谁丢的铃铛');
  expect(prompts[2]).toContain('几颗？');
});
it('追评时原帖已移除，不拿同名发言人的其他内容冒充原话', async () => {
  const post: ChannelMessage = { ...sale, id: 'M_3', byPlayer: true, speak: true, replyTo: 'M_2',
    replyToName: sale.authorName, offer: undefined, kind: 'chat', content: '用过几次了' };
  useChannel.setState({ messages: [post, sale] });
  vi.spyOn(socialRequest, 'waitForReply').mockResolvedValue();
  const call = answer({ replies: [{ author: sale.authorName, content: '就一次' }] });
  await moreChannelReplies(post);
  const prompt = call.mock.calls[0][1][0].content;
  expect(prompt).toContain(sale.authorName);
  expect(prompt).not.toContain(sale.content);
  expect(useChannel.getState().messages[0]).toMatchObject({ authorJob: sale.authorJob, replyTo: post.id });
});
it('仅开系统公告时不向模型注入个人职业和闲聊规则', async () => {
  const channels = { general: false, battle: false, world: false, system: true, intel: false, trade: false, team: false };
  useChannel.setState({ settings: { ...original.settings, enabled: true, channels } });
  const call = answer({ messages: [{ channel: 'system', author: '系统', content: '竞技场已开放' }] });
  await refreshChannel({ current: 1 }, async () => {}, true);
  const prompt = call.mock.calls[0][1][0].content;
  expect(prompt).not.toContain('【新面孔的 job】');
  expect(prompt).not.toContain('【频道里的人怎么说话】');
  expect(useChannel.getState().messages[0]).toMatchObject({ kind: 'system', authorJob: undefined });
});
it('新报价会参考已出价格，不重复挂报价，不改变原价或代为成交',async()=>{
  const old = { id:'q', fromName:'司南', price:297, currency:'乐园币', note:'耐久不满' };
  useChannel.setState({ messages:[{ ...sale, byPlayer:true, quotes:[old] }] });
  const call=answer({quotes:[{ ...old,postId:sale.id },{ ...old,postId:sale.id,price:310,note:'补到三百一' }]});
  await solicitQuotes();
  expect(call).toHaveBeenCalledTimes(1);
  const request=call.mock.calls[0][1];
  expect(request[1].content).toContain('耐久不满');
  expect(request[1].content).toContain('45/50');
  expect(useChannel.getState().messages[0].quotes?.map(q=>q.price)).toEqual([297,310]);
  expect(useChannel.getState().messages[0].fulfilled).toBeFalsy();
});
it('空频道结果保留返回及原因，避免把失败记成刷新成功',async()=>{
  const before=useChannel.getState().lastRefreshTurn;
  answer('模型返回了散文');
  await refreshChannel({current:87},async()=>{},true);
  expect(generationLog.snapshot()[0]).toMatchObject({stage:'校验',reply:'模型返回了散文'});
  expect(generationLog.snapshot()[0].problem).toContain('JSON');
  expect(useChannel.getState().lastRefreshTurn).toBe(before);
});
it('报价全部无效时逐项说明拒绝原因，整段返回可在诊断面板复核', async () => {
  useChannel.setState({messages: [{ ...sale, byPlayer:true, quotes:[] }]});
  const result = { quotes: [
    { postId:'M_1', fromName:'司南', price:'面议' },
    { postId:'M_1', fromName:'甲', price:0 },
    { postId:'M_1', fromName:'玩家', price:310 },
    { postId:'M_999', fromName:'乙', price:300 },
  ] };
  answer(result);
  await solicitQuotes();
  expect(useChannel.getState().messages[0].quotes).toHaveLength(0);
  const event = generationLog.snapshot()[0];
  expect(event.problem).toMatch(/price.*非换物.*冒用玩家.*postId/);
  expect(event.reply).toContain('面议');
});
