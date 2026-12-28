import type { ChatMessage } from './chatMessage';
import type { DiceMode } from './diceEngine';
import { stripCheckTags } from './autoDiceDetect';
import { lastRow } from './recentNarrative';

/** 只读已显示的最近两楼正文。草稿、思维链和变量块不作为事件证据。 */
export function storyContext(rows: readonly ChatMessage[]) {
  const parts: string[] = [];
  for (let i = rows.length - 1; i >= 0 && parts.length < 2; i--) {
    const row = rows[i];
    if (row.role !== 'assistant' || row.narrativeDraft) continue;
    const visible = row.content.replace(/<(think|UpdateVariable|检定结果)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (visible) parts.unshift(visible.slice(parts.length ? -250 : -650));
  }
  return parts.join('\n');
}

function actionKey(text: string) {
  return stripCheckTags(text).replace(/\s+/gu, '').replace(/[。！？!?.，,；;、]+$/gu, '');
}

/** 只约束连续失败后的同文重试。有新行动、附件或角色条件变化时恢复正常检定。 */
export function repeatsFailedCheck(rows: readonly ChatMessage[], text: string, images: string[], mode: DiceMode,
  actorKey: () => string) {
  const prior = lastRow(rows, row => row.role === 'user');
  if (!prior?.dice?.length) return false;
  const key = actionKey(text);
  if (!key || key !== actionKey(prior.raw ?? prior.content)) return false;
  const originals = prior.inputImages ?? [];
  if (originals.length !== images.length || images.some((url, i) => url !== originals[i])) return false;
  return prior.dice.some(card => card.mode === mode && card.story?.dice.length && !card.story.success &&
    !!card.storyActorKey && card.storyActorKey === actorKey());
}
