import { defaultStoryConfig, type StoryConfig } from '../systems/storyMemory/types';
import { readStoryConfig } from '../systems/storyMemory/migration';
import { DEFAULT_READING, isOriginalReading } from '../systems/readingFonts';
import { create } from 'zustand';
import { evolutionLimit } from '../systems/evolutionSchedule';
import { readMvuContext, type MvuContextOptions } from '../systems/mvu/contextOptions';
import { DEFAULT_MVU_REFINE_PROMPT, mvuRefineOverride, readMvuRefinePrompt } from '../systems/mvu/refinePreset';
import { currentSettings } from '../systems/retiredConfig';
import { vertexConfig } from '../systems/vertexConfig';
import { persist } from 'zustand/middleware';
import { debouncedStorage } from '../systems/compressedStorage';   // 合并写盘：settings 块大（正则库/预设/词典），改一个开关也全量 stringify+写盘
import { setUserDict } from '../i18n/userDict';
import { requestModels } from '../systems/requestModels';
import type { PromptMode } from '../systems/promptBudget';
import type { PromptProfile } from '../systems/modelPrompts';
import { readPromptPostProcessing, type PromptPostProcessing } from '../systems/promptPostProcessing';

export function readPromptProfile(value: unknown): PromptProfile {
  return value === 'gemini' || value === 'deepseek' || value === 'off' ? value : 'auto';
}

function readPromptMode(mode: unknown): PromptMode {
  return mode === 'fast' || mode === 'immersive' || mode === 'original' ? mode : 'balanced';
}

// position: 0=角色前 1=角色后 2=作者注释上 3=作者注释下 4=主提示前 5=主提示后
export interface WorldBookEntry {
  uid: number;
  key: string[];
  keysecondary: string[];
  comment: string;
  content: string;
  constant: boolean;   // 常驻，始终插入
  selective: boolean;  // 非常驻时按关键词触发
  enabled: boolean;
  order: number;       // 插入排序权重
  position: number;    // 插入位置
  depth?: number;      // @D 深度注入（position===4 时）：插到对话历史倒数第 N 层
  role?: number;       // @D 注入身份：0=system 1=user 2=assistant
  scanDepth?: number;  // 关键词扫描最近 N 楼（含当次输入）。未指定则沿用原扫描范围。
  userEdited?: boolean;   // 玩家改过此条（仅内置书用）：内置更新时不覆盖它；若内置又改了同条→冲突询问
  baseSig?: string;       // 首次改动时捕获的「内置原文签名」：3方合并判断内置是否又更新过此条（避免误报冲突）
  userAdded?: boolean;    // 玩家在内置书里新增的条目：内置更新时始终保留
  activeWhen?: string;    // 🎯 激活条件（可选·<if cond> 语法：var:、|、!、括号）：非空且求值为否→本回合视同禁用（在 constant/关键词判定之上再加一道门）
}

export interface WorldBook {
  id: string;
  name: string;
  entries: WorldBookEntry[];
  enabled: boolean;
  createdAt: number;
  builtin?: boolean;   // 内置默认书：来自 public/presets，每次启动重载、不写入 localStorage（省配额）
  builtinKey?: string; // 内置书的稳定标识（不随改名/转正变化）：供 loadBuiltinDefaults 逐本判重，避免改一本丢其余内置
  removedBuiltinUids?: number[];   // 玩家从内置书删掉的条目 uid：内置更新时不再把它加回来
}

// 内置世界书更新时，「内置改了、玩家也改了同一条」的冲突（策略B：逐条让玩家裁决）。
export interface WorldbookConflict {
  bookId: string; bookName: string; uid: number; comment: string;
  freshEntry: WorldBookEntry;   // 内置最新版
  userEntry: WorldBookEntry;    // 玩家当前版
}

export interface MvuBreakOptions {
  strategy: 'builtin' | 'current' | 'other' | 'off';
  presetId: string;
  randomHeader: boolean;
}

/** native 直接写入变量，relaxed 按指令结算，lenient 增加剧情核对，manual 还要求整批通过。 */
export type MvuGuardMode = 'native' | 'relaxed' | 'lenient' | 'manual';
export function readMvuGuardMode(value: unknown): MvuGuardMode {
  return value === 'native' || value === 'manual' || value === 'lenient' ? value : 'relaxed';
}

export function variableTemperatureOf(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.2;
}

function readMvuBreak(value?: Partial<MvuBreakOptions> | null): MvuBreakOptions {
  const strategy = value?.strategy;
  return {
    strategy: strategy === 'off' || strategy === 'current' || strategy === 'other' ? strategy : 'builtin',
    presetId: typeof value?.presetId === 'string' ? value.presetId : '',
    randomHeader: value?.randomHeader !== false,
  };
}

export interface ApiConfig {
  baseUrl: string;
  apiKey: string;
  modelId: string;
  temperature: number;
  maxTokens: number;
  topP: number;
  omitParams?: string[];   // 请求参数排除：勾选的采样参数不随 body 发送（白名单见 systems/apiUrl 的 OMITTABLE_PARAMS）
  /* 思考强度（借鉴 SoulLink）：OpenAI 兼容标准参数 reasoning_effort。空/缺省=**不发送**（默认·最安全）；
     'none' 关闭思考——演化/Gate 类调用配思考模型时，思考吃光输出预算会导致 content 为空（现兜底 reasoning_content），
     关闭思考才是断根。接口 400 点名该参数时 apiChatFallback 会去参对同一接口软重试一次。 */
  reasoningEffort?: '' | 'none' | 'low' | 'medium' | 'high' | 'max';
  promptPostProcessing?: PromptPostProcessing;   // 旧配置缺省为 auto。按接口整理发送时的消息，工具由各功能决定。
  protocol?: 'openai' | 'anthropic' | 'gemini' | 'vertex';   // Vertex 使用 Gemini 消息格式，apiKey 仅为本机凭据引用。
}

/** 中心 API 接口库条目（综合设置统一维护，各功能可快捷选填）*/
export interface ApiEndpoint extends ApiConfig {
  id: string;
  name: string;
  enabled: boolean;
}
/** 路由方案：整份 apiRoutes 快照，一键整包切换（如「白嫖 Gemini 档」↔「付费 Claude 档」）；可选联动正文预设。
 *  ⚠ 应用必须整包 set 单入口，禁止逐 key 部分同步（ApiHub debug.md 的运行态漂移病灶）。 */
export interface ApiRouteProfile {
  id: string;
  name: string;
  routes: Record<string, string[]>;
  presetId?: string | null;   // 保存时勾了「联动正文预设」才有：应用时一并切 activeTextPresetId/Name
  presetName?: string;
}
/** 从接口库条目取出纯 ApiConfig 字段 */
export function endpointToConfig(e: ApiEndpoint): ApiConfig {
  return {
    baseUrl: e.baseUrl, apiKey: e.apiKey, modelId: e.modelId,
    temperature: e.temperature, maxTokens: e.maxTokens, topP: e.topP,
    // 快捷填入会合并旧配置，切回旧版接口时也要重置上一个接口的模式。
    promptPostProcessing: readPromptPostProcessing(e.promptPostProcessing),
    ...(e.omitParams?.length ? { omitParams: e.omitParams } : {}),
    ...(e.reasoningEffort ? { reasoningEffort: e.reasoningEffort } : {}),
    ...(e.protocol && e.protocol !== 'openai' ? { protocol: e.protocol } : {}),
  };
}
type RouteSource = Pick<SettingsState, 'apiLibrary' | 'apiRoutes'>;
type TextSource = RouteSource & Pick<SettingsState, 'textUseSharedApi' | 'api' | 'textApi'>;

export const sharedRoutes = {
  trees: ['skilltree', 'subproftree'],
  forge: ['enhance', 'craft', 'arena', 'chest'],
} as const;

function sharedGroup(key: string) {
  return Object.values(sharedRoutes).find(group => group.some(name => name === key));
}

export function sharedApiReady(e: ApiEndpoint) {
  return e.enabled && !!e.baseUrl?.trim() && !!e.apiKey?.replace(/[,\s]/g, '') && !!e.modelId?.trim();
}

// R31 主动选择“跟随正文”会保存 enhance: []。此时不能让旧竞技场设置接管整组。
export function canInheritArena(routes: RouteSource['apiRoutes']) {
  return routes?.enhance?.length !== 0;
}

// 旧方案按优先级选择一整条可用的链，不擅自把另一条加为备用。
export function routeIds(s: RouteSource, key: string): string[] {
  const group = sharedGroup(key);
  if (!group) return s.apiRoutes?.[key] ?? [];
  const choices = group.map(k => k === 'arena' && !canInheritArena(s.apiRoutes) ? [] : s.apiRoutes?.[k] ?? []);
  return choices.find(ids => ids.some(id => s.apiLibrary.some(e => e.id === id && sharedApiReady(e))))
    ?? choices.find(ids => ids.length) ?? [];
}

/** 设置页与实际请求共用同一套优先级和启用条件。 */
export function activeApiRoute(s: RouteSource, key: string): ApiEndpoint[] {
  const ids = routeIds(s, key);
  const shared = sharedGroup(key);
  return ids
    .map((id) => s.apiLibrary.find((e) => e.id === id))
    .filter((e): e is ApiEndpoint => !!e && (shared ? sharedApiReady(e) : e.enabled && !!e.baseUrl && !!e.apiKey));
}
/** 只在没有可用路由且调用方提供了备用配置时回退。设置预览可传入同一份快照。 */
export function resolveApiChain(key: string, legacy: ApiConfig | undefined,
  source: Pick<SettingsState, 'apiLibrary' | 'apiRoutes'> = useSettings.getState()): ApiConfig[] {
  const chain = activeApiRoute(source, key).map(endpointToConfig);
  return chain.length ? chain : legacy ? [legacy] : [];
}

/** 功能自己的有效路由优先。只有开启共用正文时，才沿用正文路由、顺序及其旧版备用配置。 */
export function resolveFeatureApiChain(key: string, shareText: boolean, own: ApiConfig,
  source: Pick<SettingsState, 'apiLibrary' | 'apiRoutes' | 'textUseSharedApi' | 'api' | 'textApi'> = useSettings.getState()) {
  const direct = resolveApiChain(key, undefined, source);
  if (direct.length || !shareText) return direct.length ? direct : [own];
  return resolveApiChain('text', source.textUseSharedApi ? source.api : source.textApi, source);
}

export function resolveTreeApiChain(source: TextSource = useSettings.getState()) {
  return resolveFeatureApiChain('skilltree', true, source.textApi, source);
}

export interface RecipeAiSettings {
  enabled: boolean;
  count: number;
  inventory: boolean;
  instruction: string;
}

export function readRecipeAiSettings(value?: unknown): RecipeAiSettings {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<RecipeAiSettings> : {};
  return {
    enabled: raw.enabled === true,
    count: typeof raw.count === 'number' && Number.isFinite(raw.count)
      ? Math.min(4, Math.max(1, Math.trunc(raw.count))) : 2,
    inventory: raw.inventory === true,
    instruction: typeof raw.instruction === 'string' ? raw.instruction.slice(0, 400) : '',
  };
}

// SillyTavern 正则脚本（兼容 ST 导出格式）
export interface RegexScript {
  id: string;
  scriptName: string;
  findRegex: string;       // 正则表达式字符串
  replaceString: string;   // 替换内容，支持 $1 $2 等捕获组
  trimStrings: string[];   // 执行前先 trim 掉这些字符串
  placement: number[];     // 0=用户输入 1=AI输出
  disabled: boolean;
  flags: string;           // 'g' | 'i' | 'gi' | 'm' 等
  // ── ST「视图作用域」：决定这条正则作用在哪一层（照搬 SillyTavern，applyRegex 按 stage 消费）──
  markdownOnly?: boolean;  // 仅格式化显示：只改屏幕渲染，绝不进发给AI/演化的文本（美化框专用）
  promptOnly?: boolean;    // 仅格式化提示词/对AI隐藏：只作用于发给AI的文本，不影响显示（别让它把美化框从屏幕删空）
  // 以下字段本项目暂不消费，仅原样保留以便无损重导出为 ST 预设
  runOnEdit?: boolean;
  substituteRegex?: number;
  minDepth?: number | null;
  maxDepth?: number | null;
}

