import { useEffect, useState } from 'react';
import { isDiceReviewOn, runAutoDice, type AutoDiceOut } from './autoDice';
export interface TurnReviewProps {
  reviewId: number;
  diceReviewModal: { text: string; result: AutoDiceOut } | null;
  rerollDice(): Promise<AutoDiceOut | null>;
  resolveDice(result: AutoDiceOut | null): void;
}

const closed: TurnReviewProps = {
  reviewId: 0,
  diceReviewModal: null, rerollDice: async () => null, resolveDice: () => {},
};

/** 每个窗口只允许一个待审核的行动。按钮绑定打开时的这次审核，旧按钮不能决定新回合。 */
export function createTurnReviews(show: (props: TurnReviewProps) => void) {
  let serial = 0;
  let cancelActive: (() => void) | undefined;

  function reviewDice(text: string, result: AutoDiceOut, valid: () => boolean = () => true, context = ''): Promise<AutoDiceOut | null> {
    if (cancelActive || !valid()) return Promise.resolve(null);
    if (!result.plans?.length && (result.cards.some(c=>c.table) || !isDiceReviewOn())) return Promise.resolve(result);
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
        if (!current() || result.plans?.length || result.cards.some(c=>c.table)) return Promise.resolve(null);
        rolling ??= runAutoDice(text, canRoll, context).then(value => canRoll() ? value : null)
          .finally(() => { rolling = undefined; });
        return rolling;
      }
      cancelActive = cancel;
      show({ ...closed, reviewId, diceReviewModal: { text, result }, resolveDice, rerollDice });
    });
  }

  // 全局停止和场景切换由回合管理器统一中止请求，这里只释放等待决定的发送流程。
  return { reviewDice, cancel: () => cancelActive?.() };
}

export function useTurnReviews() {
  const [panelProps, show] = useState(closed);
  const [reviews] = useState(() => createTurnReviews(show));
  useEffect(() => reviews.cancel, [reviews]);
  return { ...reviews, panelProps };
}
