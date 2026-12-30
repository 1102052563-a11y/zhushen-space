import { EmptyCompletionError, finishReason, trackFinish } from './completionStatus';
import { generationLog, httpFailureMessage, receivedGeneration, reportGenerationFailure } from './generationDiagnostics';
import { promptCatalog, modelRequestParameters, profileMessages, resolvePromptProfile, type PromptTask } from './modelPrompts';
import type { ApiConfig } from '../store/settingsStore';
import { useSettings } from '../store/settingsStore';
import { hasSameOriginPages, isDesktop } from '../platform';
import { modelFetch, type ModelSchedule } from '../platform/network';
import { beginModelTask } from '../platform/modelTasks';
import { beginBackgroundGeneration } from '../platform/backgroundGeneration';
import { readStreamLines } from './streamLines';
import { apiLogFailure, apiLogHost } from './apiLog';
import { applyOmitParams, buildProtocolRequest, protocolOf, keysOf, extractStreamDelta, extractStreamReasoning, extractOnceContent, type ApiProtocol } from './apiUrl';   // 地址归一化+参数排除+三协议构造/解析+多Key
import { acquireApiSlot } from './apiThrottle';
import { apiDebugLog, autoApiLabel, normApiUsage, type ApiUsage } from './apiDebugLog';
import { reportConsistency } from './evoGuard';
import { expandPromptText, makePromptExpandCtx } from './promptExpand';   // 统一展开：条件模板(<if var/cond>) → ST 宏
import { hasPromptConditions } from './promptConditions';
import { usePlayer } from '../store/playerStore';

/* 界面语言=越南语/英文时，给「内容演化」类 AI 调用追加一条指令：**自由文本值**用该语言输出，
   但指令语法/字段名/JSON 结构/数字、以及系统按中文匹配的枚举词(类别/品级/阶位/属性名)一律保留中文——翻了会解析出错。
   正文/生图/翻译/记忆/名称对账等须保持原样的调用，传 opts.rawLang=true 跳过。 */
function outputLangDirective(): string {
  let lang = 'zh-Hans';
  try {
    const s = useSettings.getState();
    if (!s.evolveOutputLang) return '';   // 开关关 → 不注入（演化仍出中文，靠显示层机翻）
    lang = s.language;
  } catch { return ''; }
  const name = lang === 'vi' ? 'Tiếng Việt（越南语）' : lang === 'en' ? 'English（英文）' : '';
  if (!name) return '';
  return `\n\n【输出语言＝${name}】你生成的一切**自由文本值**（物品/技能/天赋/NPC/势力/领地等的名称、描述、简介、对白、称呼、旁白、评语、理由等自然语言）一律用 ${name} 书写。`
    + `但以下**必须保留中文原样、绝不翻译**：`
    + `① 指令语法与标签（<state>、<upstore>、createItem、addSkill、addFaction、hp.C1、eq.B1、character.<id>.* 等）、字段名/键名、JSON 结构、占位符、数字、代码；`
    + `② 系统**枚举词**——物品类别(武器/防具/饰品/法宝/材料/消耗品/丹药/符箓…)、品级/稀有度(凡物/普通/精良/稀有/史诗/传说/极道…)、阶位(一阶~十四阶)、六维属性名(体质/力量/敏捷/智力/感知/精神)、状态词——系统按中文匹配，翻译会导致解析/上色/定阶出错，务必保留中文原词。`
    + `一句话：**只把面向玩家阅读的自由文本换成 ${name}，结构/字段/枚举/数字全部照旧中文。**`;
}

/* 正文专用「输出语言」指令：**仅当界面语言=越南语且「演化内容用当前语言生成」开关开**时生效——
   让正文 API 的散文/对白/名称用越南语，但结构/字段/枚举/模块标题/数字保持中文（否则 <state> 解析出错）。
   正文 callApi 不走 apiChatFallback，故单独导出、由 App 注入。
   ⚠ 只越南语返回指令；中文/英文一律返回 ''（正文保持原样，绝不影响其他语言正常使用）。
   与 evolveOutputLang 同开关 → 正文与演化两侧同时切越南语，名称天然对齐，不会出现「正文赤霄剑 / 数据 Kiếm Xích Tiêu」脱节。 */
export function narrativeLangDirective(): string {
  try {
    const s = useSettings.getState();
    if (!s.evolveOutputLang) return '';        // 总开关关 → 正文与演化都保持中文（靠显示层机翻）
    if (s.language !== 'vi') return '';         // 仅越南语；中文/英文正文保持中文原样，不影响正常使用
  } catch { return ''; }
  const name = 'Tiếng Việt（越南语）';
  return `【输出语言＝${name}·仅本回合正文】本回合正文的一切**自然语言文字**（叙述、对白、心理、旁白、场景与动作描写，以及文中出现的人物/物品/技能/地点等名称与其描述）一律用 ${name} 书写。`
    + `但以下**必须保留中文原样、绝不翻译**（翻了前端会解析/结算出错）：`
    + `① 结构化指令与标签——<state>、<upstore>、createItem/addSkill/addFaction 等 helper、hp.C1/eq.B1/character.<id>.* 等短指令、字段名/键名、JSON、占位符、数字、代码；`
    + `② 系统**枚举词**——物品类别(武器/防具/饰品/法宝/材料/消耗品/丹药/符箓…)、品级/稀有度(凡物/普通/精良/稀有/史诗/传说/极道…)、阶位(一阶~十四阶)、六维属性名(体质/力量/敏捷/智力/感知/精神)、状态词；`
    + `③ 各结构模块的**固定标题与字段名**（状态栏、<状态结算>、【主角资源】等世界书/预设规定的模块名与字段名）保持中文，只把其中面向玩家的自由文本值换成 ${name}。`
    + `⚠**特别强调（系统播报/结算/公告块）**：即便世界书/预设里这类块的模板是用中文写的，你也**必须**把块内的**说明句、旁白、状态描述、提示文字**改写成 ${name}——只保留【模块标题关键词】和上面②的枚举词/③的字段名为中文。`
    + `例：时间结算块里「时间结算：+30分钟」→标题词与单位保留、其余照常；但「准备时间已结束」「即将进行首次试炼」「初始试炼强化难度」这类**描述句一律写成 ${name}**，不得整段照抄中文模板。`
    + `一句话：**给玩家读的散文、名称、说明句 → ${name}；喂给程序解析的结构/字段/枚举/数字/模块标题 → 照旧中文。**`;
}

