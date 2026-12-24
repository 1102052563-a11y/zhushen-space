import { useEffect, useState } from 'react';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import type { ChatMessage } from './chatMessage';
import { runMindflowBatch } from './mindflow';
import { guidanceLooksLikeNarrative, plotGuidance } from './narrativePlanningRequests';
import { getNpcApi } from './npcEvolutionHelpers';
import { lastRow } from './recentNarrative';

export { buildCastBlock, guidanceLooksLikeNarrative } from './narrativePlanningRequests';

type Modal = { open: boolean; title: string; loading: boolean; text: string };
type Review = {
  input: string;
  history: ChatMessage[];
  decide: (text: string | null) => void;
  attempt?: AbortController;
};

/** 每个游戏窗口维护自己的剧情指导审核稿，随本次发送释放。 */
export function createNarrativePlanning(show: (modal: Modal | null) => void, setRunning: (running: boolean) => void) {
  let review: Review | undefined;
  let active: AbortController | undefined;
  let mindflow: Promise<string> | null = null;
  let mindflowController: AbortController | undefined;

  function clearMindflow() {
    mindflowController?.abort();
    mindflowController = undefined;
    mindflow = null;
  }
  function startMindflowForTurn(userText: string, history: ChatMessage[]) {
    clearMindflow();
    const ss = useSettings.getState();
    if (!ss.mindflowEnabled) return;
    if (useMp.getState().status === 'connected') return;   // 联机正文走房主权威流程，不掺单机心流
    const routeIds = ss.apiRoutes?.['npcMindflow'] ?? [];
    const chain = routeIds.length ? resolveApiChain('npcMindflow', getNpcApi()) : resolveApiChain('npc', getNpcApi());
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;   // 未配接口：零开销直接放行
    const lastNarr = lastRow(history, (m) => m.role === 'assistant')?.content ?? '';
    mindflowController = new AbortController();
    mindflow = runMindflowBatch({
      signal: mindflowController.signal,
      npcs: Object.values(useNpc.getState().npcs),
      userText,
      recentTail: lastNarr.slice(-2600),
      chain,
      max: ss.mindflowMax ?? 2,
    });
  }
  function takeMindflow() {
    const result = mindflow;
    mindflow = null;
    return result;
  }

  // 审核时响应弹窗取消，正式生成时响应正文停止。过期调用不能清掉下一次的忙碌状态。
  async function runPlotGuidance(signal: AbortSignal, history: ChatMessage[], input: string) {
    if (signal.aborted) return '';
    active?.abort();
    const ctrl = active = new AbortController();
    const abort = () => ctrl.abort();
    signal.addEventListener('abort', abort, { once: true });
    setRunning(true);
    try {
      const result = await plotGuidance(input, history, ctrl.signal);
      return ctrl.signal.aborted ? '' : result;
    } catch (error) {
      if (!ctrl.signal.aborted) console.warn('[正文前规划] 本回合跳过', error);
      return '';
    } finally {
      signal.removeEventListener('abort', abort);
      if (active === ctrl) {
        active = undefined;
        setRunning(false);
      }
    }
  }

  function display(loading: boolean, text = '') {
    show({ title: '💡 本回合剧情指导', open: true, loading, text });
  }
  async function regenerateReview() {
    if (!review) return;
    const session = review;
    session.attempt?.abort();
    const attempt = session.attempt = new AbortController();
    display(true);
    const guidance = await runPlotGuidance(attempt.signal, session.history, session.input);
    if (review !== session || session.attempt !== attempt || attempt.signal.aborted) return;
    session.attempt = undefined;
    display(false, guidanceLooksLikeNarrative(guidance)
      ? '（⚠️ 剧情指导疑似生成了正文。可检查「设置 → 正文生成 → 剧情指导」的自定义提示词，或者清空本框跳过指导、手写方向建议后确认。）'
      : guidance);
  }
  function stopReview() {
    if (!review?.attempt) return;
    review.attempt.abort();
    review.attempt = undefined;
    display(false);
  }
  function resolveReview(text: string | null) {
    if (!review) return;
    const { attempt, decide } = review;
    review = undefined;
    attempt?.abort();
    show(null);
    decide(text);
  }
  function runPlanReview(input: string, history: ChatMessage[]) {
    resolveReview(null);
    // 先登记回调再生成，生成中点取消或 Esc 也能立刻释放发送锁。
    const decision = new Promise<string | null>(decide => { review = { input, history, decide }; });
    void regenerateReview();
    return decision;
  }
  function clearDraft() {
    resolveReview(null);
    active?.abort();
    clearMindflow();
  }
  return {
    runPlotGuidance, runPlanReview, resolveReview, stopReview, regenerateReview, startMindflowForTurn,
    takeMindflow, clearDraft,
  };
}

export type NarrativePlanning = ReturnType<typeof createNarrativePlanning>;

export function useNarrativePlanning() {
  const [planModal, show] = useState<Modal | null>(null);
  const [guidanceRunning, setRunning] = useState(false);
  const [planning] = useState(() => createNarrativePlanning(show, setRunning));
  useEffect(() => planning.clearDraft, [planning]);
  return { planning, planModal, guidanceRunning };
}
