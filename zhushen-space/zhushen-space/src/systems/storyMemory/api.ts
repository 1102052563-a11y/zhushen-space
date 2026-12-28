import { resolveFeatureApiChain, useSettings } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import { jsonMode } from '../variableBatch';

export async function requestStory(task: 'index' | 'summary' | 'large', system: string, input: string, signal?: AbortSignal):
  Promise<{ content: string; traceId?: number } | undefined> {
  if (signal?.aborted) throw new DOMException('剧情记忆已停止', 'AbortError');
  const ss = useSettings.getState(), cfg = ss.storyConfig;
  const chain = resolveFeatureApiChain('nm', ss.nmUseSharedApi, ss.nmApi, ss);
  const indexing = task === 'index';
  const model = (indexing ? cfg.indexModel : cfg.summaryModel).trim();
  const configured = model ? chain.map(api => ({ ...api, modelId: model })) : chain;
  // “始终”也只向已就绪的索引接口发一次请求。没有可用项时直接本地匹配，避免误报调用失败。
  const choices = indexing ? configured.filter(api =>
    api?.baseUrl?.trim() && api.apiKey?.trim() && api.modelId?.trim()).slice(0, 1) : configured;
  if (indexing && !choices.length) return;
  const { content, traceId } = await apiChatFallback(choices, [
    {role:'system',content:system}, {role:'user',content:input},
  ], { promptTask: indexing ? 'storyIndex' : task === 'large' ? 'storyLarge' : 'storySmall', foreground:indexing, singleAttempt:indexing, signal, timeoutMs:cfg.requestTimeout * 1000,
    // 只延长剧情总结的首包等待。剧情索引仍按原时限回退本地，持续返回时沿用原空闲检测。
    firstByteTimeoutMs: indexing ? undefined : cfg.summaryFirstByteTimeout * 1000,
    ...(!indexing && ss.variableJson ? { extraForApi: jsonMode } : {}),
    rawLang:true, requireContent:true, label:indexing ? '剧情索引' : '剧情总结' });
  return { content, traceId };
}
