import type { ChatMessage } from './chatMessage';
import { readRetry } from './mvu/moduleRetry';
import type { MvuReroll } from './mvu/narrative';
import { readMvuContext, type MvuContextOptions } from './mvu/contextOptions';
import type { rollGemDrops } from './gemDrop';
import type { TurnPoint } from './turnRecovery';
import { PENDING_REGEN_KEY, PENDING_REVAR_KEY, stageReplay } from './resumeFlag';

// 旧版重发记录就是玩家输入，可能恰好是一段 JSON。用独立前缀识别新记录。
const REGEN_TAG = '\0turn-regen:1\n';
type Action = { input: string; images?: string[] };
type PlayerRow = Pick<ChatMessage, 'content' | 'raw' | 'inputImages' | 'dice'>;
type Recalculation = {
  input: string; // 当时传给模型的文本，供变量和记忆系统使用
  narrative: string;
  mvu?: { pending?: string; update?: string; world?: string; reroll?: MvuReroll;
    replayOptions?: MvuContextOptions; replayRecent?: string; storyIndices?: readonly number[] };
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
  return { input: action.input, images: action.images };
}

/** 重发只携带原始行动和附件。展示、提示词正则与自动检定由正常发送流程重新执行。 */
export function stageRegeneration(turn: number, user: ChatMessage | undefined) {
  if (user?.role !== 'user') throw Error('找不到可重新生成的上一条输入。');
  const action = checkAction({ input: user.raw ?? user.content, images: user.inputImages });
  return stageReplay(PENDING_REGEN_KEY, REGEN_TAG + JSON.stringify({ turn, ...action }));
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
      (user.dice !== undefined && (!Array.isArray(user.dice) || user.dice.some(card => !card || typeof card !== 'object')))) {
    throw Error('原行动的显示记录不完整。');
  }
  checkImages(user.inputImages);
  const { content, raw, inputImages, dice } = user;
  return { content, raw, inputImages, dice };
}

export function stageRecalculation(turn: number, user: ChatMessage | undefined, data: Omit<Recalculation, 'user'>) {
  if (user?.role !== 'user') throw Error('无法匹配本回合的玩家行动。');
  return stageReplay(PENDING_REVAR_KEY, JSON.stringify({ ...data, turn, user: playerRow(user) }));
}

function readReroll(value: MvuReroll | undefined): MvuReroll | undefined {
  if (!value) return;
  const { code, content, raw, think, choices, images } = value;
  if (typeof code !== 'string' || !code || typeof content !== 'string' ||
      (raw !== undefined && typeof raw !== 'string') || (think !== undefined && typeof think !== 'string') ||
      (choices !== undefined && (!Array.isArray(choices) || choices.some(c => typeof c !== 'string'))) ||
      (images !== undefined && (!Array.isArray(images) || images.some(im => typeof im?.url !== 'string' || typeof im.anchor !== 'string')))) {
    throw Error('MVU 重 Roll 的原楼记录不完整。');
  }
  return { code, content, raw, think, choices, images, selection: readRetry(value.selection) };
}

export function readRecalculation(value: string, before: number): Recalculation {
  const { turn, user, input, narrative, drops, point, mvu } = JSON.parse(value);
  // 旧版记录没有玩家楼，部分版本也未写回合号。
  if (turn != null || user !== undefined) checkTurn(turn, before);
  if (!narrative || typeof narrative !== 'string' || (input != null && typeof input !== 'string')) {
    throw Error('缺少本回合的正文原文。');
  }
  if (point !== undefined && (point?.before !== before || typeof point.id !== 'string' || !point.id)) {
    throw Error('重算记录与回退点不符。');
  }
  if (mvu?.storyIndices !== undefined && (!Array.isArray(mvu.storyIndices) ||
      !mvu.storyIndices.every((n: number) => Number.isSafeInteger(n) && n >= 0))) {
    throw Error('重算记录的分组序号无效。');
  }
  // 残缺的临时重算记录不能套用开局全量默认值来扩大可写范围。
  const options = readMvuContext(mvu?.replayOptions);
  const complete = mvu?.replayOptions && Object.entries(options).every(([key, value]) =>
    Object.hasOwn(mvu.replayOptions, key) && mvu.replayOptions[key] === value);
  return { input: input ?? '', narrative, drops: Array.isArray(drops) ? drops : [], point,
    ...(mvu && typeof mvu === 'object' ? { mvu: {
      pending: typeof mvu.pending === 'string' ? mvu.pending : undefined,
      update: typeof mvu.update === 'string' ? mvu.update : undefined,
      world: typeof mvu.world === 'string' ? mvu.world : undefined,
      reroll: readReroll(mvu.reroll),
      ...(complete ? { replayOptions: options } : {}),
      replayRecent: typeof mvu.replayRecent === 'string' ? mvu.replayRecent.slice(-5000) : '',
      storyIndices: mvu.storyIndices,
    } } : {}),
    user: user === undefined ? undefined : playerRow(user) };
}
