import { generationScope } from './generationDiagnostics';
import { useMp } from '../store/multiplayerStore';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { apiChatFallback } from './apiChat';
import { captureBackground } from './backgroundTasks';
import { sameRoom } from './mpSession';
import type { TurnManager } from './turnManager';
import type { ChatMessage } from './chatMessage';

export type GuestMessages = (update: (rows: ChatMessage[]) => ChatMessage[]) => void;

export interface GuestEvolution {
  turns: TurnManager;
  turnCountRef: { current: number };
  lastUserInputRef: { current: string };
  advanceTurnCount(): number;
  captureTurnSnapshot(): void;
  runPlayerEvolutionPhase(text: string): Promise<unknown>;
  runItemManagementPhase(text: string): Promise<unknown>;
  reportSettlementFailure(error: unknown): void;
  settleGuestStory(turn: number, user: string, text: string, current: () => boolean): Promise<void> | undefined;
  runMemoryCompressionPhase(onlyPlayer: boolean): Promise<unknown>;
  saves: { armGuest(turn: number, id: number, display?: string): Promise<void> };
}

// 来宾·视角改写（P2 双视角轻量版）：把房主广播的「客观群像正文」用来宾自己的正文 API 改写成本人视角。
// 纯展示层——只替换聊天里那条消息的文本，绝不碰权威世界态、也不喂演化(runGuestSelfEvolution 仍用客观原文)。
// 没配 key / 改写失败 / 返回过短 → 静默保留客观正文，不打断体验。
export async function runGuestPovRewrite(src: string, msgId: number, setMessages: GuestMessages) {
  const active = captureBackground();
  const responseCheck = generationScope();
  try {
    const ss = useSettings.getState();
    const api = ss.textUseSharedApi ? ss.api : ss.textApi;
    const chain = resolveApiChain('text', api);
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;   // 来宾没配正文 key → 保留客观正文
    const myName = usePlayer.getState().profile.name || '主角';
    const mpSt = useMp.getState();
    const others = Array.from(new Set([
      mpSt.room?.hostName,
      ...(mpSt.cards || []).map((c) => c?.snapshot?.name),
      ...(mpSt.seats || []).map((s) => s.name),
    ].filter((n): n is string => !!n && n !== myName)));
    const povSel = ss.narrativePov && ss.narrativePov !== 'off' ? ss.narrativePov : 'second';
    const povWord = povSel === 'first' ? '第一人称（我）' : povSel === 'third' ? '第三人称' : '第二人称（你）';
    const sys = `你是联机正文的「视角改写器」。下面给你一段【客观群像正文】(房主视角，多名真人玩家同场)。任务：以玩家【${myName}】为主视角，用${povWord}改写成【${myName}】本人的临场叙事。\n硬性要求：\n1. **客观事实/动作/结果/对白的含义一字不改**——谁做了什么、谁受伤、谁拿到什么、时间地点都必须与原文一致，只改叙述视角、感官与心理着墨重心。\n2. 突出【${myName}】的所见所感所想；${others.length ? `其他同伴（${others.join('、')}）是别人，保留其行动但**不要替他们新增戏份或心理**。` : '其他出场者是别人，不要替他们加戏。'}\n3. 不要新增剧情、不要总结、不要加旁白说明，直接输出改写后的正文本身。`;
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: src },
    ], { promptTask: 'mpGuest', timeoutMs: 120000, signal: active.signal }));
    const out = (content || '').trim();
    const valid = () => active() && sameRoom(mpSt) && mpSt.role === 'player' && useMp.getState().guestPovOn;
    if (out.length > 10 && valid()) {   // 仍在房里当来宾才替换，避免离开后晚到的改写污染
      setMessages((prev) => valid() ? prev.map((m) => m.id === msgId && m.role === 'assistant' && m.content === src ? { ...m, content: out } : m) : prev);
    }
  } catch (e) {
    responseCheck.fail(e); console.warn('[MP] 来宾视角改写失败，保留客观正文', e); }
}

export async function runGuestSelfEvolution(ctx: GuestEvolution, narrative: string, messageId: number) {
  const { turns, advanceTurnCount, turnCountRef, lastUserInputRef, captureTurnSnapshot, runPlayerEvolutionPhase,
    runItemManagementPhase, reportSettlementFailure, settleGuestStory, runMemoryCompressionPhase, saves } = ctx;
  const mpSt = useMp.getState();
  if (mpSt.status !== 'connected' || mpSt.role !== 'player') return;
  const current = captureBackground();
  if (!current()) return;
  const turn = advanceTurnCount();
  // 来宾在「房主视角群像正文」上演化自己 → 必须用真名硬锚点：正向「你叫X，只更新X」比泛泛的负向
  // 约束强得多，否则 AI 会把别的同伴(尤其房主角色)用的技能/拿的物品当成"主角"的收获加到本来宾身上(技能泄漏 bug)。
  const myName = usePlayer.getState().profile.name || '主角';
  const others = Array.from(new Set([
    mpSt.room?.hostName,
    ...(mpSt.cards || []).map((c) => c?.snapshot?.name),
    ...(mpSt.seats || []).map((s) => s.name),
  ].filter((n): n is string => !!n && n !== myName)));
  const othersHint = others.length
    ? `本段是房主视角的群像叙事，里面的其他同伴（如 ${others.join('、')} 等）都不是你。`
    : '本段正文里除你之外出现的其他角色都不是你。';
  const selfRule = `\n\n【联机·只演化你自己】你本人操控的角色叫【${myName}】，你**只更新【${myName}】这一个角色及其物品**。${othersHint}他们的技能/天赋/物品/属性/成长一律与【${myName}】无关，**绝不要**加到【${myName}】身上；只有正文明确写到【${myName}】本人获得或成长时才更新。`;
  // 来宾的下一次提交也要等待本人结算。离开房间或房主已推进时，不把迟到结果存成新回合。
  const userInput = lastUserInputRef.current || '';
  const stillCurrent = () => {
    const room = useMp.getState();
    return current() && turnCountRef.current === turn && room.status === 'connected' && room.role === 'player' &&
      sameRoom(mpSt, room);
  };
  let settled = false;
  await turns.settle([
    async () => {
      await Promise.all([runPlayerEvolutionPhase(narrative + selfRule), runItemManagementPhase(narrative + selfRule)]);
      if (stillCurrent()) await settleGuestStory(turn, userInput, narrative, stillCurrent);
    },
  ], () => {
    if (!stillCurrent()) return;
    captureTurnSnapshot();
    settled = true;
    void saves.armGuest(turn, messageId, narrative);
  }, reportSettlementFailure, stillCurrent);
  if (!settled || !stillCurrent()) return;
  try { await runMemoryCompressionPhase(true); } catch { /* */ }   // 只压自己 B*
}
