import { presetForPace } from './narrativePace';
import { historyText } from './settlementHistory';
import { checkNarrativeSignal } from './narrativeRequest';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { focusWorldEntries, promptFocus } from './promptFocus';
import { useMisc } from '../store/miscStore';
import { narrativeRealm, realmBookEntries, realmPreset } from './realmNarrative';
import { requestsSettlement } from './settlementIntent';
import { selectWorldEntries } from './leanWorldBook';
import { retrieveNovel } from './novelVec';
import { classifyScene, NarrativeBudget } from './promptBudget';
import { buildRuntimeVars } from './runtimeVars';
import { passActiveWhen } from './promptConditions';
import { scanWorldBooks } from './worldBookScan';
import { splitMvuBooks } from './mvu/worldbook';
import type { WorldBook, WorldBookEntry, TextGenPreset, useSettings } from '../store/settingsStore';
import type { ChatMessage } from './chatMessage';
import type { NarrativeOptions } from './turnSubmission';
import type { PresetMessages } from './presetMessages';

type HistoryRow = Pick<ChatMessage, 'role' | 'content' | 'settlementReceipt'>;

/** 世界书只看可见范围的末十楼，资料检索使用该范围内最后一段正文。 */
export function scanRecentInput(rows: readonly HistoryRow[], limit: number, userText: string) {
  const start = limit > 0 ? Math.max(0, rows.length - Math.trunc(limit)) : 0;
  const parts = [userText];
  for (let i = Math.max(start, rows.length - 10); i < rows.length; i++) parts.push(historyText(rows[i]));
  let lastAssistant = '';
  for (let i = rows.length - 1; i >= start; i--) {
    if (rows[i].role === 'assistant') { lastAssistant = historyText(rows[i]); break; }
  }
  return { matchCtx: parts.join(' ').toLowerCase(), lastAssistant };
}

const bookRow = (entry: WorldBookEntry) => '[' + entry.comment + ']\n' + entry.content;
function assembleBook(entries: WorldBookEntry[]) {
  return entries.filter(e => e.position !== 4).sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
    .map(bookRow).join('\n\n');
}

export async function loadNarrativeSources(userText: string, rows: readonly HistoryRow[], limit: number,
  textWorldBooks: WorldBook[], signal: AbortSignal, mvu?: { separate: boolean }) {
  checkNarrativeSignal(signal);
  const { matchCtx, lastAssistant } = scanRecentInput(rows, limit, userText);
  const { homeParadise, location } = usePlayer.getState().profile;
  const homeBare = (homeParadise || '').trim().replace(/乐园$/, '');   // 归一裸乐园名（"天启乐园"→"天启"）
  const realm = narrativeRealm(homeParadise, useMisc.getState().worldName, location, requestsSettlement(userText));
  // 🎯 activeWhen 条件门（P1·借鉴 ST-PT @@if 思想）：条目可选「激活条件」（<if cond> 语法：var:/seed:/random:），
  //   不满足=本回合视同禁用。vars 惰性采集（全库无条件条目=零开销）；seed: 原子口径=关键词命中同款 matchCtx（输入+近10楼）。
  let vars: Record<string, string> | undefined;
  const when = (e: { activeWhen?: string }) => {
    const w = (e.activeWhen || '').trim();
    if (!w) return true;
    if (!vars) vars = buildRuntimeVars();
    return passActiveWhen(w, { seedContent: matchCtx, vars: vars });
  };
  // 同一份触发结果分流，避免带随机条件的条目被两个接口分别抽取。
  const recent = mvu ? [userText, ...rows.slice(-Math.min(10, limit > 0 ? Math.trunc(limit) : 10)).reverse().map(row => historyText(row))] : undefined;
  const hits = scanWorldBooks(textWorldBooks, matchCtx, { homeBare, when, recent });
  const split = mvu && splitMvuBooks(textWorldBooks, hits, mvu.separate);
  const wbHits = split?.story ?? hits;
  // 深度注入条目也要交给变量接口。重 Roll 使用最初命中的同一组资料。
  const mvuWorld = split && realmBookEntries(textWorldBooks, split.update, realm).slice()
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100)).map(bookRow).join('\n\n');
  // 保留原命中对象给预算查找归属与指纹。仅将本回合的副本送给模型。
  const storyEntries = realmBookEntries(textWorldBooks, wbHits, realm);
  const wbKeywordText = assembleBook(storyEntries);
  let novelVecText = '';
  try {
    const hits = await retrieveNovel(`${userText}\n${lastAssistant}`, signal);
    if (hits.length) novelVecText = '【资料检索·语义召回（原著+世界书，参考设定/桥段，非剧情指令，请勿照抄复述）】\n' +
      hits.map((h) => `〔${h.source}·${h.chap || h.vol || ''}〕${h.text}`).join('\n\n');
  } catch (e) { console.warn('[NovelVec] 检索失败', e); }
  checkNarrativeSignal(signal);
  const worldInfoText = [wbKeywordText, novelVecText].filter(Boolean).join('\n\n');
  return { matchCtx, lastAssistant, homeBare, textWorldBooks, wbHits, wbKeywordText, novelVecText, worldInfoText, mvuWorld, realm, storyEntries };
}

