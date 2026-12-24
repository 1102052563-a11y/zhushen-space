import { resolveApiChain, useSettings } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';

export async function requestStory(task: 'index' | 'summary' | 'large', system: string, input: string, signal?: AbortSignal):
  Promise<{ content: string; traceId?: number } | undefined> {
  if (signal?.aborted) throw new DOMException('剧情记忆已停止', 'AbortError');
  const ss = useSettings.getState(), cfg = ss.storyConfig;
  const legacy = ss.nmUseSharedApi ? (ss.textUseSharedApi ? ss.api : ss.textApi) : ss.nmApi;
  const chain = resolveApiChain('nm', legacy);
  const indexing = task === 'index';
  const model = (indexing ? cfg.indexModel : cfg.summaryModel).trim();
  const choices = indexing ? chain.slice(0,1) : chain;
  // 自动索引是可选环节。未配置接口时沿用本地结果，手动指定「始终」仍报告配置问题。
  if (indexing && cfg.mode === 'auto' && (!choices[0]?.baseUrl?.trim() || !choices[0]?.apiKey?.trim())) return;
  const { content, traceId } = await apiChatFallback(model ? choices.map(api=>({...api, modelId:model})) : choices, [
    {role:'system',content:system}, {role:'user',content:input},
  ], { promptTask: indexing ? 'storyIndex' : task === 'large' ? 'storyLarge' : 'storySmall', foreground:indexing, singleAttempt:indexing, signal, timeoutMs:cfg.requestTimeout * 1000,
    rawLang:true, requireContent:true, label:indexing ? '剧情索引' : '剧情总结' });
  return { content, traceId };
}
