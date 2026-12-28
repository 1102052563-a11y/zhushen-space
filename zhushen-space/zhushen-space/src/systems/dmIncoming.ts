import { useChannel, type ChannelMessage } from '../store/channelStore';
import { isDmableTag, useDm, type DmOpenInfo, type DmThread, type IncomingTopic } from '../store/dmStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { isPlayerAuthor } from './channelDialogue';
import { canInitiateDm, eligibleCommNpcs, inlineCommCooldownOk, type CommIntent } from './inlineComm';

type Roll = () => number;
type Contact = { info: DmOpenInfo; npc?: NpcRecord; thread?: DmThread; post?: ChannelMessage };
export interface IncomingPlan extends Contact {
  topic: IncomingTopic;
  relation: '初次联系' | '普通联系人' | '熟人';
  reason: string;
}

// 新档也可以收到陌生人的询问。沿用未建档联系人的路径，回信前后都不会自动加好友或创建 NPC。
const visitors = [
  ['铜扣', '修械师', '说话带行话，习惯先挑毛病，给熟客才肯抹零'],
  ['雁迟', '斥候', '没耐心寒暄，路上发讯经常漏半句，再补一条纠正'],
  ['白瓷罐', '药剂师', '很在意保存条件，嘴上嫌麻烦，交代细节却很仔细'],
  ['关渡', '盾卫', '爽快，愿意替人扛事，出发前一定要弄清谁指挥'],
  ['回形针', '陷阱师', '抠细节，爱拿上一次踩的坑开自己玩笑'],
  ['林檎汽水', '后勤商人', '算盘打得响，急着周转时会自己松口，讨厌绕弯子'],
  ['夜班车', '阵地医师', '累的时候惜字如金，谈到救人会反复确认条件'],
  ['乌篷', '潜行者', '半信半疑，习惯先试探，轻易不交底'],
  ['七弦', '弓手', '散漫爱调侃，但对箭矢损耗和分账很认真'],
  ['冬青', '采集师', '慢热，手上有活时顾不上客套，爱说亲眼见过的小细节'],
  ['断线', '侦察机操控员', '习惯报准数，紧张时会把刚说的话改得更保守'],
  ['老邵', '近战突击手', '实在，话直，担心拖累别人又不愿露怯'],
];

const hooks = {
  交易: [
    '手头正缺一种职业常用的补给，问对方有没有余量，说明要多少、何时用。',
    '找人凑单分摊一批耗材，讲清自己只用得掉多少，先探探对方要不要。',
    '有件东西修起来太贵，想打听二手替代品。说清能接受什么瑕疵。',
    '想拿手头用不上的物件换急需品。只用确实持有的东西，否则直接询价。',
  ],
  组队: [
    '想约一次短程试队，说明你自己能干什么，还缺谁兜底，问对方哪段时间有空。',
    '正筹备下一趟行动，你有个自己解决不了的麻烦，先问对方能否补这个位置。',
    '想找临时搭档，提出一个具体分工，把一条你在意的分配条件先说在前头。',
  ],
  熟人闲聊: [
    '从自己刚忙的事里挑一件令人哭笑不得的小插曲，跟熟人吐槽两句。可以说完就停。',
    '翻到前面聊过的事，忍不住补一句后续。没合适的旧话就讲自己今天闹的小笑话。',
    '手上的事卡在一个很小却烦人的细节上，找对方诉苦或自嘲，别顺势派任务。',
  ],
};
const pick = <T>(list: readonly T[], roll: Roll) => list[Math.floor(roll() * list.length)];
const clean = (s: string) => (s || '').replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, 130);
const key = (name: string) => (name || '').replace(/\s+/g, '');

function relationship({ npc, thread }: Contact): IncomingPlan['relation'] {
  if (npc && (npc.favor ?? 0) < 0) return '普通联系人';
  if (npc && (npc.isFriend || npc.isBond || npc.partyMember || (npc.favor ?? 0) >= 30 ||
      (/随从|宠物/.test(npc.npcTag ?? '') && (!npc.ownerId || npc.ownerId === 'B1')))) return '熟人';
  const recent = thread?.messages.slice(-32) ?? [];
  const replies = new Set(recent.filter(m => m.from === 'npc' && m.replyTo).map(m => m.replyTo));
  if (recent.filter(m => m.from === 'player' && replies.has(m.id)).length >= 2) return '熟人';
  return npc || recent.length ? '普通联系人' : '初次联系';
}

