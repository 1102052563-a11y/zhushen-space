import { generationScope } from './generationDiagnostics';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { DM_REPLY_PROTOCOL_RULE, GROUP_CHAT_RULE } from '../promptRules';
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
import { useDm, isDmableTag } from '../store/dmStore';
import { parseDmReply, dmMsgToHistoryText } from './dmProtocol';
import { parseCommIntents, noteInlineCommFired } from './inlineComm';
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

/* 对方人设 prompt：已建档 NPC 用其档案；频道未建档 NPC 用其发言/已知信息 */
export function dmPersonaPrompt(th: import('../store/dmStore').DmThread): string {
  const rec = th.targetId ? useNpc.getState().npcs[th.targetId] : undefined;
  if (rec) {
    const cdata = useCharacters.getState().characters[rec.id];
    const skills = cdata?.skills ?? [];
    const talents = cdata?.traits ?? [];
    const bag = (rec.items ?? []).filter((it) => !it.equipped);
    const lines = [
      `姓名：${rec.name || '（未命名）'}${rec.gender ? `（${rec.gender}）` : ''}`,
      rec.realm && `阶位/身份：${rec.realm}`,
      rec.npcTag && `身份标签：${rec.npcTag}`,
      rec.profession && `职业：${rec.profession}`,
      rec.bioStrength && `生物强度：${rec.bioStrength}`,
      rec.personality && `性格：${rec.personality}`,
      rec.background && `背景：${rec.background}`,
      (rec.appearance5 || rec.appearanceDetail) && `外观：${rec.appearance5 || rec.appearanceDetail}`,
      rec.motiveNow && `当前动机/目的：${rec.motiveNow}`,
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
    return `你正在以【${rec.name}】本人的身份，私下回复主角发来的私信。你就是这个角色，请严格依照你的记忆、性格、目的与你和主角的关系来回应，不要跳脱人设、不要扮演旁白。\n${lines.join('\n')}`;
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
  return `你是公共频道里的契约者【${th.targetName}】，主角私信了你。你和主角还没深入接触，请基于你已经展现出的信息（发言、职业、性格）即兴、自洽地回应，保持一致的人设，不要扮演旁白。\n${lines.join('\n')}`;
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
  dm.addMsg(threadId, { from: 'player', text: playerText, kind: opts?.kind });
  const request = threadRequest(useDm.getState().threads[threadId]);
  if (!request.current()) return;
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（私信 API 未配置：在「设置→变量管理→📡 公共频道」或接口路由 channel 配置）' }); return; }
  const sys = dmPersonaPrompt(th) + `\n\n【主角面板】${dmPlayerCard()}\n\n请以你本人的口吻回复主角这条私信，贴合你的性格与你和主角的关系。` + getPrompt('DM_REPLY_PROTOCOL_RULE', DM_REPLY_PROTOCOL_RULE) + buildStickerInjection();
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
        from: 'npc', text: m.text, kind: m.kind === 'text' ? undefined : m.kind,
        orig: m.orig, quote: m.quote,
        meta: i === 0 ? parsed.meta : undefined,   // 状态头只挂本轮第一条
      });
    });
  } catch (e: any) {
    responseCheck.fail(e); if (!request.current()) return; dm.addMsg(threadId, { from: 'system', text: `（对方没有回应：${(e?.message ?? '').slice(0, 40)}）` }); }
}

/* 📨 NPC主动来讯（inlineComm 演化阶段·借鉴Abstract外置手机意图两阶段）：
   消费本回合正文尾的 <通讯> 意图块（意图由 buildInlineCommInjection 注入的白名单规则引出）→
   白名单复核（防 AI 点名单外/在场/已死的人）→ 走私信链路二次生成具体讯息 → 落 dmStore 线程 + 未读红点。
   并发挂 runPostNarrativePhases（不占正文前串行链）；冷却在意图消费时立记（生成失败也占窗口，防重试刷屏）。 */
