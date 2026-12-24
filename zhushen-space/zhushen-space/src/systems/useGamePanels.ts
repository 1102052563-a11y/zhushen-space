import { useEffect, useMemo, useReducer, useState } from 'react';
import { OPEN_SETTINGS_EVENT } from './navBus';
import { initialPanels, panelReducer, settingsPage, type PanelId } from './panelNavigation';

export type PanelControls = Pick<ReturnType<typeof useGamePanels>, 'panels' | 'openPanel' | 'closePanel'>;

export function useGamePanels(initialAction?: string) {
  const [panels, dispatch] = useReducer(panelReducer, initialAction, initialPanels);
  const [settingsDeepPage, setSettingsDeepPage] = useState<string | undefined>(() => settingsPage(initialAction));
  const api = useMemo(() => ({
    openPanel(id: PanelId) { dispatch({ type: 'show', id }); },
    closePanel(id: PanelId) {
      if (id === 'settings') setSettingsDeepPage(undefined);
      dispatch({ type: 'hide', id });
    },
    openSettings(page?: string) {
      setSettingsDeepPage(page);
      dispatch({ type: 'show', id: 'settings' });
    },
    toggleCommands() { dispatch({ type: 'toggle', id: 'cmdk' }); },
    resetPanels() {
      setSettingsDeepPage(undefined);
      dispatch({ type: 'reset' });
    },
  }), []);
  useEffect(() => {
    const onSettings = (e: Event) => {
      const page = (e as CustomEvent).detail;
      if (typeof page === 'string' && page) api.openSettings(page);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, onSettings);
  }, [api]);
  return { panels, settingsDeepPage, ...api };
}
