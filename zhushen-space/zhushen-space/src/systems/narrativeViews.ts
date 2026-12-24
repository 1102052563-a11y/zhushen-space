import type { TextGenPreset } from '../store/settingsStore';
import type { ChatMessage } from './chatMessage';
import { buildNarrativePreset } from './narrativePreset';
import { createNarrativeRenderer, narrativeScripts } from './narrativeRegex';
import type { NarrativeBudget } from './promptBudget';
import { needsFrozenHistory, PromptHistoryCache } from './promptHistory';
import { QUEST_KILL_TIER_RULE } from './questEvolution';

type Preset = TextGenPreset | undefined;
type Render = ReturnType<typeof createNarrativeRenderer>['render'];
interface Source {
  lastUserInputRef: { current: string };
  lastNarrativeRef: { current: string };
}

/** 本局共用一个历史缓存。每次生成、重发和恢复都读取最新配置，发出请求后沿用同一份历史视图。 */
export function createNarrativeViews({ lastUserInputRef, lastNarrativeRef }: Source) {
  const promptHistoryCache = new PromptHistoryCache();

  function applyRegex(text: string, preset: Preset, stage: Parameters<Render>[1] = 'display', opts?: Parameters<Render>[2]) {
    const { scripts } = narrativeScripts(preset);
    return createNarrativeRenderer(scripts, lastUserInputRef.current).render(text, stage, opts);
  }

  function renderInput(text: string, preset: Preset) {
    const { render } = createNarrativeRenderer(narrativeScripts(preset).scripts, text);
    const opts = { target: 'user', depth: 0, quiet: true } as const;
    return { userDisplayText: render(text, 'display', opts), userPromptText: render(text, 'prompt', opts) };
  }

  function historyView(preset: Preset, rows: ChatMessage[]) {
    const rules = narrativeScripts(preset);
    const { scripts } = rules;
    const { render, locked } = createNarrativeRenderer(scripts, lastUserInputRef.current, true);
    const dynamic = needsFrozenHistory(scripts);
    const promptHistory = promptHistoryCache.open(rows, {
      global: rules.global, preset: rules.preset, locked, dynamic,
      depthSensitive: scripts.some(s => !s.disabled && (typeof s.minDepth === 'number' || typeof s.maxDepth === 'number')),
    }, (text, role, depth, bakedPromptOnly) => render(text, 'prompt', {
      target: role === 'user' ? 'user' : 'ai', depth, bakedPromptOnly, quiet: true,
    }));
    return { promptHistory, dynamic };
  }

  function buildPresetMessages(preset: Preset, worldInfo: string, userInput = '', budget?: NarrativeBudget, mvu = false) {
    return buildNarrativePreset({
      preset, worldInfo, userInput, budget, seedContent: lastNarrativeRef.current || '',
      questKillTierRule: QUEST_KILL_TIER_RULE, mvu,
    });
  }

  return { promptHistoryCache, applyRegex, renderInput, historyView, buildPresetMessages };
}