interface PlanRequest {
  sources: Awaited<ReturnType<typeof loadNarrativeSources>>;
  settings: Pick<ReturnType<typeof useSettings.getState>, 'narrativePromptMode'> & { compactNarrative?: boolean; storyConfig?: { lazySystemPrompt?: boolean } };
  separateMvu?: boolean;
  userText: string;
  preset?: TextGenPreset;
  opts: NarrativeOptions;
  narrateOnly: boolean;
  signal: AbortSignal;
  buildPresetMessages(preset: TextGenPreset | undefined, ctx: string, user: string, budget?: NarrativeBudget, mvu?: boolean): PresetMessages;
}

/* 按当前行动和场景分配正文预算，先筛选世界书，再展开预设。 */
export function planNarrative(request: PlanRequest) {
  const { userText, preset, opts, narrateOnly, signal, settings, buildPresetMessages } = request;
  const { wbHits, novelVecText, textWorldBooks, homeBare, lastAssistant, matchCtx } = request.sources;
  checkNarrativeSignal(signal);
  let { wbKeywordText, worldInfoText } = request.sources;
  const measure = opts.ordinary && !narrateOnly
    && useMp.getState().status !== 'connected' && !opts.images?.length;
  const inBattle = !!measure && useCombat.getState().battle.active;
  const scene = measure ? classifyScene(settings.narrativePromptMode, userText, lastAssistant, inBattle) : undefined;
  // The scene switch is independent of the legacy prompt budget. Keep the original
  // scan and its update side intact (random triggers must never be evaluated twice).
  const focus = scene && request.separateMvu && settings.storyConfig?.lazySystemPrompt === true
    ? promptFocus(userText, lastAssistant, scene, inBattle) : undefined;
  const budget = scene ? new NarrativeBudget(scene, !!focus) : undefined;
  const selected = budget?.active
    ? selectWorldEntries(textWorldBooks, wbHits, budget.scene, userText, budget.bookLimit, homeBare)
    : wbHits;
  const focused = focus ? focusWorldEntries(textWorldBooks, selected, focus) : selected;
  const { realm, storyEntries } = request.sources;
  let wbEntries = storyEntries;
  if (budget && (budget.active || focus)) {
    // 先按原条目匹配预算和场景，再替换正文副本的乐园称谓。变量侧沿用原触发结果。
    if (focused.length !== wbHits.length || focused.some((e, i) => e !== wbHits[i])) {
      wbEntries = realmBookEntries(textWorldBooks, focused, realm);
      wbKeywordText = assembleBook(wbEntries);
      worldInfoText = [wbKeywordText, novelVecText].filter(Boolean).join('\n\n');
    }
    budget.noteBook(wbHits.length, wbEntries.length,
      wbHits.reduce((sum, e) => sum + bookRow(e).length, 0), wbEntries.map(bookRow));
  }
  const wbDepthInjections = wbEntries
    .filter((e) => e.position === 4)
    .map((e) => ({
      role: (e.role === 1 ? 'user' : e.role === 2 ? 'assistant' : 'system') as 'system' | 'user' | 'assistant',
      content: bookRow(e),
      depth: typeof e.depth === 'number' ? e.depth : 4,
    }));
  const compact = !narrateOnly && settings.compactNarrative === true;
  const blocks = buildPresetMessages(realmPreset(presetForPace(preset, compact), realm), worldInfoText, userText, budget);
  return { blocks, compact, budget, focus, wbDepthInjections, wbEntries, matchCtx,
    worldInfoText, wbKeywordText, novelVecText, wbHits, textWorldBooks };
}

export type NarrativePlan = ReturnType<typeof planNarrative>;
