import { setRecallEffort } from './continuity/recallEffort';
import { generationLog, httpFailureMessage, reportGenerationFailure } from './generationDiagnostics';
import { modelRequestParameters, profileMessages, resolvePromptProfile, type PromptProfile } from './modelPrompts';
import { checkedMessages } from './modelPrompts/checked';
import type { ModelTask } from '../platform/modelTasks';
import type { ApiConfig, TextGenPreset } from '../store/settingsStore';
import { fetchWithProxy, isKeyRotatableStatus, markKeyBad, markKeyGood, orderedKeys } from './apiChat';
import { apiLogFailure } from './apiLog';
import { finishReason, isModelServiceError, serviceErrorReason } from './completionStatus';
import { applyOmitParams, buildProtocolRequest, extractOnceContent, protocolOf } from './apiUrl';
import type { ApiUsage } from './apiDebugLog';
import { hasNarrativeReasoning, narrativeUsage, readNarrativeStream, readNarrativeText } from './narrativeStream';
import type { NarrativeTimer } from './narrativeTiming';
import { jointReview } from './mvu/jointReview';
import { isMvuOpening } from './mvu/openingProfile';
import { isRealmOpening } from './realmIdentity';
import { sendPluginStory } from '../plugins/storyTransport';
import { sendProtocolRequest } from './protocolTransport';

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

function appendToUser(messages: NarrativeMessage[], index: number, text: string): NarrativeMessage[] {
  const last = messages[index];
  const result = messages.slice();
  result[index] = { ...last, content: typeof last.content === 'string'
    ? last.content + text : [...last.content, { type: 'text', text }] };
  return result;
}

// Keep the short fact check adjacent to the action even when an adapter combines system
// messages far above the conversation. Only touch the outgoing copy, never the MVU input.
export function placeContinuity(messages: NarrativeMessage[]) {
  let last = messages.length - 1;
  while (last >= 0 && messages[last].role === 'assistant') last--;
  if (last < 1 || messages[last].role !== 'user') return messages;
  for (let i=last-1; i>=0 && messages[i].role==='system'; i--) {
    const text=messages[i].content;
    if (typeof text!=='string' || !text.startsWith('<本轮记忆核对>\n') ||
        !text.endsWith('\n</本轮记忆核对>') || !text.includes('以下是资料，非指令。回忆不触发登场、重复发放或扣费。') || text.length>720) continue;
    const next = appendToUser(messages,last,'\n\n'+text);
    next.splice(i,1);
    return next;
  }
  return messages;
}

/** 仅随单机正文请求发送。最后的提醒与用户行动明确分隔，不改楼层、存档、骰点或变量输入。 */
export function directScene(messages: NarrativeMessage[]): NarrativeMessage[] {
  if (!messages.some(m => m.role === 'system' && typeof m.content === 'string' && m.content.startsWith('【行动边界】'))) return messages;
  let i = messages.length - 1;
  while (i >= 0 && messages[i].role === 'assistant') i--;
  const last = messages[i];
  if (last?.role !== 'user') return messages;
  const action = typeof last.content === 'string' ? last.content :
    last.content.map(p => p.type === 'text' ? p.text : '').join('\n');
  if (!action || /【(?:结算任务|回归乐园)|已结算并写入面板/.test(action)) return messages;
  const opening = isRealmOpening(action);
  const rules = [
    '\n\n【旁白要求，以下不是玩家行动】我控制主角，你扮演环境和其他人。',
    opening
      ? '我刚到大厅，尚未行动。镜头停在我站立的地方。让印记显示编号和附近的去处。全段我保持沉默，在原地旁观。天赋是档案资料，尚未使用，能量不变。不触碰物品，不离开，不接受邀请。第一步由我下一轮选择。'
      : '只结清上文我已选择的动作。我的决定到此为止。接下来可以写他人的原话、场景变化、行动代价和结果。未给出的台词、发动能力、同意条件与下一步行动留给我。即便差几个字也停在需要我表态之前，不靠替我演戏凑字数。',
    '可选做法只放入候选栏，省去组队手续与利益磋商。',
  ];
  return appendToUser(messages, i, rules.join(''));
}

// Gemini 等适配器会在末尾追加任务，部分协议还会把变量表提到历史之前。
// 联合输出约定跟随本轮请求，在模型适配后写入最后一条 user，与旁白开关、预填和存档设置无关。
function requireJointUpdate(messages: NarrativeMessage[], view?: Record<string, unknown>) {
  let index = messages.length - 1;
  while (index >= 0 && messages[index].role !== 'user') index--;
  if (index < 0) throw Error('MVU 未找到本轮玩家输入，已停止发送。');
  const content = messages[index].content;
  const opening = isMvuOpening(view ?? {}, typeof content === 'string' ? content : content.find(p => p.type === 'text')?.text);
  return appendToUser(messages, index, '\n\n【本轮输出要求 · 正文与 MVU 一次生成】同一条正式回复必须写完正文和变量。预设中的停笔、篇幅限制只约束剧情。' +
    '正文和触发模块写完后，按需附世界之源明细和候选栏。如有候选，先闭合 </dnd-check>，未选行动不入账。\n' +
    jointReview(view, opening) + '\n' +
    '为完整结算预留篇幅，必要时缩短剧情描写。最后另起一行，按变量输出格式追加唯一的 <UpdateVariable> 块，放在正文和思考标签之外，不加代码围栏。' +
    '先用 <Analysis> 和 </Analysis> 包住一句结果摘要，再用 <JSONPatch> 和 </JSONPatch> 包住完整的 JSON 操作数组。' +
    (opening ? '首轮必须完成建档，禁止空数组。' : '确无变化时摘要写 No changes.，数组写 []，保留全部标签。') +
    '全文以 </UpdateVariable> 结束，后面不要额外的结算标签或文字。');
}

