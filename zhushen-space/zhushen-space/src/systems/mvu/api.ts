import { resolveApiChain, useSettings, type ApiConfig } from '../../store/settingsStore';

/** 跟随正文时忽略之前的 MVU 路由。指定接口时，正文路由也不会接收 MVU 的变量请求。 */
export function resolveMvuApiChain(): ApiConfig[] {
  const s = useSettings.getState();
  return s.mvuUseSharedApi
    ? resolveApiChain('text', s.textUseSharedApi ? s.api : s.textApi)
    : resolveApiChain('mvu', s.mvuApi);
}
