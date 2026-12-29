// 长上下文可能等数分钟才收到首包。收流后仍按连续空闲计时。
export const variableTiming = { firstByteTimeoutMs: 300000, timeoutMs: 120000 } as const;

// 中转可能用 HTTP 200 返回整句服务故障。仅忽略大小写、空白，不剥引号或提取局部台词。
export function isModelServiceError(reply: string): boolean {
  if (reply.length > 160) return false;
  const message = reply.trim().replace(/\s+/g, ' ').toLowerCase();
  return message === 'i encountered an error doing what you asked. could you try again?' ||
    message === 'i seem to be encountering an error. can i try something else for you?';
}

export const serviceErrorReason = {
  story: '正文模型报告服务错误，未返回剧情。本轮未结算，请稍后重试正文。',
  variable: '变量接口报告模型服务错误，本次没有可执行的更新。',
  mvu: '独立 MVU 接口报告模型服务错误，本次没有可执行的更新。',
};

// 仅标记确实未收到正式输出的请求。独立 MVU 还可识别未获结束标记的空流。
export class EmptyCompletionError extends Error {
  traceId?: number;
  constructor(readonly finish: string, readonly reasoningOnly: boolean) {
    super(reasoningOnly ? '模型仅返回推理，未收到正式内容'
      : finish === 'no_marker' ? '接口未返回正式内容或结束标记（空回复）' : '模型正常结束但未返回正式内容（空回复）');
  }
}

/** 只记录协议约定的结束标记。无结束标记不能单独证明截断。 */
export function finishReason(data: any): string | undefined {
  const reason = data?.choices?.[0]?.finish_reason ?? data?.candidates?.[0]?.finishReason
    ?? data?.delta?.stop_reason ?? data?.stop_reason ?? data?.incomplete_details?.reason;
  if (typeof reason === 'string' && reason) {
    const value = reason.toLowerCase();
    return /^(?:stop|stop_sequence|length|max_tokens|max_output_tokens|end_turn|content_filter|safety|recitation|tool_calls|tool_use|refusal|pause_turn)$/.test(value)
      ? value : 'other';
  }
  if (data?.type === 'message_stop') return 'done';
}

export const lengthLimit = (reason?: string) => /^(length|max_tokens|max_output_tokens)$/.test(reason ?? '');
export const blockedOutput = (reason?: string) => /^(safety|content_filter|recitation|refusal)$/.test(reason ?? '');
export function finishLabel(reason?: string) {
  if (!reason) return '';
  if (reason === 'no_marker') return '流结束，未收到结束标记';
  return (lengthLimit(reason) ? '达到输出上限' : '结束原因') + ' · ' + reason;
}

export function trackFinish(previous: string | undefined, next: string | undefined) {
  return !next || (next === 'done' && previous) || lengthLimit(previous) || blockedOutput(previous) ? previous : next;
}
