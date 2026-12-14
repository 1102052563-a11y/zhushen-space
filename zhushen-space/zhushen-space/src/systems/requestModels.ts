import { isDesktop } from '../platform';
import { modelFetch } from '../platform/network';
import { modelsFetchArgs, type ProtocolApi } from './apiUrl';

/** 各功能面板共用同一条模型列表请求路径，并保留各自已有的超时设置。 */
export function requestModels(api: ProtocolApi, signal?: AbortSignal) {
  const timeout = signal ?? (isDesktop() ? AbortSignal.timeout(60_000) : undefined);
  return modelFetch(...modelsFetchArgs(api, timeout));
}
