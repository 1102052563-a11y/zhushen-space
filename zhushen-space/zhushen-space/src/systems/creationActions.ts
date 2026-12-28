import { flushSync } from 'react-dom';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { captureBackground } from './backgroundTasks';
import type { CreationData } from './characterCreation';
import type { ChatMessage } from './chatMessage';
import { retryInterruptedOpening } from './interruptedTurn';
import { clearNarrativeHtmlCache } from './narrativeHtml';
import type { NarrativeState } from './narrativeState';
import { autoGenMissingAttrs, ensureNpcLuck, ensureNpcVitalsCap } from './narrativeVitals';
import { parseArenaArray } from './parseArenaArray';
import { clearReplay } from './resumeFlag';
import { clearProgress } from './saveManager';
import { clearTurnChanges } from './turnChanges';
import type { TurnManager } from './turnManager';
import type { createTurnSaves } from './turnSaves';

interface CreationContext {
  turns: TurnManager;
  saves: Pick<ReturnType<typeof createTurnSaves>, 'beforeChange' | 'reset'>;
  state: Pick<NarrativeState, 'turnCountRef' | 'invalidateReplay' | 'lastUserInputRef'>;
  messagesRef: { current: ChatMessage[] };
  msgId: { current: number };
  hydrated(): boolean;
  pending(): boolean;
  ensureFull(): Promise<boolean>;
  resetSession(): void;
  enter(): void;
  setMessages(rows: ChatMessage[]): void;
  setGenError(message: string): void;
  callApi(text: string, history: ChatMessage[], options: { anchorId: number; retryOpening?: boolean }): Promise<unknown>;
}

async function genCreationItems(prompt: string, ctx: CreationData, signal?: AbortSignal) {
  const generation = await import('./creationGeneration');
  return generation.genCreationItems(prompt, ctx, parseArenaArray, signal);
}

async function genCreationCompanions(prompt: string, ctx: CreationData, signal?: AbortSignal) {
  const generation = await import('./creationGeneration');
  return generation.genCreationCompanions(prompt, ctx, parseArenaArray, signal);
}

async function prepare(data: CreationData) {
  const creation = await import('./creationSession').catch(() => {
    throw Error('未能加载角色创建模块，已保留上一局进度。请重试。');
  });
  return creation.prepareCreation(data, useSettings.getState().customOpening);
}

export function createCreationActions(ctx: CreationContext) {
  const { turns, saves, messagesRef, msgId, state } = ctx;
  const turn = () => state.turnCountRef.current;
  const rows = () => messagesRef.current;
  const online = () => useMp.getState().status === 'connected';
  const working = () => turns.isSettling();

  function requireReady() {
    if (!ctx.hydrated()) throw Error('还在读取上次游戏进度，请稍后再试。');
    if (online()) throw Error('请先退出联机房间，再开始新游戏。');
    if (working()) throw Error('请等待当前回合结束，再开始新游戏。');
    if (ctx.pending()) throw Error('上一局还有可恢复的正文，请先取消创角，选择恢复或放弃。');
  }

  async function confirmCreation(data: CreationData) {
    const started = await turns.run('create', async () => {
      requireReady();
      const current = captureBackground();
      const previous = turn(), record = turns.snapshot().unfinished;
      if (!await ctx.ensureFull()) throw Error('未能完整读取上次对话，已取消开局。请重试。');
      const history = rows();
      const plan = await prepare(data);
      if (!await saves.beforeChange()) {
        throw Error('上一局尚未保存，请先返回游戏检查存储空间或手动保存进度。');
      }
      // 加载模块、展开长对话和等待写盘期间，原来的进度可能已经被替换或停止。
      requireReady();
      if (!current() || history !== rows() || previous !== turn() || record !== turns.snapshot().unfinished) {
        throw Error('上次游戏进度已变化，已取消开局。请重新确认。');
      }
      try {
        await clearProgress(); // 存档系统负责先归档上一局，归档失败时不清进度。
      } catch (error) {
        throw Error('未能安全保存或清理上一局进度，已停止开局。请检查本机存储后重试。' + String(error));
      }

      ctx.resetSession();
      state.invalidateReplay();
      state.lastUserInputRef.current = '';
      clearNarrativeHtmlCache();
      clearTurnChanges();
      clearReplay();
      turns.acknowledge();
      saves.reset();
      state.turnCountRef.current = 0;
      useMisc.getState().setTurnCount(0);
      messagesRef.current = [];
      plan.initialize(() => {
        autoGenMissingAttrs();
        ensureNpcLuck();
        ensureNpcVitalsCap();
      });
      const opening: ChatMessage = { id: 1, role: 'user', content: plan.opening };
      msgId.current = opening.id;
      ctx.setGenError('');
      flushSync(() => {
        ctx.enter();
        ctx.setMessages([opening]);
      });
      await ctx.callApi(opening.content, [], { anchorId: opening.id });
    });
    if (!started) throw Error('请等待当前操作结束，再开始新游戏。');
  }

  async function retryOpening() {
    try {
      await retryInterruptedOpening({
        turns, rows, turn, ensureFull: ctx.ensureFull,
        ready: () => ctx.hydrated() && !ctx.pending() && !working() && !online(),
        async beforeChange() {
          const history = rows();
          return await saves.beforeChange() && history === rows();
        },
        retry(opening) {
          flushSync(() => ctx.setMessages([opening]));
          return ctx.callApi(opening.raw || opening.content, [], { retryOpening: true, anchorId: opening.id });
        },
      });
    } catch (error) {
      ctx.setGenError('开局重试失败。' + String(error instanceof Error ? error.message : error));
    }
  }

  return { confirmCreation, retryOpening, genCreationItems, genCreationCompanions };
}
