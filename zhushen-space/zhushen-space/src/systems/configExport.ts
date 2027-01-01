import { cleanMiscSettings } from './storyMemory/migration';
import { saveConfigFile, type OnPickerPending } from '../platform/downloadFile';
/* 全局配置导出 / 导入（"全局预设"一键备份迁移）。
 *
 * 目标：把**所有功能的配置**（各演化阶段提示词预设 + 世界书 + 正文预设 + 正则 +
 * API 设置 + 生图模板 + 向量库参数 + 角色创建模板 + 综合设置）打成一个 JSON，
 * 可在另一台设备 / 另一个浏览器导入，整套配置一键还原。
 *
 * 铁则：**只导配置，不导游戏进度**。导出剔除运行时数据（NPC 档案 / 背包 / 剧情 /
 * 主角身份 / 技能天赋 / 任务 / 频道消息 / 领地建筑 / 冒险团成员 等）；导入用 zustand
 * 浅合并 setState 只覆盖配置字段，保留当前存档的运行时数据——导入到任何存档都不污染剧情。
 *
 * 与「存档」(saveManager) 区分：存档=游戏进度快照（reload 恢复）；本文件=配置/预设包（无需 reload）。
 *
 * 字段约定（各演化 store 高度统一，故大多用 evoExtract 通用提取）：
 *   配置字段 = `settings` + 任意 `*Api` + 任意 `*UseSharedApi`
 *   运行时/UI = 其余业务数据 + `*AvailableModels`/`*ModelsLoading`/`*ModelsError` 等瞬时态
 */
import { evolutionLimit } from './evolutionSchedule';
import { readMvuContext } from './mvu/contextOptions';
import { mvuRefineOverride, readMvuRefinePrompt } from './mvu/refinePreset';
import { currentPrompts, currentSettings } from './retiredConfig';
import { vertexConfig } from './vertexConfig';
import { APP_VERSION } from '../version';
import { hasCredentials, isRecord, stripKeys } from './portableSecrets';
import { saveWb } from './wbDb';
import { flushPersistWrites } from './compressedStorage';
import { variableTemperatureOf, readMvuGuardMode, readPromptProfile, readRecipeAiSettings, useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useFactionEvo } from '../store/factionEvoStore';
import { useTerritory } from '../store/territoryStore';
import { useTeam } from '../store/adventureTeamStore';
import { useCosmos } from '../store/cosmosStore';
import { migrateMiscApi, migrateMiscSettings, useMisc } from '../store/miscStore';
import { useChannel } from '../store/channelStore';
import { useMemory } from '../store/memoryStore';
import { useDice } from '../store/diceStore';
import { useEnhance } from '../store/enhanceStore';
import { useCraft } from '../store/craftStore';
import { useEquipCraft } from '../store/equipCraftStore';
import { useJoy } from '../store/joyStore';
import { useImageGen, migrateImageTemplates } from '../store/imageGenStore';
import { useComic } from '../store/comicStore';
import { useNovelVec } from '../store/novelVecStore';
import { useCreationTemplates } from '../store/creationTemplateStore';
import { useCombat } from '../store/combatStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useVariables } from '../store/variableStore';
import { usePromptOverride } from '../store/promptOverrideStore';   // 预设中心：主提示词覆盖
import { useSnippets } from '../store/snippetStore';                // 🧩 片段库：{{include::名}} 复用片段
import { useStickers } from '../store/stickerStore';                // 😊 表情包库（名称→URL·玩家资产）
import { useTts } from '../store/ttsStore';
import { useTheater } from '../store/theaterStore';

export const CONFIG_KIND = 'zhushen-global-config';
export const CONFIG_FORMAT_VERSION = 1;

export interface GlobalConfig {
  kind: typeof CONFIG_KIND;
  formatVersion: number;
  appVersion: string;
  exportedAt: number;
  includeApiKeys: boolean;
  stores: Record<string, any>;   // persist name → 配置对象
}

/* ── 提取器：从 store 当前 state 取出"纯配置"部分 ── */

// 演化 store 通用：settings + 所有 *Api / *UseSharedApi 字段（自动跳过函数与运行时数据）
function evoExtract(s: any): any {
  const out: any = {};
  if (isRecord(s?.settings)) {
    out.settings = { ...s.settings };
    delete out.settings.auditEnabled;
  }
  for (const k of Object.keys(s ?? {})) {
    if (typeof s[k] === 'function' || k === 'questApi' || k === 'questUseSharedApi') continue;
    if (/Api$/.test(k) || /UseSharedApi$/.test(k)) out[k] = s[k];
  }
  return out;
}

