import { resolveApiChain, resolveFeatureApiChain, useSettings, type ApiConfig } from '../../store/settingsStore';
import { keysOf } from '../apiUrl';

/** 只有明确配置的索引才占用回合前的等待时间。共用正文连接时，填写索引模型才启用。 */
export function resolveIndexApi(ss = useSettings.getState()): ApiConfig | undefined {
  const model = ss.storyConfig.indexModel.trim();
  const routed = !!ss.apiRoutes?.nm?.length;
  if (!routed && ss.nmUseSharedApi && !model) return;

  // 已选的记忆路由全部不可用时，不再回退到正文或旧版独立接口。
  const chain = routed ? resolveApiChain('nm', undefined, ss)
    : resolveFeatureApiChain('nm', ss.nmUseSharedApi, ss.nmApi, ss);
  const api = chain.find(a => a?.baseUrl?.trim() && keysOf(a).length && (model || a.modelId?.trim()));
  return api && model ? { ...api, modelId: model } : api;
}