// 默认云端网关；可被「本地网关地址」覆盖（localStorage drpg-gateway-url），用于走你本地网关脚本（你家 IP，仿 SillyTavern 本地后端）
const GW_DEPLOYED = 'https://zhushen-multiplayer.1102052563.workers.dev/api/gw/proxy';
/** 用户填写的「本地网关地址」原文（未填=''）。tools/local-gateway/local-gateway.mjs 一键脚本或本地 wrangler dev 均可。 */
export function localGatewayUrl(): string {
  try { return ((typeof localStorage !== 'undefined' ? localStorage.getItem('drpg-gateway-url') : '') || '').trim(); } catch { return ''; }
}
/** 当前生效的网关代理地址：填了「本地网关地址」就用本地网关（你家 IP），否则用云端 */
export function gwProxyBase(): string {
  const t = localGatewayUrl().replace(/\/+$/, '');
  if (t) return /\/api\/gw\/proxy$/.test(t) ? t : t + '/api/gw/proxy';
  return GW_DEPLOYED;
}
// 只保留最近使用的接口提示，避免切换配置后整场会话一直持有旧地址和 Key。淘汰不修改用户设置。
const ENDPOINT_LIMIT = 128;
const COOLDOWN_LIMIT = 512;
function remember<T>(cache: Map<string, T>, key: string, value: T, limit = ENDPOINT_LIMIT) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value!);
}
// 同一源 CORS/混合内容失败后，后续请求直接走代理，避免每回合重复失败。
const directFailedOrigins = new Map<string, true>();
function originOf(url: string): string {
  try { return new URL(url, typeof location !== 'undefined' ? location.href : undefined).origin; } catch { return ''; }
}
function isSameOrigin(url: string): boolean {
  try { return typeof location !== 'undefined' && new URL(url, location.href).origin === location.origin; } catch { return false; }
}
function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError';
}
/* 服务端转发（绕过浏览器 SSL/混合内容/CORS）：
   ⓪ 填了「本地网关地址」→ **最优先**走本地网关（你家 IP，仿 SillyTavern 本地后端）：
      同源 Pages 代理和云端 worker 的出口都是 Cloudflare 机房 IP，救不了「按 IP 风控/拒机房段」的中转——
      用户显式配置本地网关就是点名要家宽 IP，必须压过同源代理（否则部署站上填了也永远轮不到，形同虚设）。
      本地网关连不上（脚本没开）→ 自动降级走下面的常规链路，不影响使用。
   ① 部署环境优先**同源** /proxy（真实地址放 X-Upstream 头）——proxy 调用本身同源、无 CORS、零外部依赖，与 fanren 的 /api/llm-proxy 同款；
   ② 同源代理缺失(本地 dev / 非 Pages 部署) → 回退跨站云端网关 worker（?url=，仿 SillyTavern 后端转发）。*/
async function fetchViaProxy(url: string, init?: RequestInit): Promise<Response> {
  if (localGatewayUrl()) {
    try {
      return await fetch(`${gwProxyBase()}?url=${encodeURIComponent(url)}`, init);   // gwProxyBase 此时=本地网关
    } catch (e) {
      if (isAbortError(e) || init?.signal?.aborted) throw e;
      console.warn('[代理] 本地网关连不上（脚本未启动？），本次回退同源/云端代理。要用家宽 IP 转发请双击「启动本地网关.bat」', apiLogFailure(e));
    }
  }
  if (hasSameOriginPages()) {
    try {
      const headers = new Headers(init?.headers as HeadersInit | undefined);
      headers.set('X-Upstream', url);                                   // 真实上游地址(含 http/https)放头里，由同源代理服务端转发
      const r = await fetch('/proxy/llm', { ...init, headers });
      // 我们的 proxy 函数对任何响应(含上游错误码)都带 ACAO 头；没有=该响应非本函数(如非 Pages 部署的 404) → 落网关
      if (r.headers.has('access-control-allow-origin')) return r;
      // 页面兜底可能持续返回数据。丢弃响应时主动关闭，不让握手阻塞下一次尝试。
      void r.body?.cancel().catch(() => {});
    } catch (e) {
      if (isAbortError(e) || init?.signal?.aborted) throw e;
    }
  }
  if (init?.signal?.aborted) throw init.signal.reason ?? new DOMException('已取消', 'AbortError');
  return await fetch(`${GW_DEPLOYED}?url=${encodeURIComponent(url)}`, init);   // 云端兜底（走到这里时本地网关已失败/未配置，不能再用 gwProxyBase）
}
/** 先直连中转；若因 SSL / CORS / 混合内容失败，自动改走服务端代理转发。
 *  傻瓜化：用户只管粘地址；http/裸IP/无CORS 的公网中转会被自动救活。
 *  仿 fanren：按 origin 记忆——某源直连失败过，之后直接走代理，不再每回合先撞一遍 CORS。
 *  注:IP 锁定的中转(本地能用线上不能)需把「本地网关地址」设为你本地 worker，才会用你家 IP 转发。 */
export async function fetchWithProxy(url: string, init?: RequestInit, schedule?: ModelSchedule): Promise<Response> {
  // 安装包直连填写的地址，失败交给原有接口链处理，禁止静默改经公共代理。
  if (isDesktop() || import.meta.env.MODE === 'mobile') return modelFetch(url, init, schedule);
  // 不需要/不能代理：非绝对 http(s)、已是代理地址(网关 /api/gw/)、或本就同源(如手填 /proxy/<上游>) → 直接发
  const proxyable = /^https?:\/\//i.test(url) && !url.includes('/api/gw/') && !isSameOrigin(url);
  if (!proxyable) return await fetch(url, init);

  const origin = originOf(url);
  if (origin && directFailedOrigins.has(origin)) return await fetchViaProxy(url, init);   // 已知此源直连不行 → 直接走代理
  try {
    return await fetch(url, init);
  } catch (e) {
    if (isAbortError(e) || init?.signal?.aborted) throw e;
    if (origin) remember(directFailedOrigins, origin, true);
    return await fetchViaProxy(url, init);
  }
}

