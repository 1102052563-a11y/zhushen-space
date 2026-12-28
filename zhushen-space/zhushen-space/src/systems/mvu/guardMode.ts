import { useSettings } from '../../store/settingsStore';

/** 当前生效的 MVU 本地校验策略。设置读取只发生在应用层，规划器通过参数接收结果。 */
export function mvuGuardMode() {
  return useSettings.getState().mvuGuardMode;
}

// 重新抽取完整楼层时仍要求整批可提交，不以半份结果覆盖已结算的原楼。
export function mvuGuardOptions(requireWhole = false) {
  const mode = mvuGuardMode();
  if (mode === 'native') return { native: true, strict: false, lenient: false, relaxed: false };
  const strict = requireWhole || mode === 'manual';
  return { relaxed: mode === 'relaxed', strict, lenient: !strict };
}
