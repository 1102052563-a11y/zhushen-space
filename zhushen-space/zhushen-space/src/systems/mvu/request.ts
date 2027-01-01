import { addLookupNote } from './lookup';
import { failedRoll, rerollFeedback } from './rerollFeedback';
import type { retrySelection } from './moduleRetry';
import type { ApiConfig } from '../../store/settingsStore';
import { jsonMode, variableFormat } from '../variableBatch';
import { blockedOutput, EmptyCompletionError, isModelServiceError, lengthLimit, serviceErrorReason, variableTiming } from '../completionStatus';
import { apiChatFallback, currentApiSignal } from '../apiChat';
import { emptyVariableResponse } from '../variableRepair';
import { emptyReplyTrace, noteMvuFailure, rerollReceipt } from './settlementDiagnostics';
import type { PromptMessage } from '../narrativeDiagnostics';
import { displayNarrative } from '../narrativeOutput';
import { replayConflict, type ReplayProfiles } from './replayProfiles';
import { resolveMvuApiChain } from './api';
import { recordMvuContext } from '../../store/mvuContextStats';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { replayRules } from './replayRules';
import { originalMvuBase, findMvuPrompt, isSeparateMvuPrompt, mvuStoryMessages, mvuWorldHeader, renderMvu, type MvuBaseline, type MvuSource } from './narrative';
import { useSettings } from '../../store/settingsStore';
import { resolveMvuBreakPreset, mvuPresetMessages } from './breakPreset';
import { builtinMvuMessages } from './builtinBreak';
import { isMvuStoryRefusal, isVariableRefusal, mvuVariableRefusalReason, storyRefusalReason } from './refusal';
import { readNativePatch } from './nativePatch';
import { mvuGuardOptions } from './guardMode';
import { parseMvuReply, stripMvuUpdates } from './protocol';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { buildMvuSnapshot } from './snapshot';

// 仅正式请求期间保留实际路由，不把接口地址、凭据和消息放进回放快照。
export const responseEndpoint = new WeakMap<MvuSource, ApiConfig>();

export interface MvuRequest {
  apiChain: ApiConfig[];
  prompt: string;
  input: string;
  world?: string;
  data?: Record<string, unknown>;
  baseline?: MvuBaseline;
  reroll?: boolean;
  feedback?: string;
  retry?: ReturnType<typeof retrySelection>;
}

/** 在发送正文前核对两条路由，避免写完正文才发现没有配置变量接口。 */
export function mvuRoutes(separate: boolean, text: ApiConfig[]) {
  const chain = resolveMvuApiChain();
  const first = chain[0];
  if (!first?.baseUrl?.trim() || !first.apiKey?.trim() || !first.modelId?.trim()) {
    throw Error('请在「演化调度 → MVU API 接口」中配置接口地址、密钥和模型 ID，或跟随已配置的正文接口。');
  }
  if (separate) resolveMvuBreakPreset(useSettings.getState());
  return separate ? { story: text, update: chain } : { story: chain, update: undefined };
}

