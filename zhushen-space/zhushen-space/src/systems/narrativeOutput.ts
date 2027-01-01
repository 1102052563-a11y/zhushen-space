import { stripContinuityEcho } from './continuity/echo';
import type { ChatMessage } from './chatMessage';
import { mergeReturnDescription } from './settlementState';
import { stripLocalImages } from '../plugins/metheusRegex';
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
  landReceipt?: import('./landProposal').LandReceipt;
  /** 快照绑定原行动。pending 时玩家楼尚未排队，须同正文一起追加。 */
  replayUser?: { row: ChatMessage; pending: boolean };
}

/** 在消费恢复检查点前校验回复。纯空白或只有已闭合的思考块都不能产生一轮结算。 */
export function parseNarrativeReply(reply: string, mvu?: MvuSource, jointMvu = false) {
  if ((!mvu || mvuGuardMode() !== 'native') && isModelServiceError(reply)) throw Error(serviceErrorReason.story);
  // 多段规划可能逐段引用结算模板、分环目标。只让实际发布的正文参与验收与发奖。
  // 仅配对独立的规划标签。行内代码示例中的结束标签不应提早结束外层规划。
  const storyOnly=reply.replace(/(?<!\x60)<planning\b[^>]*>[\s\S]*?(?<!\x60)<\/planning\s*>/gi,'');
  const visible=stripContinuityEcho(stripLeakedThinking(storyOnly.replace(/<tucao\b[^>]*>[\s\S]*?<\/tucao\s*>/gi,
    note=>note.replace(/<(?=\/?(?:世界结算|state|upstore|system-warning|UpdateVariable)[\s>])/gi,'&lt;'))));
  const { text, dndChoices } = extractDndChoices(mvu ? visible : mergeReturnDescription(visible), jointMvu);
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

/** 入场流可能只发完时间栏和公示抬头就正常 stop。只拒绝整段都能确认为表头的回复，
 * 任一现场短句或对话均放行，不以篇幅、字符数或是否已经列出任务衡量剧情。 */
export function worldEntryHeaderOnly(action: string, parsedText: string) {
  if (!/^\s*【进入世界(?:\s*[:：]\s*[^】\r\n]+)?】(?:\s|$)/u.test(action)) return false;
  const visible = stripPrivateBlocks(stripLocalImages(stripKillBlocks(stripMvuUpdates(parsedText))));
  let header = false;
  for (const raw of visible.split(/\r?\n/)) {
    const line = raw.replace(/<[^<>]*>/g, '').replace(/[*_`\uFE0F]/g, '')
      .replace(/^[\s>#]+/, '').replace(/^[-+•]\s+/, '').trim();
    if (!line || /^[-—=]{3,}$/.test(line)) continue;
    if (/^【?时间结算(?:块)?(?:[｜|·]固定放开头)?】?$/.test(line)) {
      header = true;
      continue;
    }
    if (/^【\p{Extended_Pictographic}?\s*(?:轮回烙印|天启终端|圣光公证|冥灯铭文|圣域谕令|守望战报|曙光密讯|系统提示|世界播报|入场信息|世界信息)】$/u.test(line)) continue;
    if (/^[（(]?(?:投放时间|世界时间|乐园时间|当前时间|当前世界|世界名称|所属乐园|所属归属|契约者人数|任务期限|剩余时间|临界|态势)(?:[（(][^）)]*[）)])?\s*[:：][^。！？“”「」]*。?$/u.test(line)) {
      header = true;
      continue;
    }
    return false;
  }
  return header;
}

/** 联机草稿、停止时的部分正文只生成显示文本，不碰正式回合的变量、掉落和重放缓存。 */
export function displayNarrative(text: string, filter: NarrativeFilter) {
  return stripPrivateBlocks(filter(stripLocalImages(stripKillBlocks(extractDndChoices(stripContinuityEcho(text, true)).text)), 'display'));
}

/** 状态指令只交给 commit 一次。历史保留美化前的正文，演化仍需读取体力与世界数据。 */
export function finalizeNarrative(
  parsed: ReturnType<typeof parseNarrativeReply>, filter: NarrativeFilter, commit: (text: string) => string,
) {
  const loot = commit(parsed.text);
  // 原稿只保留一份，供补图和历史视图使用。画面描述不要进入演化、记忆或可见正文。
  const original = stripKillBlocks(parsed.mvu ? stripPrivateBlocks(stripMvuUpdates(parsed.text)) : parsed.text);
  const text = stripLocalImages(original);
  const evolution = stripStateBlocks(filter(text, 'prompt')).replace(/<击杀结算>[\s\S]*?<\/击杀结算>/gi, '').trimEnd();
  const content = stripPrivateBlocks(filter(text, 'display')) + loot;
  const history = stripPrivateBlocks(original) + loot;
  return { content, evolution, raw: history === content ? undefined : history, think: parsed.think,
    ...(parsed.dndChoices && { dndChoices: parsed.dndChoices }) };
}

type Result = ReturnType<typeof finalizeNarrative>;

function canAppendPair(rows: readonly ChatMessage[], user: ChatMessage, replyId: number) {
  return user.role === 'user' && user.id + 1 === replyId && !rows.some(row => row.id >= user.id);
}

/** 预留楼层冲突时不能先发放奖励。实际提交数组时还要复核一次，保留异步加上的配图等字段。 */
export function validateNarrativeTarget(rows: readonly ChatMessage[], target: NarrativeTarget) {
  if (target.replayUser?.pending) {
    if (!canAppendPair(rows, target.replayUser.row, target.id)) throw new Error('重算楼层已被占用，已停止本次结算。');
    return;
  }
  const existing = rows.at(-1)?.id === target.id ? rows.at(-1) : rows.find(row => row.id === target.id);
  if (existing && !target.ownsPreview?.(existing)) throw new Error('预留楼层已有其他内容，已停止本次结算。');
}

export function placeNarrative(
  rows: ChatMessage[], { id, ownsPreview, replayUser }: NarrativeTarget, { content, raw, think, dndChoices }: Result,
  mvu?: ChatMessage['mvu'],
  previous?: Pick<ChatMessage, 'images'>,
  settlementReceipt?: ChatMessage['settlementReceipt'],
): ChatMessage[] {
  const user = replayUser?.pending ? replayUser.row : undefined;
  if (user && !canAppendPair(rows, user, id)) return rows;
  const index = user ? -1 : rows.at(-1)?.id === id ? rows.length - 1 : rows.findIndex(row => row.id === id);
  if (index < 0) {
    const reply: ChatMessage = { id, role: 'assistant', content, raw, think, ...(mvu ? { mvu } : {}), ...(dndChoices && { dndChoices }),
      ...(previous ? { images: previous.images } : {}), ...(settlementReceipt ? { settlementReceipt } : {}) };
    return user ? [...rows, user, reply] : [...rows, reply];
  }
  if (!ownsPreview?.(rows[index])) return rows;
  const next = rows.slice();
  next[index] = { ...rows[index], content, raw, think, mvu, narrativeDraft: undefined, ...(dndChoices && { dndChoices }),
    ...(settlementReceipt ? { settlementReceipt } : {}) };
  return next;
}
