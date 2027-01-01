import { create } from 'zustand';
import { useComposer } from '../store/composerStore';
import { setGrowthTarget, useSkillTree, visibleGrowthTarget } from '../store/skillTreeStore';
import { useMp } from '../store/multiplayerStore';
import { pushToast } from '../store/toastStore';

export type GrowthTarget = {
  kind: 'skill' | 'sub'; treeId: string; nodeId: string; name: string; profession: string;
  recipeId?: string; materials?: boolean;
};
export type GrowthFocus = {
  treeId?: string; nodeId?: string; skillId?: string; traitName?: string;
  profession?: string; recipeId?: string; itemName?: string;
};
const panels = ['skillTree','subProf','craft','skillUpgrade','combatSetup','backpack'] as const;
type GrowthPanel = typeof panels[number];
export const GROWTH_PANEL = 'zs-open-growth';
const focusState = create<{ panel?: GrowthPanel; focus?: GrowthFocus }>(() => ({}));

export function useGrowthFocus(panel: GrowthPanel) {
  return focusState(s => s.panel === panel ? s.focus : undefined);
}
export function clearGrowthFocus(panel?: string) {
  const current = focusState.getState().panel;
  if (!panel || panel === current || (current === 'skillUpgrade' && panel === 'skillUp'))
    focusState.setState({}, true);
}
export function growthPanelId(event: Event) {
  const target: GrowthPanel = (event as CustomEvent).detail;
  if (panels.includes(target)) return target === 'skillUpgrade' ? 'skillUp' : target;
}
export function openGrowthPanel(panel: GrowthPanel, focus?: GrowthFocus) {
  if (panel === 'combatSetup') {
    const mp = useMp.getState();
    if (mp.status === 'connected' && mp.role && mp.role !== 'host') {
      pushToast('info', '联机中，战斗由房主发起');
      return;
    }
  }
  focusState.setState({ panel, focus });
  window.dispatchEvent(new CustomEvent(GROWTH_PANEL, { detail: panel }));
}
export function useGrowthTarget() { return useSkillTree(s => visibleGrowthTarget(s.progress.B1)); }
export function trackGrowth(target?: GrowthTarget) { setGrowthTarget(target); }
export function draftGrowth(text: string) {
  if (text.trim()) useComposer.getState().appendOnce(text.trim());
}
