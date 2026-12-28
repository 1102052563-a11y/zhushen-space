import { afterEach, beforeEach, expect, it } from 'vitest';
import { useChannel, type ChannelMessage } from '../store/channelStore';
import { useDm } from '../store/dmStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { incomingStillCurrent, planIncoming } from './dmIncoming';
import { noteInlineCommFired, type CommIntent } from './inlineComm';

const dm = useDm.getState();
const channel = useChannel.getState();
const { profile } = usePlayer.getState();
const { npcs } = useNpc.getState();
const person = { targetName: '黎舟', targetId: 'C1', targetTag: '契约者' };
const plot: CommIntent = { kind: '私信', sender: '黎舟', reason: '寻找搭档', gist: '明天缺一个斥候' };
const sale: ChannelMessage = {
  id: 'M_1', postedAt: 1, kind: 'sell', channel: 'trade', content: '还有三副护目镜。',
  authorName: '黎舟', authorJob: '修械师', authorTag: '契约者', authorTier: '二阶',
  offer: { itemName: '护目镜', qty: 3, price: '120', currency: '乐园币' },
};

// 固定随机输入，不依赖本机时间、真实生成接口或全局随机种子。
const draw = (value = 0, turn = 5) => planIncoming(turn, 3, undefined, () => value);
function setContact(patch: Partial<NpcRecord> = {}) {
  useNpc.setState({ npcs: { C1: {
    id: person.targetId, name: person.targetName, npcTag: person.targetTag, onScene: false, favor: 0, ...patch,
  } as NpcRecord } });
}
function chat(id: string) {
  const replyTo = dm.addMsg(id, { from: 'player', text: '明天走吗？', turn: 1 });
  dm.addMsg(id, { from: 'npc', text: '等风小一点。', replyTo });
}
beforeEach(() => {
  dm.clearAll();
  usePlayer.setState({ profile: { ...profile, name: '林远' } });
  useNpc.setState({ npcs: {} });
  useChannel.setState({ messages: [], settings: { ...channel.settings, enabled: true,
    channels: { ...channel.settings.channels, trade: true, team: true } } });
});
afterEach(() => {
  useChannel.setState(channel);
  usePlayer.setState({ profile });
  useNpc.setState({ npcs });
  useDm.setState(dm);
});

it('新档无频道和 NPC 时，陌生契约者能询价或约队，挑选本身不写入会话及人物档案', () => {
  expect(draw()).toMatchObject({ topic: '交易', relation: '初次联系', info: {
    id: expect.stringMatching(/^n:/), targetTag: '契约者', targetJob: expect.any(String),
  } });
  expect(draw(0.99)).toMatchObject({ topic: '组队', relation: '初次联系' });
  expect(useDm.getState().threads).toEqual({});
  expect(useNpc.getState().npcs).toEqual({});
});

it('随机来讯先等间隔，再随机延迟，和剧情来讯共用存档内冷却', () => {
  setContact();
  expect(draw(0, 2)).toBeUndefined();
  expect(draw(0, 3)?.topic).toBe('交易');
  expect(draw(0.99, 3)).toBeUndefined();
  expect(draw(0.99, 4)).toBeUndefined();
  expect(draw(0.99, 5)?.topic).toBe('组队');
  noteInlineCommFired(5);
  expect(planIncoming(5, 3, plot)).toBeUndefined();
  expect(planIncoming(7, 3, plot)).toBeUndefined();
  expect(draw(0, 7)).toBeUndefined();
  expect(planIncoming(8, 3, plot, () => 0.99)).toMatchObject({ topic: '剧情来讯', reason: expect.stringContaining(plot.gist) });
  dm.clearAll();
  expect(planIncoming(1, 3, plot)?.topic).toBe('剧情来讯');
});

it('好友能吐槽，关系恶化后连剧情意图也不能越过熟人限制', () => {
  const gossip = { ...plot, reason: '吐槽', gist: '临时队友又忘带绳索' };
  setContact({ isFriend: true });
  const chatPlan = draw()!;
  expect(chatPlan).toMatchObject({ relation: '熟人', topic: '熟人闲聊' });
  expect(planIncoming(4, 3, gossip)?.reason).toContain(gossip.gist);
  setContact({ isFriend: true, favor: -20 });
  expect(incomingStillCurrent(chatPlan)).toBe(false);
  expect(draw()).toMatchObject({ relation: '普通联系人', topic: '交易' });
  expect(planIncoming(4, 3, gossip)).toBeUndefined();
});

it('频道联系人需要两次真正的对答才算熟悉，保留原线程，避免连续两次吐槽', () => {
  const id = dm.openThread({ targetName: person.targetName, targetTag: person.targetTag });
  chat(id);
  expect(draw()?.relation).toBe('普通联系人');
  chat(id);
  expect(draw()).toMatchObject({ relation: '熟人', topic: '熟人闲聊', info: { id } });
  dm.addMsg(id, { from: 'npc', text: '我又遇到他了。', incoming: '熟人闲聊', replyTo: null });
  chat(id);
  dm.patchThread(id, { targetId: 'C1', archived: true });
  setContact();
  expect(draw()).toMatchObject({ relation: '熟人', topic: '交易', info: { id, targetId: 'C1' } });
});

