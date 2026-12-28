import type { AutoDiceOut, DiceCardData } from './autoDice';
import type { ChatMessage } from './chatMessage';

export type NarrativeOptions = {
  retryOpening?: boolean;
  /** 追加检定裁决前的行动，用于剧情索引。 */
  recallInput?: string;
  startedAt?: number;
  ordinary?: boolean;
  anchorId?: number;
  narrateOnly?: boolean;
  images?: string[];
};

interface Submission {
  text: string;
  prompt: string;
  history: ChatMessage[];
  images: string[];
  startedAt: number;
  connected: boolean;
  decision?: AutoDiceOut; // 重新生成专用，含已决定免检的空记录
  current(): boolean;
  roll(text: string): Promise<AutoDiceOut | null>;
  reviewDice(result: AutoDiceOut): Promise<AutoDiceOut | null>;
  checkpoint(): Promise<boolean>;
  append(cards: DiceCardData[], block: string): number | undefined;
  withdraw(): void;
  generate(text: string, history: ChatMessage[], options: NarrativeOptions): Promise<string | undefined>;
}

/** 审核检定卡并合并检定结果，取消时不动已完成回合。 */
async function prepare(session: Submission) {
  const { images, startedAt, connected, current } = session;
  let input = session.prompt;
  let cards: DiceCardData[] = [];
  let block = '';
  if (!current()) return;
  if (!connected) {
    let decision = session.decision;
    if (!decision) {
      let result: AutoDiceOut | null = null;
      try { result = await session.roll(session.text); }
      catch (error) { console.warn('[AutoDice] 自动检定失败，跳过本回合判定', error); }
      if (!current()) return;
      if (result) {
        const decided = await session.reviewDice(result);
        if (!current() || !decided) return;
        decision = decided;
      }
    }
    if (decision?.block.trim()) {
      block = decision.block.trim();
      if (!input.includes(block)) input += '\n' + block;
      cards = decision.cards;
    }
  }

  const options: NarrativeOptions = { startedAt, images, ordinary: true };
  if (block && input.endsWith('\n' + block)) options.recallInput = input.slice(0, -block.length - 1);
  return { input, cards, block, options };
}

/** 旧回退点一直保留到审核通过。先保存行动前的对话，再一次性落玩家楼和检定卡。 */
export async function submitTurn(session: Submission) {
  let submitted = false;
  try {
    const draft = await prepare(session);
    if (!draft || !session.current()) return;
    // 联机房主在分头行动和普通发送分流前已统一保存回退点。
    if (!session.connected && (!await session.checkpoint() || !session.current())) return;
    draft.options.anchorId = session.append(draft.cards, draft.block);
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
