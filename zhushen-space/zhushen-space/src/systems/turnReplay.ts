import { readEntryReplay, type EntryReplay } from './worldEntryReplay';
import { readLandReceipt, type LandReceipt } from './landProposal';
import type { ChatMessage } from './chatMessage';
import { readRollHistory } from './mvu/rerollFeedback';
import { readRetry } from './mvu/moduleRetry';
import { validRerollSlot } from './mvu/rerollRecovery';
import { completeEvolutionCommands } from './evolutionRequest';
import type { AutoDiceOut } from './autoDice';
import type { MvuBaseline, MvuReroll } from './mvu/narrative';
import type { rollGemDrops } from './gemDrop';
import type { TurnPoint } from './turnRecovery';
import { PENDING_REGEN_KEY, PENDING_REVAR_KEY, stageReplay, type ReplayReceiver } from './resumeFlag';

// 旧版重发记录就是玩家输入，可能恰好是一段 JSON。用独立前缀识别新记录。
const REGEN_TAG = '\0turn-regen:1\n';
type Action = { input: string; entry?: EntryReplay; images?: string[]; decision?: AutoDiceOut };
type PlayerRow = Pick<ChatMessage, 'content' | 'raw' | 'inputImages' | 'dice' | 'diceBlock'>;
type Recalculation = {
  entry?: EntryReplay;
  input: string; // 当时传给模型的文本，供变量和记忆系统使用
  narrative: string;
  mvu?: { pending?: string; update?: string; world?: string; reroll?: MvuReroll; replayRecent?: string;
    context?: MvuBaseline['context']; storyIndices?: readonly number[]; teamReply?: string };
  landReceipt?: LandReceipt;
  drops: ReturnType<typeof rollGemDrops>;
  user?: PlayerRow;
  point?: TurnPoint;
};

function checkTurn(turn: number, before: number) {
  if (!Number.isSafeInteger(turn) || turn < 1 || turn !== before + 1) {
    throw Error('回退点与原行动回合不符，已停止重放。');
  }
}

function checkImages(images: unknown) {
  if (images !== undefined && (!Array.isArray(images) || images.some(url => typeof url !== 'string' || !url))) {
    throw Error('原行动的附件记录不完整。');
  }
}

function checkAction(action: Action) {
  if (typeof action?.input !== 'string' || !action.input.trim()) throw Error('找不到可重新生成的上一条输入。');
  checkImages(action.images);
  const { input, images, decision } = action;
  const entry = action.entry ? {entry:readEntryReplay(action.entry, input)} : {};
  if (decision === undefined) return { input, images, ...entry };
  if (typeof decision?.block !== 'string' || !Array.isArray(decision.cards) ||
      decision.cards.some(card => !card || typeof card !== 'object') ||
      (decision.cards.length && !decision.block.trim())) throw Error('原行动的检定记录不完整。');
  return { input, images, decision, ...entry };
}

/** 旧档只保留了骰卡。根据当时的成败和骰点补回说明，绝不重新计算。 */
function frozenDecision(user: ChatMessage): AutoDiceOut | undefined {
  const cards = user.dice ?? [];
  if (user.diceBlock !== undefined) return { block: user.diceBlock, cards };
  if (!cards.length) return;
  const block = cards.map(c => {
    const verdict = c.story?.outcome ?? c.level;
    const detail = c.story?.consequence || c.consequences?.join('，') || '';
    return `<检定结果>${c.actorName}（${c.attrLabel}）${c.mode} 掷出 ${c.chosen}，${verdict}。${detail}</检定结果>`;
  }).join('\n');
  return { block: block + '\n请遵守原检定结果。', cards };
}

/** 重新生成沿用检定。仅将原行动重新应用展示和提示词正则，分开传递骰卡和原始检定块。 */
export function stageRegeneration(turn: number, user: ChatMessage | undefined, receive?: ReplayReceiver, entry?: EntryReplay) {
  if (user?.role !== 'user') throw Error('找不到可重新生成的上一条输入。');
  if (entry && entry.id !== user.id) throw Error('入场卡与原行动楼层不符。');
  const action = checkAction({ entry, input: user.raw ?? user.content, images: user.inputImages, decision: frozenDecision(user) });
  return stageReplay(PENDING_REGEN_KEY, REGEN_TAG + JSON.stringify({ turn, ...action }), receive);
}

export function readRegeneration(value: string, before: number): Action {
  if (!value.startsWith(REGEN_TAG)) return checkAction({ input: value });
  const action = JSON.parse(value.slice(REGEN_TAG.length));
  checkTurn(action?.turn, before);
  return checkAction(action);
}

