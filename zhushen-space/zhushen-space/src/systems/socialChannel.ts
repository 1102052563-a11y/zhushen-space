import { EQUIP_CODEX, tierLevelTable } from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { CHANNEL_WORLD_POOL_RULE, CHANNEL_ANTI_SLOP_RULE, SPECTATOR_CHATTER_RULE } from '../promptRules';
import { sampleWorldPoolText } from './worldLib';
import { buildMotiveDraw } from './channelFlavor';
import { formatBattleReportContent, reportBaseHeat } from './arenaReport';
import { realmFromLevel } from './derivedStats';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useChannel, channelRules, CHANNEL_DEFS, type ChannelBattleReport, type ChannelMessage, type ChannelKey } from '../store/channelStore';
import { pushSceneNotice } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { parseEntryJson } from './evolutionRequest';
import { useCanonRoute } from '../store/canonRouteStore';
import { refreshOwner, socialRequest, waitForReply } from './socialRequest';
import { buildNewsCandidates } from './worldNews';
import { sameWorld } from './worldScope';
import { channelCast, channelContext, isPlayerAuthor as authorIsPlayer, readAuthorName, replyPause, offerDetails, rejectionSummary } from './channelDialogue';
import { reportGenerationFailure } from './generationDiagnostics';

/* 频道发帖人信息铁则（代码注入频道生成 + 发言回复）：每条帖子/回复都给发帖人补 性格/职业/生物强度，供后续生成临时队友 NPC */
const CHANNEL_AUTHOR_INFO_RULE = `【公开发言身份】
玩家只由本人操作。author 禁用玩家姓名、“主角”“玩家”“我”。其他人按同频道的熟面孔或独立新昵称发言，承认公开战绩，不靠主角光环集体追捧。低阶无名新人通常无人认识。别让高阶向新人喊前辈。陌生人不知私信、内心和幕后真相。
除系统公告外，每条帖子和回复给出同级 JSON 字段 tier（阶位·Lv）、persona（简短性格）、job（结合世界的具体职业）、strength（生物强度），不要念进 content。按阶位与经历配身份。等级表 ${tierLevelTable()}。强度名只用 T0杂鱼 / T1兵卒 / T2精英 / T3勇士 / T4英雄 / T5领主 / T6王者 / T7半神 / T8真神 / T9源初。
heat 是 0~999 的整数，普通闲聊多是个位到两位数，罕见情报、争执或显眼装备才引来高热度。`;

export function getChannelApi() {
  const cs = useChannel.getState();
  if (cs.channelUseSharedApi) { const ss = useSettings.getState(); return ss.textUseSharedApi ? ss.api : ss.textApi; }
  return cs.channelApi;
}

export const beginChannel = refreshOwner();

function invalidBatch(label: string, key: string, data: any, reply: string, traceId: number | undefined, detail: string) {
  const reason = !data ? '返回内容无法解析为 JSON 对象'
    : !Array.isArray(data[key]) ? '缺少数组字段 ' + key : !data[key].length ? key + ' 为空' : detail;
  reportGenerationFailure({ label, reply, traceId, error: reason, stage: '校验' });
}

function responseStyle(channel: ChannelKey) {
  const settings = useChannel.getState().settings;
  const profile = usePlayer.getState().profile;
  const home = profile.homeParadise || '轮回乐园';
  const misc = useMisc.getState();
  return channelRules(settings.entries, [channel])
    .replaceAll('${home_paradise}', home)
    .replaceAll('${player_name}', profile.name || '主角')
    .replaceAll('${player_tier}', profile.tier || realmFromLevel(profile.level))
    .replaceAll('${world_name}', misc.worldName || home)
    .replaceAll('${world_time}', misc.worldTime || misc.paradiseTime || '')
    .replaceAll('${enabled_channels}', channel)
    .replaceAll('${existing_messages}', '').replaceAll('${recent_events}', '').replaceAll('${message_count}', '');
}

