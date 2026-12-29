import { useCraft } from '../store/craftStore';
import { useArena } from '../store/arenaStore';
import { useEnhance } from '../store/enhanceStore';
import { canInheritArena, resolveFeatureApiChain, useSettings, type ApiConfig } from '../store/settingsStore';

function usable(api?: ApiConfig) {
  return api?.baseUrl?.trim() && api.apiKey?.replace(/[,\s]/g, '') && api.modelId?.trim();
}

// 设置预览和实际请求使用同一优先级。旧竞技场不能覆盖强化组已填写的独立接口。
export function forgeApiSource(routes: Record<string, string[]>, enhance?: ApiConfig, craft?: ApiConfig, arena?: ApiConfig) {
  const existing = [enhance, craft].find(usable);
  return {
    apiRoutes: existing && routes?.arena?.length ? { ...routes, arena: [] } : routes,
    legacy: existing ?? (canInheritArena(routes) && usable(arena) ? arena : undefined),
  };
}

export function resolveForgeApiChain() {
  const settings = useSettings.getState();
  const enhance = useEnhance.getState();
  const craft = useCraft.getState();
  const arena = useArena.getState();
  const { apiRoutes, legacy } = forgeApiSource(settings.apiRoutes,
    enhance.enhanceUseSharedApi ? undefined : enhance.enhanceApi,
    craft.craftUseSharedApi ? undefined : craft.craftApi,
    arena.arenaUseSharedApi ? undefined : arena.arenaApi);
  return resolveFeatureApiChain('enhance', !legacy, legacy ?? settings.textApi,
    apiRoutes === settings.apiRoutes ? settings : { ...settings, apiRoutes });
}