// SillyTavern Prompt Manager 格式的单条 prompt
export interface STPromptEntry {
  identifier: string;
  name: string;
  role: string;        // 'system' | 'user' | 'assistant'
  content: string;
  enabled: boolean;
  system_prompt: boolean;
  marker: boolean;
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
}

// 导入后的完整预设（兼容 ST prompt_manager 格式）
export interface TextGenPreset {
  id: string;
  name: string;
  entries: STPromptEntry[];
  regexScripts: RegexScript[];
  builtin?: boolean;   // 内置默认预设：每次启动重载、不写入 localStorage
  // 生成参数
  temperature?: number;
  max_tokens?: number;      // 最大回复长度
  context_length?: number;  // 上下文长度
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  seed?: number;            // -1 = 随机
  n?: number;               // 每次生成几个备选
  stream?: boolean;
}

function extractRegexFromPreset(data: any): RegexScript[] {
  // ST 在不同位置可能存放正则脚本，按优先级依次查找
  const raw =
    data.regex_scripts ??                           // 顶层 regex_scripts
    data.extensions?.regex_scripts ??              // extensions.regex_scripts
    data.data?.extensions?.regex_scripts ??        // 角色卡内嵌格式
    data.regexScripts ??                           // 本项目自定义字段
    null;

  if (!Array.isArray(raw) || raw.length === 0) return [];
  return parseRegexArr(raw);
}

// ST 的 prompts 是条目库，prompt_order 才是编辑器和宏求值的顺序。
function applyPromptOrder(entries: STPromptEntry[], raw: unknown) {
  if (!Array.isArray(raw) || !raw.length) return;
  // 优先用默认角色的非空顺序表，同时兼容裸 [{ identifier, enabled }]。
  const groups = raw.filter(group => Array.isArray(group?.order) && group.order.length);
  const group = groups.find(g => String(g.character_id) === '100001') ?? groups[0];
  const order: { identifier?: string; enabled?: boolean }[] = group?.order ?? raw;
  const positions = new Map<string, number>();
  for (const [index, item] of order.entries()) {
    const key = String(item?.identifier ?? '');
    if (key && !positions.has(key)) positions.set(key, index);
  }
  if (!positions.size) return;
  for (const entry of entries) {
    const index = positions.get(entry.identifier);
    if (index !== undefined) entry.enabled = order[index].enabled ?? entry.enabled;
  }
  // 稳定排序，未列出的条目保留原有开关和相对顺序，排在已列条目之后。
  const position = (entry: STPromptEntry) => positions.get(entry.identifier) ?? order.length;
  entries.sort((a, b) => position(a) - position(b));
}

function parseSTPreset(data: any, fileName: string, id: string): TextGenPreset {
  const name = data.name ?? data.preset_name ?? fileName ?? '未命名预设';
  const regexScripts = extractRegexFromPreset(data);

  // 本应用原生 entries 已按用户顺序排列，只有 ST prompts 需要套用顺序表。
  const isST = Array.isArray(data.prompts);
  const prompts = isST ? data.prompts : data.entries;
  if (Array.isArray(prompts)) {
    const entries: STPromptEntry[] = prompts.map((p: any) => ({
      identifier:         String(p.identifier ?? p.id ?? p.name ?? Math.random()),
      name:               p.name ?? p.identifier ?? '(无名)',
      role:               p.role ?? 'system',
      content:            p.content ?? '',
      enabled:            p.enabled !== false,
      system_prompt:      Boolean(p.system_prompt),
      marker:             Boolean(p.marker),
      injection_position: p.injection_position,
      injection_depth:    p.injection_depth,
      injection_order:    p.injection_order,
    }));
    if (isST) applyPromptOrder(entries, data.prompt_order);
    return { id, name, entries, regexScripts, ...extractGenParams(data) };
  }

  // ── 简单/自定义格式：无 prompts，尝试提取 system_prompt 字段作为单条 ──
  const fallbackContent = data.system_prompt ?? data.main_prompt ?? data.content ?? '';
  return {
    id, name,
    entries: fallbackContent ? [{
      identifier: 'main',
      name: '系统提示词',
      role: 'system',
      content: fallbackContent,
      enabled: true,
      system_prompt: true,
      marker: false,
    }] : [],
    regexScripts,
    ...extractGenParams(data),
  };
}

function extractGenParams(data: any): Partial<TextGenPreset> {
  const n = (key: string) => typeof data[key] === 'number' ? data[key] : undefined;
  const b = (key: string) => typeof data[key] === 'boolean' ? data[key] : undefined;
  return {
    temperature:        n('temperature'),
    max_tokens:         n('max_tokens') ?? n('openai_max_tokens') ?? n('maxTokens'),
    context_length:     n('context_length') ?? n('openai_max_context') ?? n('max_context'),
    top_p:              n('top_p') ?? n('topP'),
    frequency_penalty:  n('frequency_penalty'),
    presence_penalty:   n('presence_penalty'),
    seed:               n('seed'),
    n:                  n('n'),
    stream:             b('stream'),
  };
}

/* 世界详情注入（世界详情库档案 → 正文；引擎 systems/worldDetailInject.ts，UI 在 变量管理→世界详情注入） */
export interface WorldDetailInjectConfig {
  mode: 'layered' | 'full' | 'off';       // 正文注入模式：layered=分层节选(默认) / full=整份档案(旧行为·档案会摊开含后续剧情) / off=不注入
  budget: 'lean' | 'standard' | 'rich';   // 分层体量档位 → 三层预算成套缩放（见 worldDetailInject.BUDGET_SCALE）
}

export type NarrativePov = 'off' | 'first' | 'second' | 'third';  // 叙事人称：off=跟随预设（不干预）

// 界面语言（仅影响 UI chrome，AI 正文不变）：zh-Hans=简体(源码原样) / zh-Hant=繁體(OpenCC 运行时转换) / en=英文(人工词库) / vi=越南语(人工本地化词库)
export type UiLang = 'zh-Hans' | 'zh-Hant' | 'en' | 'vi';

interface SettingsState {
  // 综合设置
  historyLimit: number;   // 0 = 不限制；> 0 = 仅显示/发送最近 N 条消息
  autoSaveEnabled: boolean;   // 自动存档总开关（关 = 每回合不自动存，需手动「新建/覆盖存档」；省内存/防大档撑爆）
  autoSaveEvery: number;      // 每 N 回合自动存一次（1=每回合；调大=减少自动存频率与体积压力）
  disableEnterSend: boolean;  // 禁用回车发送（防误触）：开启后输入框回车不再发送，只能点发送按钮
  setDisableEnterSend: (v: boolean) => void;
  showNewlineButton: boolean;  // 是否在正文输入框旁显示「↵ 换行键」（Shift+Enter 始终可换行，不受此开关影响）
  setShowNewlineButton: (v: boolean) => void;
  weatherFx: boolean;  // 顶栏天气/天启特效（动态天空背景+粒子动画）总开关；关闭后顶栏维持原暗色、零开销
  setWeatherFx: (v: boolean) => void;
  audio: { enabled: boolean; volume: number; ambient: boolean; ambientVolume: number; music: boolean; musicVolume: number; musicShuffle: boolean; musicConsent: '' | 'granted'; musicCategory: string; musicPos: { x: number; y: number } | null };   // 游戏音效（…/当前主题/迷你播放器悬浮位置：null=默认左下角，拖动后记忆）
  setAudio: (patch: Partial<{ enabled: boolean; volume: number; ambient: boolean; ambientVolume: number; music: boolean; musicVolume: number; musicShuffle: boolean; musicConsent: '' | 'granted'; musicCategory: string; musicPos: { x: number; y: number } | null }>) => void;
  allowAutoEquip: boolean;  // 是否允许 AI 自动装备主角拾取/生成的装备（关闭=仅能在装备面板手动穿戴）
  setAllowAutoEquip: (v: boolean) => void;
  // ⏩ 推进预设（多条推进语·⏩ 用选中那条·空则回退 PLOT_ADVANCE_DIRECTIVE）+ 循环自动推进（连推 maxLoops 拍·每拍间隔 delayMs·用户手动发送即中断）
  advancePresets: { name: string; text: string }[];
  advanceSelected: number;
  autoAdvance: { maxLoops: number; delayMs: number };
  setAdvancePresets: (v: { name: string; text: string }[]) => void;
  setAdvanceSelected: (i: number) => void;
  setAutoAdvance: (patch: Partial<{ maxLoops: number; delayMs: number }>) => void;
  allowAutoEquipNpc: boolean;  // 是否允许自动给 NPC 穿戴装备（含初始装备与 AI 装备指令；关闭=只入 NPC 储存空间）
  setAllowAutoEquipNpc: (v: boolean) => void;
  customOpening: string;  // 自定义开场白模板（角色创建确认后自动发送；含 ${...} 占位符，空=用内置默认）
  reading: { fontSize: number; letterSpacing: number; lineHeight: number; paraSpacing: number; fontFamily: 'default' | 'kai' | 'song'; dialogueHl: boolean; innerDim: boolean; codexHl: boolean; codexWiki: boolean };
  setReading: (patch: Partial<{ fontSize: number; letterSpacing: number; lineHeight: number; paraSpacing: number; fontFamily: 'default' | 'kai' | 'song'; dialogueHl: boolean; innerDim: boolean; codexHl: boolean; codexWiki: boolean }>) => void;
  storyStrip: { on: boolean; quest: boolean; thread: boolean; time: boolean; almanac: boolean };   // 楼层信息条（components/StoryStrip）：贴在最新正文末尾的扁条，四段=世界时间·天气 / 任务 / 伏笔 / 历(未来七天)，点某段就地展开。纯只读展示：不调 API、不写 store、不注入 AI；全段关掉即整条不出现
  setStoryStrip: (patch: Partial<{ on: boolean; quest: boolean; thread: boolean; time: boolean; almanac: boolean }>) => void;
  inlineComm: { on: boolean; everyN: number };   // 剧情触发和随机私信共用开关，everyN 为最短回合间隔
  setInlineComm: (patch: Partial<{ on: boolean; everyN: number }>) => void;
  uiTheme: string;  // 主题配色（整体界面色+文字色）key，见 systems/uiThemes.ts（paradise 跟随所属乐园，paradise-* 固定外观，其余使用普通配色）
  setUiTheme: (v: string) => void;
  appearance: 'classic' | 'eyecare' | 'warm';  // 外观护眼色调（叠加在主题之上的暖光滤镜）：classic=关 / eyecare=柔光护眼 / warm=夜读暖光；全局固定层，pointer-events:none
  setAppearance: (v: 'classic' | 'eyecare' | 'warm') => void;
  uiVignette: boolean;  // 背景暗角氛围：四周轻微压暗、聚焦中央正文（纯视觉·pointer-events:none）
  setUiVignette: (v: boolean) => void;
  uiUnify: boolean;  // 统一排版规范（界面外观）：圆角三档归一/面板 text-sm 行高 1.6/游离描边归 edge——纯 CSS 令牌层（tailwind 变量路由，见 index.css data-ui-unify），关=逐像素回原样；正文楼层排版仍归 reading 管
  setUiUnify: (v: boolean) => void;
  navGrouped: boolean;  // 右侧导航分组（P4·默认开）：48 项平铺 → 按 角色/伙伴/世界/乐园设施/社交联机/传承/系统 分区显示；关=回原平铺列表（老玩家习惯保留，外观设置可切）
  setNavGrouped: (v: boolean) => void;
  navCollapsed: string[];  // 已折叠的导航分组名（仅分组模式生效）：从不用的整组收起来，跨会话记住。默认 []=全展开（老玩家现状不变）
  toggleNavGroup: (name: string) => void;
  setNavCollapsed: (names: string[]) => void;
  holoCardFx: boolean;  // 全息卡片特效总开关：on=立绘/物品/装备显示全息卡（默认）；off=普通图片（回退原样）
  setHoloCardFx: (v: boolean) => void;
  fanficMode: boolean;    // 同人增强：识别已知作品角色→输出/锁定设定→下回合注入正文防 OOC
  setFanficMode: (v: boolean) => void;
  factCheck: boolean;     // 事实增强：核实正文里的现实可查证元素→锁定时代/事实锚点→下回合注入防穿帮
  setFactCheck: (v: boolean) => void;
  miniTheater: boolean;   // 小剧场：每段正文后让 AI 读内置「小剧场世界书」，生成番外彩蛋 HTML 折叠块附在正文末尾
  setMiniTheater: (v: boolean) => void;
  npcAutonomyOn: boolean;   // 离场角色自治（轨道A）：每回合零 API 推进离场 NPC 的「出任务/主神空间」生活并写经历
  setNpcAutonomyOn: (v: boolean) => void;
  npcAutonomyDeath: boolean; // 离场自治·允许任务致死（陨落）；默认关，仅 npcAutonomyOn 开时生效；护好友/羁绊/长留/队友
  setNpcAutonomyDeath: (v: boolean) => void;
  npcAutonomyMax: number;    // 离场自治·每次运行最多演化的 NPC 数（控性能/刷屏；超出的按轮换分批）
  setNpcAutonomyMax: (v: number) => void;
  npcAutonomyEvery: number;  // 离场自治·每 N 回合运行一次（1=每回合）
  setNpcAutonomyEvery: (v: number) => void;
  narrativePov: NarrativePov;   // 叙事人称：off=跟随预设（不注入）；first/second/third=强制注入到正文 system 末尾（权重最高）
  setNarrativePov: (v: NarrativePov) => void;
  language: UiLang;   // 界面语言（运行时翻译层读取；只译界面 chrome，不动 AI 正文/.narrative-content）
  setLanguage: (v: UiLang) => void;
  autoTranslateOnline: boolean;   // 在线内容（交易行/聊天室/助战…跨玩家 UGC）自动机翻成当前语言（缓存）
  setAutoTranslateOnline: (v: boolean) => void;
  autoTranslateEngine: 'ai' | 'free';   // 机翻引擎：ai=玩家自己的LLM(耗额度·最地道) / free=MyMemory免费机翻(不耗额度)
  setAutoTranslateEngine: (v: 'ai' | 'free') => void;
  autoTranslateManual: boolean;   // 机翻手动触发：开=不自动跑机翻(只留词库+繁體转换)、靠悬浮「译」按钮点触；关=自动补全
  setAutoTranslateManual: (v: boolean) => void;
  evolveOutputLang: boolean;   // 演化内容直接用当前语言生成(注入各演化提示词)：越/英界面下让 AI 输出越/英内容·非简体才生效
  setEvolveOutputLang: (v: boolean) => void;
  userGlossary: Partial<Record<UiLang, Record<string, string>>>;   // 用户导入的翻译覆盖表（运行时优先于内置 en.ts/vi.ts）
  glossaryVersion: number;   // 导入后 +1，供 DomI18n 重新套用整页
  setUserGlossary: (lang: UiLang, map: Record<string, string>) => void;
  apiLibrary: ApiEndpoint[];   // 中心 API 接口库（综合设置维护，各功能快捷选填）
  apiRoutes: Record<string, string[]>;  // 各功能的接口路由：featureKey → 有序 endpoint id 列表（上=优先，失败 fallback）
  apiThrottle: { maxConcurrent: number; minGapMs: number };  // 全局请求节流：最大并发 + 最小间隔（缓解 429）
  phaseSched: Record<string, { every: number; read: number }>;  // 各演化阶段：every=每N回合调用一次，read=读取最近N回合正文（默认 1/1）
  addApiEndpoint: () => void;
  addGatewayEndpoints: (workerBase?: string) => void;
  addVertexEndpoint: () => string;
  updateApiEndpoint: (id: string, patch: Partial<ApiEndpoint>) => void;
  removeApiEndpoint: (id: string) => void;
  moveApiEndpoint: (id: string, dir: -1 | 1) => void;
  setApiRoute: (key: string, ids: string[]) => void;
  apiRouteProfiles: ApiRouteProfile[];   // 路由方案（整份 apiRoutes 快照·可选联动正文预设）
  saveApiRouteProfile: (name: string, withPreset: boolean) => void;
  applyApiRouteProfile: (id: string) => void;
  deleteApiRouteProfile: (id: string) => void;
  setApiThrottle: (patch: Partial<{ maxConcurrent: number; minGapMs: number }>) => void;
  setPhaseSched: (key: string, patch: Partial<{ every: number; read: number }>) => void;
  storyConfig: StoryConfig;
  worldDetailInject: WorldDetailInjectConfig;   // 世界详情注入（世界详情库 → 正文的分层注入引擎；UI 在 变量管理）
  setWorldDetailInject: (patch: Partial<WorldDetailInjectConfig>) => void;
  nmApi: ApiConfig;
  nmUseSharedApi: boolean;
  nmAvailableModels: string[];
  nmModelsLoading: boolean;
  nmModelsError: string;

