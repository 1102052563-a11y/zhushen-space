import type { StartupIntent } from './resumeFlag';
import type { ChatMessage } from './chatMessage';
import { readReturnedAction, type ReturnedAction } from './turnRecovery';
import { readRecalculation, readRegeneration } from './turnReplay';

type Replay = ReturnType<typeof readRegeneration>;
type Recalculation = ReturnType<typeof readRecalculation>;
type Recovery =
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'returned'; action: ReturnedAction }
  | { kind: 'draft'; action: ReturnedAction }
  | { kind: 'regen'; action: Replay }
  | { kind: 'revar'; data: Recalculation };

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 换世界后楼数从头开始，跨世界累计回合不应归零。旧版没有有效计数时才依赖对话。 */
export function startupCounters(rows: ChatMessage[], persisted: unknown, userCount?: number) {
  let lastId = 0, users = 0;
  for (const row of rows) {
    if (count(row.id)) lastId = Math.max(lastId, row.id);
    if (row.role === 'user') users++;
  }
  return { lastId, turn: Math.max(count(persisted) ? persisted : 0, count(userCount) ? userCount : 0, users) };
}

// 入场要先切换世界、恢复队伍和职业任务。普通草稿只有文字，重发会在出发前的世界结算。
const retryEntry = '请核对当前进度，再从世界卡重新进入。';

function replayDraft(data: Recalculation, before: number) {
  if (data.entry) return;
  const input = data.user?.raw ?? data.user?.content ?? data.input;
  if (input.trim()) return { turn: before + 1, input, images: data.user?.inputImages };
}

/** 自动撤销只归还输入。读取中断、仍有未完成回合或存档未写完时，重放也降为手动取回。 */
export function startupRecovery(intent: StartupIntent, before: number, allowReplay: boolean): Recovery {
  const { regen, revar, returned } = intent;
  if (intent.confirm && !intent.confirm())
    return { kind: 'error', message: '启动期间进度已切换，已取消恢复原行动。请重新载入当前进度。' };
  if (returned !== null) {
    const action = readReturnedAction(returned, before);
    if (action) return { kind: 'returned', action };
    return { kind: 'error', message: '恢复记录与本次对话不符，已取消重放。' };
  }
  if (regen !== null && revar !== null)
    return { kind: 'error', message: '检测到冲突的恢复记录，已取消自动重发和重算。' };
  try {
    if (regen !== null) {
      const action = readRegeneration(regen, before);
      if (allowReplay && !intent.blocked) return { kind: 'regen', action };
      if (action.entry) return { kind: 'error', message: '入场正文重新生成已暂停。' + retryEntry };
      return { kind: 'draft', action: { turn: before + 1, input: action.input, images: action.images } };
    }
    if (revar !== null) {
      const data = readRecalculation(revar, before);
      if (allowReplay && !intent.blocked) return { kind: 'revar', data };
      if (data.entry) return { kind: 'error', message: '入场变量重算已暂停。' + retryEntry };
      const action = replayDraft(data, before);
      return action ? { kind: 'draft', action } : { kind: 'error', message: '恢复过程已中断，未执行变量重算。' };
    }
  } catch {
    return { kind: 'error', message: '原行动记录损坏或与当前回合不符，已停止重放。' };
  }
  return { kind: 'none' };
}

interface Actions {
  active(): boolean;
  enter(): void;
  error(text: string): void;
  offer(action: ReturnedAction): void;
  restore(action: ReturnedAction): boolean;
  send(action: Replay, submitted: () => void): Promise<void>;
  recalculate(data: Recalculation, started: () => void): Promise<void>;
}

export async function executeStartupRecovery(ctx: Actions, recovery: Recovery, before: number) {
  if (!ctx.active() || recovery.kind === 'none') return;
  ctx.enter();
  switch (recovery.kind) {
    case 'error': return ctx.error(recovery.message);
    case 'returned': {
      const { action } = recovery;
      const restored = ctx.restore(action);
      if (!restored) ctx.offer(action);
      return ctx.error('第 ' + action.turn + ' 回合结算失败，已恢复到第 ' + before + ' 回合。' +
        (restored ? '行动已放回输入框，请检查后再发送。' : '已保留你正在编辑的内容。'));
    }
    case 'draft':
      ctx.offer(recovery.action);
      return ctx.error('为保护当前进度，已暂停自动重放。请检查后再发送原行动。');
    case 'regen': {
      let submitted = false;
      const { action } = recovery;
      try {
        await ctx.send(action, () => { submitted = true; });
        if (action.entry && !submitted && ctx.active()) ctx.error('入场行动未提交。' + retryEntry);
      } catch (error) {
        if (ctx.active()) ctx.error('重新生成未完成。' + String(error) + (action.entry && !submitted ? ' ' + retryEntry : ''));
      } finally {
        if (!submitted && !action.entry && ctx.active()) ctx.offer({ turn: before + 1, input: action.input, images: action.images });
      }
      return;
    }
    case 'revar': {
      let started = false;
      const { data } = recovery;
      try {
        await ctx.recalculate(data, () => { started = true; });
        // 有备份的重 Roll 拒绝时会恢复原结果并单独说明，不能覆盖该提示。
        if (data.entry && !started && !data.mvu?.reroll?.checkpoint && ctx.active())
          ctx.error('入场变量重算未启动。' + retryEntry);
      } catch (error) {
        if (!ctx.active()) return;
        const action = !started && replayDraft(data, before);
        if (action) ctx.offer(action);
        ctx.error('重算变量未完成。' + (error instanceof Error ? error.message : String(error)) +
          (data.entry && !started ? ' ' + retryEntry : ''));
      }
    }
  }
}
