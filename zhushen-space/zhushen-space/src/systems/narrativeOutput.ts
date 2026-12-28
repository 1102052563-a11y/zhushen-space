import type { ChatMessage } from './chatMessage';
import { extractDndChoices } from './dndChoices';
import type { MvuSource } from './mvu/narrative';
import { extractLeakedThinking, stripKillBlocks, stripLeakedThinking, stripVitalsBlocks, stripWorldSourceBlocks } from './stateApply';
import { stripStateBlocks } from './stateParser';
import { stripMvuUpdates } from './mvu/protocol';
import { mvuGuardMode } from './mvu/guardMode';
import { isModelServiceError, serviceErrorReason } from './completionStatus';
import { isModelDisclaimer, isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';

export type NarrativeFilter = (text: string, view: 'prompt' | 'display') => string;
type FloorOwnership = (row: ChatMessage) => boolean;
export interface NarrativeTarget {
  id: number;
  ownsPreview?: FloorOwnership;
  /** 重放时 React 尚未挂上玩家楼，直接绑定这条行动。 */
  replayUser?: ChatMessage;
}

/** 在消费恢复检查点前校验回复。纯空白或只有已闭合的思考块都不能产生一轮结算。 */
export function parseNarrativeReply(reply: string, mvu?: MvuSource, jointMvu = false) {
  if ((!mvu || mvuGuardMode() !== 'native') && isModelServiceError(reply)) throw Error(serviceErrorReason.story);
  const { text, dndChoices } = extractDndChoices(stripLeakedThinking(reply), jointMvu);
  const story = mvu ? stripKillBlocks(stripPrivateBlocks(stripMvuUpdates(text))) : text;
  if (!story?.trim()) throw new Error('模型未返回正文内容，请重试。');
  if (mvu ? mvuGuardMode() !== 'native' && isMvuStoryRefusal(story) : isModelDisclaimer(story)) {
    throw new Error(storyRefusalReason + '本次未另行请求变量，也未结算。可在「生成记录」查看原回复。');
  }
  return { text, think: extractLeakedThinking(reply) ?? undefined, ...(mvu ? { mvu } : {}), ...(dndChoices && { dndChoices }) };
}

function stripPrivateBlocks(text: string) {
  const strip = (body: string) => stripWorldSourceBlocks(stripVitalsBlocks(stripStateBlocks(body)));
  if (!text.includes('```')) return strip(text);
  // 4c 会在开头放空的 text 块，并在末尾用另一块包住状态。其他格式保留原本就空的示例。
  const fences = /^[ \t]{0,3}```(xml|json|text)?[ \t]*\r?\n([\s\S]*?)^[ \t]{0,3}```[ \t]*\r?$/gim;
  return strip(text.replace(fences, (block, lang: string | undefined, body: string) => {
    if (!body.trim()) return lang?.toLowerCase() === 'text' ? '' : block;
    if (/^\s*<世界结算>[\s\S]*<\/世界结算>\s*$/.test(body)) return body.trim() + '\n';
    return strip(body).trim() ? block : '';
  }));
}

/** 联机草稿、停止时的部分正文只生成显示文本，不碰正式回合的变量、掉落和重放缓存。 */
export function displayNarrative(text: string, filter: NarrativeFilter) {
  return stripPrivateBlocks(filter(stripKillBlocks(extractDndChoices(text).text), 'display'));
}

/** 状态指令只交给 commit 一次。历史保留美化前的正文，演化仍需读取体力与世界数据。 */
export function finalizeNarrative(
  parsed: ReturnType<typeof parseNarrativeReply>, filter: NarrativeFilter, commit: (text: string) => string,
) {
  const loot = commit(parsed.text);
  const text = stripKillBlocks(parsed.mvu ? stripPrivateBlocks(stripMvuUpdates(parsed.text)) : parsed.text);
  const evolution = stripStateBlocks(filter(text, 'prompt')).replace(/<击杀结算>[\s\S]*?<\/击杀结算>/gi, '').trimEnd();
  const content = stripPrivateBlocks(filter(text, 'display')) + loot;
  const history = stripPrivateBlocks(text) + loot;
  return { content, evolution, raw: history === content ? undefined : history, think: parsed.think,
    ...(parsed.dndChoices && { dndChoices: parsed.dndChoices }) };
}

type Result = ReturnType<typeof finalizeNarrative>;

/** 预留楼层冲突时不能先发放奖励。实际提交数组时还要复核一次，保留异步加上的配图等字段。 */
export function validateNarrativeTarget(rows: readonly ChatMessage[], target: NarrativeTarget) {
  const existing = rows.at(-1)?.id === target.id ? rows.at(-1) : rows.find(row => row.id === target.id);
  if (existing && !target.ownsPreview?.(existing)) throw new Error('预留楼层已有其他内容，已停止本次结算。');
}

export function placeNarrative(
  rows: ChatMessage[], { id, ownsPreview }: NarrativeTarget, { content, raw, think, dndChoices }: Result,
  mvu?: ChatMessage['mvu'],
  previous?: Pick<ChatMessage, 'images'>,
  settlementReceipt?: ChatMessage['settlementReceipt'],
): ChatMessage[] {
  const index = rows.at(-1)?.id === id ? rows.length - 1 : rows.findIndex(row => row.id === id);
  if (index < 0) return [...rows, { id, role: 'assistant', content, raw, think, ...(mvu ? { mvu } : {}), ...(dndChoices && { dndChoices }),
    ...(previous ? { images: previous.images } : {}), ...(settlementReceipt ? { settlementReceipt } : {}) }];
  if (!ownsPreview?.(rows[index])) return rows;
  const next = rows.slice();
  next[index] = { ...rows[index], content, raw, think, mvu, narrativeDraft: undefined, ...(dndChoices && { dndChoices }),
    ...(settlementReceipt ? { settlementReceipt } : {}) };
  return next;
}