  // 世界选择模块
  api: ApiConfig;
  availableModels: string[];
  modelsLoading: boolean;
  modelsError: string;
  systemPrompt: string;
  promptProfile: PromptProfile;     // 全局模型提示词适配，auto 按每次实际使用的模型选择
  worldBooks: WorldBook[];

  // 正文生成模块
  textApi: ApiConfig;
  textUseSharedApi: boolean;
  npcDiaryApi: ApiConfig;
  groupChatApi: ApiConfig;
  mvuApi: ApiConfig;
  mvuBreak: MvuBreakOptions;
  mvuRefinePrompt: string;
  mvuContext: MvuContextOptions;
  variableTemperature: number;
  variableAutoRepair: boolean;
  variableJson: boolean;
  variableRepairEndpoint: string;
  mvuGuardMode: MvuGuardMode;
  mvuUseSharedApi: boolean;  // 包括正文路由。关闭时使用 MVU 自己的路由或单独配置。
  mvuSeparate: boolean;      // 正文之后单独请求变量。默认同一次生成，避免额外调用。
  textStream: boolean;
  smartEvolution: boolean;
  evolutionCallLimit: number;
  setEvolutionCallLimit: (n: number) => void;
  setSmartEvolution: (enabled: boolean) => void;
  recipeAi: RecipeAiSettings;
  setRecipeAi: (patch: Partial<RecipeAiSettings>) => void;
  narrativePromptMode: PromptMode;   // 普通正文的输入预算，独立于预设篇幅和模型输出参数
  skipNarrativeThinking: boolean;   // 正文末尾预填充 </think>，让思考模型跳过原生思维链直接出正文（提速·省 token）
  forceNarrativeThinking: boolean;  // 正文末尾预填充 <think>，以 assistant 预填充强制模型从思维链开写（根治「正文思维链时有时无」·与 skip 互斥）
  // ── 酒馆美化适配（渲染层·参考 SillyTavern）──
  thinkDisplay: 'hidden' | 'fold' | 'open';   // 正文思维链显示：hidden=整段隐藏(旧行为) fold=折叠块(ST Reasoning 同构·默认) open=默认展开；仅显示层，提示词/历史照旧剥净
  htmlExternalMedia: boolean;       // 楼内 HTML/美化 CSS 允许加载外链媒体（img src / css url() 指向站外）；关=一律剥掉（ST「Forbid external media」同款）
  customCss: { text: string; scope: 'chat' | 'global'; enabled: boolean };   // 全局自定义 CSS（酒馆美化包入口）：scope=chat 时选择器强制作用域进聊天区，global=原样全局注入
  renderVars: boolean;              // 🧩 渲染期变量（默认关）：楼层显示时把 {{getvar::名}}/${名}/<if var> 就地替换成当前值（仅显示层·原文不改·systems/renderVars.ts）
  renderHtmlSandbox: boolean;       // 前端卡：正文里 ```html 代码块/完整 HTML 文档渲染成 sandbox iframe（脚本可跑·与宿主完全隔离）；默认关
  preludePrompt: string;            // 玩家常驻「前置提示词」：每回合注入正文最深处(紧贴输入前)，玩家可编辑；留空=不注入
  textAvailableModels: string[];
  textModelsLoading: boolean;
  textModelsError: string;
  textWorldBooks: WorldBook[];
  worldbookConflicts: WorldbookConflict[];   // 内置世界书更新遇到的「双改」冲突，待玩家逐条裁决（策略B）
  textPresets: TextGenPreset[];
  activeTextPresetId: string | null;
  activeTextPresetName?: string;   // 记住激活预设的「名字」，内置预设 id 失配时按名兜底找回
  globalRegexScripts: RegexScript[];

  // 世界选择操作
  setApi: (patch: Partial<ApiConfig>) => void;
  fetchModels: () => Promise<void>;
  setSystemPrompt: (prompt: string) => void;
  setPromptProfile: (profile: PromptProfile) => void;
  importWorldBook: (raw: string, fileName?: string, builtin?: boolean, builtinKey?: string) => { ok: boolean; message: string };
  toggleWorldBook: (id: string) => void;
  removeWorldBook: (id: string) => void;
  dedupeWorldBooks: () => number;
  renameWorldBook: (id: string, name: string) => void;
  toggleWorldBookEntry: (bookId: string, uid: number) => void;
  updateWorldBookEntry: (bookId: string, uid: number, patch: Partial<WorldBookEntry>) => void;
  addWorldBookEntry: (bookId: string) => void;
  removeWorldBookEntry: (bookId: string, uid: number) => void;

  // 正文生成操作
  setTextApi: (patch: Partial<ApiConfig>) => void;
  setTextUseSharedApi: (v: boolean) => void;
  setNpcDiaryApi: (patch: Partial<ApiConfig>) => void;
  setGroupChatApi: (patch: Partial<ApiConfig>) => void;
  setMvuApi: (patch: Partial<ApiConfig>) => void;
  setMvuBreak: (patch: Partial<MvuBreakOptions>) => void;
  setMvuRefinePrompt: (value: string) => void;
  setMvuContext: (patch: Partial<MvuContextOptions>) => void;
  setVariableOptions: (patch: Partial<Pick<SettingsState, 'variableTemperature' | 'variableAutoRepair' | 'variableJson' | 'variableRepairEndpoint'>>) => void;
  setMvuGuardMode: (mode: MvuGuardMode) => void;
  setMvuUseSharedApi: (v: boolean) => void;
  setMvuSeparate: (v: boolean) => void;
  setTextStream: (v: boolean) => void;
  setNarrativePromptMode: (mode: PromptMode) => void;
  setSkipNarrativeThinking: (v: boolean) => void;
  setForceNarrativeThinking: (v: boolean) => void;
  setThinkDisplay: (v: 'hidden' | 'fold' | 'open') => void;
  setHtmlExternalMedia: (v: boolean) => void;
  setCustomCss: (patch: Partial<{ text: string; scope: 'chat' | 'global'; enabled: boolean }>) => void;
  setRenderVars: (v: boolean) => void;
  setRenderHtmlSandbox: (v: boolean) => void;
  compactNarrative: boolean;
  setCompactNarrative: (v: boolean) => void;
  setPreludePrompt: (v: string) => void;
  fetchTextModels: () => Promise<void>;
  importTextWorldBook: (raw: string, fileName?: string, builtin?: boolean, builtinKey?: string) => { ok: boolean; message: string };
  toggleTextWorldBook: (id: string) => void;
  removeTextWorldBook: (id: string) => void;
  dedupeTextWorldBooks: () => number;
  renameTextWorldBook: (id: string, name: string) => void;
  toggleTextWorldBookEntry: (bookId: string, uid: number) => void;
  updateTextWorldBookEntry: (bookId: string, uid: number, patch: Partial<WorldBookEntry>) => void;
  addTextWorldBookEntry: (bookId: string) => void;
  removeTextWorldBookEntry: (bookId: string, uid: number) => void;
  reconcileBuiltinTextWorldBook: (raw: string, name: string, key: string) => WorldbookConflict[];   // 内置更新·3方合并·返回冲突
  setWorldbookConflicts: (list: WorldbookConflict[]) => void;
  resolveWorldbookConflict: (bookId: string, uid: number, choice: 'fresh' | 'mine') => void;
  importTextPreset: (raw: string, fileName?: string, builtin?: boolean, activate?: boolean) => { ok: boolean; message: string };
  removeTextPreset: (id: string) => void;
  renameTextPreset: (id: string, name: string) => void;
  updateTextPreset: (id: string, patch: Partial<TextGenPreset>) => void;
  toggleTextPresetEntry: (presetId: string, identifier: string) => void;
  updateTextPresetEntry: (presetId: string, identifier: string, patch: Partial<STPromptEntry>) => void;
  addTextPresetEntry: (presetId: string) => void;
  removeTextPresetEntry: (presetId: string, identifier: string) => void;
  moveTextPresetEntry: (presetId: string, identifier: string, dir: 1 | -1) => void;
  reorderTextPresetEntry: (presetId: string, fromId: string, toIdx: number) => void;
  setActiveTextPreset: (id: string | null) => void;

