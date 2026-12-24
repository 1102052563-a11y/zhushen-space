import { flushDesktopWrites } from '../platform/storageLifecycle';
import { materializeStoryImages } from '../platform/storyImages';
import { useMp } from '../store/multiplayerStore';
import { resolveApiChain, useSettings, type TextGenPreset } from '../store/settingsStore';
import { apiDebugLog } from './apiDebugLog';
import type { ChatMessage } from './chatMessage';
import { narrativeCheckpoints, isNarrativeDraft, validateNarrative, type NarrativeMeta } from './narrativeCheckpoint';
import type { NarrativeRequest } from './narrativeGeneration';
import { attachImagesToLastUser } from './narrativeRequest';
import { NarrativeTimer } from './narrativeTiming';
import type { TurnManager } from './turnManager';
import { findMvuPrompt, isSeparateMvuPrompt } from './mvu/narrative';
import { mvuRoutes, splitMvuRequest } from './mvu/request';

type Preset = TextGenPreset | undefined;
interface Conversation {
  turns: TurnManager;
  rows(): ChatMessage[];
  turn(): number;
  ready(): boolean;
  ensureFull(): Promise<boolean>;
}

export interface Recovery extends Conversation {
  owns(meta: NarrativeMeta): boolean;
  paged(): boolean;
  ensureBuiltins(): Promise<void>;
  resolveActivePreset(settings: ReturnType<typeof useSettings.getState>): Preset;
  setNarrative(meta?: NarrativeMeta): void;
  setMessages(update: (rows: ChatMessage[]) => ChatMessage[]): void;
  setError(message: string): void;
  start(input: string, floorId: number): void;
  request(options: NarrativeRequest): Promise<unknown>;
}

function requireReady(ctx: Conversation) {
  if (!ctx.ready() || ctx.turns.isSettling()) throw Error('请等待当前任务结束后再试。');
  if (useMp.getState().status === 'connected') throw Error('请先退出联机，再恢复单机回合。');
}

// 领取检查点后修订号已更新，验证失败也须用新修订号重试或放弃。当前回合号以本局进度为准。
export async function resumeCheckpoint(ctx: Recovery, pending: NarrativeMeta) {
  const { turns } = ctx;
  requireReady(ctx);
  if (turns.busy) throw Error('请等待当前任务结束后再试。');
  const timing = new NarrativeTimer();
  await turns.run('recover', async () => {
    turns.resumePhases();
    const active = turns.phaseGuard();
    const turnAtStart = ctx.turn();
    const record = turns.snapshot().unfinished;
    function reportFailure(signal: AbortSignal, message: string) {
      if (!signal.aborted && active() && ctx.ready() && ctx.turn() === turnAtStart) ctx.setError(message);
    }
    let ticket = pending;
    function requireTicket() {
      if (!ctx.owns(ticket) || turnAtStart !== ctx.turn() || record !== turns.snapshot().unfinished) {
        throw Error('当前回合或检查点已变化，未继续生成。');
      }
    }
    const verify = (turn: number) => {
      requireReady(ctx);
      requireTicket();
      // 普通正文先标记结算、再提交检查点。原生提交失败仍可凭有效检查点重试，已发表正文由 validateNarrative 拦截。
      if (!active() || turn !== turnAtStart ||
          (record && (record.turn !== turn || record.inputId !== pending.anchorId))) {
        throw Error('本回合已停止或当前行动已变化，未继续生成。');
      }
    };
    requireTicket();
    if (ctx.paged() && !await ctx.ensureFull()) return;
    await ctx.ensureBuiltins();
    const settings = useSettings.getState();
    const preset = ctx.resolveActivePreset(settings);
    if ((preset?.name ?? '').trim() !== pending.presetName) {
      throw Error('请先切回原来的正文预设。');
    }

    await flushDesktopWrites();
    verify(pending.turnCount);
    const checkpoint = await narrativeCheckpoints.claim(pending);
    requireTicket();
    ticket = checkpoint.meta;
    ctx.setNarrative(checkpoint.meta);
    const s = checkpoint.snapshot;
    verify(s.turnCount);
    const input = validateNarrative(checkpoint, ctx.rows(), ctx.turn(), preset?.name ?? '');
    const prompt = findMvuPrompt(s.messages);
    const text = resolveApiChain('text', settings.textUseSharedApi ? settings.api : settings.textApi);
    const routes = prompt ? mvuRoutes(isSeparateMvuPrompt(prompt), text) : undefined;
    const apiChain = routes?.story ?? text;
    if (!apiChain[0]?.baseUrl || !apiChain[0]?.apiKey) throw Error('请先配置正文生成接口。');
    const { story, mvuUpdate, mvuWorld, mvuOriginal } = splitMvuRequest(s.messages, s.userText, routes?.update);
    const [restored] = await materializeStoryImages([{ inputImages: input.inputImages }]);
    verify(s.turnCount);
    validateNarrative(checkpoint, ctx.rows(), ctx.turn(), preset?.name ?? '');
    const outMessages = attachImagesToLastUser(story, restored.inputImages);
    await turns.generate(async ac => {
      turns.beginTurn(s.turnCount, s.anchorId);
      ctx.start(s.userText, s.floorId);
      const narrLogId = apiDebugLog.push('📖 正文 · 中断重试', story);
      try {
        await ctx.request({ ac, apiChain, preset, outMessages, useStream: s.stream, mvu: !!prompt, mvuUpdate, mvuWorld, mvuOriginal,
          prefilledOpenThink: s.prefilledOpenThink, isOutline: false, narrateOnly: false, narrLogId, checkpoint, timing });
      } catch (error) {
        const message = error instanceof Error ? error.message : '正文重试失败';
        apiDebugLog.finish(narrLogId, message, false, undefined, { timing: timing.finish(ac.signal.aborted) });
        reportFailure(ac.signal, message);
      }
    });
  });
}

