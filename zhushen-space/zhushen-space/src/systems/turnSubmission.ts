import type { AutoDiceOut, DiceCardData } from './autoDice';
import type { ChatMessage } from './chatMessage';

export type NarrativeOptions = {
  retryOpening?: boolean;
  startedAt?: number;
  ordinary?: boolean;
  anchorId?: number;
  narrateOnly?: boolean;
  task?: 'outline';
  outline?: string;
  guidance?: string;
  images?: string[];
  onDelta?: (text: string) => void;
};

type ReviewMode = 'outline' | 'guidance';
interface Submission {
  text: string;
  prompt: string;
  history: ChatMessage[];
  images: string[];
  startedAt: number;
  connected: boolean;
  auto: boolean;
  skipOutline?: boolean;
  current(): boolean;
  roll(text: string): Promise<AutoDiceOut | null>;
  reviewDice(result: AutoDiceOut): Promise<AutoDiceOut | null>;
  checkpoint(): Promise<boolean>;
  append(cards: DiceCardData[]): number | undefined;
  settings(): { outline: boolean; planningReview: boolean; guidance: boolean };
  review(mode: ReviewMode, input: string, cards: DiceCardData[]): Promise<string | null>;
  withdraw(): void;
  generate(text: string, history: ChatMessage[], options: NarrativeOptions): Promise<string | undefined>;
}

/** 审核只处理草稿和检定卡。空字符串是有效的编辑结果，取消时不动已完成回合。 */
async function prepare(session: Submission) {
  const { images, startedAt, connected, current } = session;
  let input = session.prompt;
  let cards: DiceCardData[] = [];
  if (!current()) return;
  if (!connected) {
    let result: AutoDiceOut | null = null;
    try { result = await session.roll(session.text); }
    catch (error) { console.warn('[AutoDice] 自动检定失败，跳过本回合判定', error); }
    if (!current()) return;
    if (result) {
      const decided = await session.reviewDice(result);
      if (!current() || !decided) return;
      if (decided.block.trim()) {
        input += '\n' + decided.block.trim();
        cards = decided.cards;
      }
    }
  }

  const options: NarrativeOptions = { startedAt, images, ordinary: true };
  if (!connected && !session.auto) {
    const settings = session.settings();
    let mode: ReviewMode | undefined;
    if (settings.outline && !session.skipOutline) mode = 'outline';
    else if (settings.planningReview && settings.guidance) mode = 'guidance';
    if (mode) {
      const edited = await session.review(mode, input, cards);
      if (edited === null || !current()) return;
      options[mode] = edited;
      options.ordinary = mode !== 'outline';
    }
  }
  return { input, cards, options };
}

/** 旧回退点一直保留到审核通过。先保存行动前的对话，再一次性落玩家楼和检定卡。 */
export async function submitTurn(session: Submission) {
  let submitted = false;
  try {
    const draft = await prepare(session);
    if (!draft || !session.current()) return;
    // 联机房主在分头行动和普通发送分流前已统一保存回退点。
    if (!session.connected && (!await session.checkpoint() || !session.current())) return;
    draft.options.anchorId = session.append(draft.cards);
    submitted = true;
    return session.generate(draft.input, session.history, draft.options);
  } finally {
    if (!submitted) session.withdraw();
  }
}

/** 等待存档或审核期间可以继续打字，取消只归还本次行动。 */
export function returnTurnDraft(draft: string, action: string) {
  if (!draft.trim()) return action;
  return draft.trim().startsWith(action) || draft.trimEnd().endsWith('\n' + action) ? draft : draft + '\n' + action;
}