  // 综合设置操作
  setHistoryLimit: (n: number) => void;
  setAutoSaveEnabled: (v: boolean) => void;
  setAutoSaveEvery: (n: number) => void;
  setCustomOpening: (s: string) => void;
  setStoryConfig: (patch: Partial<StoryConfig>) => void;
  setNmApi: (patch: Partial<ApiConfig>) => void;
  setNmUseSharedApi: (v: boolean) => void;
  fetchNmModels: () => Promise<void>;

  // 全局正则操作
  importGlobalRegex: (raw: string, fileName?: string) => { ok: boolean; message: string };
  addGlobalRegexScript: () => void;
  updateGlobalRegexScript: (id: string, patch: Partial<RegexScript>) => void;
  removeGlobalRegexScript: (id: string) => void;
  toggleGlobalRegexScript: (id: string) => void;
  moveGlobalRegexScript: (id: string, dir: 1 | -1) => void;

  // 预设正则操作
  importPresetRegex: (presetId: string, raw: string, fileName?: string) => { ok: boolean; message: string };
  addPresetRegexScript: (presetId: string) => void;
  updatePresetRegexScript: (presetId: string, id: string, patch: Partial<RegexScript>) => void;
  removePresetRegexScript: (presetId: string, id: string) => void;
  togglePresetRegexScript: (presetId: string, id: string) => void;
  movePresetRegexScript: (presetId: string, id: string, dir: 1 | -1) => void;
}

const DEFAULT_API: ApiConfig = {
  promptPostProcessing: 'auto',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  modelId: 'gpt-4o',
  temperature: 0.8,
  maxTokens: 60000,   // 正文生成默认上限（按用户要求；对齐双人成行预设）
  topP: 1,
};

function toStringArray(v: any): string[] {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (v && typeof v === 'string') return [v];
  return [];
}

// 内置条目「内容签名」：任一实质字段变化即签名变化。用于 3 方合并判断某内置条目是否被更新过。
export function sigOfEntry(e: WorldBookEntry): string {
  return [e.content, (e.key || []).join(''), (e.keysecondary || []).join(''), e.comment, e.constant, e.selective, e.enabled, e.order, e.position, e.depth ?? '', e.role ?? '', ...(e.activeWhen ? [e.activeWhen] : []), ...(e.scanDepth != null ? ['scanDepth', e.scanDepth] : [])].join('');
}

function parseEntry(e: any, i: number): WorldBookEntry {
  const depth = e.depth ?? e.extensions?.depth;
  const role = e.role ?? e.extensions?.role;
  const scanDepth = e.scanDepth ?? e.scan_depth ?? e.extensions?.scan_depth ?? e.extensions?.scanDepth;
  return {
    uid: e.uid ?? e.id ?? i,
    key: toStringArray(e.key ?? e.keys ?? e.primary_keywords),
    keysecondary: toStringArray(e.keysecondary ?? e.secondary_keys ?? e.secondary_keywords),
    comment: e.comment ?? e.displayName ?? e.title ?? e.name ?? `条目${i}`,
    content: e.content ?? e.text ?? '',
    constant: Boolean(e.constant ?? e.alwaysActive ?? false),
    selective: Boolean(e.selective ?? e.use_regex ?? false),
    // enabled: SillyTavern 用 disable=true 表示禁用，也有直接用 enabled
    enabled: e.enabled !== false && e.disable !== true,
    order: typeof e.order === 'number' ? e.order
         : typeof e.insertion_order === 'number' ? e.insertion_order
         : 100,
    position: typeof e.position === 'number' ? e.position
      : typeof e.extensions?.position === 'number' ? e.extensions.position : 0,
    ...(Number.isSafeInteger(depth) && depth >= 0 ? { depth } : {}),
    ...(role === 0 || role === 1 || role === 2 ? { role } : {}),
    ...(Number.isSafeInteger(scanDepth) && scanDepth >= 0 ? { scanDepth } : {}),
    // 自家扩展字段（ST 导入无此字段=undefined；自家导出→再导入要保住）
    ...(typeof e.activeWhen === 'string' && e.activeWhen.trim() ? { activeWhen: e.activeWhen } : {}),
  };
}

function parseName(data: any, fileName: string): string {
  // SillyTavern 有时把名字放在 name / originalName / worldName 字段
  return data.name || data.originalName || data.worldName || fileName || '未命名世界书';
}

export function parseWorldBook(raw: string, fileName = ''): { entries: WorldBookEntry[]; name: string } {
  const data = JSON.parse(raw);
  const name = parseName(data, fileName);

  // SillyTavern 主格式：entries 是以数字字符串为 key 的对象
  if (data.entries && typeof data.entries === 'object' && !Array.isArray(data.entries)) {
    const entries = Object.values(data.entries).map((e: any, i) => parseEntry(e, i));
    return { name, entries };
  }

  // entries 是数组
  if (data.entries && Array.isArray(data.entries)) {
    return { name, entries: data.entries.map(parseEntry) };
  }

  // 顶层直接是数组
  if (Array.isArray(data)) {
    return { name: fileName || '导入世界书', entries: data.map(parseEntry) };
  }

  throw new Error('无法识别的世界书格式');
}

// ST placement 编号 → 我们的编号
// ST: 0=MD显示 1=用户输入 2=AI输出 3=斜杠命令 4=世界书
// 我们: 0=用户输入  1=AI输出
function normalizePlacement(raw: number[]): number[] {
  return raw.flatMap((p) => {
    if (p === 1) return [0]; // ST 用户输入 → 0
    if (p === 2) return [1]; // ST AI输出   → 1
    return [];               // 其余（MD显示/斜杠/世界书）忽略
  }).filter((v, i, a) => a.indexOf(v) === i); // 去重
}

// 从任意格式的 JSON 数据中提取正则脚本数组
function extractRawRegexArr(data: any): any[] {
  // 1. 顶层直接是数组
  if (Array.isArray(data)) return data;

  // 2. 常见包装字段（按优先级）
  const keys = ['regex_scripts', 'scripts', 'regexScripts',
                 'extensions.regex_scripts', 'data.extensions.regex_scripts'];
  for (const key of keys) {
    const val = key.split('.').reduce((o, k) => o?.[k], data as any);
    if (Array.isArray(val) && val.length > 0) return val;
  }

  // 3. 预设 JSON（包含 prompts）：提取其中内嵌的正则字段
  if (data?.prompts) {
    const embedded = data.regex_scripts ?? data.extensions?.regex_scripts
      ?? data.data?.extensions?.regex_scripts ?? null;
    if (Array.isArray(embedded) && embedded.length > 0) return embedded;
  }

  // 4. 单个正则对象（不是数组）
  if (data && typeof data === 'object' && (data.findRegex ?? data.find ?? data.scriptName)) {
    return [data];
  }

  return [];
}

/* 自动推断正则「视图作用域」（照 SillyTavern 惯例，用户无需逐条手动调开关）：
   ① replaceString 产出 HTML（<div>/<span>/style=…）的 = 美化框 → markdownOnly（只作用显示，别把 HTML 壳喂给AI/演化）
   ② replaceString 删空、且 findRegex 针对的标签又被某条美化正则包成 HTML 的 = 配套「对AI隐藏」→ promptOnly（只在发给AI时删，别把框从屏幕删空）
   仅在该条 markdownOnly/promptOnly 都未显式给定时才推断，绝不覆盖预设/用户的显式设定。 */
function regexTagName(findRegex: string): string | null {
  const m = findRegex.match(/<\/?\s*([a-zA-Z][\w-]*)/);
  return m ? m[1].toLowerCase() : null;
}
function replaceLooksHtml(replaceString: string): boolean {
  return /<[a-zA-Z][\w-]*[\s/>]/.test(replaceString) || /\b(?:style|class)\s*=/.test(replaceString);
}
export function inferViewScopes(scripts: RegexScript[]): RegexScript[] {
  const renderedTags = new Set<string>();
  for (const s of scripts) {
    if (replaceLooksHtml(s.replaceString)) { const t = regexTagName(s.findRegex); if (t) renderedTags.add(t); }
  }
  return scripts.map((s) => {
    if (s.markdownOnly !== undefined || s.promptOnly !== undefined) return s;    // 有显式设定：原样保留，绝不覆盖
    if (replaceLooksHtml(s.replaceString)) return { ...s, markdownOnly: true };   // 美化框 → 仅显示
    if (!s.replaceString.trim()) { const t = regexTagName(s.findRegex); if (t && renderedTags.has(t)) return { ...s, promptOnly: true }; }  // 配套删框 → 仅AI
    return s;
  });
}

