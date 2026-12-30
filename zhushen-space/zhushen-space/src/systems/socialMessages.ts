import { generationScope } from './generationDiagnostics';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { socialApiChain, socialApiParams } from './socialApi';
import { DM_INITIATE_RULE, DM_REPLY_PROTOCOL_RULE, GROUP_CHAT_RULE } from '../promptRules';
import { npcChatCompletion, npcObservationText, npcReplyCheck } from './npcEvolutionHelpers';
import { eventsKnownTo } from './npcObserve';
import { sameWorld } from './worldScope';
import { toTiered, usesTieredMemory, buildMemoryInjection } from './memoryTiers';
import { runStateTransaction, onStateCommit } from './stateTransaction';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { pushSceneNotice } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { useDm, type DmOpenInfo } from '../store/dmStore';
import { parseDmReply, dmMsgToHistoryText } from './dmProtocol';
import { parseCommIntents, noteInlineCommFired } from './inlineComm';
import { incomingStillCurrent, planIncoming } from './dmIncoming';
import { parseGroupReply, groupMsgToHistoryText } from './groupChat';
import { buildStickerInjection, stickerNameSet } from '../store/stickerStore';
import { buildEavesdropSys, rollDiscovered, eavesdropNotice, EAVESDROP_COST, EAVESDROP_FAVOR_HIT } from './eavesdrop';
import { getChannelApi } from './socialChannel';
import { socialRequest, threadRequest, waitForReply } from './socialRequest';

/* ════════════ 私信（一对一私聊 + 私下交易）════════════ */
export const dmChain = () => resolveApiChain('channel', getChannelApi());   // 私信复用频道 API 路由
/* 主角面板摘要（供 NPC 判断交易/态度）*/
export function dmPlayerCard(): string {
  const p = usePlayer.getState().profile;
  const cur = useItems.getState().currency;
  return [
    `${p.name || '主角'}`, `阶位${p.tier || '一阶'} Lv.${p.level ?? 1}`,
    p.homeParadise && `所属${p.homeParadise}`, p.identity && `身份${p.identity}`,
    p.title && `称号${p.title}`,
    `财富 乐园币${cur.乐园币}·魂币${cur.灵魂钱币}`,
  ].filter(Boolean).join('，');
}

function dmPublicProfile() {
  const p = usePlayer.getState().profile;
  const clock = useMisc.getState().paradiseTime;
  return '【对方公开资料】' + [p.name || '主角', p.tier, p.homeParadise].filter(Boolean).join('，') +
    (clock ? '\n【乐园终端时间】' + clock : '');
}