function openPost(p: ChannelMessage) {
  const { settings } = useChannel.getState();
  return settings.enabled && settings.channels[p.channel] && !p.byPlayer && !p.traded && !p.fulfilled &&
    (p.channel === 'trade' || p.channel === 'team') && isDmableTag(p.authorTag) &&
    ['sell', 'buy', 'recruit', 'seek'].includes(p.kind);
}

function chooseTopic(c: Contact, familiar: boolean, roll: Roll): Exclude<IncomingTopic, '剧情来讯'> {
  if (c.post) return c.post.channel === 'team' ? '组队' : '交易';
  if (c.npc?.npcTag === '宠物') return '熟人闲聊';
  const last = c.thread?.messages.slice(-24).reverse().find(m => m.incoming)?.incoming;
  if (familiar && last !== '熟人闲聊' && roll() < 0.35) return '熟人闲聊';
  if (c.npc?.partyMember) return '交易';
  return roll() < (last === '交易' ? 0.25 : last === '组队' ? 0.8 : 0.55) ? '交易' : '组队';
}

function postReason(p: ChannelMessage) {
  const offer = p.offer;
  const details = p.channel === 'trade'
    ? [p.kind === 'buy' ? '求购' : '出售', offer?.itemName, offer?.qty && '数量' + offer.qty,
      offer?.price && offer.price + (offer.currency || '乐园币')]
    : [p.kind === 'seek' ? '找队' : '招募', p.recruit?.role, p.recruit?.targetWorld, p.recruit?.reqTier, p.recruit?.slots];
  return '跟进你自己还有效的公开帖子。' + clean(details.filter(Boolean).join(' · ')) +
    '。原帖仅供参考，保留原条件，别假设对方看过或已经答应。';
}

