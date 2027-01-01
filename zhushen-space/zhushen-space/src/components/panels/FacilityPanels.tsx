import { PanelMark } from '../PanelChrome';
import { lazy, type ReactNode } from 'react';
import { useChest } from '../../store/chestStore';
import { usePlayer } from '../../store/playerStore';
import { realmIdentity } from '../../systems/realmIdentity';
import { genShopGoods, buyShopCompanion } from '../../systems/marketActions';
import { runArenaLadderPhase, scoutArenaOpponent } from '../../systems/arenaOpponents';
import { discardArenaOpponent, sweepArenaOpponents, type createArenaChallenges } from '../../systems/arenaChallenges';
import type { createSocialActions } from '../../systems/socialActions';
import type { useManufacturing } from '../../systems/manufacturing';
import type { PanelControls } from '../../systems/useGamePanels';

const ArenaPanel = lazy(() => import('../ArenaPanel'));
const EnhancePanel = lazy(() => import('../EnhancePanel'));
const SkillUpgradePanel = lazy(() => import('../SkillUpgradePanel'));
const CraftPanel = lazy(() => import('../CraftPanel'));
const ChestPanel = lazy(() => import('../ChestPanel'));
const ProducePanel = lazy(() => import('../ProducePanel'));
const JoyPanel = lazy(() => import('../JoyPanel'));

type Props = {
  nav: PanelControls;
  joyEnabled: boolean;
  startArenaBattleWith: ReturnType<typeof createArenaChallenges>['startArenaBattleWith'];
  social: Pick<ReturnType<typeof createSocialActions>, 'onJoySend' | 'onJoyGreet'>;
  manufacturing: ReturnType<typeof useManufacturing>;
  children: ReactNode;
};

export function FacilityPanels({
  nav: { panels, openPanel, closePanel }, joyEnabled, startArenaBattleWith,
  social: { onJoySend, onJoyGreet }, manufacturing, children,
}: Props) {
  const realm = realmIdentity(usePlayer(s => s.profile.homeParadise));
  const {
    runEnhanceFinalizePhase, runEquipAscendPhase, confirmEquipAscend, runEquipCraftPhase, confirmEquipCraft,
    extractEssence, runCraftProcessGenPhase, runCraftPhase, confirmCraft, runChestOpenPhase, confirmChestOpen,
    enhanceBanter,
  } = manufacturing;

  return (
    <>
      {panels.facilities && (
        <div data-sheet-veil="" className="fixed inset-0 z-[70] flex items-center justify-center" onClick={() => closePanel('facilities')}>
          <div role="dialog" aria-label="乐园设施" aria-modal="true" data-sheet="facilities"
            className="w-full max-w-md max-h-full overflow-y-auto" onClick={e => e.stopPropagation()}>
            <header data-sheet-head="" className="pc-heading">
              <PanelMark id="facilities" />
              <div className="pc-title"><h2>乐园设施</h2></div>
              <button data-sheet-close="" aria-label="关闭乐园设施" onClick={() => closePanel('facilities')}>✕</button>
            </header>
            <div className="pc-hub">
              {([
                ['shop', '系统商店', realm.shop + ' · 购买、回收、赎回与世界兑换'],
                ['enhance', '装备强化', realm.forge + ' · 强化、镶嵌与锻造'],
                ['skillUp', '技能升级', '分配技能点与黄金技能点'],
                ['joy', '欢愉宫', '进入大厅，查看接待与服务'],
                ['arena', '竞技场', realm.trial + ' · 寻找对手，发起挑战'],
              ] as const).map(([id, title, hint]) => (id !== 'joy' || joyEnabled) && (
                <button key={id} aria-label={title} onClick={() => {
                  closePanel('facilities');
                  if (id === 'arena') sweepArenaOpponents();
                  openPanel(id);
                }}>
                  <PanelMark id={id} />
                  <span><strong>{title}</strong><small>{hint}</small></span>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {panels.arena && (
        <ArenaPanel
          onClose={() => closePanel('arena')}
          onGenerateLadder={runArenaLadderPhase}
          onScout={scoutArenaOpponent}
          onChallengeBuilt={startArenaBattleWith}
          onDiscardOpponent={discardArenaOpponent}
        />
      )}

      {panels.enhance && (
        <EnhancePanel
          onClose={() => closePanel('enhance')}
          onBanter={enhanceBanter}
          onFinalize={runEnhanceFinalizePhase}
          onAscend={runEquipAscendPhase}
          onAscendConfirm={confirmEquipAscend}
          onCraft={runEquipCraftPhase}
          onCraftConfirm={confirmEquipCraft}
          onExtractEssence={extractEssence}
          onGenProcess={runCraftProcessGenPhase}
        />
      )}

      {panels.skillUp && <SkillUpgradePanel onClose={() => closePanel('skillUp')} />}

      {panels.craft && <CraftPanel onClose={() => closePanel('craft')} onGenerate={runCraftPhase} onConfirm={confirmCraft} />}
      {panels.chest && <ChestPanel onClose={() => { closePanel('chest'); useChest.getState().endSession(); }} onOpen={runChestOpenPhase} onConfirm={confirmChestOpen} />}
      {panels.produce && <ProducePanel onClose={() => closePanel('produce')} onJoySend={onJoySend} onGenerateGoods={genShopGoods} onBuyCompanion={buyShopCompanion} />}
      {children}

      {panels.joy && (
        <JoyPanel
          onClose={() => closePanel('joy')}
          onSend={onJoySend}
          onGreet={onJoyGreet}
        />
      )}
    </>
  );
}
