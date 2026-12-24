import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useChannel, channelRules, DEFAULT_CHANNEL_ENTRIES, migrateChannelPreset, type ChannelMessage } from '../store/channelStore';
import * as api from './apiChat';
import { channelContext, quoteContext } from './channelDialogue';
import { refreshChannel, replyToChannelPost } from './socialChannel';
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
  cancelBackground(); vi.restoreAllMocks(); vi.useRealTimers();
  useChannel.setState(original, true);
  generationLog.clear();
});
function answer(data: object | string) {
  return vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: typeof data === 'string' ? data : JSON.stringify(data), api: config });
}
it('旧版导入的预设不因版本号小被覆盖，报价不混入公共频道 messages 指令', () => {
  const preset = { presetName: '内置·公共频道', presetVersion: 5, entries: [{ ...DEFAULT_CHANNEL_ENTRIES[0], content: '我自己调整过' }] };
  expect(migrateChannelPreset(preset)).toEqual(preset);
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
