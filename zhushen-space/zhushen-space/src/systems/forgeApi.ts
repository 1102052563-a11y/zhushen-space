import { useCraft } from '../store/craftStore';
import { useEnhance } from '../store/enhanceStore';
import { resolveFeatureApiChain, useSettings, type ApiConfig } from '../store/settingsStore';

// 旧版强化所和工坊可以单独填写。两份都在时沿用原本同时负责装备和技能的强化所。
export function legacyForgeApi(enhance: ApiConfig | undefined, craft: ApiConfig | undefined) {
  return [enhance, craft].find(api => api?.baseUrl?.trim() && api.apiKey?.trim() && api.modelId?.trim());
}

export function resolveForgeApiChain() {
  const settings = useSettings.getState();
  const enhance = useEnhance.getState();
  const craft = useCraft.getState();
  const legacy = legacyForgeApi(enhance.enhanceUseSharedApi ? undefined : enhance.enhanceApi,
    craft.craftUseSharedApi ? undefined : craft.craftApi);
  return resolveFeatureApiChain('enhance', !legacy, legacy ?? settings.textApi, settings);
}
