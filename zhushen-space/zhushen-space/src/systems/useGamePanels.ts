import { useEffect, useMemo, useReducer, useState } from 'react';
import { OPEN_SETTINGS_EVENT } from './navBus';
import { clearGrowthFocus, GROWTH_PANEL, growthPanelId } from './growthLinks';
import { initialPanels, panelReducer, settingsPage, type PanelId } from './panelNavigation';

export type PanelControls = Pick<ReturnType<typeof useGamePanels>, 'panels' | 'openPanel' | 'closePanel'>;

export function useGamePanels(initialAction?: string) {
  const [panels, dispatch] = useReducer(panelReducer, initialAction, initialPanels);
  const [settingsDeepPage, setSettingsDeepPage] = useState<string | undefined>(() => settingsPage(initialAction));
  const api = useMemo(() => ({
    openPanel(id: PanelId) { dispatch({ type: 'show', id }); },
    closePanel(id: PanelId) {
      clearGrowthFocus(id);
      if (id === 'settings') setSettingsDeepPage(undefined);
      dispatch({ type: 'hide', id });
    },
    openSettings(page?: string) {
      setSettingsDeepPage(page);
      dispatch({ type: 'show', id: 'settings' });
    },
    toggleCommands() { dispatch({ type: 'toggle', id: 'cmdk' }); },
    resetPanels() {
      clearGrowthFocus();
      setSettingsDeepPage(undefined);
      dispatch({ type: 'reset' });
    },
  }), []);
  useEffect(() => {
    const onSettings = (e: Event) => {
      const page = (e as CustomEvent).detail;
      if (typeof page === 'string' && page) api.openSettings(page);
    };
    const onGrowth = (event: Event) => {
      const panel = growthPanelId(event);
      if (panel) api.openPanel(panel);
    };
    window.addEventListener(GROWTH_PANEL, onGrowth);
    window.addEventListener(OPEN_SETTINGS_EVENT, onSettings);
    return () => {
      window.removeEventListener(GROWTH_PANEL, onGrowth);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onSettings);
    };
  }, [api]);
  return { panels, settingsDeepPage, ...api };
}
