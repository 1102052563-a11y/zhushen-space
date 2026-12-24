import { useEffect, useState } from 'react';
import { isDiceReviewOn, runAutoDice, type AutoDiceOut, type DiceCardData } from './autoDice';
import type { ChatMessage } from './chatMessage';
import { outlineStreamDisplay } from './narrativeOutput';
import type { NarrativeOptions } from './turnSubmission';

type Generate = (text: string, history: ChatMessage[], options: NarrativeOptions) => Promise<string | undefined>;

export interface TurnReviewProps {
  reviewId: number;
  diceReviewModal: { text: string; result: AutoDiceOut } | null;
  rerollDice(): Promise<AutoDiceOut | null>;
  resolveDice(result: AutoDiceOut | null): void;
  outlineModal: { open: boolean; loading: boolean; text: string; dice?: DiceCardData[] };
  resolveOutline(text: string | null): void;
  regenerateOutline(): void;
  stopOutline(): void;
}

const closed: TurnReviewProps = {
  reviewId: 0,
  diceReviewModal: null, rerollDice: async () => null, resolveDice: () => {},
  outlineModal: { open: false, loading: false, text: '' },
  resolveOutline: () => {}, regenerateOutline: () => {}, stopOutline: () => {},
};

/** 每个窗口只允许一个待审核的行动。按钮绑定打开时的这次审核，旧按钮不能决定新回合。 */
export function createTurnReviews(show: (props: TurnReviewProps) => void) {
  let serial = 0;
  let cancelActive: (() => void) | undefined;

  function reviewDice(text: string, result: AutoDiceOut, valid: () => boolean = () => true): Promise<AutoDiceOut | null> {
    if (cancelActive || !valid()) return Promise.resolve(null);
    if (!isDiceReviewOn()) return Promise.resolve(result);
    return new Promise(decide => {
      const reviewId = ++serial;
      let rolling: Promise<AutoDiceOut | null> | undefined;
      const cancel = () => resolveDice(null);
      const current = () => cancelActive === cancel;
      const canRoll = () => current() && valid();
      function resolveDice(value: AutoDiceOut | null) {
        if (!current() || (rolling && value !== null)) return;
        cancelActive = undefined;
        show(closed);
        decide(value && valid() ? value : null);
      }
      function rerollDice() {
        if (!current()) return Promise.resolve(null);
        rolling ??= runAutoDice(text, canRoll).then(value => canRoll() ? value : null)
          .finally(() => { rolling = undefined; });
        return rolling;
      }
      cancelActive = cancel;
      show({ ...closed, reviewId, diceReviewModal: { text, result }, resolveDice, rerollDice });
    });
  }

  function reviewOutline(input: string, history: ChatMessage[], dice: DiceCardData[], images: string[],
    generate: Generate, stopGeneration: () => void): Promise<string | null> {
    if (cancelActive) return Promise.resolve(null);
    const snapshot = history.slice();
    const attachments = images.slice();
    return new Promise(decide => {
      const reviewId = ++serial;
      let attempt = 0;
      const finish = (value: string | null) => {
        cancelActive = undefined;
        show(closed);
        decide(value);
      };
      const cancel = () => finish(null);

      async function draft() {
        const run = ++attempt;
        const current = () => cancelActive === cancel && attempt === run;
        let loading = true;
        let stopped = false;
        let text = '';
        // 先冻结流式预览。等生成锁实际释放再允许重生或确认，避免正文请求被忙碌检查吞掉。
        function stopOutline() {
          if (!current() || !loading || stopped) return;
          stopped = true;
          stopGeneration();
        }
        function resolveOutline(value: string | null) {
          if (!current() || (loading && value !== null)) return;
          if (value === null) stopOutline();
          if (current()) finish(value);
        }
        function regenerateOutline() {
          if (current() && !loading) void draft();
        }
        function display() {
          show({ ...closed, reviewId, outlineModal: { open: true, loading, text, dice },
            resolveOutline, regenerateOutline, stopOutline });
        }
        display();
        try {
          const value = await generate(input, snapshot, {
            task: 'outline', images: attachments.slice(),
            onDelta(raw) {
              if (!current() || !loading || stopped) return;
              text = outlineStreamDisplay(raw);
              display();
            },
          });
          if (value && !stopped) text = value;
        } catch (error) {
          if (current() && !stopped) console.warn('[细纲] 生成失败', error);
        }
        if (!current()) return;
        loading = false;
        display();
      }

      cancelActive = cancel;
      void draft();
    });
  }

  // 全局停止和场景切换由回合管理器统一中止请求，这里只释放等待决定的发送流程。
  return { reviewDice, reviewOutline, cancel: () => cancelActive?.() };
}

export function useTurnReviews() {
  const [panelProps, show] = useState(closed);
  const [reviews] = useState(() => createTurnReviews(show));
  useEffect(() => reviews.cancel, [reviews]);
  return { ...reviews, panelProps };
}
