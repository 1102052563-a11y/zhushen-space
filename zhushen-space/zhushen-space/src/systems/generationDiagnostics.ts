// 仅驻留当前窗口。记录返回值，不保存请求头、请求消息、凭据、媒体二进制或推理字段。
import { lengthLimit, serviceErrorReason } from './completionStatus';
import type { ReviewTask } from './modelPrompts/checked';
import { requestReview } from './modelPrompts/reviewSummary';

export interface GenerationEvent {
  finish?: string;
  id: number;
  at: number;
  label: string;
  model?: string;
  status?: number;
  attempt?: number;
  ms?: number;
  stage: '接口' | '响应' | '校验' | '写入' | '配置';
  problem: string;
  hint: string;
  reply: string;
  shortened: boolean;
  /** 仅在修复已写入后提供。与模型原回复分开，不能截去操作数组中段。 */
  mvuCode?: string;
  recovered?: boolean;
  localFallback?: 'pending' | 'applied';
  repairs?: string[];
  /** 业务层确认的结果，仅供查看，与本地修复、模型回复分开。 */
  review?: string[];
  media?: boolean;
  mvuResult?: '已应用' | '部分应用' | '已修复' | '已修复所选项' | '已由 AI 修复' | '已重算' | '已重算所选项' | '重算已通过';
}
type Source = {
  check?: ReviewTask;
  mediaReview?: string[];
  finish?: string;
  label?: string; model?: string; status?: number; attempt?: number; ms?: number; traceId?: number;
  reply?: string; stage?: GenerationEvent['stage']; secrets?: readonly string[];
  localFallback?: number[];
  partialMvu?: boolean;
};
type Failure = Source & { error: unknown };
const LIMIT = 64000;
const HISTORY_LIMIT = 2000000;
const REVIEW_LINES = 8;
const REVIEW_WIDTH = 180;
let serial = 0;
let events: readonly GenerationEvent[] = [];
const observers = new Set<() => void>();
const reported = new WeakSet<object>();
const ping = () => { for (const cb of observers) cb(); };

function eventSize(e: GenerationEvent) {
  return e.reply.length + (e.mvuCode?.length ?? 0) + (e.review?.join('\n').length ?? 0);
}

function recent(rows: GenerationEvent[]) {
  let total = 0, failures = 0, received = 0;
  return rows.filter(e => {
    if (e.problem ? ++failures > 60 : ++received > 36) return false;
    const size = eventSize(e);
    if (total + size > HISTORY_LIMIT) return false;
    total += size;
    return true;
  });
}

// 失败会先写入历史。可本地接管的请求等调用方确认采用结果后，再决定是否提示。
export function needsGenerationAttention(e: GenerationEvent) {
  return !!e.problem && !e.recovered && e.localFallback !== 'pending';
}

export const generationLog = {
  snapshot: () => events,
  subscribe(cb: () => void) { observers.add(cb); return () => { observers.delete(cb); }; },
  clear() { events = []; ping(); },
  recovered(ids: number[]) {
    if (!ids.length) return;
    events = events.map(e => ids.includes(e.id) ? { ...e, recovered: true, localFallback: undefined } : e);
    ping();
  },
  appliedMvu(id: number, kind: '更新' | '重算' | '修复', partial = false, original?: number,
    output?: { code: string; secrets: readonly string[] }) {
    const target = events.find(e => e.id === id && !e.problem);
    if (!target) return;
    const merged = output && clean(output.code, output.secrets);
    const mvuCode = merged && eventSize({ ...target, mvuCode: merged }) <= HISTORY_LIMIT ? merged : undefined;
    const result = kind === '更新' ? '已应用' : kind === '重算' ? (partial ? '已重算所选项' : '已重算')
      : partial ? '已修复所选项' : '已修复';
    events = recent(events.map(e => {
      if (e.id === id) return { ...e, mvuResult: result, mvuCode,
        ...(e.review && { review: reviewLines(['本楼 MVU ' + result + '。'], e.review) }) };
      if (!partial && e.id === original && e.problem)
        return { ...e, recovered: true, mvuResult: kind === '重算' ? '重算已通过' : '已由 AI 修复' };
      return e;
    }));
    ping();
  },
  settleLocal(ids: number[], applied: boolean) {
    if (!ids.length) return;
    events = events.map(e => {
      if (e.localFallback !== 'pending' || !ids.includes(e.id)) return e;
      return applied ? { ...e, recovered: true, localFallback: 'applied' } : { ...e, localFallback: undefined };
    });
    ping();
  },
};