/* 📣 战报发帖（借鉴Zsd比赛战报）：确定性战报卡立即上墙（零API·频道或战斗频道关闭则跳过），
   再异步让围观群众议论几句（阵营感·API 未配置静默跳过）。 */
export function postBattleReportToChannel(kind: 'arena' | 'raid', report: ChannelBattleReport, rank?: number) {
  const C = useChannel.getState();
  if (!C.settings.enabled || !C.settings.channels.battle) return;
  const M = useMisc.getState();
  C.addMessages([{
    channel: 'battle', authorName: '📣 乐园赛事播报', authorTag: '系统', kind: 'battle',
    content: formatBattleReportContent(report), report, heat: reportBaseHeat(kind, rank),
    gameTime: M.worldTime || M.paradiseTime || '',
  }]);
  void solicitSpectatorChatter(report);
}
async function solicitSpectatorChatter(report: ChannelBattleReport) {
  const request = socialRequest(() => {
    const live = useChannel.getState();
    return live.settings.enabled && live.settings.channels.battle && live.messages.some(m => m.report === report);
  });
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;
  try {
    const sys = SPECTATOR_CHATTER_RULE + '\n\n【战报】\n' + formatBattleReportContent(report) + '\n\n' + CHANNEL_AUTHOR_INFO_RULE + '\n' + CHANNEL_ANTI_SLOP_RULE;
    const { content, traceId } = await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: '只输出 JSON {"posts":[...]}。' },
    ], { promptTask: 'channelSpectators', timeoutMs: 60000, signal: request.signal });
    if (!request.current()) return;
    const j = parseEntryJson(content);
    const arr = Array.isArray(j?.posts) ? j.posts : [];
    const pn = (usePlayer.getState().profile.name || '主角').split('|')[0].trim();
    const M = useMisc.getState();
    const items = arr
      .filter((x: any) => x && x.content && !authorIsPlayer(x.author ?? x.authorName, pn))
      .slice(0, 4)
      .map((x: any) => ({
        channel: 'battle' as const, kind: 'battle' as const,
        authorName: String(x.author ?? x.authorName ?? '围观契约者').split('|')[0].trim(),
        authorTier: x.tier, authorJob: x.job, authorPersona: x.persona, authorStrength: x.strength,
        heat: Number.isFinite(Number(x.heat)) ? Math.max(0, Math.min(999, Math.round(Number(x.heat)))) : undefined,
        content: String(x.content),
        gameTime: M.worldTime || M.paradiseTime || '',
      }));
    if (items.length) useChannel.getState().addMessages(items);
    else invalidBatch('频道 · 战报议论', 'posts', j, content, traceId, '议论缺少正文或冒用了玩家身份');
  } catch (e) { console.warn('[Channel] 战报围观议论生成失败:', e); }
}

