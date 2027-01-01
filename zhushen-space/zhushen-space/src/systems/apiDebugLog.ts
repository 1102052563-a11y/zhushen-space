import { create } from 'zustand';
import type { NarrativeTiming } from './narrativeTiming';

/* ── 全局 API 调试日志 ───────────────────────────────────────────────
   每次走 apiChatFallback 的调用（正文 + 所有演化阶段 + 各功能）都登记一条：
   发送的 messages（含 system/历史/各注入）+ 返回 content + 耗时 + 成败，
   以及消耗观测（借鉴 SoulLink 思想）：输入/输出字符量、上游真实 usage（有则记）、
   命中接口（模型/host/第几条 fallback 成功）。开发者面板按 label 分选项卡浏览 + 按 label 聚合消耗排行。
   按条数和文本量保留最近的完整调用。 */

export interface ApiUsage {
  prompt?: number; completion?: number; total?: number;
  // 接口返回的明细，可能已包含在输入、输出或总计中，不能重复相加。
  cached?: number; reasoning?: number; textOutput?: number;
}

export interface ApiCallLog {
  id: number;
  label: string;                                  // 调用来源（正文 / 物品演化 / …）
  messages: { role: string; content: string }[];  // 实际发送的消息数组
  parts?: { label: string; role: string; content: string }[];  // 结构化分段（仅正文：预设块/后历史/深度注入…），有则面板优先展示
  response: string;                                // 返回正文（流式累计后的最终）
  error?: string;
  pending: boolean;
  ok: boolean;
  ts: number;                                      // 开始时间
  ms?: number;                                     // 耗时
  charsIn: number;                                 // 输入字符总量（宏求值后实发口径）
  charsOut?: number;                               // 返回字符量（成功时）
  model?: string;                                  // 命中接口的模型 id
  host?: string;                                   // 命中接口的 host
  attempt?: number;                                // 第几条接口成功（1=首选；>1=前面的都失败回退到它）
  usage?: ApiUsage;                                // 上游返回的真实 token 用量（流式末块/一次性 JSON 里带 usage 才有）
  timing?: NarrativeTiming;                        // 普通正文的分段计时，含发起请求前的准备过程
}

/** 命中信息与用量可选，失败和中止时也可登记已观察到的计时。 */
export type ApiCallMeta = Pick<ApiCallLog, 'model' | 'host' | 'attempt' | 'usage' | 'timing'>;

interface ApiDebugState {
  calls: ApiCallLog[];
  capturing: boolean;                              // 总开关（默认开；可在面板里关）
  setCapturing: (v: boolean) => void;
  push: (label: string, messages: { role: string; content: string }[], parts?: { label: string; role: string; content: string }[]) => number;
  finish: (id: number, response: string, ok: boolean, error?: string, meta?: ApiCallMeta) => void;
  clear: () => void;
}

let _seq = 1;
const CAP = 60;
export const DEBUG_LOG_MIB = 16;
const TEXT_BUDGET = DEBUG_LOG_MIB * 1024 * 1024;

// 以 UTF-16 估算文本体积，消息与结构化分段分别计费。每次淘汰完整的旧记录，最新一条始终可调试。
const costs = new WeakMap<ApiCallLog, number>();
function retained(calls: ApiCallLog[]) {
  let total = 0;
  for (let i = 0; i < calls.length; i++) {
    if (i === CAP) return calls.slice(0, i);
    const c = calls[i];
    let bytes = costs.get(c);
    if (bytes === undefined) {
      let chars = c.charsIn + c.label.length + c.response.length + (c.error?.length ?? 0)
        + (c.model?.length ?? 0) + (c.host?.length ?? 0);
      for (const msg of c.messages) chars += msg.role.length;
      for (const part of c.parts ?? []) chars += part.label.length + part.role.length + part.content.length;
      bytes = 2 * chars;
      costs.set(c, bytes);
    }
    total += bytes;
    if (total > TEXT_BUDGET) return calls.slice(0, Math.max(1, i));
  }
  return calls;
}

export const useApiDebugLog = create<ApiDebugState>((set, get) => ({
  calls: [],
  capturing: true,
  setCapturing: (v) => set({ capturing: v }),
  push: (label, messages, parts) => {
    if (!get().capturing) return -1;
    const id = _seq++;
    const call: ApiCallLog = {
      id, label,
      // 深拷贝消息（避免后续被改），并对超长内容留全量（调试需要）
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      parts: parts?.map(({ label, role, content }) => ({ label, role, content })),
      response: '', pending: true, ok: false, ts: Date.now(),
      charsIn: messages.reduce((a, m) => a + (m.content?.length || 0), 0),
    };
    set((s) => ({ calls: retained([call, ...s.calls]) }));
    return id;
  },
  finish: (id, response, ok, error, meta) => {
    if (id < 0 || !get().calls.some(c => c.id === id)) return;
    set((s) => ({
      calls: retained(s.calls.map((c) => c.id === id
        ? { ...c, response, ok, error, pending: false, ms: Date.now() - c.ts, ...(ok ? { charsOut: (response || '').length } : {}), ...(meta ?? {}) }
        : c)),
    }));
  },
  clear: () => set({ calls: [] }),
}));