// 装备强化：复用 evoExtract（settings + *Api），但剔除老板立绘大图（device 本地，存 IndexedDB）；
// pity 垫子计数是账号级进度、不在 settings/*Api 内，evoExtract 天然不导出。
function enhanceExtract(s: any): any {
  const out = evoExtract(s);
  if (out.settings?.bosses) out.settings = { ...out.settings, bosses: out.settings.bosses.map((b: any) => ({ ...b, portrait: undefined })) };
  return out;
}

// 欢愉宫：复用 evoExtract（settings + *Api），剔除美女立绘大图（存 IndexedDB）；
// sessions（情欲值/私密/聊天）是账号级进度、不在 settings/*Api 内，evoExtract 天然不导出。
function joyExtract(s: any): any {
  const out = evoExtract(s);
  if (out.settings?.girls) out.settings = { ...out.settings, girls: out.settings.girls.map((g: any) => ({ ...g, portrait: undefined })) };
  // 世界书：只导用户导入/改过的（非 builtin）；内置 5 本由 hydrateJoyWorldBooks 重载，不随配置走
  out.worldBooks = (s.worldBooks ?? []).filter((b: any) => !b.builtin);
  return out;
}
// 欢愉宫导入：worldBooks 单独合并——保留当前内置书，叠加配置里的用户书（避免浅合并把内置从 state 抹掉）
function joyApply(cur: any, cfg: any): any {
  const patch = { ...cfg };
  if ('worldBooks' in cfg) {
    const builtin = (cur.worldBooks ?? []).filter((b: any) => b.builtin);
    patch.worldBooks = [...builtin, ...(cfg.worldBooks ?? [])];
  }
  return patch;
}

// 战斗系统：配置在 config（开关+四阶段预设）+ combatApi/combatUseSharedApi；battle 是运行时、不导。
// 路由 apiRoutes['combat'] 已随 settingsExtract 导出，这里无需再带。
function combatExtract(s: any): any {
  return { config: s.config, combatApi: s.combatApi, combatUseSharedApi: s.combatUseSharedApi };
}

// 技能树：只导 trees 模板库（配置/可分享），剔 progress（每角色解锁进度=游戏进度，随存档走）
function skillTreeExtract(s: any): any {
  return { trees: s.trees };
}
// 技能树导入：合并模板库（导入项按 id 覆盖同名，保留本地其它树），不碰当前存档的解锁进度
function skillTreeApply(cur: any, cfg: any): any {
  return { trees: { ...(cur.trees ?? {}), ...(cfg.trees ?? {}) } };
}

// 装备工艺：只导工艺库（配置/可分享），剔 essences 精髓图鉴（拆自本档装备＝游戏进度，随存档走）
function equipCraftExtract(s: any): any {
  return { settings: s.settings };
}
// 装备工艺导入：按 id 合并工艺库（导入项覆盖同 id，保留本地其它工艺），不碰精髓图鉴
function equipCraftApply(cur: any, cfg: any): any {
  const byId = new Map<string, any>();
  for (const p of cur.settings?.processes ?? []) byId.set(p.id, p);
  for (const p of cfg.settings?.processes ?? []) byId.set(p.id, p);
  return { settings: { ...(cur.settings ?? {}), ...(cfg.settings ?? {}), processes: [...byId.values()] } };
}

// 自定义变量：只导**定义/schema**（key/label/type/min/max/说明/状态栏开关），值重置成初始（防把作者中途的游戏进度带出去，守"只导配置"铁则）。
//   让二创把「预设 + 它依赖的变量定义」打包同发；导入端正文 AI 据定义经 <state> 更新，预设 {{getvar::key}} 即可引用。
function variablesExtract(s: any): any {
  const initial = (v: any) => v.type === 'number' ? (v.min ?? 0) : v.type === 'boolean' ? false : '';
  return { variables: (s.variables ?? []).map((v: any) => ({ ...v, value: initial(v) })) };
}
// 自定义变量导入：按 key 合并——保留当前已有变量，导入项按 key 覆盖/新增（不整体替换、不抹掉本地变量）
function variablesApply(cur: any, cfg: any): any {
  const byKey = new Map<string, any>();
  for (const v of cur.variables ?? []) byKey.set(v.key, v);
  for (const v of cfg.variables ?? []) if (v && v.key) byKey.set(v.key, v);
  return { variables: [...byKey.values()] };
}