/* 多接口轮流调用 + 失败 fallback 的 chat completion（供收尾/吐槽/NPC/物品演化/骰子 等非正文功能用）。
   ⚠ 统一带 stream:true——很多中转站/「假流式」模型对**非流式**请求直接回 204 空体；与正文生成 callApi 的逻辑保持一致。
   响应：流式 SSE（data:{delta}）逐块读取、累积成整段返回（背景调用要完整内容，不做增量展示）；
        接口若忽略 stream 直接回一次性 JSON 也兼容。
   chain：按优先级排好的接口列表（上=先调用），逐个尝试，失败/超时自动切下一条；全部失败抛最后一个错误。 */
/* ── 多 Key 轮换（P1·借鉴 ApiHub）：同一接口填多个 Key（逗号/换行分隔），401/403/429 换下一个 Key 再试同一接口。
   冷却表/游标只放内存——不进 store（避免 persist 抖动；刷新即忘无所谓）；整个轮换过程占同一个 acquireApiSlot 名额。 */
const _keyCooldown = new Map<string, number>();   // baseUrl+'\n'+key → 冷却到期时间戳（key 经空白拆分绝不含换行，无碰撞）
const _keyCursor = new Map<string, string>();     // baseUrl → 上次成功的 key（下次从它开始，免得每次都从坏 Key 撞起）
const ckey = (base: string, k: string) => base + '\n' + k;
/** 该接口的 Key 尝试顺序：上次成功的排最前，冷却中的靠后；全在冷却也不空转（照序试，冷却只影响排序） */
export function orderedKeys(api: { baseUrl?: string; apiKey?: string }): string[] {
  const keys = keysOf(api);
  if (keys.length <= 1) return keys;
  const base = api.baseUrl || '';
  const lastGood = _keyCursor.get(base);
  const gi = lastGood ? keys.indexOf(lastGood) : -1;
  const rotated = gi > 0 ? [...keys.slice(gi), ...keys.slice(0, gi)] : keys;
  const now = Date.now();
  const hot = rotated.filter((k) => (_keyCooldown.get(ckey(base, k)) ?? 0) <= now);
  const cold = rotated.filter((k) => (_keyCooldown.get(ckey(base, k)) ?? 0) > now);
  return [...hot, ...cold];
}
/** 记坏 Key：429（配额/限流）冷却 60s；401/403（无效 Key）冷却 5 分钟——先用别的 Key，坏 Key 稍后再试 */
export function markKeyBad(api: { baseUrl?: string }, key: string, status: number): void {
  const now = Date.now();
  for (const [id, until] of _keyCooldown) if (until <= now) _keyCooldown.delete(id);
  remember(_keyCooldown, ckey(api.baseUrl || '', key), now + (status === 429 ? 60_000 : 300_000), COOLDOWN_LIMIT);
}
/** 记好 Key：该接口下次从它开始 */
export function markKeyGood(api: { baseUrl?: string }, key: string): void {
  remember(_keyCursor, api.baseUrl || '', key);
  _keyCooldown.delete(ckey(api.baseUrl || '', key));
}
/** Key 维度可救的 HTTP 状态（换 Key 重试同一接口；其余错误换 Key 救不了，直接切下一条接口） */
export function isKeyRotatableStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 429;
}

// 「停止生成全部变量」：模块级中止器。abortAllApiCalls() 一调，所有正在进行的 chat 调用（各演化阶段都走 apiChatFallback）
// 立即被 abort，随后立刻重置控制器——故不牵连停止之后的新调用（NPC 私聊/骰子等照常）。
let _stopAll = new AbortController();
/** 外层重试、分批调度沿用起跑时的信号，不能因全局控制器重置而复活。 */
export function currentApiSignal(): AbortSignal { return _stopAll.signal; }
export function abortAllApiCalls(): void { try { _stopAll.abort(); } catch { /* */ } _stopAll = new AbortController(); }
// 在有桌面任务时共享一个退出监听。关闭期间中止排队、在途和重试，若保存失败留在窗口仍可开始新调用。
let desktopCalls = 0;