// 仅重建用户楼所需字段。旧消息的 id、角色、内部草稿标记不应跨回退点传递。
function playerRow(user: PlayerRow): PlayerRow {
  if (typeof user?.content !== 'string' || (user.raw !== undefined && typeof user.raw !== 'string') ||
      (user.diceBlock !== undefined && typeof user.diceBlock !== 'string') ||
      (user.dice !== undefined && (!Array.isArray(user.dice) || user.dice.some(card => !card || typeof card !== 'object')))) {
    throw Error('原行动的显示记录不完整。');
  }
  checkImages(user.inputImages);
  const { content, raw, inputImages, dice, diceBlock } = user;
  return { content, raw, inputImages, dice, diceBlock };
}

export function stageRecalculation(turn: number, user: ChatMessage | undefined, data: Omit<Recalculation, 'user'>,
  receive?: ReplayReceiver) {
  if (user?.role !== 'user') throw Error('无法匹配本回合的玩家行动。');
  if (data.entry) {
    if (data.entry.id !== user.id) throw Error('入场卡与原行动楼层不符。');
    readEntryReplay(data.entry, user.raw ?? user.content);
    readEntryReplay(data.entry, data.input);
  }
  readTeamReply(data.mvu?.teamReply);
  readLandReceipt(data.landReceipt, turn);
  return stageReplay(PENDING_REVAR_KEY, JSON.stringify({ ...data, turn, user: playerRow(user) }), receive);
}

function readReroll(value: MvuReroll | undefined): MvuReroll | undefined {
  if (!value) return;
  const { code, content, raw, think, images } = value;
  if (typeof code !== 'string' || !code || typeof content !== 'string' ||
      (raw !== undefined && typeof raw !== 'string') || (think !== undefined && typeof think !== 'string') ||
      (images !== undefined && (!Array.isArray(images) || images.some(im => typeof im?.url !== 'string' || typeof im.anchor !== 'string')))) {
    throw Error('MVU 重 Roll 的原楼记录不完整。');
  }
  if (value.checkpoint !== undefined && !validRerollSlot(value.checkpoint)) throw Error('MVU 重算前的备份编号无效。');
  const repair = value.repair;
  if (repair !== undefined && (!repair || typeof repair.original !== 'string' || !repair.original.trim() ||
      typeof repair.reason !== 'string' || !repair.reason.trim() || !value.checkpoint))
    throw Error('MVU 修复记录与备份不完整。');
  return { code, content, raw, think, images, selection: readRetry(value.selection), checkpoint: value.checkpoint,
    ...(repair && { repair: { original: repair.original, reason: repair.reason } }),
    history: readRollHistory(value.history) };
}

// 指令在原回合已完成修复和校验。读取时不把截断或改写过的记录当作新回复再修一次。
export function readTeamReply(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value !== 'string' || completeEvolutionCommands(value, '冒险团') !== value) {
    throw Error('冒险团重放记录无效。');
  }
  return value;
}

// 原开局只能从已匹配的滚动档恢复，禁止从跨页重放标志接收存档内容。
export function readRecalculation(value: string, before: number): Recalculation & {
  originalOpening?: ReturnType<typeof import('./saveManager').reviveMvuOpening>;
} {
  const { turn, user, input, narrative, drops, point, mvu, landReceipt, entry } = JSON.parse(value);
  // 旧版记录没有玩家楼，部分版本也未写回合号。
  if (turn != null || user !== undefined) checkTurn(turn, before);
  if (!narrative || typeof narrative !== 'string' || (input != null && typeof input !== 'string')) {
    throw Error('缺少本回合的正文原文。');
  }
  if (point !== undefined && (point?.before !== before || typeof point.id !== 'string' || !point.id)) {
    throw Error('重算记录与回退点不符。');
  }
  if (mvu?.storyIndices !== undefined && (!Array.isArray(mvu.storyIndices) ||
    !mvu.storyIndices.every((i: number) => Number.isSafeInteger(i) && i >= 0))) throw Error('MVU 重算分组序号无效。');
  if (entry && user) readEntryReplay(entry, user.raw ?? user.content);
  return { input: input ?? '', ...(entry && { entry: readEntryReplay(entry, input) }), narrative, drops: Array.isArray(drops) ? drops : [], point,
    ...(landReceipt !== undefined && { landReceipt: readLandReceipt(landReceipt, turn) }),
    ...(mvu && typeof mvu === 'object' ? { mvu: {
      pending: typeof mvu.pending === 'string' ? mvu.pending : undefined,
      update: typeof mvu.update === 'string' ? mvu.update : undefined,
      world: typeof mvu.world === 'string' ? mvu.world : undefined,
      teamReply: readTeamReply(mvu.teamReply),
      replayRecent: typeof mvu.replayRecent === 'string' ? mvu.replayRecent.slice(-5000) : '',
      storyIndices: mvu.storyIndices,
      reroll: readReroll(mvu.reroll),
    } } : {}),
    user: user === undefined ? undefined : playerRow(user) };
}
