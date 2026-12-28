import { resolveApiChain, type ApiConfig, type ApiEndpoint } from '../store/settingsStore';

interface TeamApi {
  teamUseSharedApi: boolean;
  teamApi: ApiConfig;
}
interface Routes {
  apiLibrary: ApiEndpoint[];
  apiRoutes: Record<string, string[]>;
  textUseSharedApi: boolean;
  api: ApiConfig;
  textApi: ApiConfig;
}

export function teamApiReady(api: ApiConfig) {
  return !!(api.baseUrl?.trim() && api.apiKey?.trim() && api.modelId?.trim());
}

/** 冒险团演化和获邀入团使用同一组接口。选了独立路由后，禁用整组不会改投其他地址。 */
export function teamApiChain(team: TeamApi, settings: Routes): ApiConfig[] {
  if (team.teamUseSharedApi) {
    const shared = settings.textUseSharedApi ? settings.api : settings.textApi;
    return resolveApiChain('team', shared, settings).filter(teamApiReady);
  }
  const direct = settings.apiRoutes?.team?.length ? undefined : team.teamApi;
  return resolveApiChain('team', direct, settings).filter(teamApiReady);
}