// 扁平全配置 store（imageGen / creationTemplate）：取所有非函数字段（这些 store 本身无运行时数据）
function plainExtract(s: any): any {
  const out: any = {};
  for (const k of Object.keys(s ?? {})) {
    if (typeof s[k] === 'function') continue;
    out[k] = s[k];
  }
  return out;
}

// settingsStore 专用：显式白名单（综合设置 + API 库/路由/节流/调度 + 记忆引擎 + 世界书/正文预设/正则）。
// 世界书/正文预设只导用户自己的（非 builtin）——内置项每次启动从 public/presets 重载，导出会徒增体积且导入端重复。
function settingsExtract(s: any): any {
  const { count, instruction } = readRecipeAiSettings(s.recipeAi);
  return {
    historyLimit: s.historyLimit,
    allowAutoEquip: s.allowAutoEquip,
    allowAutoEquipNpc: s.allowAutoEquipNpc,
    customOpening: s.customOpening,
    fanficMode: s.fanficMode,
    factCheck: s.factCheck,
    npcAutonomyOn: s.npcAutonomyOn,
    npcAutonomyDeath: s.npcAutonomyDeath,
    npcAutonomyMax: s.npcAutonomyMax,
    npcAutonomyEvery: s.npcAutonomyEvery,
    apiLibrary: s.apiLibrary,
    apiRoutes: s.apiRoutes,
    apiThrottle: s.apiThrottle,
    phaseSched: s.phaseSched,
    smartEvolution: s.smartEvolution,
    recipeAi: { count, instruction },
    evolutionCallLimit: s.evolutionCallLimit,
    storyConfig: s.storyConfig,
    nmApi: s.nmApi,
    nmUseSharedApi: s.nmUseSharedApi,
    api: s.api,
    systemPrompt: s.systemPrompt,
    promptProfile: s.promptProfile,
    textApi: s.textApi,
    textUseSharedApi: s.textUseSharedApi,
    npcDiaryApi: s.npcDiaryApi,
    groupChatApi: s.groupChatApi,
    mvuApi: s.mvuApi,
    mvuUseSharedApi: s.mvuUseSharedApi,
    mvuSeparate: s.mvuSeparate,
    mvuRefinePrompt: mvuRefineOverride(s.mvuRefinePrompt),
    mvuContext: readMvuContext(s.mvuContext),
    variableTemperature: variableTemperatureOf(s.variableTemperature),
    variableAutoRepair: s.variableAutoRepair === true,
    variableJson: s.variableJson === true,
    variableRepairEndpoint: s.variableRepairEndpoint,
    mvuGuardMode: readMvuGuardMode(s.mvuGuardMode),
    textStream: s.textStream,
    narrativePromptMode: s.narrativePromptMode,
    skipNarrativeThinking: s.skipNarrativeThinking,
    forceNarrativeThinking: s.forceNarrativeThinking,
    activeTextPresetId: s.activeTextPresetId,
    globalRegexScripts: s.globalRegexScripts,
    worldBooks: (s.worldBooks ?? []).filter((b: any) => !b?.builtin),
    textWorldBooks: (s.textWorldBooks ?? []).filter((b: any) => !b?.builtin),
    textPresets: (s.textPresets ?? []).filter((p: any) => !p?.builtin),
  };
}

/* ── 应用器：把配置合并回 store（默认浅合并，覆盖配置字段，保留运行时数据）── */

