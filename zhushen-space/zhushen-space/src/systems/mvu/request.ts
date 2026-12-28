import type { retrySelection } from './moduleRetry';
import type { ApiConfig } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import type { PromptMessage } from '../narrativeDiagnostics';
import { displayNarrative } from '../narrativeOutput';
import { equal } from './castFields';
import { resolveMvuApiChain } from './api';
import { recordMvuContext } from '../../store/mvuContextStats';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { replayRules } from './replayRules';
import { originalMvuBase, findMvuPrompt, isSeparateMvuPrompt, mvuStoryMessages, mvuWorldHeader, renderMvu, type MvuBaseline, type MvuSource } from './narrative';
import { useSettings } from '../../store/settingsStore';
import { resolveMvuBreakPreset, mvuPresetMessages } from './breakPreset';
import { builtinMvuMessages } from './builtinBreak';
import { isMvuStoryRefusal, storyRefusalReason } from './refusal';
import { parseMvuReply, stripMvuUpdates } from './protocol';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { buildMvuSnapshot } from './snapshot';

export interface MvuRequest {
  apiChain: ApiConfig[];
  prompt: string;
  input: string;
  world?: string;
  data?: Record<string, unknown>;
  baseline?: MvuBaseline;
  reroll?: boolean;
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
export function splitMvuRequest(messages: PromptMessage[], input: string, apiChain?: ApiConfig[], recent = '') {
  const prompt = findMvuPrompt(messages);
  const index = prompt ? messages.findIndex(m => m.role === 'system' && m.content === prompt) + 1 : -1;
  const next = messages[index];
  const mvuWorld = next?.role === 'system' && next.content.startsWith(mvuWorldHeader)
    ? next.content.slice(mvuWorldHeader.length) : undefined;
  const clean = mvuWorld !== undefined ? messages.filter((_, i) => i !== index) : messages;
  if (apiChain && (!prompt || !isSeparateMvuPrompt(prompt))) throw Error('缺少独立 MVU 提示词，已停止生成。');
  if (!prompt) return { story: clean, mvuUpdate: undefined, mvuWorld, mvuOriginal: undefined };
  const prepared = originalMvuBase(messages, prompt, input);
  if (!prepared) throw Error('行动前的变量或规则已改变，请重新生成。');
  const { base, macro } = prepared;
  const phase = apiChain ? '正文参考' : '随正文';
  const cached = macro?.input === input && macro.view.stats.phase === phase &&
    (!macro.policy.budget || macro.policy.recent === recent.slice(-5000)) ? macro : undefined;
  const context = cached?.policy ?? captureContext(base.data, recent);
  const baseline = { data: base.data, rules: base.rules, context };
  const projected = forModel(prompt, baseline, input, '', phase, cached?.view);
  recordMvuContext(projected.stats);
  const visible = projected.prompt;
  const sent = visible === prompt ? clean : clean.map(m =>
    m.role === 'system' && m.content === prompt ? { ...m, content: visible } : m);
  return {
    story: apiChain ? mvuStoryMessages(sent, visible) : sent,
    mvuUpdate: apiChain ? { apiChain, input, prompt, world: mvuWorld, baseline } : undefined,
    mvuWorld, mvuOriginal: { prompt, context, actionData: baseline.data,
      ...(!apiChain ? { sentView: { data: projected.data, separate: false } } : {}) },
  };
}

function forModel(original: string, base: MvuBaseline, input: string, story: string,
  phase: Parameters<typeof projectMvuContext>[3], cached?: ReturnType<typeof projectMvuContext>) {
  const offset = original.indexOf('---\n<status_current_variable>');
  const view = cached ?? projectMvuContext(base, input, story, phase, base.context, original.slice(offset));
  return { prompt: original.slice(0, offset) + view.prompt, data: view.data, stats: view.stats };
}

/** 玩家输入和正文只作为事实交给变量接口，不包含旧回合、附件、思考草稿或正文接口误出的补丁。 */
export async function requestMvuUpdate(request: MvuRequest, text: string, signal: AbortSignal): Promise<MvuSource> {
  const { apiChain, input, baseline } = request;
  const story = displayNarrative(stripMvuUpdates(text), t => t);
  if (isMvuStoryRefusal(story)) throw Error(storyRefusalReason);
  const world = request.world ?? '';
  const source = { prompt: request.prompt, world, ...(baseline ? { actionData: baseline.data } : {}),
    ...(baseline?.context ? { context: baseline.context } : {}) };
  const { prompt, data, stats } = baseline
    ? forModel(request.prompt, baseline, input, story, request.reroll ? '重算' : '独立更新')
    : { ...request, stats: undefined };
  const settings = useSettings.getState();
  const { strategy, randomHeader } = settings.mvuBreak;
  // 本轮只计算一次宏和随机头，接口失败切换时复用。预设不携带 API、脚本或正则。
  const builtin = strategy === 'builtin' ? builtinMvuMessages({ prompt, input, story, world, randomHeader }) : undefined;
  const constrain = (rows: PromptMessage[]) => request.retry?.constrain(rows) ?? rows;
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
  try {
    if (stats && !signal.aborted) recordMvuContext(stats);
    const { content } = await apiChatFallback(apiChain, messages, {
      label: 'MVU · 独立更新', foreground: true, signal, requireContent: true,
      preExpanded: true, preparedForApi, rawLang: true, timeoutMs: 120000,
      extraForApi: api => ({ temperature: api.temperature, top_p: api.topP }),
    });
    return { ...source, update: content, ...(data ? { sentView: { data, separate: true } } : {}) };
  } catch (error) {
    if (signal.aborted) throw error;
    // 提供方的响应和异常可能含有认证信息，不能记录到楼层和存档。
    const status = error instanceof Error && error.message.match(/\bHTTP \d{3}\b/)?.[0];
    return { ...source, update: '', pending: '独立 MVU 接口未返回有效内容' + (status ? '（' + status + '）' : '') };
  }
}

// 取上一份行动前变量求解，严禁拿已扣过药/已发过奖励的当前状态二次计算。
export async function rerollMvuUpdate(before: MvuBaseline, input: string, narrative: string, id: number,
  signal: AbortSignal, current: () => boolean, retry?: ReturnType<typeof retrySelection>) {
  const apiChain = mvuRoutes(true, []).update!;
  // 发送的数值已精简，等待期间还须核对被隐藏的战斗配置。
  const state = () => {
    const { data, rules } = buildMvuSnapshot(input);
    return { data, rules };
  };
  const live = state();
  useMvuRollFailure.setState({ failure: undefined });
  const baseline = { ...before, rules: replayRules(before.rules) };
  const response = await requestMvuUpdate({
    prompt: renderMvu(baseline, true), apiChain, input, world: before.worldBookText, baseline, reroll: true, retry,
  }, narrative, signal);
  if (signal.aborted || !current()) return;
  const code = response.update ?? '';
  try {
    if (response.pending) throw Error(response.pending);
    if (!equal(state(), live)) throw Error('请求期间游戏变量已改变');
    if (retry) return retry.combine(code, before.data);
    parseMvuReply(code, before.data, undefined, undefined, { separate: true });
    return { code };
  } catch (error) {
    const reason = error instanceof Error ? error.message : '更新块无法解析';
    useMvuRollFailure.setState({ failure: { id, code, reason } });
    throw Error(reason);
  }
}