export async function runInlineCommPhase(lastRawNarrativeRef: { current: string }) {
  const cfg = useSettings.getState().inlineComm;
  if (!cfg?.on) return;
  const intents = parseCommIntents(lastRawNarrativeRef.current || '');
  if (!intents.length) return;
  const intent = intents[0];   // 每回合至多 1 条
  const eq = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
  const rec = Object.values(useNpc.getState().npcs).find((n) => eq(String(n.name || ''), intent.sender));
  if (!rec || !isDmableTag(rec.npcTag) || rec.onScene || rec.isDead || rec.archived) {
    console.warn('[来讯] 📨 意图发送人未过白名单复核，丢弃：', intent.sender);
    return;
  }
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;
  noteInlineCommFired(useMisc.getState().turnCount);
  const dm = useDm.getState();
  const tid = dm.openThread({ targetId: rec.id, targetName: rec.name || intent.sender, targetTag: rec.npcTag });
  const th = useDm.getState().threads[tid]; if (!th) return;
  const request = threadRequest(th);
  const sys = dmPersonaPrompt(th) + `\n\n【主角面板】${dmPlayerCard()}\n\n【本次场景】这不是回复——是你**主动**给主角发来私讯。你的动机：${intent.reason || '（见大意）'}；要说的大意：${intent.gist}。据此自然开场，贴合你的性格与你和主角的关系。` + getPrompt('DM_REPLY_PROTOCOL_RULE', DM_REPLY_PROTOCOL_RULE) + buildStickerInjection();
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, ...dmHistory(th, 8)], { promptTask: 'dmInitiate', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const live = useNpc.getState().npcs[rec.id];
    if (!live || live.onScene || !isDmableTag(live.npcTag)) return;
    const parsed = parseDmReply(content || '');
    const stSet = stickerNameSet();
    const msgs = parsed.msgs.filter((m) => m.kind !== 'sticker' || stSet.has(m.text));   // 😊 无效表情包名丢弃
    if (!msgs.length) return;
    msgs.forEach((m, i) => dm.addMsg(tid, {
      from: 'npc', text: m.text, kind: m.kind === 'text' ? undefined : m.kind,
      orig: m.orig, quote: m.quote, meta: i === 0 ? parsed.meta : undefined,
    }));
    useDm.getState().bumpUnread(tid, msgs.length);
    console.log(`[来讯] 📨 ${rec.name} 主动来讯 ${parsed.msgs.length} 条（动机：${intent.reason || intent.gist}）`);
  } catch (e) {
    responseCheck.fail(e); if (!request.current()) return; console.warn('[来讯] 📨 生成失败（本窗口冷却已占用）', e); }
}

/* 👥 群聊回合（借鉴Abstract外置手机 group_message·代码全自写）：
   playerText 有值=主角发言→成员回应；undefined=「👂 潜水」→成员自治聊天（借"我方没有发言，让群成员继续聊天"思想）。
   成员人设=紧凑卡（不逐人全量 dmPersonaPrompt——多人全量会爆 token），已建档成员带 性格/称呼/好感/近况。 */
export async function groupChatReply(threadId: string, playerText?: string, opts?: { kind?: 'sticker' }) {
  const dm = useDm.getState();
  const th = dm.threads[threadId];
  if (!th || th.kind !== 'group' || !(th.members?.length)) return;
  const chain = resolveApiChain('groupChat', getChannelApi());   // featureKey='groupChat'·回退频道接口
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（群聊 API 未配置：接口路由 groupChat 或频道接口）' }); return; }
  const prof = usePlayer.getState().profile;
  const playerName = prof.name || '主角';
  if (playerText && playerText.trim()) dm.addMsg(threadId, { from: 'player', text: playerText.trim(), kind: opts?.kind });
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
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, ...dmHistory(useDm.getState().threads[threadId]!, 16), { role: 'user', content: user }], { promptTask: 'groupChat', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return;
    const stSet = stickerNameSet();
    const msgs = parseGroupReply(content || '', { playerName, memberNames: th.members.map((m) => m.name) })
      .filter((m) => m.kind !== 'sticker' || stSet.has(m.text));   // 😊 无效表情包名整条丢弃（双保险）
    if (!msgs.length) { dm.addMsg(threadId, { from: 'system', text: '（群里静悄悄的，没人说话）' }); return; }
    for (const m of msgs) {
      await waitForReply(request.signal, 350 + Math.random() * 550);
      if (!request.current()) return;   // 错峰上屏，像陆续有人说话
      useDm.getState().addMsg(threadId, { from: 'npc', senderName: m.sender, text: m.text, kind: m.kind });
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
