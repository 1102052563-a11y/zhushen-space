import { resolveApiChain, useSettings, type ApiConfig } from '../store/settingsStore';
import { keysOf } from './apiUrl';

export type SocialFeature = 'npcDiary' | 'groupChat';

export function socialApiReady(api: ApiConfig) {
  return !!api.baseUrl?.trim() && !!api.modelId?.trim() && keysOf(api).length > 0;
}

// 已选路由全部不可用时停止，避免把日记或群消息发给之前手填的接口。
export function socialApiChain(feature: SocialFeature, settings = useSettings.getState()) {
  const direct = feature === 'npcDiary' ? settings.npcDiaryApi : settings.groupChatApi;
  const fallback = settings.apiRoutes?.[feature]?.length ? undefined : direct;
  return resolveApiChain(feature, fallback, settings).filter(socialApiReady);
}

export function socialApiParams(api: ApiConfig) {
  return { temperature: api.temperature, top_p: api.topP };
}