const OMIT = '〔已隐藏〕';
function clean(value: string, secrets: readonly string[] = []) {
  let text = String(value ?? '');
  for (const key of secrets) if (key && key.length >= 4) text = text.split(key).join(OMIT);
  // 部分网关将非正文片段拼在 content 里。包括半截标签和只收到结束标签的流。
  text = text.replace(/<(think|thought|thinking|reasoning|analysis|[\w-]+_cot)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, OMIT)
    .replace(/^[\s\S]*?<\/(?:think|thought|thinking|reasoning|analysis|[\w-]+_cot)\s*>/gi, OMIT);
  if (/"(?:reasoning(?:_content)?|thinking|thought(?:Signature)?|analysis|encrypted_content)"\s*:|"type"\s*:\s*"(?:thinking|reasoning|redacted_thinking)"/i.test(text)) {
    const scrub = (line: string) => {
      const prefix = line.match(/^\s*data:\s*/)?.[0] ?? '';
      try {
        const safe = JSON.parse(line.slice(prefix.length), (key, val) => {
          if (/^(?:thoughtSignature|reasoning.*|analysis|thinking|encrypted_content)$/i.test(key)) return OMIT;
          if ((key === 'thought' && typeof val === 'string') || val?.thought === true || /^(?:thinking|reasoning|redacted_thinking)$/.test(val?.type)) return OMIT;
          return val;
        });
        return prefix + JSON.stringify(safe);
      } catch { return OMIT; }
    };
    text = /^\s*data:/m.test(text) ? text.split('\n').map(scrub).join('\n') : scrub(text);
  }
  return text
    .replace(/\b(?:Bearer|Basic)\s+[^\s"'<>,]+/gi, 'Bearer ' + OMIT)
    .replace(/([?&](?:key|token|api[_-]?key|sig(?:nature)?|auth|access_token)=)[^&\s"'<>]+/gi,'$1'+ OMIT)
    .replace(/(["']?(?:x-api-key|api[_-]?key|access_token|authorization|cookie|token|password|secret)["']?\s*[:=]\s*["']?)[^\r\n",'}]+/gi, '$1'+OMIT)
    .replace(/\b(?:sk-[\w-]{8,}|AIza[\w-]{16,})/g, OMIT)
    .replace(/(?:data:[\w.+/-]+;base64,)?[a-z0-9+/]{480,}={0,2}/gi, '〔省略长编码数据〕');
}

export function httpFailureMessage(status: number, raw: string, secrets?: readonly string[]) {
  const safe = clean(raw, secrets);
  let message = safe;
  try {
    const obj = JSON.parse(safe);
    const detail = obj?.error?.message ?? obj?.message ?? obj?.error?.detail ?? obj?.error ?? obj?.detail;
    if (typeof detail === 'string' && detail.trim()) message = detail;
  } catch { /* 非 JSON 原样展示已过滤的摘要 */ }
  const summary = message.replace(/\s+/g, ' ').trim().slice(0, 240);
  return 'HTTP ' + status + (summary && summary !== OMIT ? ' · ' + summary : '');
}

/** 玩家提示只显示可理解的原因。服务商的原话和已过滤的响应保留在生成记录。 */
export function generationProblem(message: string) {
  const text = clean(message).trim();
  const match = /^HTTP\s+([45]\d\d)\b/i.exec(text);
  if (!match) return text;
  const prefix = 'HTTP ' + match[1] + ' · ';
  const status = Number(match[1]);
  if (status === 401) return prefix + '接口身份验证未通过。';
  if (status === 403) return prefix + '当前接口拒绝了访问。';
  if (status === 402 || (status === 429 && /余额不足|insufficient.quota/i.test(text))) return prefix + '接口余额或额度不足。';
  if (status === 429) return prefix + '已达到请求频率或额度限制。';
  if (status === 404) return prefix + '未找到接口或指定的模型。';
  if (status === 413 || /context_length|context window|too many tokens|上下文过长/i.test(text)) return prefix + '发送内容超过接口长度限制。';
  if (status === 408 || status === 504) return prefix + '等待接口响应超时。';
  if (status === 502) return prefix + '上游服务未正常响应。';
  if (status >= 500) return prefix + '服务端暂时无法完成请求。';
  return prefix + '接口未接受本次请求，具体原因见生成记录。';
}

export function failureMessage(value: unknown): string {
  if (value instanceof Error) return value.message || value.name;
  if (typeof value === 'object' && value) {
    try { return JSON.stringify(value); } catch { return '接口返回了无法读取的错误对象'; }
  }
  return String(value ?? '未提供错误信息');
}

function advise(error: string, status: number | undefined, stage: GenerationEvent['stage'], body: string, label: string) {
  if (status === 401 || status === 403) return '请检查接口密钥、模型权限和服务商的访问限制。';
  if (status === 429 || /上游限流|rate.limit/i.test(error)) return '可能达到速率或额度上限。请查看服务商返回的限制和重试时间。';
  if (status === 402) return '请检查账户余额和该模型的计费权限。';
  if (status === 404) return '请检查接口路径、协议与模型名称。';
  if (status === 413 || /context_length|context window|too many tokens/i.test(body)) return '输入可能超过上限。缩短上下文或调整模型窗口后再试。';
  if (status && status >= 500) return '服务端或中转异常。可稍后重试，或检查备用接口。';
  if (/超时|timeout|timed out/i.test(error)) return '请求未在时限内完成。检查服务端状态、网络和超时设置。';
  if (stage === '接口' && /模型请求失败或响应中断|网络|fetch|network/i.test(error)) {
    const failure = !status && !body
      ? '连接中断，未收到 HTTP 状态码或回复。无法判断服务端是否已处理请求。'
      : '收到响应后连接中断。请先核对已有结果。';
    if (/^(物品|主角)演化/.test(label))
      return failure + '若这一项仍未更新，可在「重算变量」中只选失败的项目和楼层。重试会再次请求模型。';
    if (/^MVU/.test(label)) return failure + '请先在「MVU 结算」中核对本楼，再决定是否重 Roll MVU。重试会再次请求模型。';
    return failure + '请检查连接、代理和接口地址。';
  }
  if (/网络|fetch|network/i.test(error)) return '请检查连接、代理和接口地址。未收到响应时无法确定服务端原因。';
  if (/推理|空响应|未返回正式|无响应体|内容为空/.test(error)) return '请核对输出长度、推理强度和响应协议。没有正式回复时无法执行更新。';
  if (stage === '配置') return '检查该功能是否指定了可用接口和模型。';
  if (stage === '写入') return '对照当前档案、目标编号和更新指令。重试前先核对已生效的结果。';
  if (/^(?:独立 MVU |变量)接口明确拒答/.test(error))
    return '模型拒绝了变量请求。请核对原始回复和变量模型设置，保留正文后可单独重算失败项。';
  if (stage === '校验') return '模型有返回，但未通过功能校验。请核对必填字段、指令格式或是否截断。';
  return '可对照接口返回与当前功能的模型配置进一步排查。';
}

function store(info: Source, error?: unknown) {
  const old = info.traceId ? events.find(e => e.id === info.traceId) : undefined;
  const id = old?.id ?? ++serial;
  const model = clean(info.model || old?.model || '', info.secrets).slice(0,100);
  const label = clean(info.label || old?.label || '模型生成', info.secrets).slice(0,60);
  const raw = old?.reply ?? clean(info.reply || '', info.secrets);
  const shortened = !!old?.shortened || raw.length > LIMIT;
  const reply = raw.length > LIMIT ? raw.slice(0, LIMIT * .75) + '\n…〔内容过长，已省略中段〕…\n' + raw.slice(-LIMIT * .25) : raw;
  const status = info.status ?? old?.status;
  let problem = error === undefined ? '' : clean(failureMessage(error), info.secrets).trim().slice(0, 1200) || '生成未完成';
  if (status && (problem === OMIT || problem === 'HTTP ' + status)) problem = httpFailureMessage(status, reply);
  const serviceError = Object.values(serviceErrorReason).includes(problem);
  const stage = serviceError ? '响应' : info.stage ?? (/写入|落地|事务|档案已变|入库|未生效/.test(problem) ? '写入' : '校验');
  let review = old?.review;
  if (!review && info.check) review = requestReview(info.check, reply, shortened, !!problem);
  if (!review && info.mediaReview?.length) review = reviewLines(info.mediaReview, [], info.secrets);
  if (review && problem && !old && !info.mediaReview) {
    const note = stage === '配置' ? '接口配置不完整，本次未发出请求。'
      : stage === '校验' || stage === '写入' ? stage + '环节有异常，详见失败原因。'
      : '本次未取得可用的正式结果。';
    review = [...review.slice(0, REVIEW_LINES - 1), note];
  }
  const event: GenerationEvent = {
    finish: info.finish ?? old?.finish,
    id, at: Date.now(), label, model, status, stage, problem, reply, shortened, repairs: old?.repairs, review,
    ...((info.mediaReview || old?.media) && { media: true }),
    ...(info.partialMvu && { mvuResult: '部分应用' }),
    attempt: info.attempt ?? old?.attempt, ms: info.ms ?? old?.ms,
    hint: info.partialMvu ? '可用操作已生效。请在「MVU 结算」中核对剩余问题。'
      : serviceError ? (problem === serviceErrorReason.story ? '请稍后重试正文，可在生成记录中核对原回复。' : '请稍后只重算失败的变量，原回复已保留。')
      : problem && lengthLimit(info.finish ?? old?.finish) ? '接口已报告达到输出上限。请检查该模型的输出预算，或在演化调度中开启截断续写。'
      : problem ? advise(problem, status, stage, reply, label) : '',
  };
  // 只暂缓这条调用链中可降级的超时、空回复和格式错误。鉴权、额度、配置和写入故障照常提示。
  if (problem && info.localFallback && (!status || status < 400) &&
      ((error instanceof Error && error.name === 'TimeoutError') || stage === '校验' || stage === '响应')) {
    info.localFallback.push(id);
    event.localFallback = 'pending';
  }
  events = recent([event, ...events.filter(e => e.id !== id)]);
  ping();
  return id;
}

export const receivedGeneration = (source: Source) => store({ ...source, stage: '响应' });
function reviewLines(notes: string[], previous: string[] = [], secrets?: readonly string[]) {
  const lines = new Set(previous);
  for (const note of notes) {
    if (lines.size >= REVIEW_LINES) break;
    const text = clean(note, secrets).replace(/\s+/g, ' ').trim();
    if (!text || text === OMIT) continue;
    lines.add(text.length > REVIEW_WIDTH ? text.slice(0, REVIEW_WIDTH - 1) + '…' : text);
  }
  return [...lines];
}
export function reportGenerationReview(id: number | undefined, notes: string[]): void {
  const target = id && events.find(e => e.id === id);
  if (!target || !notes.length) return;
  const review = reviewLines(notes, target.review);
  if (review.length === (target.review?.length ?? 0)) return;
  const updated = { ...target, review };
  if (eventSize(updated) > HISTORY_LIMIT) return;
  events = recent(events.map(e => e === target ? updated : e));
  ping();
}
export function reportGenerationRepair(traceId: number | undefined, notes: string[]) {
  if (!traceId || !notes.length || !events.some(e => e.id === traceId)) return;
  events = events.map(e => e.id === traceId
    ? { ...e, repairs: [...new Set([...(e.repairs ?? []), ...notes])].slice(0, 24) } : e);
  ping();
}
export function reportGenerationFailure({error, ...source}: Failure) {
  if (error instanceof Error && error.name === 'AbortError') return;
  if (typeof error === 'object' && error) {
    if (reported.has(error)) return;
    reported.add(error);
  }
  return store(source, error ?? '生成未完成');
}

type GenerationReply = { content: string; traceId?: number; api?: { apiKey?: string } };

function failedReply(result: GenerationReply, error: unknown, label?: string, localFallback?: number[]) {
  const { content: reply, traceId, api } = result;
  return reportGenerationFailure({ error, label, reply, traceId, localFallback, secrets: api?.apiKey?.split(/[\s,]+/) });
}

// 解析器的抛错仍交给原有事务处理，记录只负责把错误关联到同一次请求。
export function validateGeneration<T>(result: GenerationReply, parse: (content: string) => T): T {
  try { return parse(result.content); }
  catch (error) { failedReply(result, error); throw error; }
}

// 每个消费方独立持有，不能用“最后一条回复”判断并行任务的错误归属。
export function generationScope(label?: string, localFallback?: number[]) {
  let latest: GenerationReply | undefined;
  return {
    review(notes: string[]) { reportGenerationReview(latest?.traceId, notes); },
    repairs(notes: string[]) { reportGenerationRepair(latest?.traceId, notes); },
    watch<T extends GenerationReply>(result: T) { latest = result; return result; },
    fail(error: unknown) {
      if (latest) return failedReply(latest, error, label, localFallback);
    },
  };
}
