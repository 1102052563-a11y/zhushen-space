import { useSettings } from '../../store/settingsStore';

/** 当前生效的 MVU 本地校验策略。设置读取只发生在应用层，规划器通过参数接收结果。 */
export function mvuGuardMode() {
  return useSettings.getState().mvuGuardMode;
}

export function mvuManualGuard() {
  return mvuGuardMode() === 'manual';
}