export async function apiChatFallback(
  chain: ApiConfig[],
  messages: { role: string; content: string }[],
  opts?: {
    firstByteTimeoutMs?: number; timeoutMs?: number; extra?: Record<string, unknown>; onDelta?: (accumulated: string) => void;
    promptTask?: PromptTask;
    extraForApi?: (api: ApiConfig) => Record<string, unknown>;
    /** 仅需要展示出处的调用开启。只返回成功接口的结构化引文，不从模型正文猜测。 */
    collectSources?: boolean;
    onPrepared?: (messages: readonly { role: string; content: string }[]) => void;
    /** 调试预览使用实际接口的后处理结果，不能把它作为下一次请求的源消息。 */
    onInput?: (messages: readonly { role: string; content: string }[]) => void;
    label?: string; rawLang?: boolean; signal?: AbortSignal;
    /** 变量写入只能来自正式输出。禁止把上游的推理字段当成指令执行。 */
    requireContent?: boolean;
    /** 独立 MVU 可在 HTTP 成功但没有正式输出、也没有结束标记时补取一次。 */
    detectEmptyStream?: boolean;
    /** 已组装的变量表和模型正文是数据，不能再次展开其中的宏。 */
    preExpanded?: boolean;
    /** 路由切换到另一类模型时，按实际接口选择已组装的提示词。 */
    preparedForApi?: (api: ApiConfig) => { role: string; content: string }[];
    /** 正文正在等待的前置调用。共享并发与发送间隔，暂停后台调度时仍可放行。 */
    foreground?: boolean;
    /** 由当前调用方在本地判定后结清，仅收集这一条请求的可降级失败。 */
    localFallback?: number[];
    singleAttempt?: boolean;  // 前置索引有本地降级，不轮换密钥或重试模型
  },
): Promise<{ content: string; api: ApiConfig; traceId?: number; finish?: string; sourceUrls?: string[] }> {
  const usable = (chain ?? []).filter((a) => a && a.baseUrl && a.apiKey);
  const label = opts?.label || (opts?.promptTask && promptCatalog[opts.promptTask]?.title) || '模型生成';
  if (usable.length === 0) {
    const error = new Error('无可用 API 接口（请在功能 API 设置选择接口库接口，或填写单独配置）');
    if (!opts?.signal?.aborted) reportGenerationFailure({label, error, stage:'配置'});
    throw error;
  }
  let attempt = 0;
  const failed: number[] = [];
  // ST 宏 + 条件模板（全局兜底·统一 expandPromptText）：对所有调用的消息内容求值，让用户可编辑的人设/预设里的
  //   {{user}}/{{getvar}}/{{random}} 宏与 <if var/cond> 条件到处生效（runtimeVars 已灌入：主角.HP/自定义变量可解析）；
  //   仅当真含宏/模板时才处理（无则走原数组，零开销）；全局这条**不清残留**（stripLeftover=false），绝不误删代码提示词里合法的 {{。
  let procMessages = messages;
  if (!opts?.preExpanded && messages.some((m) => m.content && (m.content.includes('{{') || m.content.includes('${') || m.content.includes('<user>') || hasPromptConditions(m.content)))) {
    try {
      const pname = usePlayer.getState().profile?.name || '主角';
      const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
      const ec = makePromptExpandCtx({ user: pname, char: pname, lastUserMessage: lastUser });
      procMessages = messages.map((m) => ({ role: m.role, content: expandPromptText(m.content || '', ec, false) }));
    } catch { procMessages = messages; }
  }
  // 界面语言=越南语/英文 且非 rawLang 调用 → 追加「自由文本值用该语言输出」指令（内容演化多语言；正文/生图/翻译/记忆/对账等传 rawLang 跳过）
  if (!opts?.rawLang) {
    const dir = outputLangDirective();
    if (dir) procMessages = [...procMessages, { role: 'system', content: dir }];
  }
  // 开发者调试日志：登记本次调用的输入消息（宏求值后＝实际发送），返回后补 finish（见下）
  const _label = opts?.label || autoApiLabel(procMessages);
  const _logId = apiDebugLog.push(_label, procMessages);
  // 超大输入哨兵（参照「演化超token」事故：某阶段全量重复注入把单次输入吹到 1M）：超阈值记一致性哨兵供回合洞察排查
  const _charsIn = procMessages.reduce((a, m) => a + (m.content?.length || 0), 0);
  if (_charsIn > 300_000) {
    try { reportConsistency('api-input-bloat', `「${_label}」单次调用输入 ${Math.round(_charsIn / 1000)}k 字——疑似全量/重复注入，检查该阶段的注入与裁剪（clampLines）`); } catch { /* 哨兵失败不拦调用 */ }
  }
  // 全局节流：限制并发 + 最小间隔，缓解中转站 429（整条逻辑调用占一个名额，含 fallback 重试）
  const { apiThrottle: th, promptProfile } = useSettings.getState();
  // 同一逻辑任务的等待、换 Key 和备用接口共享取消信号。重置全局控制器不能复活旧任务。
  const desktop = isDesktop();
  const stopSig = _stopAll.signal;
  const call = new AbortController();
  const cancel = () => call.abort();
  stopSig.addEventListener('abort', cancel, { once: true });
  opts?.signal?.addEventListener('abort', cancel, { once: true });
  if (opts?.signal?.aborted) cancel();
  const task = desktop ? beginModelTask('background', cancel, opts?.foreground && !opts?.singleAttempt ? '正文前置' : _label) : undefined;
  if (desktop && ++desktopCalls === 1) window.addEventListener?.('lunhui:close', abortAllApiCalls);
  const checkCancelled = () => {
    if (call.signal.aborted) throw new DOMException('调用已取消', 'AbortError');
  };
  let release: (() => void) | undefined;
  const releaseGeneration = beginBackgroundGeneration();
  try {
    // 先限制昂贵请求体的构造数量。桌面端由 Rust 在实际发出每一次请求前错峰。
    const ticket = task && !opts?.foreground ? { id: task.id, cancel } : undefined;
    release = await acquireApiSlot(th?.maxConcurrent ?? 3, desktop ? 0 : th?.minGapMs ?? 0, call.signal, ticket);
    let lastErr: unknown;
    // 调用方传入的外部中止信号：已中止→不再发起/回退任何请求，立刻收尾。
    //   ⚠不能只靠把 ctrl 挂到信号上——fallback 循环每条接口都新建 ctrl，外部中止后若不在这里拦，会接着试下一条接口白烧 token。
    for (let i = 0; i < (opts?.singleAttempt ? 1 : usable.length); i++) {
      checkCancelled();
      const api = usable[i];
      const profile = opts?.promptTask ? resolvePromptProfile(promptProfile, api.modelId) : 'off';
      const adapted = profileMessages(opts?.promptTask, profile, opts?.preparedForApi?.(api) ?? procMessages);
      // 纠错可能另走一个接口，只传入模型适配后的副本，保留原始角色供它重新整理。
      opts?.onPrepared?.(adapted);
      const showInput = (messages: { role: string; content: string }[]) => {
        opts?.onInput?.(messages);
        if (adapted !== procMessages || i > 0 || (api.promptPostProcessing && api.promptPostProcessing !== 'auto' && api.promptPostProcessing !== 'none'))
          apiDebugLog.replaceInput(_logId, messages);
      };
      const body: Record<string, unknown> = { model: api.modelId, messages: adapted, stream: true, ...opts?.extraForApi?.(api), ...(opts?.extra ?? {}) };
      const requireContent = profile !== 'off' || opts?.requireContent;
      // 接口自带 temperature/max_tokens；若 extra 已指定（如收尾的 max_tokens）则尊重 extra，不覆盖
      if (body.temperature === undefined && api.temperature != null && isFinite(api.temperature) && api.temperature > 0) body.temperature = api.temperature;
      if (body.max_tokens === undefined && api.maxTokens != null && api.maxTokens > 0) body.max_tokens = api.maxTokens;
      // 思考强度（借鉴 SoulLink）：接口显式配置了才发送（默认不发送最安全）；'none'=关闭思考，治思考模型把输出预算烧光导致 content 为空
      if (body.reasoning_effort === undefined && api.reasoningEffort) body.reasoning_effort = api.reasoningEffort;
      modelRequestParameters(body, api, profile !== 'off' ? opts?.promptTask : undefined);
      // 多 Key 内环：401/403/429 换下一个 Key 重试同一接口；其余错误换 Key 救不了 → break 切下一条接口
      const keys = opts?.singleAttempt ? orderedKeys(api).slice(0,1) : orderedKeys(api);
      for (let ki = 0; ki < keys.length; ki++) {
        checkCancelled();
        const key = keys[ki];
        let started = Date.now();
        let status: number | undefined;
        // 剧情总结有自己的首包策略，其他普通调用仍按网络分片计时。
        const uCol: UsageCollector = { detectEmptyStream: !!opts?.detectEmptyStream && !!requireContent,
          sources: opts?.collectSources ? new Set<string>() : undefined,
          modelClock: !!opts?.firstByteTimeoutMs && !!requireContent &&
          opts.promptTask !== 'storySmall' && opts.promptTask !== 'storyLarge' };
        attempt++;
        const detail = () => ({ label, model: api.modelId, status, attempt, ms: Date.now()-started, secrets: keys });
        const record = (error: unknown) => {
          if (call.signal.aborted) return;
          const empty = error instanceof EmptyCompletionError;
          const id = reportGenerationFailure({ ...detail(), error, localFallback: opts?.localFallback, finish: uCol.finish, reply: empty ? '' : uCol.raw,
            stage: status && status < 400 ? '响应' : '接口' });
          if (empty) error.traceId = id;
          if (id) failed.push(id);
        };
        const ctrl = new AbortController();
        const abortAttempt = () => ctrl.abort();
        call.signal.addEventListener('abort', abortAttempt);
        // timeoutMs 当「空闲超时」用：只要流还在持续吐数据就不中止（推理模型/慢中转的流式总时长常超过它，
        // 按总时长掐断反而拿不到任何内容）；另设绝对上限防止真卡死无限挂起。
        const idleMs = opts?.timeoutMs ?? 0;
        const firstMs = opts?.firstByteTimeoutMs ?? idleMs;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;
        let hardTimer: ReturnType<typeof setTimeout> | null = null;
        let deadline = '';
        const arm = (ms: number, message: string) => {
          if (idleTimer) clearTimeout(idleTimer);
          if (ms) idleTimer = setTimeout(() => { deadline = message; ctrl.abort(); }, ms);
        };
        const bump = () => arm(idleMs, '模型返回中断，已连续 ' + idleMs / 1000 + (uCol.modelClock ? ' 秒无有效增量' : ' 秒未收到数据'));
        const startTimeout = () => {
          if (!hardTimer && idleMs) hardTimer = setTimeout(() => {
            deadline = '模型请求达到总时限';
            ctrl.abort();
          }, Math.max(idleMs * 4, firstMs + idleMs, 240000));
          arm(firstMs, '等待模型首包超时（' + firstMs / 1000 + ' 秒）');
        };
        const schedule: ModelSchedule = {
          kind: 'background', minGapMs: useSettings.getState().apiThrottle?.minGapMs ?? 0, task,
          onStage(stage) {
            if (stage === 'running') startTimeout();
            else if (stage === 'queued' || (stage === 'authorizing' && opts?.firstByteTimeoutMs)) {
              if (idleTimer) clearTimeout(idleTimer);
              if (hardTimer) clearTimeout(hardTimer);
              hardTimer = null;
            }
          },
        };
        startTimeout();
        try {
          // 按协议出最终请求（openai=Bearer+/chat/completions；anthropic/gemini=原生端点+头+body 变换）
          const mkReq = (b: Record<string, unknown>, preview = false) => {
            const r = buildProtocolRequest(api, key, b, preview ? showInput : undefined);
            return { url: r.url, init: { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: ctrl.signal } as RequestInit };
          };
          const sendBody = applyOmitParams(body, api.omitParams);
          let rq = mkReq(sendBody, ki === 0);
          let res = await fetchWithProxy(rq.url, rq.init, schedule);
          status = res.status;
          checkCancelled();
          if (!res.ok) {
            // 带响应体（中转站/模型的真实报错：model not found / content blocked / invalid api key 等），方便定位
            let errBody = await res.text().catch(() => '');
            uCol.raw = errBody;
            checkCancelled();
            // 软路径（仿 aliasGuard 对 response_format 的处理）：接口 400 且报错点名 reasoning_effort → 去参对同一接口重试一次
            if (!opts?.singleAttempt && res.status === 400 && sendBody.reasoning_effort !== undefined && /reasoning[_-]?effort/i.test(errBody)) {
              console.warn(`[API] 接口不认 reasoning_effort，去参对同一接口重试：${api.modelId}`);
              record(new Error('接口不接受 reasoning_effort，去掉该参数重试'));
              started = Date.now(); status = undefined; uCol.raw = undefined; attempt++;
              delete sendBody.reasoning_effort;
              rq = mkReq(sendBody);
              res = await fetchWithProxy(rq.url, rq.init, schedule);
              status = res.status;
              if (!res.ok) { errBody = await res.text().catch(() => ''); uCol.raw = errBody; }
              checkCancelled();
            }
            if (!res.ok) {
              const httpErr = new Error(httpFailureMessage(res.status, errBody, keys));
              if (isKeyRotatableStatus(res.status) && keys.length > 1) {
                markKeyBad(api, key, res.status);
                if (ki < keys.length - 1) {
                  lastErr = httpErr;
                  record(httpErr);
                  console.warn(`[API] Key ${ki + 1}/${keys.length} HTTP ${res.status}，轮换下一个 Key：${api.modelId} @ ${apiLogHost(api.baseUrl)}`);
                  continue;   // 换 Key 重试同一接口
                }
              }
              throw httpErr;
            }
          }
          // 网关可能先返回 HTTP 200，再等待上游模型。首包以实际内容为准。
          if (!opts?.firstByteTimeoutMs) bump();
          const rawContent = await readChatContent(res, api, bump, opts?.onDelta, uCol, ctrl.signal, requireContent);
          checkCancelled();
          const content = requireContent ? checkedContent(rawContent, uCol.finish, uCol.detectEmptyStream) : rawContent;
          markKeyGood(api, key);   // 该接口下次从这个 Key 开始
          task?.finish('completed');
          apiDebugLog.finish(_logId, content, true, undefined, { model: api.modelId, host: apiLogHost(api.baseUrl), attempt: i + 1, usage: uCol.usage });
          if (content.trim() && !uCol.reasonOnly) generationLog.recovered(failed);
          const source = { ...detail(), finish: uCol.finish, reply: uCol.reasonOnly ? '' : content.trim() ? content : uCol.raw };
          const traceId = (!content.trim() || uCol.reasonOnly)
            ? reportGenerationFailure({ ...source, localFallback: opts?.localFallback, stage: '响应', error: '未收到正式回复，请检查模型输出和推理设置' })
            : receivedGeneration(source);
          return { content, api, traceId, ...(uCol.finish ? { finish: uCol.finish } : {}),
            ...(uCol.sources ? { sourceUrls: [...uCol.sources] } : {}) };
        } catch (e) {
          checkCancelled();
          if (deadline && uCol.thought && !uCol.raw?.trim()) deadline += '（仅收到推理，未收到正式内容）';
          lastErr = ctrl.signal.aborted ? new DOMException(opts?.firstByteTimeoutMs && deadline ? deadline : '模型响应超时', 'TimeoutError') : e;
          record(lastErr);
          const more = i < usable.length - 1;
          console.warn(`[API] 接口失败${more ? '，回退下一条' : ''}：${api.modelId} @ ${apiLogHost(api.baseUrl)}`, apiLogFailure(e));
          break;   // 非 Key 类错误（网络/5xx/超时/解析）：换 Key 救不了，切下一条接口
        } finally {
          if (idleTimer) clearTimeout(idleTimer);
          if (hardTimer) clearTimeout(hardTimer);
          call.signal.removeEventListener('abort', abortAttempt);
        }
      }
    }
    throw lastErr ?? new Error('全部接口调用失败');
  } catch (error) {
    if (!call.signal.aborted && !failed.length) reportGenerationFailure({ label, error, stage: '接口' });
    const failure = call.signal.aborted ? '已取消' : apiLogFailure(error);
    task?.finish(call.signal.aborted ? 'cancelled' : 'failed');
    apiDebugLog.finish(_logId, failure, false, failure);
    throw error;
  } finally {
    releaseGeneration();
    release?.();
    if (desktop && --desktopCalls === 0) window.removeEventListener?.('lunhui:close', abortAllApiCalls);
    stopSig.removeEventListener('abort', cancel);
    opts?.signal?.removeEventListener('abort', cancel);
  }
}

