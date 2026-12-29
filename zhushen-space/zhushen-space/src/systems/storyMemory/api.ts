import { resolveFeatureApiChain, useSettings, type ApiConfig } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import { jsonMode } from '../variableBatch';
import { resolveIndexApi } from './indexApi';

export async function requestStory(task: 'index' | 'summary' | 'large', system: string, input: string, signal?: AbortSignal, indexApi?: ApiConfig):
  Promise<{ content: string; traceId?: number } | undefined> {
  if (signal?.aborted) throw new DOMException('剧情记忆已停止', 'AbortError');
  const ss = useSettings.getState(), cfg = ss.storyConfig;
  const indexing = task === 'index';
  let choices: ApiConfig[];
  if (indexing) {
    const api = indexApi ?? resolveIndexApi(ss);
    if (!api) return;
    choices = [api];
  } else {
    const chain = resolveFeatureApiChain('nm', ss.nmUseSharedApi, ss.nmApi, ss);
    const model = cfg.summaryModel.trim();
    choices = model ? chain.map(api => ({ ...api, modelId: model })) : chain;
  }
  const { content, traceId } = await apiChatFallback(choices, [
    {role:'system',content:system}, {role:'user',content:input},
  ], { promptTask: indexing ? 'storyIndex' : task === 'large' ? 'storyLarge' : 'storySmall', foreground:indexing, singleAttempt:indexing, signal, timeoutMs:cfg.requestTimeout * 1000,
    // 只延长剧情总结的首包等待。剧情索引仍按原时限回退本地，持续返回时沿用原空闲检测。
    firstByteTimeoutMs: indexing ? undefined : cfg.summaryFirstByteTimeout * 1000,
    ...(!indexing && ss.variableJson ? { extraForApi: jsonMode } : {}),
    rawLang:true, requireContent:true, label:indexing ? '剧情索引' : '剧情总结' });
  return { content, traceId };
}
