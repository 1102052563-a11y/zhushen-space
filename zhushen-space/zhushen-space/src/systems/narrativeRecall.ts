import { stripContinuityEcho } from './continuity/echo';
import { readable } from './continuity/check';
import { currentScene, prepareContinuity, scopedCatalog } from './continuity/prepare';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import type { NarrativeBudget } from './promptBudget';
import { lastAssistantText, type PromptHistoryCache } from './promptHistory';
import { buildStoryContext } from './storyMemory/contextBuilder';
import { storyCatalog } from './storyMemory/storyCatalog';
import { groups, limits, selectStory, type Route } from './storyMemory/storyIndex';

interface RecallRequest {
  userText: string;
  historyLimit: number;
  completedTurn?: number;
  allHistory: readonly ChatMessage[];
  promptHistory: ReturnType<PromptHistoryCache['open']>;
  budget?: NarrativeBudget;
  signal: AbortSignal;
  notice(text: string, duration?: number): void;
  recalling(value: boolean): void;
}
const names: Record<Route, string> = { local: '本地索引', fallback: '索引失败，已改用本地匹配', ai: 'AI 索引', off: '未检索' };

/** 目录只做选择，注入前重新读取当前存档中的真实条目。一次正文最多一轮辅助请求。 */
export async function recallNarrative({ userText, historyLimit, allHistory, promptHistory,
    budget, signal, notice, recalling, completedTurn }: RecallRequest) {
  const current = captureBackground(signal);
  if (!current()) return;
  const cfg = useSettings.getState().storyConfig;
  const limit = historyLimit > 0 ? historyLimit : allHistory.length;
  const off = () => ({
    memory: [], structPlayer: [], structRest: [], npcIds: new Set<string>(), recent: promptHistory.tail(limit), route: 'off' as Route,
  });
  if (cfg.mode === 'off' || !Object.values(limits(cfg)).some(n => n > 0)) return off();

  const tail = promptHistory.tail(limit, true);
  // Sanitize the request copy of older trial replies. Never rewrite stored rows or user input.
  const recent = cfg.continuity === false ? tail : tail.map(row =>
    row.role==='assistant' && row.content.includes('本轮记忆核对')
      ? {...row,content:stripContinuityEcho(row.content)} : row);
  const visible = new Set<number>();
  for (let i = allHistory.length - 1; i >= 0 && visible.size < recent.length; i--) {
    if (allHistory[i].role !== 'system') visible.add(allHistory[i].id);
  }
  recalling(true);
  notice('');
  try {
    const query = { input: userText.slice(-1800), scene: (cfg.continuity===false ? lastAssistantText(allHistory) : stripContinuityEcho(lastAssistantText(allHistory))).slice(-800),
      world: useMisc.getState().worldName, location: usePlayer.getState().profile.location };
    const ids = Array.from(visible).reverse();
    const sceneInput = {input: query.input, turn:completedTurn ?? 0,
      recent: recent.map((r,i)=>({role:r.role,text:r.content,id:ids[i]}))};
    const view = cfg.continuity !== false && completedTurn ? currentScene(sceneInput) : undefined;
    if (view) {
      const visibleText = view.recent.slice(-800);
      query.scene = readable(visibleText,view.sealed) ? visibleText : '';
    }
    const catalog = view ? scopedCatalog(storyCatalog(cfg),view,cfg) : storyCatalog(cfg);
    const { selected, route, localReason } = await selectStory(catalog, query, cfg, current.signal);
    if (!current()) return;
    const liveConfig = useSettings.getState().storyConfig;
    if (liveConfig.mode === 'off' || useMisc.getState().worldName !== query.world) return off();
    const currentView = liveConfig.continuity !== false && completedTurn ? currentScene(sceneInput) : undefined;
    const live = currentView ? scopedCatalog(storyCatalog(liveConfig),currentView,liveConfig) : storyCatalog(liveConfig);
    for (const g of groups) {
      const before = new Map(catalog[g].map(e => [e.id, e.name]));
      const stillValid = new Set(live[g].filter(e => before.get(e.id) === e.name).map(e => e.id));
      selected[g] = selected[g].filter(id => stillValid.has(id));
    }
    let prepared: ReturnType<typeof prepareContinuity>;
    if (currentView) {
      try {
        prepared = prepareContinuity({...sceneInput, cfg:liveConfig, catalog:live, selected, route}, currentView);
      } catch {
        // A malformed legacy record must never discard the original recall or block generation.
        console.warn('[剧情记忆] 连续性检查不可用，保留原索引。');
      }
    }
    const { count: originalCount, ...context } = buildStoryContext(live, prepared?.selected ?? selected,
      prepared?.cfg ?? liveConfig, visible, budget, prepared?.filter);
    const audit = prepared?.review;
    const count = originalCount + (audit?.sources.length ?? 0);
    notice(`剧情记忆 · ${localReason ?? names[route]} · ${count ? '选入 ' + count + ' 条资料' : '无相关条目'}`, route === 'fallback' ? 12000 : undefined);
    return { ...context, recent, route, ...(audit?.content ? {continuity:audit.content} : {}) };
  } catch (error) {
    if (!current()) return;
    console.warn('[剧情记忆] 本轮资料读取失败', error);
    notice('本轮剧情资料不可用，已保留基础状态与近期对话。', 12000);
    return { ...off(), recent, route: 'fallback' as Route };
  } finally {
    recalling(false);
  }
}

export type NarrativeRecall = NonNullable<Awaited<ReturnType<typeof recallNarrative>>> & { continuity?: string };

/** 只保留注入块，不捕获 recent 或整个回合，查看时才拼接长文本。 */
export function previewRecall({ memory, structPlayer, structRest, route, continuity }: NarrativeRecall) {
  return () => [`【剧情记忆 · ${names[route]}】`, ...[...memory, ...structRest, ...structPlayer].map(m => m.content), ...(continuity ? [continuity] : [])]
    .join('\n\n');
}