/* 读取 chat 响应内容：背景调用需要整段，故流式也累积完再返回。
   - 流式 SSE：getReader 逐块读，取每个 data: 行的 choices[0].delta.content 累积（与正文 callApi 一致）；
   - 一次性 JSON：取 choices[0].message.content；
   两种都兼容；空内容/204 给清晰报错。 */
async function readChatContent(res: Response, api: ApiConfig, onProgress?: () => void, onDelta?: (acc: string) => void, uCol?: UsageCollector, signal?: AbortSignal, requireContent = false): Promise<string> {
  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  const jsonHeader = ctype.includes('application/json');
  const modelClock = uCol?.modelClock;
  if (!res.body || (jsonHeader && !modelClock)) {
    const body = res.body && onProgress
      ? await new Response(res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if (chunk.byteLength) onProgress();
          controller.enqueue(chunk);
        },
      }))).text() : await res.text();
    if (uCol) uCol.raw = body;
    return parseOnceOrSse(body, res.status, api, uCol, requireContent);
  }
  const stream = collectStream(protocolOf(api), uCol, requireContent);
  let raw = '';
  let visible = 0;
  let advanced = false;
  // 部分中转会把 SSE 标作 application/json，也会以 text/plain 分片发送一次性 JSON。
  // 根据首个非空字符区分，整条 JSON 直到最后一片才可解析，期间按非空白分片计时。
  let jsonBody: boolean | undefined;
  const detect = (text: string) => {
    if (!modelClock || jsonBody !== undefined) return;
    const first = text.trimStart()[0];
    if (first) jsonBody = first === '{' || first === '[';
  };
  await readStreamLines(res.body, {
    signal,
    onDone() { if (uCol) uCol.finish = trackFinish(uCol.finish, 'done'); },
    onLine(line) {
      detect(line);
      if (jsonBody && jsonHeader) return;
      if (stream.consume(line)) advanced = true;
      stream.check(res.status);
    },
    onChunk(chunk) {
      detect(chunk);
      if (!modelClock || advanced || (jsonBody && !ctype.includes('event-stream') && !stream.recognized && chunk.trim())) onProgress?.();
      advanced = false;
      // 仅在尚未识别出内容时保留原始体，兼容没有正确设置 Content-Type 的一次性 JSON。
      if (stream.recognized) raw = '';
      else raw += chunk;
      if (uCol) uCol.raw = stream.content || (stream.recognized || modelClock ? '' : raw);
      if (visible !== stream.content.length) {
        visible = stream.content.length;
        onDelta?.(stream.content);
      }
    },
  }).catch(error => {
    // 只有空流或只有推理的中断可以补取。收到过正式增量时不能据此重做已生成的指令。
    if (uCol?.detectEmptyStream && !signal?.aborted && error?.name !== 'AbortError' && error?.name !== 'TimeoutError' &&
        !stream.failure && !stream.refusal && !stream.content.trim() &&
        (stream.recognized || stream.emptyChoice || emptyFrames(raw)))
      checkEmptyOutput(uCol.finish, stream.recognized, true);
    throw error;
  });
  if (jsonBody && jsonHeader) return parseOnceOrSse(raw, res.status, api, uCol, requireContent);
  stream.check(res.status);
  if (requireContent && !stream.content.trim() && !stream.refusal && (stream.recognized || stream.emptyChoice))
    checkEmptyOutput(uCol?.finish, stream.recognized, uCol?.detectEmptyStream);
  if (stream.recognized && uCol) uCol.finish ??= 'no_marker';
  if (stream.content.trim()) return stream.content;
  if (requireContent && stream.recognized) throw new Error('模型仅返回推理，未收到正式内容');
  if (stream.reasoning.trim()) { if (uCol) uCol.reasonOnly = true; return stream.reasoning; }
  return parseOnceOrSse(raw, res.status, api, uCol, requireContent);
}