// settings：世界书/正文预设要保留当前内置项(builtin)，用导入的用户项替换原用户项（避免挤掉内置、避免重复）
function settingsApply(cur: any, cfg: any): any {
  cfg = currentSettings(cfg);
  // 配置包仅迁移生成偏好，是否调用和发送背包材料由本机玩家决定。
  delete cfg.setRecipeAi;
  if (isRecord(cfg.recipeAi)) {
    const { count, instruction } = readRecipeAiSettings({ ...cur.recipeAi, ...cfg.recipeAi });
    cfg.recipeAi = { ...cur.recipeAi, count, instruction };
  } else delete cfg.recipeAi;
  if ('promptProfile' in cfg) cfg.promptProfile = readPromptProfile(cfg.promptProfile);
  if ('evolutionCallLimit' in cfg) cfg.evolutionCallLimit = evolutionLimit(cfg.evolutionCallLimit);
  if ('mvuContext' in cfg) cfg.mvuContext = readMvuContext(cfg.mvuContext);
  if ('mvuRefinePrompt' in cfg) cfg.mvuRefinePrompt = readMvuRefinePrompt(cfg.mvuRefinePrompt);
  if ('variableTemperature' in cfg) cfg.variableTemperature = variableTemperatureOf(cfg.variableTemperature);
  for (const key of ['variableAutoRepair', 'variableJson']) if (key in cfg) cfg[key] = cfg[key] === true;
  if ('variableRepairEndpoint' in cfg && typeof cfg.variableRepairEndpoint !== 'string') delete cfg.variableRepairEndpoint;
  if ('mvuGuardMode' in cfg) cfg.mvuGuardMode = readMvuGuardMode(cfg.mvuGuardMode);
  const keepBuiltin = (arr: any[], imported: any[]) =>
    imported == null ? arr : [...(arr ?? []).filter((x: any) => x?.builtin), ...imported];
  return {
    ...cfg,
    worldBooks: keepBuiltin(cur.worldBooks, cfg.worldBooks),
    textWorldBooks: keepBuiltin(cur.textWorldBooks, cfg.textWorldBooks),
    textPresets: keepBuiltin(cur.textPresets, cfg.textPresets),
  };
}

// imageGen：嵌套服务配置做一层深合并，旧配置缺的新字段用当前默认补全（防受控组件 undefined 警告）
function imageGenApply(cur: any, cfg: any): any {
  const merge = (a: any, b: any) => (b && typeof b === 'object' ? { ...a, ...b } : (b ?? a));
  return {
    ...migrateImageTemplates(cfg),
    nai: merge(cur.nai, cfg.nai),
    openai: merge(cur.openai, cfg.openai),
    gemini: merge(cur.gemini, cfg.gemini),
    custom: merge(cur.custom, cfg.custom),
    chatimg: merge(cur.chatimg, cfg.chatimg),
    comfy: merge(cur.comfy, cfg.comfy),
  };
}

interface StoreSpec {
  key: string;                            // persist name（也是 stores 里的键）
  label: string;                          // 中文名（导入摘要用）
  api: { getState: () => any; setState: (partial: any) => void };
  extract: (s: any) => any;
  apply?: (cur: any, cfg: any) => any;    // 默认直接交给 setState 浅合并
}

