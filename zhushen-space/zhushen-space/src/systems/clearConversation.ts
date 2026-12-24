import { isDesktop } from '../platform';
import { sqlite } from '../platform/sqlite';
import { replaceProgress } from './backgroundTasks';
import { commitChatRestore, committedChatVersion, suspendChatUntilReload } from './chatDb';
import type { ChatMessage } from './chatMessage';
import { readMessageWindow, WINDOW_SIZE } from './messageWindow';
import { saveSlot, UNDO_ID } from './saveManager';
import type { TurnManager } from './turnManager';
import type { useConversation } from './useConversation';
import type { useTurnSaves } from './useTurnSaves';
import { clearWebConversation, WebRestoreIncomplete } from './webRestore';

interface Session {
  turns: TurnManager;
  saves: Pick<ReturnType<typeof useTurnSaves>, 'beforeChange' | 'reset'>;
  conversation: Pick<ReturnType<typeof useConversation>,
    'page' | 'messages' | 'captureClear' | 'ready' | 'sending' | 'expanding' | 'dirtyTail'>;
  turn: number;
  currentTurn(): number;
  blocked: boolean;
  pending(): boolean;
  reset(): void;
}

const changed = '对话或回合已变化，请取消后重新确认。';

async function completeVersion(rows: ChatMessage[]) {
  const expected = committedChatVersion();
  // 短档也必须以本页已提交的版本为准，不能把另一标签页改过的同编号楼层当作原文。
  if (expected) return readMessageWindow({ expected, limit: 1, countUsers: false });
  // 旧库首次全量读取可能没有版本。按窗口逐楼核对，之后的每一页沿用第一次读到的版本。
  let page;
  for (let start = 0; start < rows.length;) {
    page = await readMessageWindow({ expected: page?.version, start, limit: WINDOW_SIZE, countUsers: false });
    if (page.total !== rows.length || !page.rows.length ||
        page.rows.some((row, index) => JSON.stringify(row) !== JSON.stringify(rows[start + index]))) {
      throw new Error(changed);
    }
    start += page.rows.length;
  }
  if (!page) throw new Error(changed);
  return page;
}

/** 对话框打开时固定目标。同一窗口重试只重写它自己的清空前恢复档。 */
export function createConversationClear(ctx: Session) {
  const { turns, saves, conversation, turn } = ctx;
  const { messages, page } = conversation;
  const count = page?.total ?? messages.length;
  const activity = turns.snapshot();
  const clearBlocked = !count || ctx.blocked || turns.busy || activity.generating || activity.settling ||
    !conversation.ready || conversation.sending || conversation.expanding || conversation.dirtyTail;
  let backupId: string | null = null;

  async function handleClearConversation() {
    if (clearBlocked || turns.busy || turns.isSettling() || ctx.pending()) {
      throw new Error('请先结束当前操作，再清空对话。');
    }
    const target = conversation.captureClear(messages, page);
    const current = () => target.current() && !turns.isSettling() && !ctx.pending() && turn === ctx.currentTurn();
    if (!current()) throw new Error(changed);
    return turns.run('clear', async () => {
      if (!await saves.beforeChange()) throw new Error('请先完成本回合存档，再清空对话。');
      if (!current()) throw new Error(changed);

      // saveSlot 对分页数组按已提交版本保存整局和上一回合，不需要先展开历史。
      const version = isDesktop() ? undefined : page ?? await completeVersion(messages);
      if (!current() || (version && (version.total !== count || version.rows.at(-1)?.id !== messages.at(-1)?.id))) {
        throw new Error(changed);
      }
      let backup: string;
      try {
        backup = await saveSlot(backupId, '清空对话前 · 第 ' + turn + ' 回合', messages);
        backupId = backup;
      } catch (error) {
        console.warn('[Save] 清空前备份失败', error);
        throw new Error('恢复档保存失败，对话已保留。请检查存储空间后重试。');
      }
      if (!current()) throw new Error(changed);

      await replaceProgress(async () => {
        try {
          await commitChatRestore([], () => {
            if (!current()) throw new Error(changed);
            if (version) return clearWebConversation(backup, UNDO_ID, version, current);
            // SQLite 的恢复事务允许只替换聊天与回退点，不改状态、归档或图片库。
            return sqlite<void>({ op: 'restore', messages: [], changes: {}, keepUndo: false });
          });
        } catch (error) {
          if (error instanceof WebRestoreIncomplete) {
            suspendChatUntilReload();
            window.dispatchEvent(new CustomEvent('lunhui:restore-incomplete', { detail: error.message }));
            throw error;
          }
          console.warn('[Save] 清空对话未提交', error);
          throw new Error('未能清空对话，原记录已保留。请检查存储空间和其他游戏窗口后重试。');
        }
        target.installEmpty();
        saves.reset();
        turns.acknowledge();
        ctx.reset();
      });
    });
  }

  return { clearBlocked, handleClearConversation };
}