function explicitBlank(part?: { content?: unknown; tool_calls?: unknown; function_call?: unknown }) {
  if (!part || part.tool_calls || part.function_call) return false;
  return part.content === null || (typeof part.content === 'string' && !part.content.trim());
}

function nonTextChoice(choice: any, data: any) {
  return data?.promptFeedback?.blockReason || [choice?.delta, choice?.message].some(part =>
    part?.refusal || part?.tool_calls || part?.function_call);
}

function emptyFrames(raw: string) {
  return raw.split(/\r\n?|\n/).every(line => /^(?::.*|(?:data:\s*)?(?:\[DONE\])?)$/.test(line.trim()));
}

function checkEmptyOutput(finish: string | undefined, reasoning: boolean, detectEmptyStream = false) {
  if (detectEmptyStream && (!finish || finish === 'no_marker')) throw new EmptyCompletionError('no_marker', reasoning);
  if (finish === 'stop' || finish === 'end_turn' || finish === 'stop_sequence' || finish === 'done')
    throw new EmptyCompletionError(finish, reasoning);
}

function checkedContent(text: string, finish?: string, detectEmptyStream = false): string {
  // 兼容把推理拼进 content 的网关。未闭合的思考草稿不能当作已完成指令提交。
  const body = text.replace(/<(think|thinking|thought)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:think|thinking|thought)\b[\s\S]*$/i, '')
    .replace(/^[\s\S]*?<\/(?:think|thinking|thought)>/i, '').trim();
  if (!body) {
    // 部分网关只将思考块放进 content。正常结束时与独立推理字段同样处理，拒绝或截断时不能重试。
    if (text.trim()) checkEmptyOutput(finish, true, detectEmptyStream);
    throw new Error('模型未返回正式内容，请检查输出上限和推理设置');
  }
  return body;
}