// 恢复时从原始消息还原调用方式和变量，不把密钥、地址等配置写入检查点。
export function splitMvuRequest(messages: PromptMessage[], input: string, apiChain?: ApiConfig[], recent = '', itemIndex = false) {
  const original = findMvuPrompt(messages);
  const index = original ? messages.map(m => m.role === 'system' ? m.content : '').lastIndexOf(original) + 1 : -1;
  const next = messages[index];
  const mvuWorld = next?.role === 'system' && next.content.startsWith(mvuWorldHeader)
    ? next.content.slice(mvuWorldHeader.length) : undefined;
  const clean = mvuWorld !== undefined ? messages.filter((_, i) => i !== index) : messages;
  if (apiChain && (!original || !isSeparateMvuPrompt(original))) throw Error('缺少独立 MVU 提示词，已停止生成。');
  if (!original) return { story: clean, mvuUpdate: undefined, mvuWorld, mvuOriginal: undefined };
  const { base, prompt, macro } = originalMvuBase(messages, original, input);
  const phase = apiChain ? '正文参考' : '随正文';
  const cached = macro?.input === input && macro.policy.recent === recent.slice(-5000) && macro.view.stats.phase === phase
    ? macro : undefined;
  const context = cached?.policy ?? captureContext(base.data, recent);
  const baseline = { data: base.data, rules: base.rules, context };
  const { prompt: visible, data } = forModel(prompt, baseline, input, '', phase, { itemIndex }, cached?.view);
  const sent = visible === original ? clean : clean.map((m, i) =>
    i === index - 1 ? { ...m, content: visible } : m);
  const story = apiChain ? mvuStoryMessages(sent, visible) : sent;
  return {
    story: addLookupNote(story, data, input),
    mvuUpdate: apiChain ? { apiChain, input, prompt, world: mvuWorld, baseline } : undefined,
    mvuWorld, mvuOriginal: { prompt, context, actionData: baseline.data, actionRules: baseline.rules,
      ...(!apiChain ? { sentView: { data, separate: false } } : {}) },
  };
}

function forModel(original: string, base: MvuBaseline, input: string, story: string,
  phase: Parameters<typeof projectMvuContext>[3], { json = false, restoreRules = false, itemIndex = false } = {},
  cached?: ReturnType<typeof projectMvuContext>) {
  const offset = original.indexOf('---\n<status_current_variable>');
  const header = original.slice(0, offset);
  const preparedBody = phase === '随正文' || phase === '正文参考' ? original.slice(offset) : '';
  const view = cached ?? projectMvuContext(base, input, story, phase, base.context, { json, restoreRules, preparedBody, itemIndex });
  if (phase === '随正文' || phase === '正文参考') recordMvuContext(view.stats);
  return { prompt: (json ? header.replace('UpdateVariable 块', 'JSON 对象') : header) + view.prompt,
    data: view.data, stats: view.stats };
}