const SPECS: StoreSpec[] = [
  { key: 'drpg-settings',           label: '综合设置 / API / 世界书 / 正文预设 / 正则', api: useSettings as any,           extract: settingsExtract, apply: settingsApply },
  { key: 'drpg-player-evo',         label: '主角演化',     api: usePlayer as any,            extract: evoExtract, apply: (_, cfg) => evoExtract(cfg) },
  { key: 'drpg-items',              label: '物品管理',     api: useItems as any,             extract: evoExtract, apply: (_, cfg) => evoExtract(cfg) },
  { key: 'drpg-npc-evo',            label: 'NPC 演化',     api: useNpcEvo as any,            extract: evoExtract },
  { key: 'drpg-pet-evo',            label: '宠物/召唤物演化', api: usePetEvo as any,           extract: evoExtract },
  { key: 'drpg-faction-evo',        label: '势力演化',     api: useFactionEvo as any,        extract: evoExtract },
  { key: 'drpg-territory',          label: '领地演化',     api: useTerritory as any,         extract: evoExtract },
  { key: 'drpg-team',               label: '冒险团演化',   api: useTeam as any,              extract: evoExtract },
  { key: 'drpg-cosmos',             label: '万族演化',     api: useCosmos as any,            extract: evoExtract },
  { key: 'drpg-misc',               label: '杂项演化',     api: useMisc as any,              extract: evoExtract,
    apply: (cur, cfg) => ({ ...evoExtract(cfg), ...migrateMiscApi(cfg, !!useSettings.getState().apiRoutes.misc?.length),
      settings: { ...cur.settings, ...(cfg.settings ? migrateMiscSettings(cleanMiscSettings(cfg.settings)) : {}) } }) },
  { key: 'drpg-channel',            label: '公共频道',     api: useChannel as any,           extract: evoExtract },
  { key: 'drpg-memory',             label: '生平压缩',     api: useMemory as any,            extract: evoExtract },
  { key: 'drpg-dice',               label: 'ROLL 点设置',  api: useDice as any,              extract: evoExtract,
    apply: (cur, cfg) => ({
      ...evoExtract(cfg),
      settings: { ...cur.settings, ...cfg.settings, tuning: { ...cur.settings.tuning, ...cfg.settings?.tuning } },
      diceApi: { ...cur.diceApi, ...cfg.diceApi },
    }) },
  { key: 'drpg-combat',             label: '战斗系统',     api: useCombat as any,            extract: combatExtract },
  { key: 'drpg-enhance',            label: '装备强化',     api: useEnhance as any,           extract: enhanceExtract },
  { key: 'drpg-craft',              label: '合成工坊',     api: useCraft as any,             extract: craftExtract },
  { key: 'drpg-equipcraft',         label: '装备工艺',     api: useEquipCraft as any,        extract: equipCraftExtract, apply: equipCraftApply },
  { key: 'drpg-joy',                label: '欢愉宫',       api: useJoy as any,               extract: joyExtract, apply: joyApply },
  { key: 'drpg-image-gen',          label: '生图设置',     api: useImageGen as any,          extract: plainExtract, apply: imageGenApply },
  { key: 'drpg-comic',              label: '漫画工坊',     api: useComic as any,             extract: plainExtract },
  { key: 'drpg-novelvec',           label: '向量资料库',   api: useNovelVec as any,          extract: evoExtract },
  { key: 'drpg-creation-templates', label: '角色创建模板', api: useCreationTemplates as any, extract: plainExtract },
  { key: 'drpg-skilltree',          label: '技能树模板',   api: useSkillTree as any,         extract: skillTreeExtract, apply: skillTreeApply },
  { key: 'drpg-subproftree',        label: '副职业树模板', api: useSubProfTree as any,       extract: skillTreeExtract, apply: skillTreeApply },
  { key: 'drpg-variables',          label: '自定义变量定义', api: useVariables as any,         extract: variablesExtract, apply: variablesApply },
  { key: 'drpg-prompt-override', label: '主提示词覆盖', api: usePromptOverride as any,
    extract: plainExtract, apply: (_, cfg) => currentPrompts(cfg) },
  { key: 'drpg-tts',                label: '语音朗读',     api: useTts as any,               extract: plainExtract },
  { key: 'drpg-theater',            label: '小剧场·花样模板', api: useTheater as any,           extract: plainExtract },
  { key: 'drpg-snippets',           label: '片段库',       api: useSnippets as any,          extract: plainExtract },
  { key: 'drpg-stickers',           label: '表情包库',     api: useStickers as any,          extract: plainExtract },
];

// 合成工坊：导出配置 + 合成图鉴(非内置) + API（不含 session/已发现配方那些进度数据）
function craftExtract(s: any): any {
  return {
    config: s.config,
    worldBooks: (s.worldBooks ?? []).filter((b: any) => !b.builtin),
    craftApi: s.craftApi,
    craftUseSharedApi: s.craftUseSharedApi,
  };
}

/* ── 导出 ── */
export function buildGlobalConfig(includeApiKeys: boolean): GlobalConfig {
  const stores: Record<string, any> = {};
  for (const spec of SPECS) {
    let cfg: any;
    try { cfg = spec.extract(spec.api.getState()); } catch { continue; }
    const portable = vertexConfig(cfg, true);
    stores[spec.key] = includeApiKeys ? portable : stripKeys(portable);
  }
  return {
    kind: CONFIG_KIND,
    formatVersion: CONFIG_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: Date.now(),
    includeApiKeys,
    stores,
  };
}

export async function downloadGlobalConfig(includeApiKeys: boolean, onPending?: OnPickerPending) {
  const data = buildGlobalConfig(includeApiKeys);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const date = new Date(data.exportedAt);
  const localTime = new Date(data.exportedAt - date.getTimezoneOffset() * 60_000)
    .toISOString().slice(0, -1).replace(/[T:.]/g, '-');
  const suffix = import.meta.env.MODE === 'mobile' ? '-' + Math.random().toString(36).slice(2, 8) : '';
  return saveConfigFile(blob, `轮回乐园-全局配置-${localTime}${suffix}-${includeApiKeys ? '含密钥' : '无密钥'}.json`, onPending);
}

