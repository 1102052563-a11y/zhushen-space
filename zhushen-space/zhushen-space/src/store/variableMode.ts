import { create } from 'zustand';
import { persist } from '../platform/persist';
import { useMp, type MpStatus } from './multiplayerStore';

export const VARIABLE_MODE_KEY = 'drpg-variable-mode';
type Mode = 'standard' | 'mvu';
interface VariableModeState {
  mode: Mode;
  setMode(mode: Mode): void;
}

// 模式跟随存档。联机期间暂停 MVU，退出房间后继续使用原来的单机选择。
export function supportsVariableMode(status: MpStatus) {
  return status !== 'connected' && status !== 'connecting';
}

function modeStore(name: string) {
  return create<VariableModeState>()(
    persist(
      set => ({
        mode: 'standard',
        setMode: mode => set({ mode }),
      }),
      {
        name,
        merge: (saved, current) => ({
          ...current, mode: (saved as { mode?: unknown } | null)?.mode === 'mvu' ? 'mvu' : 'standard',
        }),
      },
    ),
  );
}

export const useVariableMode = modeStore(VARIABLE_MODE_KEY);
// 封面选择独立于上一局的进度和归档。读档、取消创角均不消耗这项选择。
export const useNextGameVariableMode = modeStore('lunhui-next-game-variable-mode');

export function beginGameVariableMode() {
  const next = useNextGameVariableMode.getState();
  useVariableMode.getState().setMode(next.mode);
  if (next.mode !== 'standard') next.setMode('standard');
}

export function isMvuMode(): boolean {
  return useVariableMode.getState().mode === 'mvu' && supportsVariableMode(useMp.getState().status);
}
