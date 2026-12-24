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
  allHistory: readonly ChatMessage[];
  promptHistory: ReturnType<PromptHistoryCache['open']>;
  budget?: NarrativeBudget;
  signal: AbortSignal;
  localOnly?: boolean;
  notice(text: string, duration?: number): void;
  recalling(value: boolean): void;
}
const names: Record<Route, string> = { local: '本地索引', fallback: '索引失败，已改用本地匹配', ai: 'AI 索引', off: '未检索' };

/** 目录只做选择，注入前重新读取当前存档中的真实条目。一次正文最多一轮辅助请求，细纲不重复消耗。 */
export async function recallNarrative({ userText, historyLimit, allHistory, promptHistory,
    budget, signal, localOnly, notice, recalling }: RecallRequest) {
  const current = captureBackground(signal);
  if (!current()) return;
  const cfg = useSettings.getState().storyConfig;
  const limit = historyLimit > 0 ? historyLimit : allHistory.length;
  const off = () => ({
    memory: [], structPlayer: [], structRest: [], npcIds: new Set<string>(), recent: promptHistory.tail(limit), route: 'off' as Route,
  });
  if (cfg.mode === 'off' || !Object.values(limits(cfg)).some(n => n > 0)) return off();

  const recent = promptHistory.tail(limit, true);
  const visible = new Set<number>();
  for (let i = allHistory.length - 1; i >= 0 && visible.size < recent.length; i--) {
    if (allHistory[i].role !== 'system') visible.add(allHistory[i].id);
  }
  recalling(true);
  notice('');
  try {
    const query = { input: userText.slice(-1800), scene: lastAssistantText(allHistory).slice(-800),
      world: useMisc.getState().worldName, location: usePlayer.getState().profile.location };
    const catalog = storyCatalog(cfg);
    const { selected, route } = await selectStory(catalog, query, localOnly ? { ...cfg, mode: 'local' } : cfg, current.signal);
    if (!current()) return;
    const liveConfig = useSettings.getState().storyConfig;
    if (liveConfig.mode === 'off' || useMisc.getState().worldName !== query.world) return off();
    const live = storyCatalog(liveConfig);
    for (const g of groups) {
      const before = new Map(catalog[g].map(e => [e.id, e.name]));
      const stillValid = new Set(live[g].filter(e => before.get(e.id) === e.name).map(e => e.id));
      selected[g] = selected[g].filter(id => stillValid.has(id));
    }
    const { count, ...context } = buildStoryContext(live, selected, liveConfig, visible, budget);
    notice(`剧情记忆 · ${names[route]} · ${count ? '选入 ' + count + ' 条资料' : '无相关条目'}`, route === 'fallback' ? 12000 : undefined);
    return { ...context, recent, route };
  } catch (error) {
    if (!current()) return;
    console.warn('[剧情记忆] 本轮资料读取失败', error);
    notice('本轮剧情资料不可用，已保留基础状态与近期对话。', 12000);
    return { ...off(), recent, route: 'fallback' as Route };
  } finally {
    recalling(false);
  }
}

export type NarrativeRecall = NonNullable<Awaited<ReturnType<typeof recallNarrative>>>;

/** 只保留注入块，不捕获 recent 或整个回合，查看时才拼接长文本。 */
export function previewRecall({ memory, structPlayer, structRest, route }: NarrativeRecall) {
  return () => [`【剧情记忆 · ${names[route]}】`, ...[...memory, ...structRest, ...structPlayer].map(m => m.content)]
    .join('\n\n');
}