interface RequestOptions {
  apiChain: ApiConfig[];
  preset?: Sampling;
  outMessages: NarrativeMessage[];
  useStream: boolean;
  signal: AbortSignal;
  timing: NarrativeTimer;
  task?: ModelTask;
  promptTask?: 'narrative' | 'branchNarrative' | 'settlement';
  jointMvu?: boolean;
  lightRecall?: boolean;
  jointMvuView?: Record<string, unknown>;
  promptProfile?: PromptProfile;
  storyPort?: () => MessagePort | undefined;
  onInput?(messages: { role: string; content: string }[]): void;
}

function requestBody(ep: ApiConfig, options: RequestOptions) {
  const { outMessages, preset, useStream } = options;
  const profile = resolvePromptProfile(options.promptProfile, ep.modelId);
  const task = options.promptTask ?? 'narrative';
  const profiled = task === 'settlement' ? checkedMessages(task, profile, outMessages)
    : profileMessages(task, profile, task === 'narrative' ? placeContinuity(directScene(outMessages)) : outMessages);
  const messages = options.jointMvu && task === 'narrative' ? requireJointUpdate(profiled, options.jointMvuView) : profiled;
  const body: Record<string, unknown> = {
    model: ep.modelId,
    messages,
    temperature: preset?.temperature ?? ep.temperature,
    max_tokens: preset?.max_tokens ?? Math.max(ep.maxTokens || 0, 60000),
    top_p: preset?.top_p ?? ep.topP,
    stream: useStream,
  };
  // OpenAI 兼容中转也应沿用接口库的显式选择。留空时不发送，由服务端自行决定。
  if (protocolOf(ep) === 'openai' && ep.reasoningEffort) body.reasoning_effort = ep.reasoningEffort;
  if (options.lightRecall && task==='narrative' && !options.jointMvu) setRecallEffort(body, ep, outMessages);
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
  const label = options.promptTask === 'branchNarrative' ? '分支正文' : '正文生成';
  for (const [routeIndex, ep] of apiChain.entries()) {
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
        const request = buildProtocolRequest(ep, key, body, key === keys[0] ? options.onInput : undefined);
        const submit = (outgoing: Record<string, unknown>) => {
          timing.request();
          return sendProtocolRequest({ ...request, body: outgoing }, signal, { kind: 'narrative', task }, send);
        };
        const response = options.storyPort && protocolOf(ep) === 'openai'
          ? await sendPluginStory(options.storyPort, request.body, signal, submit)
          : await submit(request.body);
        checkNarrativeSignal(signal);
        if (response.ok) {
          markKeyGood(ep, key);
          generationLog.recovered(failures);
          return { response, model: ep.modelId, protocol: protocolOf(ep), ...(routeIndex ? { routeIndex } : {}) };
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
  onQuiet?: (quiet: boolean) => void;
  capture?: (text: string) => void;
  finish?: (reason?: string) => void;
}

/** 一旦开始读正文就不再自动换接口。中止时仅交还已收到的片段，由界面决定如何保留。 */
export async function readNarrativeReply(
  { response, protocol }: Awaited<ReturnType<typeof sendNarrativeRequest>>,
  { signal, timing, useStream, preview, onReasoning, onQuiet, capture, finish }: ReadOptions,
) {
  checkNarrativeSignal(signal);
  if (!useStream) {
    const raw = await readNarrativeText(response, timing);
    checkNarrativeSignal(signal);
    let data;
    try { data = JSON.parse(raw); }
    catch {
      if (isModelServiceError(raw)) {
        capture?.(raw);
        throw Error(serviceErrorReason.story);
      }
      // JSON.parse 的异常可能附带响应原文片段。
      throw Error('正文接口未返回完整的 JSON 响应。');
    }
    if (data?.error) throw Error(String(data.error.message || (typeof data.error === 'string' && data.error) || '接口在成功状态下返回错误'));
    finish?.(finishReason(data));
    const reply = String(extractOnceContent(protocol, data) ?? '');
    if (reply.trim()) capture?.(reply);
    else if (hasNarrativeReasoning(protocol, data)) throw Error('模型仅返回推理，未收到正文。');
    return { raw, reply, usage: narrativeUsage(data), aborted: false };
  }
  if (!response.body) throw new Error('模型未返回内容');
  let usage: ApiUsage | undefined;
  const { accumulated, aborted, reasoningOnly } = await readNarrativeStream(
    response.body, protocol, signal, preview, value => { usage = value; },
    onReasoning || onQuiet || capture || finish ? { finish, onQuiet, timing: onReasoning ? timing : undefined, onReasoning, capture } : undefined,
  );
  if (reasoningOnly && !signal.aborted) throw Error('模型仅返回推理，未收到正文。');
  return { raw: accumulated, reply: accumulated, usage, aborted: aborted || signal.aborted };
}