/** 非 hook 访问（apiChatFallback 等在非组件环境调用） */
export const apiDebugLog = {
  markSettlement(id: number, marks: Pick<NarrativeTiming, 'variablesMs' | 'readyMs'>) {
    useApiDebugLog.setState(s => {
      const call = s.calls.find(c => c.id === id);
      if (!call?.ok || !call.timing || call.timing.aborted) return s;
      return { calls: s.calls.map(c => c !== call ? c : { ...c, timing: { ...call.timing!, ...marks } }) };
    });
  },
  // 每个候选接口都可能使用不同的提示词。保留最后一次尝试的实际文本输入和用量。
  replaceInput(id: number, messages: { role: string; content: string }[]) {
    if (id < 0 || !useApiDebugLog.getState().calls.some(c => c.id === id)) return;
    const charsIn = messages.reduce((n, m) => n + m.content.length, 0);
    useApiDebugLog.setState(s => ({ calls: retained(s.calls.map(c => c.id !== id ? c : {
      ...c, messages: messages.map(m => ({ ...m })), charsIn,
    })) }));
  },
  push: (label: string, messages: { role: string; content: string }[], parts?: { label: string; role: string; content: string }[]) => useApiDebugLog.getState().push(label, messages, parts),
  finish: (id: number, response: string, ok: boolean, error?: string, meta?: ApiCallMeta) => useApiDebugLog.getState().finish(id, response, ok, error, meta),
};

const count = (...values: unknown[]) => values.find((v): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);

/** 各协议按字段读取累计快照。只保留计数，不复制原始回包或推理文本。 */
export function normApiUsage(u: any, previous?: ApiUsage): ApiUsage | undefined {
  if (!u || typeof u !== 'object') return previous;
  const prompt = count(u.prompt_tokens, u.input_tokens, u.promptTokenCount) ?? previous?.prompt;
  const completion = count(u.completion_tokens, u.output_tokens, u.candidatesTokenCount) ?? previous?.completion;
  const cached = count(u.prompt_tokens_details?.cached_tokens, u.input_tokens_details?.cached_tokens,
    u.prompt_cache_hit_tokens, u.cache_read_input_tokens, u.cachedContentTokenCount, u.cached_tokens) ?? previous?.cached;
  const textOutput = count(u.completion_tokens_details?.text_tokens, u.output_tokens_details?.text_tokens) ?? previous?.textOutput;
  const reasoning = count(u.completion_tokens_details?.reasoning_tokens, u.output_tokens_details?.reasoning_tokens,
    u.reasoning_tokens, u.thoughtsTokenCount) ?? previous?.reasoning;
  // 只有计数发生更新时，原有的合计才会过时。补发明细不能覆盖上游独立报告的总数。
  const updated = (previous?.prompt !== undefined && previous.prompt !== prompt)
    || (previous?.completion !== undefined && previous.completion !== completion);
  const total = count(u.total_tokens, u.totalTokenCount) ?? (updated ? undefined : previous?.total)
    ?? (prompt !== undefined && completion !== undefined ? prompt + completion : undefined);
  if (prompt === undefined && completion === undefined && total === undefined &&
      cached === undefined && reasoning === undefined && textOutput === undefined) return undefined;
  return { prompt, completion, total, ...(cached !== undefined && { cached }), ...(reasoning !== undefined && { reasoning }),
    ...(textOutput !== undefined && { textOutput }) };
}

export function responseUsage(data: any, previous?: ApiUsage) {
  return normApiUsage(data?.usage ?? data?.message?.usage ?? data?.usageMetadata, previous);
}

/** 调用方没给 label 时，从消息里自动推断一个短标签（取首条 system 的首个非空行前若干字），
 *  让各演化阶段/功能调用在面板里也能认出来。 */
export function autoApiLabel(messages: { role: string; content: string }[]): string {
  const sys = messages.find((m) => m.role === 'system') ?? messages[0];
  const line = (sys?.content || '').split('\n').map((l) => l.trim()).find(Boolean) || '调用';
  // 优先取首个【…】/[…] 里的名字（各阶段规则多以「【XX铁则】」开头），更干净
  const m = line.match(/[【\[]([^】\]]{2,16})[】\]]/);
  if (m) return m[1].trim();
  return line.replace(/^[#＃（(*\-—·•\s]+/, '').slice(0, 16) || '调用';
}