/** 玩家输入和正文只作为事实交给变量接口，不包含旧回合、附件、思考草稿或正文接口误出的补丁。 */
export async function requestMvuUpdate(request: MvuRequest, text: string, signal: AbortSignal): Promise<MvuSource> {
  const { apiChain, input, baseline } = request;
  const story = displayNarrative(stripMvuUpdates(text), t => t);
  if (useSettings.getState().mvuGuardMode !== 'native') {
    if (isModelServiceError(text)) throw Error(serviceErrorReason.story);
    if (isMvuStoryRefusal(story)) throw Error(storyRefusalReason);
  }
  const world = request.world ?? '';
  const source = { prompt: request.prompt, world, ...(baseline ? { actionData: baseline.data, actionRules: baseline.rules } : {}),
    ...(baseline?.context ? { context: baseline.context } : {}) };
  const settings = useSettings.getState();
  const { strategy, randomHeader } = settings.mvuBreak;
  // 本轮只计算一次宏和随机头，接口失败切换时复用。预设不携带 API、脚本或正则。
  // 整轮重算与独立更新共用协议。分组重试另有固定的序号约束。
  const json = settings.variableJson && !!baseline && !request.retry;
  const { prompt, data, stats } = baseline
    ? forModel(request.prompt, baseline, input, story, request.reroll ? '重算' : '独立更新',
      { json, restoreRules: !!request.retry })
    : { ...request, stats: undefined };
  const builtin = strategy === 'builtin' ? builtinMvuMessages({ prompt, input, story, world, randomHeader, json }) : undefined;
  const constrain = (rows: PromptMessage[]) => {
    const feedback = request.reroll && request.feedback;
    if (feedback) {
      const last = rows.map(m => m.role).lastIndexOf('user');
      rows = last < 0 ? [...rows, { role: 'user', content: feedback }]
        : rows.map((m, i) => i === last ? { ...m, content: m.content + '\n' + feedback } : m);
    }
    if (json) return [...rows, { role: 'user', content: variableFormat('MVU') }];
    return request.retry?.constrain(rows) ?? rows;
  };
  const preparedForApi = builtin && ((api: ApiConfig) => constrain(builtin(api)));
  let messages: PromptMessage[];
  try {
    const preset = resolveMvuBreakPreset(settings);
    messages = preparedForApi ? preparedForApi(apiChain[0]) : preset
      ? mvuPresetMessages(preset, { prompt, input, story, world, data: data ?? contextForMacros(buildMvuSnapshot(input), input) })
      : [
        ...(world ? [{ role: 'system', content: world }] : []),
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify({ 玩家行动: input, 本轮正文: story }) },
      ];
    if (!preparedForApi) messages = constrain(messages);
  } catch {
    return { ...source, update: '', pending: 'MVU 提示词组装失败，请检查预设条目和宏后重 Roll。' };
  }
  const stop = currentApiSignal();
  try {
    if (stats && !signal.aborted) recordMvuContext(stats);
    const options: NonNullable<Parameters<typeof apiChatFallback>[2]> = {
      label: 'MVU · 独立更新', reviewTask: 'mvuUpdate', foreground: true, signal, requireContent: true,
      detectEmptyStream: !request.data,
      preExpanded: true, preparedForApi, rawLang: true, firstByteTimeoutMs: variableTiming.firstByteTimeoutMs,
      extraForApi: api => ({
        ...(settings.mvuUseSharedApi ? { temperature: settings.variableTemperature } : { temperature: api.temperature, top_p: api.topP }),
        ...(json ? jsonMode(api) : {}),
      }),
    };
    let retried: EmptyCompletionError | undefined;
    const { content, api, traceId, finish } = await apiChatFallback(apiChain, messages, {
      ...options, timeoutMs: variableTiming.timeoutMs,
    }).catch(error => {
      if (!(error instanceof EmptyCompletionError) || request.data || signal.aborted || stop.aborted) throw error;
      // 自动纠错已含一次空答恢复，保留它的指定路由和事务预检，不叠加补取。
      if (!request.reroll && !request.retry && settings.variableAutoRepair && settings.mvuGuardMode !== 'native')
        return emptyVariableResponse(error, apiChain);
      // 常规主备都已用尽。沿用最后实际请求的路由、原快照和约束，补取不轮换、不重写正文。
      const last = apiChain.filter(a => a?.apiKey && a.baseUrl).at(-1);
      if (!last) throw error;
      retried = error;
      return apiChatFallback([last], messages, {
        ...options, timeoutMs: variableTiming.timeoutMs, label: 'MVU · 空回复重试', singleAttempt: true,
      });
    });
    const pending = settings.mvuGuardMode === 'native' && content?.trim() ? undefined
      : isModelServiceError(content) ? serviceErrorReason.mvu
      : isVariableRefusal(content) ? mvuVariableRefusalReason
      : blockedOutput(finish) ? '变量接口未提供可用的正式内容。'
      : lengthLimit(finish) ? '变量接口达到输出上限，未执行可能截断的指令。' : undefined;
    const result = { ...source, update: content, traceId, finish, pending,
      ...(data ? { sentView: { data, separate: true } } : {}) };
    // 补取期间即使打开了纠错开关，也不能为同一轮再发一次修复请求。
    if (api && !retried) responseEndpoint.set(result, api);
    if (retried?.traceId) emptyReplyTrace.set(result, retried.traceId);
    return result;
  } catch (error) {
    if (signal.aborted || stop.aborted) throw error;
    // 提供方的响应和异常可能含有认证信息，不能记录到楼层和存档。
    if (error instanceof EmptyCompletionError) {
      const why = error.reasoningOnly ? '仅返回推理，未收到正式更新' : '未返回正式更新';
      return { ...source, update: '', finish: error.finish, traceId: error.traceId,
        pending: '独立 MVU 接口' + why + '。可保留正文单独重 Roll MVU' };
    }
    if (error instanceof Error && error.name === 'TimeoutError') {
      const why = error.message.includes('首包') ? '等待首包超时'
        : /未收到数据|无有效增量/.test(error.message) ? '接收数据中断超时'
        : error.message.includes('总时限') ? '达到请求总时限' : '请求超时';
      const detail = error.message.includes('仅收到推理') ? '仅收到推理，没有正式更新' : '未取得完整更新';
      return { ...source, update: '', pending: '独立 MVU 接口' + why + '，' + detail + '。可保留正文单独重 Roll MVU' };
    }
    const status = error instanceof Error && error.message.match(/\bHTTP \d{3}\b/)?.[0];
    return { ...source, update: '', pending: '独立 MVU 接口未返回有效内容' + (status ? '（' + status + '）' : '') };
  }
}