/* ── 导入 ── */
export interface ImportResult { ok: boolean; message: string; applied?: string[]; skipped?: string[] }

/** 仅迁移包使用。先验证整个配置，再由用户明确勾选后的提交步骤应用。 */
export function preparePortableConfig(data: GlobalConfig): () => Promise<void> {
  if (data.kind !== CONFIG_KIND || data.formatVersion !== CONFIG_FORMAT_VERSION ||
    data.includeApiKeys !== false || !isRecord(data.stores)) throw new Error('迁移包配置格式不受支持');
  const patches: Array<{ spec: StoreSpec; patch: any }> = [];
  for (const spec of SPECS) {
    const input = data.stores[spec.key];
    if (input == null) continue;
    if (!isRecord(input)) throw new Error(`迁移包中的「${spec.label}」格式不正确`);
    const cur = spec.api.getState();
    const current = spec.extract(cur);
    const cfg: Record<string, any> = {};
    // 限制为导出白名单内的配置字段，忽略伪造的运行态及同名方法。
    for (const key of Object.keys(current)) {
      if (!Object.hasOwn(input, key)) continue;
      const old = current[key];
      const value = input[key];
      if (Array.isArray(old) ? !Array.isArray(value) : isRecord(old) && !isRecord(value)) {
        throw new Error(`迁移包中的「${spec.label}」格式不正确`);
      }
      // TTS 和深度图的密钥/地址是并列字段。含密钥的本地连接整体保留。
      if (hasCredentials(old) ||
        (spec.key === 'drpg-tts' && hasCredentials(current)) ||
        (spec.key === 'drpg-image-gen' && cur.depthKey && key.startsWith('depth')) ||
        (key === 'apiRoutes' && hasCredentials(cur.apiLibrary))) continue;
      cfg[key] = stripKeys(value);
    }
    if (spec.key === 'drpg-settings') {
      for (const key of ['worldBooks', 'textWorldBooks', 'textPresets']) {
        if (!cfg[key]) continue;
        const byId = new Map(current[key].map((v: any) => [v.id, v]));
        for (const item of cfg[key]) {
          if (typeof item?.id !== 'string' || typeof item.name !== 'string' ||
            (key !== 'textPresets' && !Array.isArray(item.entries))) throw new Error('世界书或预设格式不正确');
          if (!item.builtin) byId.set(item.id, item);
        }
        cfg[key] = [...byId.values()];
      }
    }
    if (Object.keys(cfg).length) patches.push({ spec, patch: spec.apply ? spec.apply(cur, cfg) : cfg });
  }
  if (!patches.length) throw new Error('未找到可导入的配置');
  return async () => {
    for (const { spec, patch } of patches) spec.api.setState(patch);
    flushPersistWrites();
    // 世界书不在 localStorage 中，用户可能导入后马上读档刷新，不能只依赖订阅器的延时写入。
    if (patches.some(({ spec }) => spec.key === 'drpg-settings')) {
      const { worldBooks, textWorldBooks, textPresets } = settingsExtract(useSettings.getState());
      await saveWb({ worldBooks, textWorldBooks, textPresets });
    }
  };
}

export function importGlobalConfig(raw: string): ImportResult {
  let data: any;
  try { data = JSON.parse(raw); } catch { return { ok: false, message: '文件不是合法的 JSON' }; }
  if (!data || data.kind !== CONFIG_KIND || !data.stores || typeof data.stores !== 'object') {
    return { ok: false, message: '这不是诛神空间的全局配置文件' };
  }
  const applied: string[] = [];
  const skipped: string[] = [];
  for (const spec of SPECS) {
    const cfg = vertexConfig(data.stores[spec.key], true);
    if (cfg == null) { skipped.push(spec.label); continue; }
    try {
      const cur = spec.api.getState();
      const patch = spec.apply ? spec.apply(cur, cfg) : cfg;
      spec.api.setState(patch);   // zustand 浅合并：只覆盖 patch 顶层键，保留运行时字段；persist 自动落盘
      applied.push(spec.label);
    } catch {
      skipped.push(spec.label);
    }
  }
  if (applied.length === 0) return { ok: false, message: '配置文件为空或无法识别任何配置项' };
  return {
    ok: true,
    applied,
    skipped,
    message: `已导入 ${applied.length} 项配置${data.includeApiKeys === false ? '（不含密钥，请重填各接口 Key）' : ''}`,
  };
}
