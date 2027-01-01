import { storyInterruption } from '../plugins/storyTransport';
import { askStoryRecovery } from '../plugins/storyRecoveryDialog';
import { readNarrativeReply, sendNarrativeRequest } from './narrativeRequest';
import { stripContinuityEcho } from './continuity/echo';
import { stripLeakedThinking } from './stateApply';
import { stripMvuUpdates } from './mvu/protocol';
import { isModelServiceError } from './completionStatus';

type Read = Parameters<typeof readNarrativeReply>;
type Request = Parameters<typeof sendNarrativeRequest>;
type Controls = { check(): void; phase(value: string): void; visible(text: string): string };

// Only trim a demonstrable overlap at the join. Keep punctuation and short
// repeated words, and never rewrite the part that was already shown.
export function joinStory(prefix: string, continuation: string) {
  const tail = continuation.trimStart();
  if (tail.startsWith(prefix)) return tail;
  const max = Math.min(prefix.length, tail.length, 4096);
  for (let n = max; n >= 8; n--) {
    if (prefix.endsWith(tail.slice(0, n))) return prefix + tail.slice(n);
  }
  return prefix + continuation;
}

// The helper can close a broken stream with a synthesized stop. Only the
// original transport knows whether the provider actually finished the turn.
export async function readRecoverableStory(transport: Read[0], options: Request[0], read: Read[1],
    controls: Controls, send?: Request[1]) {
  if (!options.storyPort || !read.useStream) return readNarrativeReply(transport, read);
  const port = options.storyPort();
  const endpoint = options.apiChain[transport.routeIndex ?? 0];
  const { signal } = read;
  let prefix = '';
  let current = transport;
  for (;;) {
    let partial = '';
    const combine = (s: string) => prefix ? joinStory(prefix, stripLeakedThinking(s)) : s;
    let result;
    try {
      result = await readNarrativeReply(current, {
        ...read,
        preview: text => read.preview?.(combine(text)),
        capture: text => { partial = text; read.capture?.(combine(text)); },
      });
    } catch (error) {
      if (!storyInterruption(current.response) || !partial.trim() || signal.aborted) throw error;
      result = { raw: partial, reply: partial, usage: undefined, aborted: false };
    }
    const reason = storyInterruption(current.response);
    if (signal.aborted || (result.aborted && !reason)) {
      if (!prefix) return result;
      const merged = combine(result.reply);
      return { ...result, reply: merged, raw: merged, aborted: true };
    }
    if (!reason && !prefix) return result;
    controls.check();
    const merged = combine(result.reply);
    if (!reason) {
      if (!result.reply.trim() || isModelServiceError(result.reply) || merged.trim() === prefix.trim()) {
        throw Error('续写未收到新正文，已保留原片段，本轮未结算。');
      }
      return { ...result, reply: merged, raw: merged };
    }
    read.finish?.('no_marker');
    // Do not feed hidden reasoning or a half-written transaction back to the model.
    if (isModelServiceError(result.reply.trim())) throw Error('正文接口返回服务错误，本轮未结算。');
    const visible = stripMvuUpdates(stripContinuityEcho(stripLeakedThinking(prefix ? merged : controls.visible(merged)), true))
      .replace(/<(?:think|thinking|thought)\b[\s\S]*$/i, '')
      .replace(/<Analysis\b[\s\S]*$/i, '').trimEnd();
    if (!visible.trim()) throw Error('正文连接中断，未收到可续写的内容，本轮未结算。');
    if (!port || options.storyPort() !== port) throw Error('插件会话已切换，本轮未结算。');
    read.capture?.(visible);
    read.preview?.(visible);
    controls.phase('正文传输中断，等待确认…');
    const choice = await askStoryRecovery(reason, visible, signal);
    controls.check();
    if (options.storyPort() !== port) throw Error('插件会话已切换，本轮未结算。');
    if (choice === 'keep' && reason === 'unconfirmed') return { ...result, raw: merged, reply: merged };
    if (choice !== 'continue') throw Error('已暂停结算，可在生成记录查看收到的正文片段。');
    prefix = visible;
    const messages = options.outMessages.slice();
    if (messages.at(-1)?.role === 'assistant' && /^\s*<think\b/i.test(String(messages.at(-1)?.content))) messages.pop();
    messages.push({role:'assistant',content:prefix}, {role:'user',content:
      '上一条回复因网络中断。请紧接已收到的最后一个字续写同一回合，只输出尚未写完的后半部分。' +
      '不要重复已有段落、重排行动、重开回合或解释续写，原有编号和格式接着往下写。' +
      (options.jointMvu ? '最后一次性提供覆盖整回合的完整变量更新。' : '')});
    controls.phase('正在从断处续写…');
    current = await sendNarrativeRequest({ ...options, apiChain: [endpoint], outMessages: messages }, send);
    controls.check();
  }
}