it.each([{ onScene: true }, { isDead: true }, { archived: true }, { frozenAt: 3 },
  { assistOwnerId: 'chat:1' }, { npcTag: '土著' }, { npcTag: '召唤物' }])(
  '同名频道帖子不能绕过联系人限制 %o', patch => {
    setContact(patch);
    useChannel.setState({ messages: [sale] });
    expect(draw()?.info.targetName).not.toBe(person.targetName);
    expect(planIncoming(5, 3, plot)).toBeUndefined();
  });

it('未读私信过多时暂停随机来讯，群聊不计数，已读但尚未回复的人不反复追问', () => {
  const group = dm.createGroupThread('队伍', [{ name: '甲' }, { name: '乙' }]);
  dm.bumpUnread(group, 20);
  const ids = ['甲', '乙', '丙'].map(targetName => dm.openThread({ targetName }));
  ids.forEach(id => dm.bumpUnread(id));
  expect(draw()).toBeUndefined();
  dm.clearUnread(ids[0]);
  setContact();
  expect(draw()?.info.targetName).toBe('黎舟');
  const id = dm.openThread(person);
  dm.addMsg(id, { from: 'npc', text: '缺个人，来吗？', incoming: '组队', turn: 1, replyTo: null });
  expect(draw()?.info.targetName).not.toBe('黎舟');
});

it('玩家正在等回复、正在议价或有未读消息时，剧情来讯也不插队', () => {
  setContact();
  const id = dm.openThread(person);
  dm.bumpUnread(id);
  expect(planIncoming(5, 3, plot)).toBeUndefined();
  dm.clearUnread(id);
  dm.addMsg(id, { from: 'player', text: '几枚钱币？' });
  expect(planIncoming(5, 3, plot)).toBeUndefined();
  dm.addMsg(id, { from: 'npc', text: '这是报价。', deal: { kind: 'buy', status: 'pending', id: 'D1', ts: 1 } });
  expect(planIncoming(5, 3, plot)).toBeUndefined();
});

it('频道交易沿用原帖职业、货物和价格，成交或关闭频道后旧请求失效', () => {
  useChannel.setState({ messages: [sale] });
  const plan = draw()!;
  expect(plan).toMatchObject({ topic: '交易', info: { targetName: '黎舟', targetJob: '修械师', sourceContent: sale.content } });
  expect(plan.reason).toMatch(/护目镜.*3.*120乐园币/);
  expect(incomingStillCurrent(plan)).toBe(true);
  channel.toggleChannel('trade');
  expect(incomingStillCurrent(plan)).toBe(false);
  channel.toggleChannel('trade');
  channel.markTraded(sale.id);
  expect(incomingStillCurrent(plan)).toBe(false);
  expect(draw()?.post).toBeUndefined();
});

it('刚聊完不马上追问，过几回合也不会重复催促同一张挂单', () => {
  useChannel.setState({ messages: [sale] });
  const plan = draw()!;
  const id = dm.openThread(plan.info);
  dm.addMsg(id, { from: 'npc', incoming: plan.topic, turn: 5, replyTo: null, text: '三副护目镜还要吗？' });
  const replyTo = dm.addMsg(id, { from: 'player', text: '不用了。', turn: 7 });
  dm.addMsg(id, { from: 'npc', text: '行。', replyTo });
  expect(draw(0, 8)?.info.targetName).not.toBe('黎舟');
  expect(draw(0, 11)?.post).toBeUndefined();
  expect(draw(0, 11)?.info.targetName).toBe('黎舟');
});

it('招募跟进带分工和目标世界，跳过玩家、冒名者及失效挂单', () => {
  const recruit: ChannelMessage = { ...sale, id: 'M_2', channel: 'team', kind: 'recruit',
    offer: undefined, content: '还差一人。', recruit: { role: '斥候', targetWorld: '白雾峡湾' } };
  useChannel.setState({ messages: [
    { ...sale, authorName: '林远' }, { ...sale, authorName: '玩家' }, { ...sale, authorName: '张三', byPlayer: true },
    { ...sale, authorName: '李四', fulfilled: true }, recruit,
  ] });
  const plan = draw()!;
  expect(plan.topic).toBe('组队');
  expect(plan.reason).toMatch(/斥候.*白雾峡湾/);
  channel.removeMessage(recruit.id);
  expect(incomingStillCurrent(plan)).toBe(false);
  expect(draw()?.post).toBeUndefined();
});

it('开关变动不打断来讯，玩家发言、删除重开和联系人进场会使旧回包失效', () => {
  setContact();
  const id = dm.openThread(person);
  const first = draw()!;
  dm.patchThread(id, { storyLinked: true });
  expect(incomingStillCurrent(first)).toBe(true);
  chat(id);
  expect(incomingStillCurrent(first)).toBe(false);
  const second = draw()!;
  dm.removeThread(id);
  dm.openThread(person);
  expect(incomingStillCurrent(second)).toBe(false);
  const third = draw()!;
  setContact({ onScene: true });
  expect(incomingStillCurrent(third)).toBe(false);
});

it('初次来讯在生成中遇到同名角色建档时，不另开第二个会话', () => {
  useChannel.setState({ messages: [sale] });
  const plan = draw()!;
  expect(incomingStillCurrent(plan)).toBe(true);
  setContact();
  expect(incomingStillCurrent(plan)).toBe(false);
});