export async function refreshChannel(turnCountRef: { current: number }, solicitQuotes: () => Promise<void>, force = false) {
  const C = useChannel.getState();
  if (!C.settings.enabled || C.refreshing) return;
  // 懒刷新：非强制时，已有帖子且距上次刷新不足 staleTurns 回合 → 跳过
  if (!force && C.messages.length > 0 && (turnCountRef.current - C.lastRefreshTurn) < C.settings.staleTurns) return;
  const enabledDefs = CHANNEL_DEFS.filter((d) => C.settings.channels[d.key]);
  if (enabledDefs.length === 0) return;
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { console.warn('[Channel] API 未配置（频道刷新跳过）'); return; }

  const prof = usePlayer.getState().profile;
  const M = useMisc.getState();
  const recent = [
    // 频道与日报使用相同的公开范围，幕后事件及线索背后的真相不传给发帖人。
    ...buildNewsCandidates(M.worldEvents, [], M.worldName, sameWorld).slice(-5)
      .map(e => [e.location, e.text].filter(Boolean).join(' ')),
  ].filter(Boolean).join('；') || '（暂无）';
  const keys = enabledDefs.map(d => d.key);
  const existing = channelContext(C.messages, keys);
  const enabledChannels = enabledDefs.map((d) => `${d.label}(${d.key})`).join('、');
  const enabledKeys = new Set(enabledDefs.map((d) => d.key));
  const homePara = prof.homeParadise || '轮回乐园';   // 主角所属乐园（开局选定）；公共频道隶属此乐园，而非默认轮回乐园
  // 副本世界取材：每次刷新从世界库（世界书「选择N阶世界」+「休闲世界」条目）随机抽一批真实在册世界名注入，
  // 让帖子谈论的副本随刷新轮换、覆盖整个世界库；世界库为空则不注入（行为不变）
  const worldPool = sampleWorldPoolText(useSettings.getState().worldBooks);
  const motiveDraw = buildMotiveDraw(keys, 2);   // 发帖动机抽签：每次刷新随机轮换，逼动机多样
  const sys = channelRules(C.settings.entries, keys, true)
    .replaceAll('${player_name}', prof.name || '主角')
    .replaceAll('${player_tier}', `${prof.tier || realmFromLevel(prof.level)}·Lv.${prof.level}`)
    .replaceAll('${home_paradise}', homePara)
    .replaceAll('${world_name}', M.worldName || homePara)
    .replaceAll('${world_time}', M.worldTime || M.paradiseTime || '（未设定）')
    .replaceAll('${enabled_channels}', enabledChannels)
    .replaceAll('${recent_events}', recent)
    .replaceAll('${existing_messages}', existing)
    .replaceAll('${message_count}', String(C.settings.genCount))
    + (enabledKeys.has('trade') ? '\n\n【交易出售帖·固定格式铁则】交易频道里 kind="sell" 的出售帖，其 offer 必须按**物品固定格式给全所有属性**，供玩家查看与购买带入：offer={"itemName","category","subType","gradeDesc"(品质色),"origin"(产地),"combatStat"(攻防数值),"durability"(耐久),"requirement"(装备需求),"affix"(词缀),"score"(评分),"effect"(效果),"intro"(简介),"appearance"(逐部件外观),"killCount"(武器杀敌数),"qty","price","currency"}。装备类必给攻防/耐久/装备需求/词缀；消耗品必给效果；**技能书/技能卷轴/知识卷轴/图纸配方/天赋碎片类**必给 subType(类型，如「技能卷轴」「技能书」「知识卷轴」「图纸」「天赋碎片」) + effect(**明确写清学会/获得什么**——技能名及层阶(入门/精通/大师/宗师/极道)、或知识领域、或可制造产品、或天赋名及评级 D~SSS)；**外观一律必填、不准省略或偷懒**（与物品生成同标准）。' : '')
    + '\n\n' + CHANNEL_AUTHOR_INFO_RULE
    + (worldPool ? '\n\n' + CHANNEL_WORLD_POOL_RULE.replaceAll('${world_pool}', worldPool) : '')
    + '\n\n' + CHANNEL_ANTI_SLOP_RULE
    + (motiveDraw ? '\n\n' + motiveDraw : '')
    // 🛤 原著路线：白夜偶尔在频道冒泡（高价倒卖·极简冷淡），保持场外存在感
    + (useCanonRoute.getState().enabled && useCanonRoute.getState().suxiao.state !== 'dead'
      ? '\n\n【🛤 原著路线·白夜在场】轮回乐园猎杀者「白夜」（真名苏晓）与主角同期活跃。每次刷新**可以（低频·约三成概率）**让他在交易/广场频道发一帖：高价倒卖战利品、言辞极简、贪财冷淡、绝不闲聊，也不回应别人的搭讪帖——他在忙自己的任务。'
      : '')
    + (enabledKeys.has('trade') ? '\n\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX) : '');   // 交易频道 sell 帖会生成装备 → 全量注入装备世界书，品级/数值/词缀按体系来

  const request = beginChannel(C.setRefreshing, () => useChannel.getState().refreshing);
  try {
    const { content: reply, traceId } = await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: '请按格式只输出 JSON 对象 {"messages":[...]}。' },
    ], { promptTask: 'channelFeed', timeoutMs: 60000, signal: request.signal });
    if (!request.current()) return;
    const j = parseEntryJson(reply);
    const arr = Array.isArray(j?.messages) ? j.messages : [];
    // 护栏：AI 偶尔会冒用主角名义发帖（主角名在提示词里作上下文）——凡作者=主角名/主角/我 的一律丢弃，主角只由本人操作发言
    const chPlayerName = (prof.name || '主角').split('|')[0].trim();
    const rejected = rejectionSummary();
    const items: Omit<ChannelMessage,'id'|'postedAt'>[] = [];
    const cast = channelCast(C.messages);
    const seen = new Set(C.messages.map(m => m.channel + '/' + m.content.trim()));
    const speakers = new Set(C.messages.map(m => m.channel + '/' + readAuthorName(m.authorName)));
    for (const x of arr) {
      const name = x?.author ?? x?.authorName;
      const text = typeof x?.content === 'string' ? x.content.trim() : '';
      if (!text) { rejected.skip('content 正文为空或格式不对'); continue; }
      if (!enabledKeys.has(x.channel)) { rejected.skip('channel 缺失或频道未启用'); continue; }
      if (authorIsPlayer(name, chPlayerName)) { rejected.skip('作者冒用玩家'); continue; }
      const key = x.channel + '/' + text;
      if (seen.has(key)) { rejected.skip('与频道已有发言重复'); continue; }
      const author = cast(x.channel, x);
      const target = readAuthorName(x.replyToName);
      const replyToName = target && target !== author.authorName && speakers.has(x.channel + '/' + target) ? target : undefined;
      const kind = x.channel === 'system' ? 'system' : replyToName ? 'chat' : x.kind ?? 'chat';
      // 跟帖只作文字，不能把上一单的商品再上架。
      const offer = x.channel === 'trade' && kind === 'sell' && x.offer && typeof x.offer === 'object' ? x.offer : undefined;
      if (kind === 'sell' && !offer?.itemName) { rejected.skip('出售帖没有有效的 offer.itemName'); continue; }
      items.push({
        channel: x.channel, ...author, replyToName, kind, content: text, offer,
        authorTag: x.tag ?? x.authorTag,
        heat: Number.isFinite(Number(x.heat ?? x.likes)) ? Math.max(0, Math.min(999, Math.round(Number(x.heat ?? x.likes)))) : undefined,
        recruit: x.channel === 'team' && kind === 'recruit' && x.recruit && typeof x.recruit === 'object' ? x.recruit : undefined,
        gameTime: M.worldTime || M.paradiseTime || '',
      });
      seen.add(key);
      speakers.add(x.channel + '/' + author.authorName);
    }
    if (!items.length) {
      invalidBatch('频道 · 新帖', 'messages', j, reply, traceId, rejected.explain());
    } else {
      useChannel.getState().addMessages(items.reverse());
      useChannel.getState().markRefreshed(turnCountRef.current);
      console.log(`[Channel] 刷新生成 ${items.length} 条帖子`);
    }
  } catch (e: any) {
    if (!request.current()) return;
    console.warn('[Channel] 刷新失败:', e?.message ?? e);
  } finally {
    request.release();
  }
  if (request.signal.aborted || useMisc.getState().worldName !== M.worldName) return;
  await solicitQuotes();   // 刷新后顺带为玩家未成交的求购/出售帖补报价
}

