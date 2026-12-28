import { lazy } from 'react';
import { useMp } from '../../store/multiplayerStore';
import type { useCombatTurns } from '../../systems/combatTurns';
import type { useMpEvents } from '../../systems/mpEvents';
import type { PanelControls } from '../../systems/useGamePanels';
import PanelBoundary from '../PanelBoundary';

const CombatPanel = lazy(() => import('../CombatPanel'));
const CombatSetup = lazy(() => import('../CombatSetup'));

type Props = {
  nav: PanelControls;
  combat: ReturnType<typeof useCombatTurns>;
  guestCombat: ReturnType<typeof useMpEvents>['guestCombat'];
  rosterBlocked?: string;
  sceneText?: string;
};

export function BattlePanels({ nav: { panels, closePanel }, combat, guestCombat, rosterBlocked, sceneText }: Props) {
  const mpMySeatId = useMp(s => s.mySeatId);
  const mpMode = useMp(s => s.status === 'connected' ? (s.role === 'host' ? 'host' : 'guest') : null);
  const {
    combatActive, combatStage, combatApiBusy, combatHasUndo, combatFailure, hostTakeover,
    startCombatWithSelection, submitCombatPlayerAction, undoCombatAction,
  } = combat;
  return (
    <>
      {panels.combatSetup && (
        <CombatSetup
          sceneText={sceneText} blocked={rosterBlocked}
          onClose={() => closePanel('combatSetup')}
          onStart={(picks) => { closePanel('combatSetup'); startCombatWithSelection(picks); }}
        />
      )}
      {(combatActive || combatStage === 'ended') && <PanelBoundary label="战斗"><CombatPanel failure={combatFailure}
        onPlayerAction={mpMode === 'guest' ? guestCombat : submitCombatPlayerAction}
        onUndo={undoCombatAction} canUndo={combatHasUndo && !combatApiBusy} mpMode={mpMode} mySeatId={mpMySeatId} takeover={hostTakeover} /></PanelBoundary>}
    </>
  );
}
