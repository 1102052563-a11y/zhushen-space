import { createStore } from 'zustand/vanilla';
import { useApiDebugLog } from './apiDebugLog';
import type { PromptMessage } from './narrativeDiagnostics';

export type PreviewKind = 'prompt' | 'memory' | 'raw';
interface Snapshot {
  source: 'narrative' | 'world' | null;
  prompt: string | readonly PromptMessage[];
  memory: (() => string) | null;
  raw: string;
  auxiliary: boolean;
  active: PreviewKind | null;
  hasDebug: boolean;
  debugOpen: boolean;
}

/** 每个游戏界面单独持有快照，切换预览只通知状态栏内的订阅者。 */
export function createConversationPreview() {
  const empty: Snapshot = {
    source: null, prompt: '', memory: null, raw: '', auxiliary: false,
    active: null, hasDebug: false, debugOpen: false,
  };
  // 桌面重启后可能直接续写断点，正文会绕过新回合的提示词组装。
  const store = createStore<Snapshot>(() => ({ ...empty, source: 'narrative' }));
  const { setState, getState, subscribe } = store;

  return {
    getState, subscribe,
    select(active: PreviewKind | null) {
      if (!active || getState()[active]) setState({ active });
    },
    openDebug() { if (getState().hasDebug) setState({ debugOpen: true }); },
    closeDebug() { setState({ debugOpen: false }); },
    setNarrativePreview(prompt: readonly PromptMessage[], memory: () => string) {
      // 同一帧撤下上一轮返回，避免等待或失败时误把它当成本轮回答。
      setState({ source: 'narrative', prompt, memory, raw: '', active: null, auxiliary: false, hasDebug: true });
    },
    setRawResponse(raw: string) {
      if (getState().source === 'narrative') setState({ raw, auxiliary: false });
    },
    setWorldPrompt(prompt: string) {
      setState({ source: 'world', prompt, memory: null, raw: '', active: null, auxiliary: false });
    },
    setWorldResponse(raw: string) {
      if (getState().source === 'world') setState({ raw, auxiliary: false });
    },
    setAuxiliaryResponse(raw: string) {
      // 世界管理任务只提供返回值，保留可查阅的正文输入并明确标注返回来源。
      setState(({ active }) => ({ raw, auxiliary: true, active: active === 'raw' ? null : active }));
    },
    resetConversationPreview() {
      setState(empty, true);
      useApiDebugLog.getState().clear();
    },
  };
}

export type ConversationPreview = ReturnType<typeof createConversationPreview>;
