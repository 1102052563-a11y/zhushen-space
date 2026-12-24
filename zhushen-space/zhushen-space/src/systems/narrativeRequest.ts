import { generationLog, httpFailureMessage, reportGenerationFailure } from './generationDiagnostics';
import { modelRequestParameters, profileMessages, resolvePromptProfile, type PromptProfile } from './modelPrompts';
import type { ModelTask } from '../platform/modelTasks';
import type { ApiConfig, TextGenPreset } from '../store/settingsStore';
import { fetchWithProxy, isKeyRotatableStatus, markKeyBad, markKeyGood, orderedKeys } from './apiChat';
import { apiLogFailure } from './apiLog';
import { applyOmitParams, buildProtocolRequest, extractOnceContent, protocolOf } from './apiUrl';
import type { ApiUsage } from './apiDebugLog';
import { narrativeUsage, readNarrativeStream, readNarrativeText } from './narrativeStream';
import type { NarrativeTimer } from './narrativeTiming';

type VisionPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export type NarrativeMessage = { role: string; content: string | VisionPart[] };
type Sampling = Pick<TextGenPreset, 'temperature' | 'max_tokens' | 'top_p' | 'frequency_penalty' | 'presence_penalty' | 'seed' | 'n'>;

/** 只给发送副本的最后一条玩家消息加图片，保留纯文本历史和可重试检查点。 */
export function attachImagesToLastUser(messages: { role: string; content: string }[], images?: string[]): NarrativeMessage[] {
  if (!images?.length) return messages;
  for (let i = messages.length - 1; i >= 0; i--) {
    const { role, content } = messages[i];
    if (role !== 'user') continue;
    const out: NarrativeMessage[] = messages.slice();
    const parts: VisionPart[] = content ? [{ type: 'text', text: content }] : [];
    for (const url of images) parts.push({ type: 'image_url', image_url: { url } });
    out[i] = { role, content: parts };
    return out;
  }
  return messages;
}

interface RequestOptions {
  apiChain: ApiConfig[];
  preset?: Sampling;
  outMessages: NarrativeMessage[];
  useStream: boolean;
  signal: AbortSignal;
  timing: NarrativeTimer;
  task?: ModelTask;
  promptTask?: 'narrative' | 'outline' | 'branchNarrative';
  promptProfile?: PromptProfile;
  onInput?(messages: { role: string; content: string }[]): void;
}

function requestBody(ep: ApiConfig, options: RequestOptions) {
  const { outMessages, preset, useStream } = options;
  const profile = resolvePromptProfile(options.promptProfile, ep.modelId);
  const messages = profileMessages(options.promptTask ?? 'narrative', profile, outMessages);
  if (options.onInput) options.onInput(messages.map(({ role, content }) => ({
    role, content: typeof content === 'string' ? content : content.map(p => p.type === 'text' ? p.text : '').join('\n'),
  })));
  const body: Record<string, unknown> = {
    model: ep.modelId,
    messages,
    temperature: preset?.temperature ?? ep.temperature,
    max_tokens: preset?.max_tokens ?? Math.max(ep.maxTokens || 0, 60000),
    top_p: preset?.top_p ?? ep.topP,
    stream: useStream,
  };
  if (preset?.frequency_penalty) body.frequency_penalty = preset.frequency_penalty;
  if (preset?.presence_penalty) body.presence_penalty = preset.presence_penalty;
  if (preset?.seed != null && preset.seed !== -1) body.seed = preset.seed;
  if (preset?.n != null && preset.n > 1) body.n = preset.n;
  modelRequestParameters(body, ep, profile !== 'off' ? options.promptTask ?? 'narrative' : undefined);
  return applyOmitParams(body, ep.omitParams);
}

export function checkNarrativeSignal(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('已取消', 'AbortError');
}

/** 一次任务共用信号、计时器和桌面任务记录。成功后只返回读取响应需要的协议与模型。 */
export async function sendNarrativeRequest(options: RequestOptions, send = fetchWithProxy) {
  const { apiChain, signal, timing, task } = options;
  let lastError: unknown;
  const failures: number[] = [];
  let attempt = 0;
  const label = options.promptTask === 'outline' ? '细纲生成' : options.promptTask === 'branchNarrative' ? '分支正文' : '正文生成';
  for (const ep of apiChain) {
    checkNarrativeSignal(signal);
    if (!ep.baseUrl || !ep.apiKey) continue;
    const keys = orderedKeys(ep);
    const body = requestBody(ep, options);
    for (const key of keys) {
      checkNarrativeSignal(signal);
      attempt++;
      const start = Date.now();
      const failed = (error: unknown, reply?: string, status?: number) => {
        const id = reportGenerationFailure({ label, error, reply, status, stage:'接口', model: ep.modelId, attempt, secrets: keys, ms: Date.now()-start });
        if (id) failures.push(id);
      };
      try {
        const request = buildProtocolRequest(ep, key, body);
        const payload = JSON.stringify(request.body);
        timing.request();
        const response = await send(request.url, {
          method: 'POST', headers: request.headers, body: payload, signal,
        }, { kind: 'narrative', task });
        checkNarrativeSignal(signal);
        if (response.ok) {
          markKeyGood(ep, key);
          generationLog.recovered(failures);
          return { response, model: ep.modelId, protocol: protocolOf(ep) };
        }
        const detail = await response.text();
        checkNarrativeSignal(signal);
        lastError = new Error(httpFailureMessage(response.status, detail, keys));
        failed(lastError, detail, response.status);
        if (keys.length > 1 && isKeyRotatableStatus(response.status)) {
          markKeyBad(ep, key, response.status);
          continue;
        }
      } catch (error) {
        checkNarrativeSignal(signal);
        if (error instanceof Error && error.name === 'AbortError') throw error;
        lastError = error;
        failed(error);
      }
      break;
    }
    if (lastError) console.warn('[正文] 接口请求未成功', ep.modelId, apiLogFailure(lastError));
  }
  throw lastError ?? new Error('全部正文接口调用失败');
}

interface ReadOptions {
  signal: AbortSignal;
  timing: NarrativeTimer;
  useStream: boolean;
  preview?: (text: string) => void;
  onReasoning?: () => void;
  capture?: (text: string) => void;
}

/** 一旦开始读正文就不再自动换接口。中止时仅交还已收到的片段，由界面决定如何保留。 */
export async function readNarrativeReply(
  { response, protocol }: Awaited<ReturnType<typeof sendNarrativeRequest>>,
  { signal, timing, useStream, preview, onReasoning, capture }: ReadOptions,
) {
  checkNarrativeSignal(signal);
  if (!useStream) {
    const raw = await readNarrativeText(response, timing);
    checkNarrativeSignal(signal);
    capture?.(raw);
    const data = JSON.parse(raw);
    if (data?.error) throw Error(String(data.error?.message || '接口在成功状态下返回错误'));
    const reply = String(extractOnceContent(protocol, data) ?? '');
    return { raw, reply, usage: narrativeUsage(data), aborted: false };
  }
  if (!response.body) throw new Error('模型未返回内容');
  let usage: ApiUsage | undefined;
  const { accumulated, aborted } = await readNarrativeStream(
    response.body, protocol, signal, preview, value => { usage = value; },
    onReasoning || capture ? { timing: onReasoning ? timing : undefined, onReasoning, capture } : undefined,
  );
  return { raw: accumulated, reply: accumulated, usage, aborted: aborted || signal.aborted };
}