// 取上一份行动前变量求解，严禁拿已扣过药/已发过奖励的当前状态二次计算。
export async function rerollMvuUpdate(before: MvuBaseline, input: string, narrative: string, id: number,
  signal: AbortSignal, current: () => boolean, retry?: ReturnType<typeof retrySelection>,
  floor?: Parameters<typeof rerollFeedback>[1], reminder?: string, receive?: (receipt: ReturnType<typeof rerollReceipt>) => void,
  profiles?: ReplayProfiles) {
  const apiChain = mvuRoutes(true, []).update!;
  // 发送的数值已精简，等待期间还须核对被隐藏的战斗配置。
  const state = () => {
    const { data, rules } = buildMvuSnapshot(input);
    return { data, rules };
  };
  const live = state();
  const { failure, history: saved } = useMvuRollFailure.getState();
  const group = retry?.target.indices?.join();
  const previous = failure?.id === id && !failure.action ? failure : undefined;
  const { history, feedback } = rerollFeedback(id, floor, saved, previous, retry?.target, reminder);
  // 在新回复到达前保留上一次代码和同次错误。取消或超时不能让修复入口退回旧楼。
  const baseline = { ...before, rules: replayRules(before.rules) };
  const response = await requestMvuUpdate({
    prompt: renderMvu({ ...baseline, input }, true), apiChain, input, world: before.worldBookText, baseline, reroll: true, retry, feedback,
  }, narrative, signal);
  if (signal.aborted || !current()) return;
  const code = response.update ?? '';
  const verified = <T>(result: T) => {
    if (previous && useMvuRollFailure.getState().failure === previous)
      useMvuRollFailure.setState({ failure: undefined });
    // 此时只通过格式预检。业务校验和写入会在恢复行动前检查点之后执行。
    receive?.(rerollReceipt(response, floor));
    return floor ? { ...result, history } : result;
  };
  let conflict = '';
  try {
    if (response.pending) throw Error(response.pending);
    const policy = mvuGuardOptions(true);
    if (policy.native) {
      if (retry) return verified(retry.combine(code, before.data, policy));
      readNativePatch(code, true);
      return verified({ code });
    }
    conflict = replayConflict(live, state(), profiles);
    if (conflict) throw Error(conflict === '更新规则' ? '请求期间更新规则已改变' : '请求期间游戏变量已改变，涉及 ' + conflict);
    if (retry) return verified(retry.combine(code, before.data, policy));
    parseMvuReply(code, before.data, undefined, undefined, { ...policy, separate: true });
    return verified({ code });
  } catch (error) {
    const reason = error instanceof Error ? error.message : '更新块无法解析';
    noteMvuFailure(response.traceId, conflict ? '重算未应用，已保留原结果。' + reason
      : reason === mvuVariableRefusalReason || reason === serviceErrorReason.mvu ? reason
      : 'MVU 重算未通过校验，已保留原结果。请展开「MVU 结算」核对。');
    const noCode = !code.trim() || isModelServiceError(code) || isVariableRefusal(code);
    const keep = noCode && previous?.code.trim() && (!saved || saved.id === id && saved.replayId === floor?.replayId);
    useMvuRollFailure.setState({ failure: keep ? previous : { id, code, reason, group },
      history: failedRoll(history, reason, group) });
    throw Error(reason);
  }
}