/* 对方人设 prompt：已建档 NPC 用其档案，临时联系人用职业、性格与发言。 */
export function dmPersonaPrompt(th: DmOpenInfo): string {
  const rec = th.targetId ? useNpc.getState().npcs[th.targetId] : undefined;
  if (rec) {
    const cdata = useCharacters.getState().characters[rec.id];
    const skills = cdata?.skills ?? [];
    const talents = cdata?.traits ?? [];
    const bag = (rec.items ?? []).filter((it) => !it.equipped);
    const recentDeed = rec.deedLog?.at(-1)?.description;
    const lines = [
      `姓名：${rec.name || '（未命名）'}${rec.gender ? `（${rec.gender}）` : ''}`,
      rec.realm && `阶位/身份：${rec.realm}`,
      rec.npcTag && `身份标签：${rec.npcTag}`,
      rec.profession && `职业：${rec.profession}`,
      rec.bioStrength && `生物强度：${rec.bioStrength}`,
      rec.personality && `性格：${rec.personality}`,
      rec.sampleLines && `口吻参考（不要复述）：${rec.sampleLines.slice(0, 140)}`,
      rec.principles && `你的底线：${rec.principles}`,
      rec.background && `背景：${rec.background}`,
      (rec.appearance5 || rec.appearanceDetail) && `外观：${rec.appearance5 || rec.appearanceDetail}`,
      rec.motiveNow && `当前动机/目的：${rec.motiveNow}`,
      rec.shortGoal && `近期目标：${rec.shortGoal}`,
      recentDeed && `最近经历：${recentDeed.slice(0, 180)}`,
      rec.innerThought && `内心想法：${rec.innerThought}`,
      rec.relations && `人际关系：${rec.relations}`,
      `对主角的好感：${rec.favor}（>30 亲近、<-30 敌视）`,
      rec.status && `当前状态：${rec.status}`,
      rec.callPlayer && `你对主角的称呼：${rec.callPlayer}`,
      skills.length > 0 && `你掌握的技能：${skills.map((s) => s.name).join('、')}`,
      talents.length > 0 && `你的天赋：${talents.map((t) => t.name).join('、')}`,
      `你储存空间里的物品：${bag.length ? bag.map((it) => `${it.name}${(it.quantity ?? 1) > 1 ? `×${it.quantity}` : ''}${it.gradeDesc ? `(${it.gradeDesc})` : ''}`).join('、') : '（不详/没什么值钱东西）'}`,
      // 🧠 三层记忆：**只给核心 + 最近 3 条**（沉淀层只在演化阶段用）——私聊最需要的就是"他记得什么"
      usesTieredMemory(rec.npcTag) && buildMemoryInjection(toTiered(cdata?.memory), rec.name || rec.id),
    ].filter(Boolean);
    return `你是【${rec.name}】本人，正通过乐园终端和主角私下联系。依照自己的记忆、性格、目的和你们的关系说话，不要扮演旁白。\n${lines.join('\n')}`;
  }
  const lines = [
    `名号：${th.targetName}`,
    th.targetTier && `阶位：${th.targetTier}`,
    th.targetJob && `职业：${th.targetJob}`,
    th.targetStrength && `生物强度：${th.targetStrength}`,
    th.targetPersona && `性格：${th.targetPersona}`,
    th.targetTag && `身份标签：${th.targetTag}`,
    th.sourceContent && `你之前在公共频道发过言：「${th.sourceContent}」`,
  ].filter(Boolean);
  return `你是【${th.targetName}】本人，正通过乐园终端和主角私下联系。按职业、性格和已有往来保持口吻一致，没有交情就别假装熟识。不要扮演旁白。\n${lines.join('\n')}`;
}

/* 取对话历史（喂给 AI，过滤系统消息；带花样的消息压成方括号标记行——借鉴外置手机的历史压缩）。
   群聊线程：每条冠发言人名（主角消息也冠主角名，让 AI 分得清多方对话）。 */
export function dmHistory(th: import('../store/dmStore').DmThread, limit = 12): { role: 'user' | 'assistant'; content: string }[] {
  const isGroup = th.kind === 'group';
  const pn = usePlayer.getState().profile.name || '主角';
  return th.messages.filter((m) => m.from !== 'system').slice(-limit).map((m) => ({
    role: m.from === 'player' ? 'user' as const : 'assistant' as const,
    content: isGroup
      ? groupMsgToHistoryText(m.from === 'player' ? pn : (m.senderName || '成员'), m.kind === 'sticker' ? `[表情包] ${m.text}` : m.text)
      : dmMsgToHistoryText(m),
  }));
}

/* 聊天：NPC 据人设回一轮（行协议：状态头+心声+1~4条消息，可带撤回/引用/戳花样；解析失败整段兜底纯文本）。
   opts.kind='sticker'：主角发的是表情包（playerText=表情包名，历史压缩成 [表情包] 名喂给对方）。*/
