import { migrateStorySettings } from './storyMemory/migration';
import { vertexConfig } from './vertexConfig';
// 旧档、全局配置和迁移包曾分别保存过已下线功能。只处理已知键，不按用户填写的名称模糊删除。
const retired = new Set(['[Agent] V14.7 狐神抚 · 毓忻', 'Fairy_Tale 2.3.0', '轮回乐园 Alu v4.1 破晓-Agent']);
const oldId = (id: unknown) => typeof id === 'string' && id.startsWith('builtin:') && retired.has(id.slice(8));
const oldSelection = (id?: string | null, name?: string) => oldId(id) || (!id && !!name && retired.has(name));

export function currentPresets<T extends { id: string; name: string; builtin?: boolean }>(list: T[]): T[] {
  const keep = list.filter(p => !oldId(p?.id) && !(p?.builtin && retired.has(p.name)));
  return keep.length === list.length ? list : keep;
}

function without<T>(data: T, keys: string[]): T {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const copy = { ...data };
  for (const key of keys) delete (copy as Record<string, unknown>)[key];
  return copy;
}

type Fields = Record<string, any>;
function mergedRoute(value: Fields, retiredKeys: string[]) {
  const result = without(value, [...retiredKeys, 'quest', 'audit', 'questReview']);
  if (value?.quest && (!result.misc || (Array.isArray(result.misc) && !result.misc.length))) result.misc = value.quest;
  return result;
}
const routes = (value: Fields) => mergedRoute(value, ['agent', 'agentReview', 'npcEntry', 'table', 'dbadvance', 'dbAdvance',
  'guidance', 'outline', 'npcMindflow', 'polish', 'storyArc']);
export function currentSettings(value: Fields) {
  const result = without(value, ['agentApi', 'agentNarrative', 'agentProfiles', 'tableFill', 'dbAdvance', 'dbadvance', 'vectorMemory', 'narrativeMemory',
    'plotGuidance', 'guidancePrompt', 'planningReview', 'plotChoices', 'choicesPrompt',
    'outlineEnabled', 'outlinePrompt', 'outlineBias', 'outlineWordTarget', 'outlineApi', 'outlineUseSharedApi',
    'castBrief', 'castBriefMax', 'mindflowEnabled', 'mindflowMax']);
  if (result.worldDetailInject) result.worldDetailInject = without(result.worldDetailInject, ['outlineFull']);
  if (result.phaseSched) result.phaseSched = mergedRoute(result.phaseSched, ['table', 'dbadvance','nm']);
  if (value.storyConfig || value.narrativeMemory || value.vectorMemory) result.storyConfig = migrateStorySettings(value);
  if (result.apiRoutes) result.apiRoutes = routes(result.apiRoutes);
  if (Array.isArray(result.apiRouteProfiles)) {
    result.apiRouteProfiles = result.apiRouteProfiles.map((profile: Fields) => {
      if (!profile || typeof profile !== 'object') return profile;
      const clean = { ...profile, routes: routes(profile.routes) };
      return oldSelection(profile.presetId, profile.presetName) ? without(clean, ['presetId', 'presetName']) : clean;
    });
  }
  if (Array.isArray(result.textPresets)) result.textPresets = currentPresets(result.textPresets);
  if (oldSelection(result.activeTextPresetId, result.activeTextPresetName)) {
    result.activeTextPresetId = null;
    delete result.activeTextPresetName;
  }
  return vertexConfig(result);
}

export function currentPrompts(value: Fields) {
  const result = { ...value };
  for (const key of ['overrides', 'sigs']) {
    if (result[key]) result[key] = without(result[key], ['AGENT_NARRATIVE_CONTRACT_RULE', 'AGENT_FLOW_RULE', 'AGENT_REVIEWER_RULE', 'NM_STRUCT_SELECT_PROMPT', 'NM_COMPILE_PROMPT', 'NM_INGEST_PROMPT', 'TABLE_FILL_RULE', 'TABLE_FILL_MANUAL_RULE',
      'MERGED_AUDIT_SYSTEM', 'MERGED_AUDIT_PROMPT', 'ENTRY_COT_RULE', 'ARENA_MANUAL_NARRATE_RULE', 'ARENA_AUTO_NARRATE_RULE', 'ARENA_DUEL_JUDGE_RULE',
      'guidancePrompt', 'choicesPrompt', 'outlinePrompt', 'CAST_BRIEF_RULE', 'CAST_BRIEF_FOLLOW_RULE',
      'NPC_MINDFLOW_RULE', 'POLISH_RULE', 'ARC_PLAN_RULE', 'ARC_BEAT_RULE']);
  }
  return result;
}

export function currentInsights(value: Fields) {
  return Array.isArray(value.snapshots)
    ? { ...value, snapshots: value.snapshots.map((s: Fields) => without(s, ['agentRun'])) }
    : value;
}

export function currentStore(key: string, state: Fields) {
  if (key === 'drpg-settings') return currentSettings(state);
  if (key === 'drpg-prompt-override') return currentPrompts(state);
  if (key === 'drpg-turn-insight') return currentInsights(state);
  return state;
}

export function forgetObsoleteStorage() {
  try {
    for (const key of ['drpg-agentrun', 'drpg-agentskills', 'zs-agent-assets-v1', 'zs-agent-assets-v2',
      'zs-agent-huyu-cure-v1', 'zs-agent-huyu-cure-v2']) {
      if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
    }
  } catch { /* 禁用浏览器存储不应阻止读取其他本机存档。 */ }
}