type UsageCollector = { finish?: string; usage?: ApiUsage; raw?: string; reasonOnly?: boolean; modelClock?: boolean; thought?: boolean; detectEmptyStream?: boolean; sources?: Set<string> };

/** 只取接口提供的网页引文。普通消息、模型写的链接、搜索关键词都不构成检索凭证。 */
function collectSourceUrls(data: any, urls: Set<string>) {
  if (urls.size >= 16) return;
  const add = (value: unknown) => {
    if (urls.size >= 16 || typeof value !== 'string' || value.length > 4096 || !/^https?:\/\//i.test(value)) return;
    try {
      const url = new URL(value);
      if (url.username || url.password || /^(?:localhost|127\.|\[::1\])/i.test(url.hostname)) return;
      if ([...url.searchParams.keys()].some(k => /^(?:api[-_]?key|access[-_]?token|key|token|authorization)$/i.test(k))) return;
      urls.add(url.href);
    } catch { /* 跳过无效的引文，保留正常回答 */ }
  };
  const candidate = data?.candidates?.[0];
  const grounding = candidate?.groundingMetadata ?? candidate?.grounding_metadata;
  const chunks = grounding?.groundingChunks ?? grounding?.grounding_chunks;
  if (Array.isArray(chunks)) for (const chunk of chunks) add(chunk?.web?.uri);
  const choice = data?.choices?.[0];
  for (const annotations of [choice?.message?.annotations, choice?.delta?.annotations]) {
    if (Array.isArray(annotations)) for (const a of annotations) {
      if (a?.type === 'url_citation') add(a.url_citation?.url ?? a.url);
    }
  }
  if (Array.isArray(data?.citations)) for (const citation of data.citations) add(citation);
  if (data?.delta?.citation?.type === 'web_search_result_location') add(data.delta.citation.url);
  if (Array.isArray(data?.content)) for (const block of data.content) {
    if (Array.isArray(block?.citations)) for (const c of block.citations) {
      if (c?.type === 'web_search_result_location') add(c.url);
    }
  }
}

/** 每行只解一次 JSON。拿到正文后无需再积累整份思维链。 */
function collectStream(proto: ApiProtocol, collector?: UsageCollector, requireContent = false) {
  const stream = {
    content: '',
    reasoning: '',
    recognized: false,
    emptyChoice: false,
    refusal: false,
    failure: undefined as { code?: number; message?: string; type?: string } | undefined,
    errorPayload: '',
    check(status: number) {
      if (!stream.failure) return;
      if (collector) collector.raw = [stream.content, stream.errorPayload].filter(Boolean).join('\n');
      throwUpstream(stream.failure, status);
    },
    consume(line: string) {
      const text = line.trim().replace(/^data:\s*/, '');
      if (text === '[DONE]' && collector) collector.finish = trackFinish(collector.finish, 'done');
      if (text[0] !== '{' && text[0] !== '[') return;
      try {
        const data = JSON.parse(text);
        if (collector?.sources) collectSourceUrls(data, collector.sources);
        if (collector) collector.finish = trackFinish(collector.finish, finishReason(data));
        const error = data?.error ?? (data?.code && data?.message ? data : null);
        if (error) {
          stream.failure = typeof error === 'string' ? { message: error } : error;
          stream.errorPayload = text;
          return;
        }
        if (collector && data?.usage) {
          const usage = normApiUsage(data.usage);
          if (usage) collector.usage = usage;
        }
        const choice = data?.choices?.[0];
        if (explicitBlank(choice?.delta) || explicitBlank(choice?.message) ||
            (collector?.detectEmptyStream && (choice?.delta || choice?.message || data?.choices?.length === 0))) stream.emptyChoice = true;
        if (nonTextChoice(choice, data)) stream.refusal = true;
        let delta = String(extractStreamDelta(proto, data) ?? '');
        // 有的转发器只在最后一帧给出 message，且同帧 delta.content 为空。
        if (collector?.detectEmptyStream && !delta.trim() && !stream.content.trim() && typeof choice?.message?.content === 'string')
          delta = choice.message.content;
        stream.content += delta;
        if (delta.trim()) {
          stream.recognized = true;
          stream.reasoning = '';
          return true;
        } else if (!stream.recognized || stream.reasoning || collector?.modelClock) {
          const thought = String(extractStreamReasoning(proto, data) || (collector?.detectEmptyStream && choice?.message?.reasoning) || '');
          if (!requireContent) stream.reasoning += thought;
          if (thought.trim()) {
            stream.recognized = true;
            if (collector?.modelClock) collector.thought = true;
            return true;
          }
        }
      } catch { /* 忽略不完整的流式事件 */ }
    },
  };
  return stream;
}

/* 从响应（一次性 JSON 或 SSE 文本）里抠出上游错误（429 限流 / 5xx 等）——很多中转把错误塞进 200 的 body，
   content 抠不到时用它给「清晰报错」而不是含糊的「无法解析」 */
function extractUpstreamError(raw: string): { code?: number; message: string } | null {
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const d = t.startsWith('data:') ? t.replace(/^data:\s*/, '').trim() : t;
    if (!d || d === '[DONE]') continue;
    try {
      const j = JSON.parse(d);
      const err = j?.error ?? ((j?.code && j?.message) ? j : null);
      if (err && (err.message || err.code)) return { code: err.code, message: String(err.message || err.type || '') };
    } catch { /* 跳过非 JSON 行 */ }
  }
  return null;
}
function throwUpstream(err: { code?: number; message?: string; type?: string }, status: number): never {
  const code = err.code ?? status;
  const msg = String(err.message || err.type || '未知错误').replace(/\s+/g, ' ').slice(0, 180);
  const tag = code === 429 ? '上游限流 429（配额/频率超限，换接口或多 key 轮换）' : `上游错误 ${code}`;
  throw new Error(`${tag}：${msg}`);
}