// 只在原生事务成功后移除对应的预览。放弃过期的检查点不能清除另一回合的中断提示。
export async function discardCheckpoint(ctx: Recovery, pending: NarrativeMeta) {
  const { turns } = ctx;
  if (!ctx.ready() || turns.isSettling()) return;
  await turns.run('recover', async () => {
    const record = turns.snapshot().unfinished;
    const turn = ctx.turn();
    const current = () => ctx.ready() && ctx.owns(pending) && ctx.turn() === turn && record === turns.snapshot().unfinished;
    if (!current()) return;
    if (ctx.paged() && !await ctx.ensureFull()) return;
    if (!current()) return;
    await narrativeCheckpoints.discard(pending);
    if (!current()) return;
    const last = ctx.rows().at(-1);
    const ownsLast = last && ((last.role === 'user' && last.id === pending.anchorId) || isNarrativeDraft(last, pending));
    ctx.setMessages(rows => rows.filter(m => !isNarrativeDraft(m, pending)));
    ctx.setNarrative();
    if (!ownsLast || record !== turns.snapshot().unfinished || (record && (record.turn !== ctx.turn() ||
        record.inputId !== pending.anchorId || record.turn !== pending.turnCount))) return;
    ctx.setError('');
    if (record) turns.acknowledge();
  });
}

// 开局没有回退点，只有尚未结算且沿用原始玩家楼层时，才能原地重试。
export async function retryInterruptedOpening(ctx: Conversation & {
  beforeChange(): Promise<boolean>;
  retry(opening: ChatMessage): Promise<unknown>;
}) {
  const { turns } = ctx;
  await turns.run('recover', async () => {
    const record = turns.snapshot().unfinished;
    if (record?.phase !== 'generation' || record.turn !== 1 || !ctx.ready() || turns.isSettling()) return;
    turns.resumePhases();
    const active = turns.phaseGuard();
    if (!await ctx.ensureFull() || !await ctx.beforeChange()) return;
    const [opening, preview, extra] = ctx.rows();
    if (!active() || !ctx.ready() || record !== turns.snapshot().unfinished || ctx.turn() !== 1 || useMp.getState().status === 'connected' ||
        opening?.role !== 'user' || opening.id !== record.inputId || extra || (preview && preview.role !== 'assistant')) return;
    await ctx.retry(opening);
  });
}