/** 正文来讯优先。默认间隔 3 回合，再随机等 0～2 回合，避免长时间收不到消息。 */
export function planIncoming(turn: number, everyN: number, intent?: CommIntent, roll: Roll = Math.random): IncomingPlan | undefined {
  const { lastIncomingTurn, threads } = useDm.getState();
  const gap = Math.max(1, Math.floor(everyN || 1));
  if (turn < 1 || !inlineCommCooldownOk(turn, gap)) return;
  const inbox = Object.values(threads).filter(t => t.kind !== 'group');
  if (!intent) {
    const elapsed = turn - (lastIncomingTurn || 0);
    if (elapsed < gap || (elapsed < gap + 2 && roll() >= 0.45)) return;
    if (inbox.filter(t => t.unread).length >= 3) return;
  }
  const player = usePlayer.getState().profile;
  const npcs = useNpc.getState().npcs;
  const byName = new Map(Object.values(npcs).map(n => [key(n.name || ''), n]));
  const blocked = new Set<string>();
  const contacts: Contact[] = [];
  function add(info: DmOpenInfo, npc?: NpcRecord, post?: ChannelMessage) {
    const name = key(info.targetName);
    if (!name || blocked.has(name) || isPlayerAuthor(name, key(player.name || '')) || name === '某契约者') return;
    blocked.add(name);
    if (npc && !canInitiateDm(npc)) return;
    const thread = (npc && inbox.find(t => t.targetId === npc.id)) ||
      inbox.find(t => !t.targetId && key(t.targetName) === name);
    if (thread && (thread.unread || key(thread.targetName) !== name)) return;
    const recent = thread?.messages.slice(-12).reverse() ?? [];
    const last = recent.find(m => m.from !== 'system');
    if (last?.from === 'player' || last?.deal?.status === 'pending') return;
    const lastTurn = recent.find(m => m.turn != null)?.turn;
    if (!intent && (last?.incoming || (lastTurn != null && lastTurn >= turn - 1))) return;
    // 已经私下跟进过的挂单不再催。还留在公共频道的旧帖不能每隔几轮就挤掉别的话题。
    if (post && thread?.messages.some(m => m.incoming && m.ts >= post.postedAt)) {
      blocked.delete(name);
      return;
    }
    const id = thread?.id ?? (npc ? 'c:' + npc.id : 'n:' + info.targetName);
    if (threads[id] && threads[id] !== thread) return;
    const contact = { info: { ...info, id, targetId: npc?.id }, thread, npc, post };
    if (npc?.npcTag === '宠物' && relationship(contact) !== '熟人') return;
    contacts.push(contact);
  }

  if (intent) {
    const npc = eligibleCommNpcs(npcs).find(n => key(n.name) === key(intent.sender));
    if (!npc) return;
    add({ targetName: npc.name, targetTag: npc.npcTag }, npc);
    const contact = contacts[0];
    if (!contact) return;
    const relation = relationship(contact);
    const reason = clean(intent.reason + ' ' + intent.gist);
    if (relation !== '熟人' && /吐槽|闲聊|唠嗑|叙旧/.test(reason)) return;
    return { ...contact, relation, topic: '剧情来讯', reason };
  }

  // 同名联系人先核对档案里的离场状态。相同联系人只取最新有效的帖子。
  for (const p of useChannel.getState().messages) {
    if (!openPost(p)) continue;
    add({ targetName: p.authorName, targetTier: p.authorTier, targetTag: p.authorTag, targetJob: p.authorJob,
      targetPersona: p.authorPersona, targetStrength: p.authorStrength, sourceContent: clean(p.content) },
      byName.get(key(p.authorName)), p);
  }
  for (const npc of Object.values(npcs)) {
    add({ targetName: npc.name, targetTag: npc.npcTag, targetTier: npc.realm, targetJob: npc.profession }, npc);
  }
  for (const t of inbox) {
    if (!t.targetId && isDmableTag(t.targetTag) && t.messages.some(m => m.from === 'player')) {
      add({ targetName: t.targetName, targetTag: t.targetTag, targetTier: t.targetTier, targetJob: t.targetJob,
        targetPersona: t.targetPersona, targetStrength: t.targetStrength }, byName.get(key(t.targetName)));
    }
  }
  // 一直和同一个人回信的存档也有机会遇到新面孔。优先保留有具体挂单的联系人。
  const known = contacts.length;
  if (!known || (!contacts.some(c => c.post) && roll() >= 0.8)) {
    for (const [targetName, targetJob, targetPersona] of visitors) {
      if (inbox.some(t => t.targetName === targetName) || byName.has(key(targetName))) continue;
      add({ targetName, targetJob, targetPersona, targetTag: '契约者', targetTier: player.tier || '一阶' });
    }
    if (contacts.length > known) contacts.splice(0, known);
  }
  if (!contacts.length) return;
  const posted = contacts.filter(c => c.post);
  const c = pick(posted.length && roll() < 0.5 ? posted : contacts, roll);
  const relation = relationship(c);
  const topic = chooseTopic(c, relation === '熟人', roll);
  return { ...c, relation, topic, reason: c.post ? postReason(c.post) : pick(hooks[topic], roll) };
}

/** 生成期间若已回信、删会话、建档、进场、成交或换人，迟到的开场白失效。 */
export function incomingStillCurrent({ info, thread, post, relation }: IncomingPlan) {
  const { threads } = useDm.getState();
  const live = threads[info.id!];
  if (live?.messages !== thread?.messages || live?.targetId !== thread?.targetId || live?.targetName !== thread?.targetName) return false;
  if (post && (!useChannel.getState().messages.includes(post) || !openPost(post))) return false;
  const npcs = useNpc.getState().npcs;
  if (info.targetId) {
    const npc = npcs[info.targetId];
    return !!npc && key(npc.name) === key(info.targetName) && canInitiateDm(npc) &&
      (relation !== '熟人' || relationship({ info, npc, thread: live }) === '熟人');
  }
  return !Object.values(npcs).some(n => key(n.name || '') === key(info.targetName));
}