export async function dmReply(threadId: string, playerText: string, opts?: { kind?: 'sticker' }) {
  const dm = useDm.getState();
  const th = dm.threads[threadId]; if (!th) return;
  const replyTo = dm.addMsg(threadId, { from: 'player', text: playerText, kind: opts?.kind, turn: useMisc.getState().turnCount });
  const request = threadRequest(useDm.getState().threads[threadId]);
  if (!request.current()) return;
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（私信 API 未配置：在「设置→变量管理→📡 公共频道」或接口路由 channel 配置）' }); return; }
  const sys = dmPersonaPrompt(th) + `\n\n${dmPublicProfile()}\n\n请接着已有对话，回复主角刚发来的私信。` + getPrompt('DM_REPLY_PROTOCOL_RULE', DM_REPLY_PROTOCOL_RULE) + buildStickerInjection();
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, ...dmHistory(useDm.getState().threads[threadId]!)], { promptTask: 'dmReply', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const parsed = parseDmReply(content || '');
    // 😊 表情包硬过滤（双保险）：名称不在库的 sticker 整条丢弃
    const stSet = stickerNameSet();
    const msgs = parsed.msgs.filter((m) => m.kind !== 'sticker' || stSet.has(m.text));
    if (msgs.length !== parsed.msgs.length) console.warn(`[私信] 😊 过滤了 ${parsed.msgs.length - msgs.length} 条无效表情包（名称不在库）`);
    if (!msgs.length) { dm.addMsg(threadId, { from: 'npc', text: '……' }); return; }
    msgs.forEach((m, i) => {
      dm.addMsg(threadId, {
        from: 'npc', replyTo, text: m.text, kind: m.kind === 'text' ? undefined : m.kind,
        orig: m.orig, quote: m.quote,
        meta: i === 0 ? parsed.meta : undefined,   // 状态头只挂本轮第一条
      });
    });
  } catch (e: any) {
    responseCheck.fail(e); if (!request.current()) return; dm.addMsg(threadId, { from: 'system', text: `（对方没有回应：${(e?.message ?? '').slice(0, 40)}）` }); }
}

