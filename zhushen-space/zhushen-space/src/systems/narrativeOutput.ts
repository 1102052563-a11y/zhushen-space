import type { ChatMessage } from './chatMessage';
import type { MvuSource } from './mvu/narrative';
import { extractLeakedThinking, stripKillBlocks, stripLeakedThinking, stripVitalsBlocks, stripWorldSourceBlocks } from './stateApply';
import { stripStateBlocks } from './stateParser';
import { stripMvuUpdates } from './mvu/protocol';
import { isMvuStoryRefusal, storyRefusalReason } from './mvu/refusal';

export type NarrativeFilter = (text: string, view: 'prompt' | 'display') => string;
type FloorOwnership = (row: ChatMessage) => boolean;
export interface NarrativeTarget {
  id: number;
  ownsPreview?: FloorOwnership;
  /** 重放时 React 尚未挂上玩家楼，直接绑定这条行动。 */
  replayUser?: ChatMessage;
}

/** 细纲：剥掉编剧的 <剧情推演> 合理性思维链块（只作提升细纲质量的思考草稿，不进弹窗、不注入正文）。
   未闭合/未用该标签时原样返回（兜底：宁可让玩家看到也不误删细纲）。 */
export function stripOutlineThinking(s: string): string {
  return s.replace(/<剧情推演>[\s\S]*?<\/剧情推演>\s*/gi, '').replace(/^\s+/, '');
}
/** 细纲·流式弹窗展示：推演进行中（<剧情推演> 已开未闭）先显示空（弹窗转圈），闭合后只流式显示其后的细纲正文；
   没用推演标签则原样流式。避免玩家把编剧的思考草稿误当成细纲。 */
export function outlineStreamDisplay(raw: string): string {
  const close = raw.match(/<\/剧情推演>/i);
  if (close) return raw.slice((close.index ?? 0) + close[0].length).replace(/^\s+/, '');
  if (/<剧情推演>/i.test(raw)) return '';
  return raw;
}

/** 在消费恢复检查点前校验回复。纯空白或只有已闭合的思考块都不能产生一轮结算。 */
export function parseNarrativeReply(reply: string, mvu?: MvuSource) {
  const text = stripLeakedThinking(reply);
  const story = mvu ? stripKillBlocks(stripPrivateBlocks(stripMvuUpdates(text))) : text;
  if (!story?.trim()) throw new Error('模型未返回正文内容，请重试。');
  if (mvu && isMvuStoryRefusal(story)) {
    throw new Error(storyRefusalReason + '本次未另行请求变量，也未结算。可在「生成记录」查看原回复。');
  }
  return { text, think: extractLeakedThinking(reply) ?? undefined, ...(mvu ? { mvu } : {}) };
}

function stripPrivateBlocks(text: string) {
  return stripWorldSourceBlocks(stripVitalsBlocks(stripStateBlocks(text)));
}

/** 联机草稿、停止时的部分正文只生成显示文本，不碰正式回合的变量、掉落和重放缓存。 */
export function displayNarrative(text: string, filter: NarrativeFilter) {
  return stripPrivateBlocks(filter(stripKillBlocks(text), 'display'));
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
  return { content, evolution, raw: history === content ? undefined : history, think: parsed.think };
}

type Result = ReturnType<typeof finalizeNarrative>;

/** 预留楼层冲突时不能先发放奖励。实际提交数组时还要复核一次，保留异步加上的配图等字段。 */
export function validateNarrativeTarget(rows: readonly ChatMessage[], target: NarrativeTarget) {
  const existing = rows.at(-1)?.id === target.id ? rows.at(-1) : rows.find(row => row.id === target.id);
  if (existing && !target.ownsPreview?.(existing)) throw new Error('预留楼层已有其他内容，已停止本次结算。');
}

export function placeNarrative(
  rows: ChatMessage[], { id, ownsPreview }: NarrativeTarget, { content, raw, think }: Result,
  mvu?: ChatMessage['mvu'],
  previous?: Pick<ChatMessage, 'choices' | 'images'>,
): ChatMessage[] {
  const index = rows.at(-1)?.id === id ? rows.length - 1 : rows.findIndex(row => row.id === id);
  if (index < 0) return [...rows, { id, role: 'assistant', content, raw, think, ...(mvu ? { mvu } : {}),
    ...(previous ? { choices: previous.choices, images: previous.images } : {}) }];
  if (!ownsPreview?.(rows[index])) return rows;
  const next = rows.slice();
  next[index] = { ...rows[index], content, raw, think, mvu, narrativeDraft: undefined };
  return next;
}