/* 主角在某频道发言 → 频道 API 生成 1~N 条契约者回复（语气随频道变化、数量不等），与发言一并存入 speak 流（限10条）。系统频道禁止。 */
export async function replyToChannelPost(channel: string, content: string, replyTo?: { authorName: string; content: string }) {
  const C = useChannel.getState();
  if (!C.settings.enabled || channel === 'system' || !content.trim()) return;
  const prof = usePlayer.getState().profile;
  const playerName = prof.name || '主角';
  const homePara = prof.homeParadise || '轮回乐园';   // 频道隶属主角所属乐园，而非默认轮回乐园
  // 先把主角发言立即上墙（回复随后逐条插到它上方，增加真实感）
  const chDef = CHANNEL_DEFS.find(d => d.key === channel);
  if (!chDef || !C.settings.channels[chDef.key]) return;
  const postId = C.addPlayerSpeak(chDef.key, playerName, content.trim(), replyTo?.authorName);
  const post = useChannel.getState().messages.find(m => m.id === postId);
  const request = socialRequest(() => !!post && samePost(post));
  const M = useMisc.getState();
  // 场外行为通报：主角在公共频道的发言注入正文「前置须知」，让正文 AI 知晓主角刚在契约者广场公开说了什么（一次性·仅知晓）
  pushSceneNotice(`【场外·公共频道】主角在【${chDef?.label ?? channel}】频道${replyTo ? `回复「${replyTo.authorName}」` : '公开发言'}：「${content.trim().slice(0, 140)}」`);

  // 频道近期对话（最多 20 条，排除刚发的这条）→ 给 AI 上下文，让回复有延续感、能接住之前回复过主角的人
  const history = useChannel.getState().messages
    .filter((m) => m.channel === channel && m.id !== postId)
    .slice(0, 20)
    .reverse();
  const target = replyTo && C.messages.find(m => m.channel === channel && m.authorName === replyTo.authorName && m.content === replyTo.content);
  const histText = channelContext(C.messages, [chDef.key], 14);
  const cast = channelCast(C.messages);
  const seen = new Set([content.trim(), ...history.map(m => m.content.trim())]);
  let replies: { authorName: string; authorTier?: string; authorJob?: string; authorPersona?: string; authorStrength?: string; content: string }[] = [];
  const chain = resolveApiChain('channel', getChannelApi());
  if (chain[0]?.baseUrl && chain[0]?.apiKey) {
    const otherN = 2 + Math.floor(Math.random() * 3);   // 回复某人时，其他人插嘴 2~4 条
    const replyN = 2 + Math.floor(Math.random() * 5);   // 普通发言 2~6 条
    const worldPool = sampleWorldPoolText(useSettings.getState().worldBooks, 4);   // 回复较轻量 → 每阶只抽 4 个副本世界供取材
    const common = `你是「${homePara}·公共频道」的回复生成器，模拟【${chDef?.label ?? channel}】频道里其他契约者/土著的真实回复。
- 当前世界 ${M.worldName || homePara}。接住对方上句里一个具体词，让后一个人听见前面的人说了什么。别让所有人独立回答同一道题。
- 交易时抓货况推销或压价，聊天里的议价不改变挂单。不能替玩家成交，不能说已经发货。
${responseStyle(chDef.key)}
- **只做增量**：禁止重复或改写上文里已有的任何发言/回复——那些已经上墙了，你只输出新内容。
- **只输出 JSON**：{"replies":[{"author":"网名","tier":"阶位·Lv","job":"职业(多样/隐藏职业)","persona":"性格","strength":"T档(如T3·勇士)","content":"回复正文"}]}，不要任何多余文字或 markdown。

【该频道近期对话（旧→新，供你延续）】
${histText}
${CHANNEL_AUTHOR_INFO_RULE}${worldPool ? '\n' + CHANNEL_WORLD_POOL_RULE.replaceAll('${world_pool}', worldPool) : ''}
${CHANNEL_ANTI_SLOP_RULE}`;

    const sys = replyTo
      ? `${common}

【本次场景：主角“回复了某人”】
被回复者：${replyTo.authorName}
相关货况 ${offerDetails(target?.offer) || '按原话，别编参数'}
${replyTo.authorName} 之前说：「${String(replyTo.content).slice(0, 200)}」
主角(${playerName}·${prof.tier || '一阶'}Lv.${prof.level}) 回复 ${replyTo.authorName}：「${content.trim()}」

要求：
1. **第一条回复必须是「${replyTo.authorName}」本人**，直接回应主角（被当面回复自然要接话，可顺可怼，贴合其身份语气）。
2. 随后 ${otherN} 条允许旁人插话，原作者也可回头回应新问题。
3. 第一条的 author 字段必须正好是「${replyTo.authorName}」。`
      : `${common}

【本次场景：主角发了一条新言】
主角(${playerName}·${prof.tier || '一阶'}Lv.${prof.level}) 说：「${content.trim()}」

要求：生成 ${replyN} 条回复，让人互相接话，留下没谈拢的分歧也行。`;

    try {
      const { content: reply, traceId } = await apiChatFallback(chain, [
        { role: 'system', content: sys },
        { role: 'user', content: '只输出 JSON 对象 {"replies":[...]}。' },
      ], { promptTask: 'channelReply', timeoutMs: 60000, signal: request.signal });
      if (!request.current()) return;
      const j = parseEntryJson(reply);
      const arr = Array.isArray(j?.replies) ? j.replies : (Array.isArray(j?.messages) ? j.messages : []);
      const pn = (playerName || '主角').split('|')[0].trim();
      const rejected = rejectionSummary();
      replies = arr.filter((x: any) => {
        const text = typeof x?.content === 'string' ? x.content.trim() : '';
        if (!text) return rejected.skip('content 正文为空或格式不对');
        if (seen.has(text)) return rejected.skip('与近期发言重复');
        if (authorIsPlayer(x.author ?? x.authorName, pn)) return rejected.skip('作者冒用玩家');
        seen.add(text);
        return true;
      }).map((x: any) => ({ ...cast(chDef.key, x), content: x.content.trim() }));
      // 被点名者迟回时优先展示其本人原话，不将旁人的话改名冒充。
      const named = replyTo ? replies.findIndex(r => r.authorName === replyTo.authorName) : -1;
      if (named > 0) replies.unshift(...replies.splice(named, 1));
      replies = replies.slice(0, replyTo ? otherN + 1 : replyN);
      if (!replies.length) invalidBatch('频道 · 回帖', Array.isArray(j?.messages) ? 'messages' : 'replies', j, reply, traceId, rejected.explain());
    } catch (e: any) { console.warn('[Channel] 生成回复失败:', e?.message ?? e); }
  }
  // 回复逐条错峰插到主角发言上方（模拟陆续有人回帖，增加真实感）
  for (const r of replies) {
    await waitForReply(request.signal, replyPause(r.content));
    if (!request.current()) return;
    useChannel.getState().addOneSpeakReply(chDef.key, r, postId);
  }
  // 场外行为通报·收到的回复：把契约者/土著对主角发言的公开回应也注入正文「前置须知」，让正文 AI 知道广场上别人怎么回主角的
  // （一次性·仅知晓，与上方发言通报配套；带简短发言引用、自成一体，即便玩家没等回复生成完就发正文，那条发言通报也不受影响）。
  if (replies.length) {
    const head = `【场外·公共频道·回应】主角刚在【${chDef?.label ?? channel}】的公开发言「${content.trim().slice(0, 60)}」，收到 ${replies.length} 条公开回复：`;
    const body = replies.slice(0, 8).map((r) => `· ${r.authorName}${r.authorTier ? '·' + r.authorTier : ''}：「${String(r.content).trim().slice(0, 100)}」`).join('\n');
    pushSceneNotice(head + '\n' + body + (replies.length > 8 ? `\n· …等共 ${replies.length} 条` : ''));
  }
}

