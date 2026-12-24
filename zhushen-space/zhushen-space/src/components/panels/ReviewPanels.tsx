import { lazy } from 'react';
import { useSettings } from '../../store/settingsStore';
import { useComposer } from '../../store/composerStore';
import type { TurnReviewProps } from '../../systems/useTurnReviews';
import { COMPANION_SETTLE_RATIO } from '../../systems/companionSettlement';
import { setSettlementWhitelist } from '../../systems/settlementSelection';
import type { useNarrativePlanning } from '../../systems/narrativePlanning';
import type { PanelControls } from '../../systems/useGamePanels';
import type { SettleCompanion } from '../SettlementCompanionModal';
import RaidDungeonReward from '../RaidDungeonReward';
import PanelBoundary from '../PanelBoundary';

const DiceReviewModal = lazy(() => import('../DiceReviewModal'));
const OutlineModal = lazy(() => import('../OutlineModal'));
const SettlementCompanionModal = lazy(() => import('../SettlementCompanionModal'));

type Props = TurnReviewProps & Pick<ReturnType<typeof useNarrativePlanning>, 'planModal' | 'planning'> & {
  nav: PanelControls;
  stopGeneration(): void;
  settleCands: SettleCompanion[];
};

export function ReviewPanels({
  nav: { panels, closePanel }, reviewId, diceReviewModal, resolveDice, rerollDice, planModal, planning,
  outlineModal, resolveOutline, regenerateOutline, stopOutline, stopGeneration, settleCands,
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
      {planModal?.open && (
        <OutlineModal
          open={planModal.open}
          loading={planModal.loading}
          text={planModal.text}
          title={planModal.title}
          subtitle="先审核这一拍的规划，编辑满意后再生成正文（清空则本回合不注入该规划）。"
          allowEmpty
          onConfirm={planning.resolveReview}
          onCancel={() => { if (planModal.loading) stopGeneration(); planning.resolveReview(null); }}
          onStop={() => { planning.stopReview(); stopGeneration(); }}
          onRegenerate={planning.regenerateReview}
        />
      )}
      {outlineModal.open && (
        <OutlineModal
          key={reviewId}
          open={outlineModal.open}
          loading={outlineModal.loading}
          text={outlineModal.text}
          wordTarget={useSettings.getState().outlineWordTarget || undefined}
          dice={outlineModal.dice}
          onConfirm={resolveOutline}
          onCancel={() => resolveOutline(null)}
          onStop={stopOutline}
          onRegenerate={regenerateOutline}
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
            useComposer.getState().update((prev) => (prev && prev.trim() ? `${prev}\n【结算任务】` : '【结算任务】'));   // 塞入关键词，由玩家发送触发结算
          }}
          onCancel={() => closePanel('settleModal')}
        />
      )}
      <PanelBoundary label="副本奖励"><RaidDungeonReward /></PanelBoundary>
    </>
  );
}