/* 正文指定的来讯与随机邀约共用一次生成。请求期间不建空会话，收到有效消息后再一起写入。 */
export async function runInlineCommPhase(lastRawNarrativeRef: { current: string }) {
  const cfg = useSettings.getState().inlineComm;
  if (!cfg?.on) return;
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;
  const turn = useMisc.getState().turnCount;
  const plan = planIncoming(turn, cfg.everyN ?? 3, parseCommIntents(lastRawNarrativeRef.current || '')[0]);
  if (!plan) return;
  const request = socialRequest(() => useSettings.getState().inlineComm === cfg &&
    useDm.getState().lastIncomingTurn === turn && incomingStillCurrent(plan));
  noteInlineCommFired(turn);
  if (!request.current()) return;

  const sys = [
    dmPersonaPrompt(plan.info), dmPublicProfile(),
    getPrompt('DM_INITIATE_RULE', DM_INITIATE_RULE),
    getPrompt('DM_REPLY_PROTOCOL_RULE', DM_REPLY_PROTOCOL_RULE), buildStickerInjection(),
  ].filter(Boolean).join('\n');
  const task = [
    '【本次主动来讯】主角没有发新消息。由你先开口，以下是场景资料，别把这些说明发出去。',
    '关系：' + plan.relation, '话题：' + plan.topic, '缘由：' + plan.reason,
    plan.post && plan.npc && '你的公开原帖：' + plan.info.sourceContent,
    plan.relation === '初次联系' && '第一次私信，不要编造共同经历，别声称知道对方的背包或行程。',
  ].filter(Boolean).join('\n');
  const history = plan.thread ? dmHistory(plan.thread, 8) : [];
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys }, ...history, { role: 'user', content: task },
    ], { promptTask: 'dmInitiate', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const parsed = parseDmReply(content || '');
    const stickers = stickerNameSet();
    const recent = new Set(history.filter(m => m.role === 'assistant').map(m => m.content.trim()));
    const msgs = parsed.msgs.filter(m => {
      if (m.kind === 'sticker') return stickers.has(m.text);
      if (m.kind !== 'text' && m.kind !== 'quote') return true;
      // 普通回复解析器保留整段原文作兜底。主动来讯不能把孤立的心声、指令或旧话推给玩家。
      if (/^(?:[<{\[]|(?:状态|心声|说)\s*[:：])/.test(m.text) || recent.has(m.text)) return false;
      recent.add(m.text);
      return true;
    });
    if (!msgs.some(m => m.kind === 'text' || m.kind === 'quote')) return;
    runStateTransaction('主动来讯', () => {
      const dm = useDm.getState();
      const tid = dm.openThread(plan.info);
      msgs.forEach((m, i) => dm.addMsg(tid, {
        from: 'npc', replyTo: null, turn, incoming: plan.topic, text: m.text,
        kind: m.kind === 'text' ? undefined : m.kind, orig: m.orig, quote: m.quote,
        meta: i === 0 ? parsed.meta : undefined,
      }));
      dm.bumpUnread(tid, msgs.length);
    });
  } catch (e) {
    if (!request.current()) return;
    responseCheck.fail(e);
    console.warn('[来讯] 生成失败，本次不重试', e);
  }
}

/* 👥 群聊回合（借鉴Abstract外置手机 group_message·代码全自写）：
   playerText 有值=主角发言→成员回应；undefined=「👂 潜水」→成员自治聊天（借"我方没有发言，让群成员继续聊天"思想）。
   成员人设=紧凑卡（不逐人全量 dmPersonaPrompt——多人全量会爆 token），已建档成员带 性格/称呼/好感/近况。 */
export async function groupChatReply(threadId: string, playerText?: string, opts?: { kind?: 'sticker' }) {
  const dm = useDm.getState();
  const th = dm.threads[threadId];
  if (!th || th.kind !== 'group' || !(th.members?.length)) return;
  const chain = socialApiChain('groupChat');
  if (!chain.length) {
    dm.addMsg(threadId, { from: 'system', text: '请在群聊的「API 设置」中选择接口或填写地址、密钥和模型 ID。' });
    return;
  }
  const prof = usePlayer.getState().profile;
  const playerName = prof.name || '主角';
  const replyTo = playerText?.trim() ? dm.addMsg(threadId, {
    from: 'player', text: playerText.trim(), kind: opts?.kind, turn: useMisc.getState().turnCount,
  }) : null;
  const request = threadRequest(useDm.getState().threads[threadId]);
  // 成员紧凑卡：已建档→档案关键项；未建档→只有名字
  const npcs = useNpc.getState().npcs;
  const cards = th.members.map((mb) => {
    const rec = mb.id ? npcs[mb.id] : Object.values(npcs).find((n) => (n.name || '').trim() === mb.name);
    if (!rec) return `- ${mb.name}（信息不详，按名字与上文语境即兴）`;
    const bits = [
      rec.npcTag && `${rec.npcTag}`, rec.realm && `${rec.realm}`, rec.profession && `职业${rec.profession}`,
      rec.personality && `性格:${String(rec.personality).slice(0, 40)}`,
      rec.callPlayer && `称主角:${rec.callPlayer}`,
      `好感${rec.favor}`,
      rec.onScene ? '此刻与主角同在场' : (rec.status ? `近况:${String(rec.status).slice(0, 30)}` : '离场各忙各的'),
      rec.innerThought && `心思:${String(rec.innerThought).slice(0, 30)}`,
    ].filter(Boolean);
    return `- ${mb.name}（${bits.join('；')}）`;
  }).join('\n');
  const sys = `这是「${th.targetName}」群聊（乐园终端群组）。群成员（除主角外，全部由你扮演）：\n${cards}\n\n【主角】${playerName}（${prof.tier || '一阶'}·Lv.${prof.level ?? 1}）也在群里，群里的消息他都看得见。` + getPrompt('GROUP_CHAT_RULE', GROUP_CHAT_RULE) + buildStickerInjection().replace('用一行「贴: 名称」', '用「发言人姓名|贴: 名称」');
  const user = playerText && playerText.trim()
    ? (opts?.kind === 'sticker'
      ? `${playerName}（主角）刚在群里发了一个表情包「${playerText.trim()}」。\n请按行协议输出群成员们的回应（可互相接话，也可以回敬表情包）。`
      : `${playerName}（主角）刚在群里说：「${playerText.trim()}」\n请按行协议输出群成员们的回应（可互相接话）。`)
    : `主角没有发言，只是在看群。让群成员**自发**聊起来——聊他们自己的事、彼此的事、最近的见闻，不必围绕主角，更不要@主角求回应。按行协议输出。`;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys }, ...dmHistory(useDm.getState().threads[threadId]!, 16), { role: 'user', content: user },
    ], { promptTask: 'groupChat', extraForApi: socialApiParams, timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const stSet = stickerNameSet();
    const msgs = parseGroupReply(content || '', { playerName, memberNames: th.members.map((m) => m.name) })
      .filter((m) => m.kind !== 'sticker' || stSet.has(m.text));   // 😊 无效表情包名整条丢弃（双保险）
    if (!msgs.length) { dm.addMsg(threadId, { from: 'system', text: '（群里静悄悄的，没人说话）' }); return; }
    for (const m of msgs) {
      await waitForReply(request.signal, 350 + Math.random() * 550);
      if (!request.current()) return;   // 错峰上屏，像陆续有人说话
      useDm.getState().addMsg(threadId, { from: 'npc', replyTo, senderName: m.sender, text: m.text, kind: m.kind });
    }
  } catch (e: any) {
    responseCheck.fail(e); if (!request.current()) return; dm.addMsg(threadId, { from: 'system', text: `（群消息没发出去：${(e?.message ?? '').slice(0, 40)}）` }); }
}