// ── 正则脚本解析（兼容 ST 导出）──
function parseRegexArr(data: any): RegexScript[] {
  const arr: any[] = extractRawRegexArr(data);
  return inferViewScopes(arr.map((r: any) => {
    const rawPlacement: number[] = Array.isArray(r.placement) ? r.placement : [2]; // 默认 ST AI输出
    // 判断是否为 ST 格式：包含 ST 专有值（≥2）则视为 ST placement 编号体系
    const isSTFormat = rawPlacement.some((p) => p >= 2);
    const placement = isSTFormat ? normalizePlacement(rawPlacement) : rawPlacement;
    // 处理 ST 可能存成 /pattern/flags 格式的 findRegex
    let rawFind: string = r.findRegex ?? r.find ?? '';
    let rawFlags: string = r.flags ?? '';
    if (rawFind.startsWith('/')) {
      const last = rawFind.lastIndexOf('/');
      if (last > 0) {
        rawFlags = rawFind.slice(last + 1) + rawFlags; // 合并：斜线内的 flags 优先
        rawFind  = rawFind.slice(1, last);
      }
    }
    // 去重 + 只保留合法 flags 字符
    const safeFlags = [...new Set(rawFlags)].filter((c) => /[gimsuy]/.test(c)).join('') || 'g';

    return {
      id:            r.id ?? `rx_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      scriptName:    r.scriptName ?? r.name ?? '未命名',
      findRegex:     rawFind,
      replaceString: r.replaceString ?? r.replace ?? '',
      trimStrings:   Array.isArray(r.trimStrings) ? r.trimStrings : [],
      placement:     placement.length > 0 ? placement : [1],
      disabled:      Boolean(r.disabled),
      flags:         safeFlags,
      // ST 视图作用域：只在明确布尔时保留，缺省留 undefined（= alter chat，两视图都跑，行为同旧版）
      ...(typeof r.markdownOnly === 'boolean' ? { markdownOnly: r.markdownOnly } : {}),
      ...(typeof r.promptOnly   === 'boolean' ? { promptOnly:   r.promptOnly   } : {}),
      // 以下仅原样保留以便无损重导出，本项目暂不消费
      ...(typeof r.runOnEdit === 'boolean' ? { runOnEdit: r.runOnEdit } : {}),
      ...(typeof r.substituteRegex === 'number' ? { substituteRegex: r.substituteRegex } : {}),
      ...(r.minDepth === null || typeof r.minDepth === 'number' ? { minDepth: r.minDepth } : {}),
      ...(r.maxDepth === null || typeof r.maxDepth === 'number' ? { maxDepth: r.maxDepth } : {}),
    };
  }));
}

function newRegexScript(): RegexScript {
  return {
    id: `rx_${Date.now()}`,
    scriptName: '新正则',
    findRegex: '',
    replaceString: '',
    trimStrings: [],
    placement: [1],
    disabled: false,
    flags: 'g',
  };
}

/* 内置全局正则「反极其」（参考 正文预设/regex-反极其.json）：删除 AI 正文里被滥用/复读的口头禅「极其」。
   仅作用 AI 输出（本项目原生 placement [1]）。与 App.collapseRunaway 互补——
   collapseRunaway 在【流式期】先把「极其」×成千的失控串折叠成 1 个、防前端渲染卡死；本脚本再在 applyRegex 里把残留的「极其」一并删除。
   新用户默认启用；可在「设置→正则」禁用或改写（编辑/删除后即成用户脚本，迁移不再覆盖）。id 固定以便迁移判重。 */
const BUILTIN_FANJIQI_ID = 'rx-builtin-fanjiqi';
function builtinFanjiqi(): RegexScript {
  return {
    id: BUILTIN_FANJIQI_ID,
    scriptName: '反极其',
    findRegex: '极其',
    replaceString: '',
    trimStrings: [],
    placement: [1],   // 本项目原生：1=AI输出（ST 的 2 经 normalizePlacement 也归一到此）
    disabled: false,
    flags: 'g',
  };
}

type SetFn = (partial: Partial<SettingsState> | ((s: SettingsState) => Partial<SettingsState>)) => void;

/* 编辑内置正文预设/世界书即「转为用户副本」：清掉 builtin 标记（保留 builtinKey 以便逐本判重）。
   内置项每次启动从 public/presets 重载且不写入 IndexedDB（见 systems/builtinPresets 和 wbDb 的 !builtin 过滤），
   若不转正，用户的任何改动刷新后都会被默认覆盖丢失。改完即非 builtin → 纳入 IndexedDB 持久化、刷新保留。 */
function forkIfBuiltin<T extends { builtin?: boolean }>(x: T): T {
  return x.builtin ? { ...x, builtin: false } : x;
}

// 同一毫秒可导入多本资料。只给新增项分配未占用的 id，不能改写已有的用户副本或其引用。
function newLibraryId(items: readonly { id: string }[], preferred: string) {
  const used = new Set(items.map(item => item.id));
  let id = preferred;
  for (let n = 2; used.has(id); n++) id = preferred + '-' + n;
  return id;
}

function buildRegexOps(set: SetFn) {
  // ── 全局正则 ──
  function updateGlobal(updater: (arr: RegexScript[]) => RegexScript[]) {
    set((s) => ({ globalRegexScripts: updater(s.globalRegexScripts) }));
  }

  // ── 预设正则 ──
  function updatePreset(presetId: string, updater: (arr: RegexScript[]) => RegexScript[]) {
    set((s) => ({
      textPresets: s.textPresets.map((p) =>
        p.id !== presetId ? p : forkIfBuiltin({ ...p, regexScripts: updater(p.regexScripts ?? []) })
      ),
    }));
  }

  function moveArr(arr: RegexScript[], id: string, dir: 1 | -1): RegexScript[] {
    const a = [...arr];
    const i = a.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= a.length) return a;
    [a[i], a[j]] = [a[j], a[i]];
    return a;
  }

  return {
    importGlobalRegex: (raw: string, _fileName = '') => {
      try {
        const scripts = parseRegexArr(JSON.parse(raw));
        if (!scripts.length) return { ok: false, message: '未找到正则脚本' };
        updateGlobal((arr) => [...arr, ...scripts]);
        return { ok: true, message: `已导入 ${scripts.length} 条全局正则` };
      } catch (e: any) { return { ok: false, message: `导入失败：${e.message}` }; }
    },
    addGlobalRegexScript: () => updateGlobal((arr) => [...arr, newRegexScript()]),
    updateGlobalRegexScript: (id: string, patch: Partial<RegexScript>) =>
      updateGlobal((arr) => arr.map((r) => r.id === id ? { ...r, ...patch } : r)),
    removeGlobalRegexScript: (id: string) =>
      updateGlobal((arr) => arr.filter((r) => r.id !== id)),
    toggleGlobalRegexScript: (id: string) =>
      updateGlobal((arr) => arr.map((r) => r.id === id ? { ...r, disabled: !r.disabled } : r)),
    moveGlobalRegexScript: (id: string, dir: 1 | -1) =>
      updateGlobal((arr) => moveArr(arr, id, dir)),

    importPresetRegex: (presetId: string, raw: string, _fileName = '') => {
      try {
        const scripts = parseRegexArr(JSON.parse(raw));
        if (!scripts.length) return { ok: false, message: '未找到正则脚本' };
        updatePreset(presetId, (arr) => [...arr, ...scripts]);
        return { ok: true, message: `已导入 ${scripts.length} 条预设正则` };
      } catch (e: any) { return { ok: false, message: `导入失败：${e.message}` }; }
    },
    addPresetRegexScript: (presetId: string) =>
      updatePreset(presetId, (arr) => [...arr, newRegexScript()]),
    updatePresetRegexScript: (presetId: string, id: string, patch: Partial<RegexScript>) =>
      updatePreset(presetId, (arr) => arr.map((r) => r.id === id ? { ...r, ...patch } : r)),
    removePresetRegexScript: (presetId: string, id: string) =>
      updatePreset(presetId, (arr) => arr.filter((r) => r.id !== id)),
    togglePresetRegexScript: (presetId: string, id: string) =>
      updatePreset(presetId, (arr) => arr.map((r) => r.id === id ? { ...r, disabled: !r.disabled } : r)),
    movePresetRegexScript: (presetId: string, id: string, dir: 1 | -1) =>
      updatePreset(presetId, (arr) => moveArr(arr, id, dir)),
  };
}

type SettingsLibrary = Pick<SettingsState, 'worldBooks' | 'textWorldBooks' | 'textPresets'>;
// 旧版设置升级本身就可能触发写盘。只保留从旧设置中读到的三个字段，直到独立资料库确认可用。
let legacyLibrary: Partial<SettingsLibrary> | undefined;
function settingsFromStorage(value: unknown) {
  if (!value || typeof value !== 'object') return {};
  const clean = currentSettings(value);
  const { worldBooks, textWorldBooks, textPresets } = clean as Partial<SettingsLibrary>;
  if (worldBooks?.length || textWorldBooks?.length || textPresets?.length) {
    legacyLibrary = { worldBooks, textWorldBooks, textPresets };
  }
  return clean;
}

export function restoreSettingsLibrary(data: SettingsLibrary) {
  legacyLibrary = undefined;
  useSettings.setState(data);
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get): SettingsState => ({
      // 综合设置
      historyLimit: 3,   // 默认仅显示/发送最近 3 条楼层（0=不限制）
      autoSaveEnabled: true,
      autoSaveEvery: 1,
      disableEnterSend: false,
      showNewlineButton: true,
      weatherFx: true,
      audio: { enabled: true, volume: 0.7, ambient: true, ambientVolume: 0.4, music: true, musicVolume: 0.5, musicShuffle: false, musicConsent: '', musicCategory: '', musicPos: null },
      advancePresets: [],   // 空=⏩ 回退内置 PLOT_ADVANCE_DIRECTIVE；可在设置里加「激进/缝合怪」等
      advanceSelected: 0,
      autoAdvance: { maxLoops: 3, delayMs: 1500 },
      allowAutoEquip: true,
      allowAutoEquipNpc: true,
      customOpening: '',
      reading: { ...DEFAULT_READING },
      storyStrip: { on: true, quest: true, thread: true, time: true, almanac: true },
      inlineComm: { on: true, everyN: 3 },
      uiTheme: 'default',
      appearance: 'classic',
      uiVignette: false,
      uiUnify: true,
      navGrouped: true,
      navCollapsed: [],
      holoCardFx: true,
      fanficMode: false,
      factCheck: false,
      miniTheater: false,
      npcAutonomyOn: false,
      npcAutonomyDeath: false,
      npcAutonomyMax: 16,
      npcAutonomyEvery: 1,
      narrativePov: 'off',
      language: 'zh-Hans',   // 默认简体（源码原样，零开销）；切繁體/英文才启用运行时翻译层
      autoTranslateOnline: true,   // 默认开：非简体语言下，跨玩家在线内容自动机翻（简体用户 needsAutoTranslate 基本不触发）
      autoTranslateEngine: 'ai',   // 默认 AI（最地道）；可切「免费机翻」不耗额度
      autoTranslateManual: true,   // 默认手动点击触发（避免自动机翻持续耗额度）
      evolveOutputLang: true,      // 默认开：越/英界面下演化内容直接用该语言生成（用户明确要求；有名称与中文正文对不齐的取舍，可关）
      userGlossary: {},
      glossaryVersion: 0,
      apiLibrary: [],
      apiRoutes: {},
      apiRouteProfiles: [],
      apiThrottle: { maxConcurrent: 3, minGapMs: 250 },
      phaseSched: {},
      storyConfig: { ...defaultStoryConfig },
      worldDetailInject: { mode: 'layered', budget: 'standard' },
      nmApi: { ...DEFAULT_API },
      nmUseSharedApi: true,
      nmAvailableModels: [],
      nmModelsLoading: false,
      nmModelsError: '',

      // 世界选择
      api: DEFAULT_API,
      availableModels: [],
      modelsLoading: false,
      modelsError: '',
      systemPrompt: '',
      promptProfile: 'auto',
      worldBooks: [],

      // 正文生成
      textApi: { ...DEFAULT_API },
      textUseSharedApi: true,
      npcDiaryApi: { ...DEFAULT_API, baseUrl: '', modelId: '' },
      groupChatApi: { ...DEFAULT_API, baseUrl: '', modelId: '' },
      mvuApi: { ...DEFAULT_API },
  mvuBreak: readMvuBreak(),
  mvuRefinePrompt: DEFAULT_MVU_REFINE_PROMPT,
  mvuContext: readMvuContext(),
      variableTemperature: 0.2,
      variableAutoRepair: false,
      variableJson: false,
      variableRepairEndpoint: '',
      mvuGuardMode: 'relaxed',
  mvuUseSharedApi: true,
      mvuSeparate: false,
      textStream: true,
      smartEvolution: true,
      evolutionCallLimit: 0,
      setEvolutionCallLimit: n => set({ evolutionCallLimit: evolutionLimit(n) }),
      setSmartEvolution: enabled => set({ smartEvolution: enabled }),
      recipeAi: readRecipeAiSettings(),
      setRecipeAi: patch => set(s => ({ recipeAi: readRecipeAiSettings({ ...s.recipeAi, ...patch }) })),
      narrativePromptMode: 'balanced',
      skipNarrativeThinking: false,
      forceNarrativeThinking: true,   // 默认开：预填 <think> 强制每回合出思维链（流式期间自动隐藏思考、只显示正文）；端点若拒绝 assistant 结尾可在设置关掉
      thinkDisplay: 'fold',           // 默认折叠块展示（对齐酒馆 Reasoning 体验）；旧档无此字段=同默认
      htmlExternalMedia: true,
      customCss: { text: '', scope: 'chat', enabled: true },
      renderVars: false,
      renderHtmlSandbox: false,
      preludePrompt: '',
      compactNarrative: false,
      textAvailableModels: [],
      textModelsLoading: false,
      textModelsError: '',
      textWorldBooks: [],
      worldbookConflicts: [],
      textPresets: [],
      activeTextPresetId: null,
      activeTextPresetName: undefined,
      globalRegexScripts: [builtinFanjiqi()],   // 内置「反极其」默认启用（删 AI 正文里的口头禅「极其」）

      // ── 综合设置操作 ──
      setHistoryLimit: (n) => set({ historyLimit: Math.max(0, n) }),
      setAutoSaveEnabled: (v) => set({ autoSaveEnabled: v }),
      setAutoSaveEvery: (n) => set({ autoSaveEvery: Math.max(1, Math.floor(n) || 1) }),
      setDisableEnterSend: (v) => set({ disableEnterSend: v }),
      setShowNewlineButton: (v) => set({ showNewlineButton: v }),
      setWeatherFx: (v) => set({ weatherFx: v }),
      setAudio: (patch) => set((s) => ({ audio: { ...s.audio, ...patch } })),
      setAdvancePresets: (v) => set({ advancePresets: v }),
      setAdvanceSelected: (i) => set({ advanceSelected: i }),
      setAutoAdvance: (patch) => set((s) => ({ autoAdvance: { ...(s.autoAdvance ?? { maxLoops: 3, delayMs: 1500 }), ...patch } })),
      setAllowAutoEquip: (v) => set({ allowAutoEquip: v }),
      setAllowAutoEquipNpc: (v) => set({ allowAutoEquipNpc: v }),
      setCustomOpening: (s) => set({ customOpening: s }),
      setReading: (patch) => set((s) => ({ reading: { ...s.reading, ...patch } })),
      setStoryStrip: (patch) => set((s) => ({ storyStrip: { ...s.storyStrip, ...patch } })),
      setInlineComm: (patch) => set((s) => ({ inlineComm: { ...s.inlineComm, ...patch } })),
      setUiTheme: (v) => set({ uiTheme: v }),
      setAppearance: (v) => set({ appearance: v }),
      setUiVignette: (v) => set({ uiVignette: v }),
      setUiUnify: (v) => set({ uiUnify: v }),
      setNavGrouped: (v) => set({ navGrouped: v }),
      toggleNavGroup: (name) => set((s) => {
        const cur = Array.isArray(s.navCollapsed) ? s.navCollapsed : [];   // 老存档无此字段 → 视为全展开
        return { navCollapsed: cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name] };
      }),
      setNavCollapsed: (names) => set({ navCollapsed: Array.isArray(names) ? names : [] }),
      setHoloCardFx: (v) => set({ holoCardFx: v }),
      setNpcAutonomyOn: (v) => set({ npcAutonomyOn: v }),
      setNpcAutonomyDeath: (v) => set({ npcAutonomyDeath: v }),
      setNpcAutonomyMax: (v) => set({ npcAutonomyMax: Math.min(60, Math.max(1, Math.floor(v) || 1)) }),
      setNpcAutonomyEvery: (v) => set({ npcAutonomyEvery: Math.min(30, Math.max(1, Math.floor(v) || 1)) }),
      setFanficMode: (v) => set({ fanficMode: v }),
      setFactCheck: (v) => set({ factCheck: v }),
      setMiniTheater: (v) => set({ miniTheater: v }),
      setNarrativePov: (v) => set({ narrativePov: v }),
      setLanguage: (v) => set({ language: v }),
      setAutoTranslateOnline: (v) => set({ autoTranslateOnline: v }),
      setAutoTranslateEngine: (v) => set({ autoTranslateEngine: v }),
      setAutoTranslateManual: (v) => set({ autoTranslateManual: v }),
      setEvolveOutputLang: (v) => set({ evolveOutputLang: v }),
      setUserGlossary: (lang, map) => set((s) => {
        const ug = { ...s.userGlossary, [lang]: map };
        setUserDict(ug as Record<string, Record<string, string>>);   // 同步进运行时镜像，translate 立即生效
        return { userGlossary: ug, glossaryVersion: s.glossaryVersion + 1 };
      }),

      addApiEndpoint: () => set((s) => ({
        apiLibrary: [...s.apiLibrary, {
          id: `EP_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          name: '新接口', enabled: true,
          promptPostProcessing: 'auto',
          baseUrl: 'https://api.openai.com/v1', apiKey: '', modelId: 'gpt-4o', temperature: 0.6, maxTokens: 4096, topP: 1,
        }],
      })),
      addGatewayEndpoints: (workerBase) => set((s) => {
        const root = (workerBase || 'https://zhushen-multiplayer.1102052563.workers.dev').replace(/\/+$/, '');
        return { apiLibrary: [...s.apiLibrary, {
          id: `EP_gw_aistudio_${Date.now()}`, name: 'AI Studio (网关)', enabled: true,
          promptPostProcessing: 'auto', baseUrl: `${root}/api/gw/aistudio`, apiKey: '', modelId: 'gemini-2.5-flash',
          temperature: 0.6, maxTokens: 8192, topP: 1,
        }] };
      }),
      addVertexEndpoint: () => {
        const id = `EP_vertex_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        set(s => ({ apiLibrary: [...s.apiLibrary, {
          id, name: 'Vertex AI 直连', enabled: true, protocol: 'vertex',
          promptPostProcessing: 'auto', baseUrl: '', apiKey: '', modelId: '',
          temperature: 0.6, maxTokens: 8192, topP: 1,
        }] }));
        return id;
      },
      updateApiEndpoint: (id, patch) => set((s) => ({ apiLibrary: s.apiLibrary.map((e) => e.id === id ? { ...e, ...patch } : e) })),
      removeApiEndpoint: (id) => set((s) => ({
        apiLibrary: s.apiLibrary.filter((e) => e.id !== id),
        // 同步把该接口从所有功能路由里摘掉，避免留下指向已删除接口的 stale id（会让路由顺序调整错位）
        apiRoutes: Object.fromEntries(Object.entries(s.apiRoutes ?? {}).map(([k, ids]) => [k, ids.filter((x) => x !== id)])),
      })),
      moveApiEndpoint: (id, dir) => set((s) => {
        const i = s.apiLibrary.findIndex((e) => e.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= s.apiLibrary.length) return s;
        const next = [...s.apiLibrary];
        [next[i], next[j]] = [next[j], next[i]];
        return { apiLibrary: next };
      }),
      setApiRoute: (key, ids) => set((s) => {
        const group = sharedGroup(key);
        const apiRoutes = { ...s.apiRoutes, [group?.[0] ?? key]: ids };
        // 选择或清空任一入口都替换全组，避免旧方案在删除接口后重新生效。
        if (group) for (const alias of group.slice(1)) delete apiRoutes[alias];
        return { apiRoutes };
      }),
      saveApiRouteProfile: (name, withPreset) => set((s) => ({
        apiRouteProfiles: [...(s.apiRouteProfiles ?? []), {
          id: `arp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          name: (name || '').trim() || '未命名方案',
          routes: JSON.parse(JSON.stringify(s.apiRoutes ?? {})),
          ...(withPreset ? { presetId: s.activeTextPresetId ?? null, presetName: s.activeTextPresetName ?? '' } : {}),
        }],
      })),
      applyApiRouteProfile: (id) => set((s) => {
        const p = (s.apiRouteProfiles ?? []).find((x) => x.id === id);
        if (!p) return {};
        return {
          // 整包接管单入口：一次 set 换掉整份 apiRoutes（勿逐 key 同步——部分同步=UI 与实际调用漂移）
          apiRoutes: JSON.parse(JSON.stringify(p.routes ?? {})),
          ...(p.presetId !== undefined || p.presetName !== undefined
            ? { activeTextPresetId: p.presetId ?? null, activeTextPresetName: p.presetName ?? '' }
            : {}),
        };
      }),
      deleteApiRouteProfile: (id) => set((s) => ({ apiRouteProfiles: (s.apiRouteProfiles ?? []).filter((x) => x.id !== id) })),
      setApiThrottle: (patch) => set((s) => ({ apiThrottle: { ...s.apiThrottle, ...patch } })),
      setPhaseSched: (key, patch) => set((s) => ({ phaseSched: { ...s.phaseSched, [key]: { ...(s.phaseSched?.[key] ?? { every: 1, read: 1 }), ...patch } } })),
      setStoryConfig: (patch) => set((s) => ({ storyConfig: readStoryConfig({ ...s.storyConfig, ...patch }) })),
      setWorldDetailInject: (patch) => set((s) => ({ worldDetailInject: { ...s.worldDetailInject, ...patch } })),
      setNmApi: (patch) => set((s) => ({ nmApi: { ...s.nmApi, ...patch } })),
      setNmUseSharedApi: (v) => set({ nmUseSharedApi: v }),
      fetchNmModels: async () => {
        const s = get();
        const [api] = resolveFeatureApiChain('nm', s.nmUseSharedApi, s.nmApi, s);
        if (!api.baseUrl || !api.apiKey) { set({ nmModelsError: '请先填写 API 地址和 Key' }); return; }
        set({ nmModelsLoading: true, nmModelsError: '' });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await requestModels(api, ctrl.signal);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          set({ nmAvailableModels: (json.data ?? json.models ?? []).map((m: any) => m.id ?? m.name ?? '').filter(Boolean).sort(), nmModelsLoading: false });
        } catch (e: any) {
          set({ nmModelsError: e?.name === 'AbortError' ? '请求超时（15s）：API 地址 / 网关可能不可用，可手动填模型名直接用' : (e.message ?? '请求失败'), nmModelsLoading: false });
        } finally { clearTimeout(timer); }
      },

      // ── 世界选择操作 ──
      setApi: (patch) => set((s) => ({ api: { ...s.api, ...patch } })),

      fetchModels: async () => {
        const { api } = get();
        if (!api.baseUrl || !api.apiKey) { set({ modelsError: '请先填写 API 地址和 Key' }); return; }
        set({ modelsLoading: true, modelsError: '' });
        // 超时兜底：部分反代网关 /models 会接受连接却永不响应，无 timeout 时 await 永久挂起，
        // modelsLoading 永远停在 true → 按钮卡死「获取中…」。15s 后中止，转入 catch 复位。
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await requestModels(api, ctrl.signal);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          set({ availableModels: (json.data ?? json.models ?? []).map((m: any) => m.id ?? m.name ?? '').filter(Boolean).sort(), modelsLoading: false });
        } catch (e: any) {
          set({ modelsError: e?.name === 'AbortError' ? '请求超时（15s）：API 地址 / 网关可能不可用，可手动填模型名直接用' : (e.message ?? '请求失败'), modelsLoading: false });
        } finally { clearTimeout(timer); }
      },

      setSystemPrompt: (prompt) => set({ systemPrompt: prompt }),
      setPromptProfile: profile => set({ promptProfile: readPromptProfile(profile) }),

      importWorldBook: (raw, fileName = '', builtin = false, builtinKey?: string) => {
        try {
          const { name, entries } = parseWorldBook(raw, fileName);
          let replaced = false;
          set((s) => {
            const idx = s.worldBooks.findIndex((b) => b.name === name);
            if (idx >= 0) {   // 手动导入同名书保留 id 与启用状态，转为会持久化的个人副本。
              replaced = true;
              const next = s.worldBooks.slice();
              const updated = { ...next[idx], name, entries };
              next[idx] = builtin ? updated : forkIfBuiltin(updated);
              return { worldBooks: next };
            }
            return { worldBooks: [...s.worldBooks, { id: newLibraryId(s.worldBooks, `wb_${Date.now()}`), name, entries, enabled: true, createdAt: Date.now(), builtin, builtinKey }] };
          });
          return { ok: true, message: replaced ? `已更新「${name}」（同名覆盖），共 ${entries.length} 条条目` : `已导入「${name}」，共 ${entries.length} 条条目` };
        } catch (e: any) { return { ok: false, message: `导入失败：${e.message}` }; }
      },

      toggleWorldBook: (id) => set((s) => ({ worldBooks: s.worldBooks.map((b) => b.id === id ? forkIfBuiltin({ ...b, enabled: !b.enabled }) : b) })),
      removeWorldBook: (id) => set((s) => ({ worldBooks: s.worldBooks.filter((b) => b.id !== id) })),
      dedupeWorldBooks: () => {
        const arr = get().worldBooks;
        const chosen = new Map();   // name → 保留一本（同名优先保留内置/带 builtinKey 的，否则刷新后内置会重新挂载又生重复）
        for (const b of arr) {
          const cur = chosen.get(b.name);
          if (!cur) chosen.set(b.name, b);
          else if (!(cur.builtin || cur.builtinKey) && (b.builtin || b.builtinKey)) chosen.set(b.name, b);
        }
        const keep = new Set(Array.from(chosen.values()).map((b: any) => b.id));
        const removed = arr.length - keep.size;
        if (removed > 0) set({ worldBooks: arr.filter((b) => keep.has(b.id)) });
        return removed;
      },
      renameWorldBook: (id, name) => set((s) => ({ worldBooks: s.worldBooks.map((b) => b.id === id ? forkIfBuiltin({ ...b, name }) : b) })),
      toggleWorldBookEntry: (bookId, uid) => set((s) => ({ worldBooks: s.worldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.map((e) => e.uid === uid ? { ...e, enabled: !e.enabled } : e) })) })),
      updateWorldBookEntry: (bookId, uid, patch) => set((s) => ({ worldBooks: s.worldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.map((e) => e.uid === uid ? { ...e, ...patch } : e) })) })),
      addWorldBookEntry: (bookId) => set((s) => {
        const book = s.worldBooks.find((b) => b.id === bookId); if (!book) return s;
        const maxUid = book.entries.reduce((m, e) => Math.max(m, e.uid), -1);
        const maxOrder = book.entries.reduce((m, e) => Math.max(m, e.order), 99);
        return { worldBooks: s.worldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: [...b.entries, { uid: maxUid + 1, key: [], keysecondary: [], comment: '新条目', content: '', constant: false, selective: false, enabled: true, order: maxOrder + 1, position: 0 }] })) };
      }),
      removeWorldBookEntry: (bookId, uid) => set((s) => ({ worldBooks: s.worldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.filter((e) => e.uid !== uid) })) })),

      // ── 正文生成操作 ──
      setTextApi: (patch) => set((s) => ({ textApi: { ...s.textApi, ...patch } })),
      setTextUseSharedApi: (v) => set({ textUseSharedApi: v }),
      setNpcDiaryApi: (patch) => set(s => ({ npcDiaryApi: { ...s.npcDiaryApi, ...patch } })),
      setGroupChatApi: (patch) => set(s => ({ groupChatApi: { ...s.groupChatApi, ...patch } })),
      setMvuApi: (patch) => set(s => ({ mvuApi: { ...s.mvuApi, ...patch } })),
      setMvuBreak: patch => set(s => ({ mvuBreak: readMvuBreak({ ...s.mvuBreak, ...patch }) })),
      setMvuRefinePrompt: mvuRefinePrompt => set({ mvuRefinePrompt }),
      setMvuContext: patch => set(s => ({ mvuContext: readMvuContext({ ...s.mvuContext, ...patch }) })),
      setVariableOptions: patch => set(patch),
      setMvuGuardMode: mvuGuardMode => set({ mvuGuardMode }),
      setMvuUseSharedApi: mvuUseSharedApi => set({ mvuUseSharedApi }),
      setMvuSeparate: mvuSeparate => set({ mvuSeparate }),
      setTextStream: (v) => set({ textStream: v }),
      setNarrativePromptMode: (mode) => set({ narrativePromptMode: readPromptMode(mode) }),
      // skip 与 force 互斥：开一个自动关另一个（两者都在正文末尾预填充 assistant，语义相反）
      setSkipNarrativeThinking: (v) => set(v ? { skipNarrativeThinking: true, forceNarrativeThinking: false } : { skipNarrativeThinking: false }),
      setForceNarrativeThinking: (v) => set(v ? { forceNarrativeThinking: true, skipNarrativeThinking: false } : { forceNarrativeThinking: false }),
      setThinkDisplay: (v) => set({ thinkDisplay: v }),
      setHtmlExternalMedia: (v) => set({ htmlExternalMedia: v }),
      setCustomCss: (patch) => set((s) => ({ customCss: { ...s.customCss, ...patch } })),
      setRenderVars: (v) => set({ renderVars: v }),
      setRenderHtmlSandbox: (v) => set({ renderHtmlSandbox: v }),
      setPreludePrompt: (v) => set({ preludePrompt: v }),
      setCompactNarrative: (v) => set({ compactNarrative: v }),

      fetchTextModels: async () => {
        const s = get();
        const api = s.textUseSharedApi ? s.api : s.textApi;
        if (!api.baseUrl || !api.apiKey) { set({ textModelsError: '请先填写 API 地址和 Key' }); return; }
        set({ textModelsLoading: true, textModelsError: '' });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await requestModels(api, ctrl.signal);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          set({ textAvailableModels: (json.data ?? json.models ?? []).map((m: any) => m.id ?? m.name ?? '').filter(Boolean).sort(), textModelsLoading: false });
        } catch (e: any) {
          set({ textModelsError: e?.name === 'AbortError' ? '请求超时（15s）：API 地址 / 网关可能不可用，可手动填模型名直接用' : (e.message ?? '请求失败'), textModelsLoading: false });
        } finally { clearTimeout(timer); }
      },

      importTextWorldBook: (raw, fileName = '', builtin = false, builtinKey?: string) => {
        try {
          const { name, entries } = parseWorldBook(raw, fileName);
          let replaced = false;
          set((s) => {
            const idx = s.textWorldBooks.findIndex((b) => b.name === name);
            if (idx >= 0) {   // 同名已存在 → 原地覆盖条目（保留 id/启用/内置标记），不再新增，避免重复堆叠
              replaced = true;
              const next = s.textWorldBooks.slice();
              next[idx] = { ...next[idx], name, entries };
              return { textWorldBooks: next };
            }
            return { textWorldBooks: [...s.textWorldBooks, { id: newLibraryId(s.textWorldBooks, `twb_${Date.now()}`), name, entries, enabled: true, createdAt: Date.now(), builtin, builtinKey }] };
          });
          return { ok: true, message: replaced ? `已更新「${name}」（同名覆盖），共 ${entries.length} 条条目` : `已导入「${name}」，共 ${entries.length} 条条目` };
        } catch (e: any) { return { ok: false, message: `导入失败：${e.message}` }; }
      },

      toggleTextWorldBook: (id) => set((s) => ({ textWorldBooks: s.textWorldBooks.map((b) => b.id === id ? forkIfBuiltin({ ...b, enabled: !b.enabled }) : b) })),
      removeTextWorldBook: (id) => set((s) => ({ textWorldBooks: s.textWorldBooks.filter((b) => b.id !== id) })),
      dedupeTextWorldBooks: () => {
        const arr = get().textWorldBooks;
        const chosen = new Map();   // name → 保留一本（同名优先保留内置/带 builtinKey 的，否则刷新后内置会重新挂载又生重复）
        for (const b of arr) {
          const cur = chosen.get(b.name);
          if (!cur) chosen.set(b.name, b);
          else if (!(cur.builtin || cur.builtinKey) && (b.builtin || b.builtinKey)) chosen.set(b.name, b);
        }
        const keep = new Set(Array.from(chosen.values()).map((b: any) => b.id));
        const removed = arr.length - keep.size;
        if (removed > 0) set({ textWorldBooks: arr.filter((b) => keep.has(b.id)) });
        return removed;
      },
      renameTextWorldBook: (id, name) => set((s) => ({ textWorldBooks: s.textWorldBooks.map((b) => b.id === id ? forkIfBuiltin({ ...b, name }) : b) })),
      toggleTextWorldBookEntry: (bookId, uid) => set((s) => ({ textWorldBooks: s.textWorldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.map((e) => e.uid !== uid ? e : (b.builtinKey ? { ...e, enabled: !e.enabled, userEdited: true, baseSig: e.userEdited ? e.baseSig : sigOfEntry(e) } : { ...e, enabled: !e.enabled })) })) })),
      updateTextWorldBookEntry: (bookId, uid, patch) => set((s) => ({ textWorldBooks: s.textWorldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.map((e) => e.uid !== uid ? e : (b.builtinKey ? { ...e, ...patch, userEdited: true, baseSig: e.userEdited ? e.baseSig : sigOfEntry(e) } : { ...e, ...patch })) })) })),
      addTextWorldBookEntry: (bookId) => set((s) => {
        const book = s.textWorldBooks.find((b) => b.id === bookId); if (!book) return s;
        const maxUid = book.entries.reduce((m, e) => Math.max(m, e.uid), -1);
        const maxOrder = book.entries.reduce((m, e) => Math.max(m, e.order), 99);
        return { textWorldBooks: s.textWorldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: [...b.entries, { uid: maxUid + 1, key: [], keysecondary: [], comment: '新条目', content: '', constant: false, selective: false, enabled: true, order: maxOrder + 1, position: 0, userAdded: true }] })) };
      }),
      removeTextWorldBookEntry: (bookId, uid) => set((s) => ({ textWorldBooks: s.textWorldBooks.map((b) => b.id !== bookId ? b : forkIfBuiltin({ ...b, entries: b.entries.filter((e) => e.uid !== uid), removedBuiltinUids: b.builtinKey ? [...new Set([...(b.removedBuiltinUids || []), uid])] : b.removedBuiltinUids })) })),

      // 内置世界书更新时的「3方合并」（替代整本删+重导）：更新玩家没改过的条目、保留玩家改过的、送达新内置条目、
      //   尊重玩家删除；「内置改了 + 玩家也改了同一条」→ 收集为冲突返回（由 UI 逐条裁决·策略B）。
      reconcileBuiltinTextWorldBook: (raw, name, key) => {
        const conflicts: WorldbookConflict[] = [];
        try {
          const { entries: fresh } = parseWorldBook(raw, name);
          set((s) => {
            const existing = s.textWorldBooks.find((b) => b.builtinKey === key);
            if (!existing) {   // 全新内置：直接整本导入
              const id = newLibraryId(s.textWorldBooks, `builtin:${key}`);
              const book: WorldBook = { id, name, entries: fresh.map((e) => ({ ...e })), enabled: true, createdAt: Date.now(), builtin: true, builtinKey: key };
              return { textWorldBooks: [...s.textWorldBooks, book] };
            }
            const userByUid = new Map(existing.entries.map((e) => [e.uid, e]));
            const removed = new Set(existing.removedBuiltinUids || []);
            const merged: WorldBookEntry[] = [];
            for (const f of fresh) {
              if (removed.has(f.uid)) continue;                       // 玩家删过这条内置 → 不加回
              const u = userByUid.get(f.uid);
              if (!u) { merged.push({ ...f }); continue; }             // 新内置条目 → 送达
              if (!u.userEdited) { merged.push({ ...f }); continue; }   // 玩家没改过 → 用最新内置
              if (u.baseSig && sigOfEntry(f) === u.baseSig) { merged.push(u); continue; }   // 内置没更新过它 → 静默保留玩家版
              merged.push(u);                                         // 冲突：先保留玩家版，收集待裁决
              conflicts.push({ bookId: existing.id, bookName: existing.name, uid: f.uid, comment: f.comment || `#${f.uid}`, freshEntry: { ...f }, userEntry: { ...u } });
            }
            const freshUids = new Set(fresh.map((f) => f.uid));
            for (const u of existing.entries) {                       // 玩家新增的条目（uid 不在内置里）→ 保留
              if (!freshUids.has(u.uid) && !merged.some((m) => m.uid === u.uid)) merged.push(u);
            }
            const nextBook: WorldBook = { ...existing, entries: merged };   // 保留 existing 的 name/id/启用/builtin(Key)/removedBuiltinUids
            // 同一来源可能有多份个人副本，仅替换此次参与三方合并的那一本。
            return { textWorldBooks: s.textWorldBooks.map((b) => b === existing ? nextBook : b) };
          });
        } catch { /* parse 失败 → 保留现状 */ }
        return conflicts;
      },
      setWorldbookConflicts: (list) => set({ worldbookConflicts: list }),
      resolveWorldbookConflict: (bookId, uid, choice) => set((s) => {
        const c = s.worldbookConflicts.find((x) => x.bookId === bookId && x.uid === uid);
        if (!c) return s;
        const books = s.textWorldBooks.map((b) => b.id !== bookId ? b : {
          ...b,
          entries: b.entries.map((e) => {
            if (e.uid !== uid) return e;
            if (choice === 'fresh') return { ...c.freshEntry, userEdited: false, baseSig: undefined, userAdded: e.userAdded };   // 用新版：恢复跟随内置更新
            return { ...e, baseSig: sigOfEntry(c.freshEntry) };   // 保留我的：把 base 推进到新内置签名 → 同一更新不再重复问
          }),
        });
        return { textWorldBooks: books, worldbookConflicts: s.worldbookConflicts.filter((x) => !(x.bookId === bookId && x.uid === uid)) };
      }),

      importTextPreset: (raw, fileName = '', builtin = false, activate = true) => {
        try {
          const data = JSON.parse(raw);
          const id = `preset_${Date.now()}`;
          const parsed = parseSTPreset(data, fileName, id);
          // 内置预设用「稳定 id」(builtin:<名>)：每次启动补种都得到同一 id，用户激活后 activeTextPresetId
          // 跨刷新不再失配（旧版用 Date.now() 每次都换 id → 激活态对不上 → 预设静默不注入，722 词符裸奔）。
          const finalId = newLibraryId(get().textPresets, builtin ? `builtin:${parsed.name}` : parsed.id);
          const preset = { ...parsed, id: finalId };
          set((s) => ({ textPresets: [...s.textPresets, { ...preset, builtin }], activeTextPresetId: activate ? preset.id : s.activeTextPresetId }));
          const rxCount = preset.regexScripts.length;
          return { ok: true, message: `已导入「${preset.name}」，共 ${preset.entries.length} 条 prompt${rxCount ? `，含 ${rxCount} 条正则` : ''}` };
        } catch (e: any) {
          return { ok: false, message: `导入失败：${e.message}` };
        }
      },
      removeTextPreset: (id) => set((s) => {
        const remaining = s.textPresets.filter((p) => p.id !== id);
        return {
          textPresets: remaining,
          activeTextPresetId: s.activeTextPresetId === id
            ? (remaining[0]?.id ?? null)
            : s.activeTextPresetId,
        };
      }),
      updateTextPreset: (id, patch) => set((s) => ({
        textPresets: s.textPresets.map((p) => p.id === id ? forkIfBuiltin({ ...p, ...patch }) : p),
      })),
      renameTextPreset: (id, name) => set((s) => ({
        textPresets: s.textPresets.map((p) => p.id === id ? forkIfBuiltin({ ...p, name }) : p),
      })),
      toggleTextPresetEntry: (presetId, identifier) => set((s) => ({
        textPresets: s.textPresets.map((p) =>
          p.id !== presetId ? p : forkIfBuiltin({
            ...p,
            entries: (p.entries ?? []).map((e) =>
              e.identifier === identifier ? { ...e, enabled: !e.enabled } : e
            ),
          })
        ),
      })),
      updateTextPresetEntry: (presetId, identifier, patch) => set((s) => ({
        textPresets: s.textPresets.map((p) =>
          p.id !== presetId ? p : forkIfBuiltin({
            ...p,
            entries: (p.entries ?? []).map((e) =>
              e.identifier === identifier ? { ...e, ...patch } : e
            ),
          })
        ),
      })),
      addTextPresetEntry: (presetId) => set((s) => {
        const uid = `entry_${Date.now()}`;
        const newEntry: STPromptEntry = {
          identifier: uid, name: '新 Prompt', role: 'system',
          content: '', enabled: true, system_prompt: false, marker: false,
        };
        return {
          textPresets: s.textPresets.map((p) =>
            p.id !== presetId ? p : forkIfBuiltin({ ...p, entries: [...(p.entries ?? []), newEntry] })
          ),
        };
      }),
      removeTextPresetEntry: (presetId, identifier) => set((s) => ({
        textPresets: s.textPresets.map((p) =>
          p.id !== presetId ? p : forkIfBuiltin({ ...p, entries: (p.entries ?? []).filter((e) => e.identifier !== identifier) })
        ),
      })),
      moveTextPresetEntry: (presetId, identifier, dir) => set((s) => ({
        textPresets: s.textPresets.map((p) => {
          if (p.id !== presetId) return p;
          const arr = [...(p.entries ?? [])];
          const idx = arr.findIndex((e) => e.identifier === identifier);
          const next = idx + dir;
          if (next < 0 || next >= arr.length) return p;
          [arr[idx], arr[next]] = [arr[next], arr[idx]];
          return forkIfBuiltin({ ...p, entries: arr });
        }),
      })),
      reorderTextPresetEntry: (presetId, fromId, toIdx) => set((s) => ({
        textPresets: s.textPresets.map((p) => {
          if (p.id !== presetId) return p;
          const arr = [...(p.entries ?? [])];
          const from = arr.findIndex((e) => e.identifier === fromId);
          if (from < 0) return p;
          const [moved] = arr.splice(from, 1);
          const dest = Math.max(0, Math.min(arr.length, toIdx > from ? toIdx - 1 : toIdx));
          arr.splice(dest, 0, moved);
          return forkIfBuiltin({ ...p, entries: arr });
        }),
      })),
      setActiveTextPreset: (id) => set((s) => {
        const target = s.textPresets.find((x) => x.id === id);
        return {
          activeTextPresetId: id,
          // 同时记住「激活预设名」：万一内置预设 id 仍失配，App 端可按名兜底找回用户的选择。
          activeTextPresetName: target?.name ?? s.activeTextPresetName,
          // 激活即固化：把被启用的内置预设转成用户副本(builtin=false)，纳入 IndexedDB 持久化、id 稳定，
          // 此后启动时的内置补种因「同名已存在」不再覆盖它（除非用户删除该预设，删后下次启动才补回最新内置版）。
          textPresets: s.textPresets.map((x) => x.id === id ? forkIfBuiltin(x) : x),
        };
      }),

      // ── 正则通用工具 ──
      ...buildRegexOps(set),
    }),
    {
      name: 'drpg-settings',
      storage: debouncedStorage(),   // 合并写盘（300ms）：底层仍是裸 JSON 同一格式，切换零迁移
      // v1：为存量用户注入内置全局正则「反极其」（仅一次，按固定 id 判重；用户删/改后版本已升级，不再覆盖）。
      //     新用户走初始 state 已含该脚本，不经 migrate。
      // v2：为存量全局正则自动补「视图作用域」默认（美化框=仅显示 / 配套删框=仅AI），免用户重导入或逐条手动调开关。
      //     只在该条 markdownOnly/promptOnly 都未显式给定时才补（inferViewScopes 内部判重），不覆盖已有设定。
      // v3 清理旧接口和路由配置，已升级过的用户不重新添加内置正则。
      // v4 在第一次加载时一起清理旧剧情管线的接口、调度和召回选项。
      // v5 将之前的默认自动放行迁移至原生宽松，保留人工模式及之后的手动选择。
      // v6 仅升级未定制的旧阅读方案，此后玩家可以随时切回原版字体与间距。
      // v7 旧 Vertex 网关下线，移除旧密钥并保留接口路由。
      version: 7,
      migrate: (persisted: any, _fromVersion: number) => {
        if (_fromVersion < 6 && isOriginalReading(persisted?.reading)) persisted.reading = { ...DEFAULT_READING };
        if (_fromVersion < 5 && persisted?.mvuGuardMode === 'lenient') persisted.mvuGuardMode = 'relaxed';
        if (_fromVersion < 2 && persisted && typeof persisted === 'object') {
          const arr: any[] = Array.isArray(persisted.globalRegexScripts) ? persisted.globalRegexScripts : [];
          const withFanjiqi = arr.some((r) => r?.id === BUILTIN_FANJIQI_ID) ? arr : [builtinFanjiqi(), ...arr];
          persisted.globalRegexScripts = inferViewScopes(withFanjiqi as RegexScript[]);
        }
        return vertexConfig(persisted);
      },
      // 世界书 / 正文世界书 / 文本预设 改存 IndexedDB（见 systems/wbDb），localStorage 不再保存它们——
      // 既容纳大世界书（IndexedDB 容量大），又避免撑爆 localStorage 5MB 配额。
      partialize: (s) => ({
        ...s,
        mvuRefinePrompt: mvuRefineOverride(s.mvuRefinePrompt),
        worldBooks: legacyLibrary?.worldBooks ?? [],
        textWorldBooks: legacyLibrary?.textWorldBooks ?? [],
        worldbookConflicts: [],
        textPresets: legacyLibrary?.textPresets ?? [],
        // 瞬时 UI 态绝不入库：中途刷新/中断会把 modelsLoading:true 写进 localStorage，
        // 下次加载按钮永久卡在「获取中…」(disabled) 无法重试。
        modelsLoading: false,
        modelsError: '',
        textModelsLoading: false,
        textModelsError: '',
        nmModelsLoading: false,
        nmModelsError: '',
      }),
      // rehydrate 不经 partialize：存量用户 localStorage 里若已存了 modelsLoading:true，
      // 必须在 merge 阶段每次加载强制复位，否则「刷新模型」按钮启动即卡死。
      merge: (saved: unknown, current: SettingsState): SettingsState => {
        // 子配置也从同一份已迁移的数据回填，避免旧字段重新混入。
        const persisted: Partial<SettingsState> = settingsFromStorage(saved);
        return {
          ...current,
          ...persisted,
          mvuBreak: readMvuBreak(persisted?.mvuBreak ?? current.mvuBreak),
          mvuRefinePrompt: readMvuRefinePrompt(persisted?.mvuRefinePrompt ?? current.mvuRefinePrompt),
          mvuContext: readMvuContext(persisted?.mvuContext ?? current.mvuContext),
          variableTemperature: variableTemperatureOf(persisted?.variableTemperature ?? current.variableTemperature),
          variableAutoRepair: (persisted?.variableAutoRepair ?? current.variableAutoRepair) === true,
          variableJson: (persisted?.variableJson ?? current.variableJson) === true,
          variableRepairEndpoint: typeof persisted?.variableRepairEndpoint === 'string' ? persisted.variableRepairEndpoint : current.variableRepairEndpoint,
          mvuGuardMode: readMvuGuardMode(persisted?.mvuGuardMode ?? current.mvuGuardMode),
          smartEvolution: persisted?.smartEvolution !== false,
          recipeAi: readRecipeAiSettings(persisted.recipeAi ?? current.recipeAi),
          evolutionCallLimit: evolutionLimit(persisted?.evolutionCallLimit),
          narrativePromptMode: readPromptMode(persisted?.narrativePromptMode),
          compactNarrative: persisted?.compactNarrative === true,
          promptProfile: readPromptProfile(persisted?.promptProfile),
          // 子对象浅合并回填：老存档的 audio 若缺新字段（music/musicVolume/…），从默认补齐，否则整体覆盖丢默认
          audio: { ...current.audio, ...(persisted && typeof persisted.audio === 'object' ? persisted.audio : {}) },
          reading: { ...current.reading, ...(persisted && typeof persisted.reading === 'object' ? persisted.reading : {}) },
          worldDetailInject: { ...current.worldDetailInject, ...(persisted && typeof persisted.worldDetailInject === 'object' ? persisted.worldDetailInject : {}) },
          storyStrip: { ...current.storyStrip, ...(persisted && typeof persisted.storyStrip === 'object' ? persisted.storyStrip : {}) },
          inlineComm: { ...current.inlineComm, ...(persisted && typeof persisted.inlineComm === 'object' ? persisted.inlineComm : {}) },
          modelsLoading: false,
          modelsError: '',
          textModelsLoading: false,
          textModelsError: '',
          nmModelsLoading: false,
          nmModelsError: '',
        };
      },
    }
  )
);

// 启动即把持久化的用户翻译覆盖表灌进运行时镜像（i18n/userDict）——translate.ts 读取，优先于内置词库。
setUserDict((useSettings.getState().userGlossary || {}) as Record<string, Record<string, string>>);
