import { lazy } from 'react';
import { useComposer } from '../../store/composerStore';
import type { TurnReviewProps } from '../../systems/useTurnReviews';
import { COMPANION_SETTLE_RATIO } from '../../systems/companionSettlement';
import { setSettlementWhitelist } from '../../systems/settlementSelection';
import type { PanelControls } from '../../systems/useGamePanels';
import type { SettleCompanion } from '../SettlementCompanionModal';
import RaidDungeonReward from '../RaidDungeonReward';
import PanelBoundary from '../PanelBoundary';

const DiceReviewModal = lazy(() => import('../DiceReviewModal'));
const SettlementCompanionModal = lazy(() => import('../SettlementCompanionModal'));

type Props = TurnReviewProps & {
  nav: PanelControls;
  settleCands: SettleCompanion[];
};

export function ReviewPanels({
  nav: { panels, closePanel }, reviewId, diceReviewModal, resolveDice, rerollDice, settleCands,
}: Props) {
  return (
    <>
      {diceReviewModal && (
        <DiceReviewModal
          key={reviewId}
          initial={diceReviewModal.result}
          onReroll={rerollDice}
          onConfirm={resolveDice}
          onCancel={() => resolveDice(null)}
        />
      )}
      {panels.settleModal && (
        <SettlementCompanionModal
          open={panels.settleModal}
          companions={settleCands}
          ratioPct={Math.round(COMPANION_SETTLE_RATIO * 100)}
          onConfirm={(ids) => {
            setSettlementWhitelist(ids);   // 记下本次结算给哪些随从发点（供正文结算落地读取）
            closePanel('settleModal');
            useComposer.getState().appendOnce('【结算任务】');
          }}
          onCancel={() => closePanel('settleModal')}
        />
      )}
      <PanelBoundary label="副本奖励"><RaidDungeonReward /></PanelBoundary>
    </>
  );
}