/* 🕳 窃听（借鉴Abstract外置手机 peek·代码全自写）：监听两名离场角色的私下交谈。
   前端确定性扣乐园币（成功后扣款·silent 走自己的窃听通报）；认知边界=eventsKnownTo 各自过滤；
   转写复用群聊行协议解析（白名单=这两人）；有概率被察觉→双方好感下降+通报点明。 */
export async function eavesdropNpcs(aId: string, bId: string): Promise<{ ok: boolean; msg: string; lines: { sender: string; text: string }[]; discovered: boolean }> {
  const fail = (msg: string) => ({ ok: false, msg, lines: [] as { sender: string; text: string }[], discovered: false });
  const npcs = useNpc.getState().npcs;
  const a = npcs[aId], b = npcs[bId];
  if (!a || !b || aId === bId) return fail('选两个不同的监听对象');
  if (a.onScene || b.onScene) return fail('只能窃听离场角色（在场的当面听就是了）');
  if (a.isDead || b.isDead) return fail('逝者已矣，监听不到了');
  const items = useItems.getState();
  if ((items.currency.乐园币 ?? 0) < EAVESDROP_COST) return fail(`乐园币不足（窃听一次需 ${EAVESDROP_COST}）`);
  const request = socialRequest(() => [a, b].every(npc => {
    const live = useNpc.getState().npcs[npc.id];
    return live && live.name === npc.name && !live.onScene && !live.isDead && !live.archived;
  }));
  if (!request.current()) return fail('监听对象已离开');
  const M = useMisc.getState();
  const wn = M.worldName || '';
  const check = npcReplyCheck('NPC 窃听');
  let writing = false;
  try {
    const sys = buildEavesdropSys(a, b,
      eventsKnownTo(M.worldEvents ?? [], a.name || '', wn, sameWorld),
      eventsKnownTo(M.worldEvents ?? [], b.name || '', wn, sameWorld),
      wn, M.worldTime || M.paradiseTime || '');
    const raw = check.watch(await npcChatCompletion(sys, '开始输出这段交谈（只按行协议，8~14行）。', 'eavesdrop', request.signal, check.onTrace));
    if (!request.current()) return fail('监听已中止，未扣费');
    const content = npcObservationText(raw, '窃听');
    const lines = parseGroupReply(content, { playerName: usePlayer.getState().profile.name || '主角', memberNames: [a.name || '', b.name || ''], cap: 14 });
    if (lines.length < 2) throw Error('窃听只识别到 ' + lines.length + ' 行有效对话，需要至少两行“监听对象姓名|内容”。');
    writing = true;
    const wallet = useItems.getState();
    if ((wallet.currency.乐园币 ?? 0) < EAVESDROP_COST) throw Error('窃听回复返回时乐园币已不足，未扣费。');
    return runStateTransaction('窃听', () => {
      wallet.adjustCurrency('乐园币', -EAVESDROP_COST, '窃听行动', true);
      const discovered = rollDiscovered();
      if (discovered) {
        const U = useNpc.getState();
        for (const id of [aId, bId]) {
          U.upsertNpc(id, { favor: Math.max(-100, (U.npcs[id].favor ?? 0) - EAVESDROP_FAVOR_HIT) });
        }
      }
      const gist = lines.slice(0, 2).map(l => `${l.sender}:「${l.text.slice(0, 40)}」`).join('；');
      onStateCommit(() => pushSceneNotice(eavesdropNotice(a.name || '', b.name || '', gist, discovered)));
      return { ok: true, msg: '', lines, discovered };
    });
  } catch (e) {
    if (!request.current()) return fail('监听已中止，未扣费');
    check.fail(e, writing ? '写入' : '校验');
    return fail(writing ? '监听结算失败，未扣费，详情见生成记录。' : '监听失败，未扣费，详情见生成记录。');
  }
}