/* ⟳ 追评（借鉴Abstract外置手机 forum_comment「仅生成新增评论」思想）：对主角的发言帖过后再拉一轮增量回复，
   帖子不再一波死。四段式约束：只新增/不重复已有/可接住已回复者续聊/禁止代替主角；前端再按内容判重兜底。
   玩家主动拉取的花絮 → 不发场外通报（发言与首轮回复已通报过，别刷屏正文前置须知）。 */
export async function moreChannelReplies(m: import('../store/channelStore').ChannelMessage) {
  const C = useChannel.getState();
  const post = C.messages.find((x) => x.id === m.id && x.byPlayer && x.speak);
  if (!post || !samePost(m)) return;
  const request = socialRequest(() => samePost(post));
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;
  const prof = usePlayer.getState().profile;
  const playerName = (prof.name || '主角').split('|')[0].trim();
  const homePara = prof.homeParadise || '轮回乐园';
  const chDef = CHANNEL_DEFS.find((d) => d.key === post.channel);
  const existing = C.messages.filter(x => x.replyTo === post.id);
  const exText = channelContext(existing, [post.channel], 10);
  const cast = channelCast(C.messages);
  const n = 1 + Math.floor(Math.random() * 3);   // 1~3 条
  const sys = `你是「${homePara}·公共频道」的回复生成器。主角(${playerName})之前在【${chDef?.label ?? post.channel}】频道发言：「${String(post.content).slice(0, 200)}」

${responseStyle(post.channel)}
【已有回复（旧→新）】
${exText}

【任务·只做增量】过了一会儿，又有人刷到这条发言。生成 ${n} 条**新增**回复：
1. 只输出新增回复：禁止重复或改写任何已有回复，也禁止重复输出主角那条发言。
2. 新回复可以是新面孔路过，也可以是已回复者接着聊（顺着已有对话续，别另起炉灶）。
3. 禁止代替主角(${playerName})发言（author 不能是主角/我）。
4. **只输出 JSON**：{"replies":[{"author":"网名","tier":"阶位·Lv","job":"职业","persona":"性格","strength":"T档(如T3·勇士)","content":"回复正文"}]}，不要任何多余文字。
${CHANNEL_ANTI_SLOP_RULE}`;
  try {
    const { content, traceId } = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: '只输出 JSON 对象 {"replies":[...]}。' }], { promptTask: 'channelFollowup', timeoutMs: 60000, signal: request.signal });
    if (!request.current()) return;
    const j = parseEntryJson(content);
    const arr = Array.isArray((j as any)?.replies) ? (j as any).replies : [];
    const seen = new Set(useChannel.getState().messages.filter(x => x.replyTo === post.id).map(r => String(r.content).trim()));   // 内容判重兜底（提示词约束+输出侧硬过滤双保险）
    const rejected = rejectionSummary();
    const fresh = arr
      .filter((x: any) => {
        const text = typeof x?.content === 'string' ? x.content.trim() : '';
        if (!text) return rejected.skip('content 正文为空或格式不对');
        if (text === post.content.trim() || seen.has(text)) return rejected.skip('与原帖或已有回复重复');
        if (authorIsPlayer(x.author ?? x.authorName, playerName)) return rejected.skip('作者冒用玩家');
        seen.add(text);
        return true;
      })
      .map((x: any) => ({ ...cast(post.channel, x), content: x.content.trim() }))
      .slice(0, n);
    if (!fresh.length) invalidBatch('频道 · 追加评论', 'replies', j, content, traceId, rejected.explain());
    for (const r of fresh) {
      await waitForReply(request.signal, replyPause(r.content));
      if (!request.current()) return;
      if (useChannel.getState().messages.some(m => m.replyTo === post.id && m.content.trim() === r.content.trim())) continue;
      useChannel.getState().addOneSpeakReply(post.channel, r, post.id);
    }
    console.log(`[Channel] ⟳ 追评生成 ${fresh.length} 条`);
  } catch (e: any) { console.warn('[Channel] 追评失败:', e?.message ?? e); }
}


export function samePost(post: import('../store/channelStore').ChannelMessage) {
  const channel = useChannel.getState();
  const m = channel.messages.find(msg => msg.id === post.id);
  return channel.settings.enabled && !!m && m.channel === post.channel && m.postedAt === post.postedAt &&
    m.content === post.content && m.authorName === post.authorName;
}