/* 一次性 JSON 优先；非 JSON 当 SSE 文本兜底；都拿不到 → 先看是不是上游错误，再清晰报错 */
function parseOnceOrSse(raw: string, status: number, api: ApiConfig, uCol?: UsageCollector, requireContent = false): string {
  if (uCol?.detectEmptyStream && emptyFrames(raw)) checkEmptyOutput(uCol.finish, false, true);
  if (!raw || !raw.trim()) {
    console.warn('[API] 接口返回空响应体', { status, model: api.modelId });
    throw new Error(`HTTP ${status} 无响应体——接口既没回流式内容、也没回 JSON，请换接口或模型`);
  }
  const proto = protocolOf(api);
  let data: any = null;
  try { data = JSON.parse(raw); } catch { /* 非 JSON，下面按 SSE 文本兜底 */ }
  if (data) {
    if (uCol?.sources) collectSourceUrls(data, uCol.sources);
    if (uCol) uCol.finish = finishReason(data);
    if (uCol) { const u = normApiUsage(data.usage); if (u) uCol.usage = u; }
    if (data.error) throwUpstream(typeof data.error === 'string' ? { message: data.error } : data.error, status);
    if (uCol?.detectEmptyStream && data.code && data.message) throwUpstream(data, status);
    const ch = data.choices?.[0] ?? {};
    const content: string = String(extractOnceContent(proto, data) ?? '');   // 按协议抽；openai 分支含 delta（假流式单 chunk 被当一次性 JSON 回来也能抠到）
    if (content && content.trim()) return content;
    const reasoning: string = ch.message?.reasoning_content ?? ch.delta?.reasoning_content ?? '';   // content 空 → 用思维链兜底
    const thought = reasoning || (uCol?.detectEmptyStream && (ch.message?.reasoning || extractStreamReasoning(proto, data) ||
      (Array.isArray(data.content) && data.content.some((b: any) => b?.type === 'thinking'))));
    if (requireContent && !nonTextChoice(ch, data) && (thought || explicitBlank(ch.message) || explicitBlank(ch.delta) ||
        (uCol?.detectEmptyStream && (ch.message || ch.delta || data.choices?.length === 0))))
      checkEmptyOutput(uCol?.finish, !!thought, uCol?.detectEmptyStream);
    if (!requireContent && reasoning && String(reasoning).trim()) { if (uCol) uCol.reasonOnly = true; console.warn('[API] content 空，回退使用 reasoning_content', { status, model: api.modelId, reasoningLen: String(reasoning).length }); return reasoning; }
    console.warn('[API] 返回内容为空', { status, model: api.modelId, finish_reason: ch.finish_reason, messageKeys: Object.keys(ch.message ?? {}) });
    return content;
  }
  const stream = collectStream(proto, uCol, requireContent);
  for (const line of raw.split(/\r\n?|\n/)) stream.consume(line);
  stream.check(status);
  if (requireContent && !stream.content.trim() && !stream.refusal && (stream.recognized || stream.emptyChoice))
    checkEmptyOutput(uCol?.finish, stream.recognized, uCol?.detectEmptyStream);
  if (stream.recognized && uCol) uCol.finish ??= 'no_marker';
  if (stream.content.trim()) return stream.content;
  if (requireContent && stream.recognized) throw new Error('模型仅返回推理，未收到正式内容');
  if (stream.reasoning.trim()) { if (uCol) uCol.reasonOnly = true; return stream.reasoning; }
  const up = extractUpstreamError(raw);   // SSE/文本里塞了 error 事件（如 200 里夹 429）→ 清晰报错而非「无法解析」
  if (up) throwUpstream(up, status);
  console.warn('[API] 响应无法解析（非 JSON 非 SSE）', { status, model: api.modelId, length: raw.length });
  throw new Error(`接口响应无法解析（HTTP ${status}，${raw.replace(/\s+/g, ' ').slice(0, 140)}）`);
}
