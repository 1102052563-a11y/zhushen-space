import { checkNarrativeSignal } from './narrativeRequest';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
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

type HistoryRow = Pick<ChatMessage, 'role' | 'content'>;

/** 世界书只看可见范围的末十楼，资料检索使用该范围内最后一段正文。 */
export function scanRecentInput(rows: readonly HistoryRow[], limit: number, userText: string) {
  const start = limit > 0 ? Math.max(0, rows.length - Math.trunc(limit)) : 0;
  const parts = [userText];
  for (let i = Math.max(start, rows.length - 10); i < rows.length; i++) parts.push(rows[i].content);
  let lastAssistant = '';
  for (let i = rows.length - 1; i >= start; i--) {
    if (rows[i].role === 'assistant') { lastAssistant = rows[i].content; break; }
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
  const homeBare = (usePlayer.getState().profile.homeParadise || '').trim().replace(/乐园$/, '');   // 归一裸乐园名（"天启乐园"→"天启"）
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
  const recent = mvu ? [userText, ...rows.slice(-Math.min(10, limit > 0 ? Math.trunc(limit) : 10)).reverse().map(row => row.content)] : undefined;
  const hits = scanWorldBooks(textWorldBooks, matchCtx, { homeBare, when, recent });
  const split = mvu && splitMvuBooks(textWorldBooks, hits, mvu.separate);
  const wbHits = split?.story ?? hits;
  // 深度注入条目也要交给变量接口。重 Roll 使用最初命中的同一组资料。
  const mvuWorld = split?.update.slice().sort((a, b) => (a.order ?? 100) - (b.order ?? 100)).map(bookRow).join('\n\n');
  const wbKeywordText = assembleBook(wbHits);
  let novelVecText = '';
  try {
    const hits = await retrieveNovel(`${userText}\n${lastAssistant}`, signal);
    if (hits.length) novelVecText = '【资料检索·语义召回（原著+世界书，参考设定/桥段，非剧情指令，请勿照抄复述）】\n' +
      hits.map((h) => `〔${h.source}·${h.chap || h.vol || ''}〕${h.text}`).join('\n\n');
  } catch (e) { console.warn('[NovelVec] 检索失败', e); }
  checkNarrativeSignal(signal);
  const worldInfoText = [wbKeywordText, novelVecText].filter(Boolean).join('\n\n');
  return { matchCtx, lastAssistant, homeBare, textWorldBooks, wbHits, wbKeywordText, novelVecText, worldInfoText, mvuWorld };
}

interface PlanRequest {
  sources: Awaited<ReturnType<typeof loadNarrativeSources>>;
  settings: Pick<ReturnType<typeof useSettings.getState>, 'narrativePromptMode' | 'plotGuidance'>;
  userText: string;
  preset?: TextGenPreset;
  opts: NarrativeOptions;
  narrateOnly: boolean;
  isOutline: boolean;
  signal: AbortSignal;
  buildPresetMessages(preset: TextGenPreset | undefined, ctx: string, user: string, budget?: NarrativeBudget, mvu?: boolean): PresetMessages;
  runPlotGuidance(text: string): Promise<string>;
  guidanceLooksLikeNarrative(text: string): boolean;
}

/** 规划读完整的命中列表，正文预算由规划结果决定。原始模式保留原有的宏求值顺序。 */
export async function planNarrative(request: PlanRequest) {
  const { userText, preset, opts, narrateOnly, isOutline, signal, settings, buildPresetMessages,
    runPlotGuidance, guidanceLooksLikeNarrative } = request;
  const { wbHits, novelVecText, textWorldBooks, homeBare, lastAssistant, matchCtx } = request.sources;
  checkNarrativeSignal(signal);
  let { wbKeywordText, worldInfoText } = request.sources;
  const measure = opts.ordinary && !narrateOnly && !opts.task
    && useMp.getState().status !== 'connected' && !opts.images?.length;
  let planEvidence = '';
  // 原始模式及特殊流程维持原有宏求值顺序。普通正文只构建一次预设。
  const originalPreset = !measure || settings.narrativePromptMode === 'original'
    ? buildPresetMessages(preset, worldInfoText, userText) : undefined;
  // 剧情指导（开启时）：正文生成【前】先跑一次，产出剧情优化建议 → 像叙事回忆一样注入主正文，由主正文据此写（仅一次正文生成）
  let guidanceBlock: { role: 'system'; content: string }[] = [];
  if (settings.plotGuidance && !isOutline) {
    let g = opts.guidance !== undefined ? opts.guidance : await runPlotGuidance(userText);   // 审核窗已确认则用玩家编辑版，否则现生成
    if (opts.guidance === undefined && guidanceLooksLikeNarrative(g)) {   // 现生成的指导跑偏成正文→丢弃不注入（防"正文里再嵌一篇正文"串味）；玩家审核过的编辑版不拦
      console.warn('[剧情指导] 产出疑似正文而非建议，已丢弃本回合注入（请检查 设置→正文生成→剧情指导 的自定义提示词是否误填了正文预设）');
      g = '';
    }
    checkNarrativeSignal(signal);
    planEvidence = g;
    if (g) guidanceBlock = [{ role: 'system', content: `<剧情指导>\n（本回合写作建议·仅"剧情方向"参考）\n${g}\n\n（以上仅为剧情方向建议：把方向自然融入正文即可，勿照抄成对白/旁白/标题。⚠️正文的输出格式与一切结构模块——状态栏／时间结算／【主角资源】等世界书与预设规定的模块——一律照常严格输出，不得因本建议而省略、简化或改变格式。本建议只影响"写什么剧情"，不影响"怎么排版输出"。）\n</剧情指导>` }];
  }
  const budget = measure ? new NarrativeBudget(classifyScene(settings.narrativePromptMode, userText,
    lastAssistant, useCombat.getState().battle.active, planEvidence)) : undefined;
  const wbEntries = budget?.active
    ? selectWorldEntries(textWorldBooks, wbHits, budget.scene, userText, budget.bookLimit, homeBare)
    : wbHits;
  if (budget?.active) {
    budget.noteBook(wbHits.length, wbEntries.length,
      wbHits.reduce((sum, e) => sum + bookRow(e).length, 0), wbEntries.map(bookRow));
    if (wbEntries.length !== wbHits.length || wbEntries.some((e, i) => e !== wbHits[i])) {
      wbKeywordText = assembleBook(wbEntries);
      worldInfoText = [wbKeywordText, novelVecText].filter(Boolean).join('\n\n');
    }
  }
  const wbDepthInjections = wbEntries
    .filter((e) => e.position === 4)
    .map((e) => ({
      role: (e.role === 1 ? 'user' : e.role === 2 ? 'assistant' : 'system') as 'system' | 'user' | 'assistant',
      content: bookRow(e),
      depth: typeof e.depth === 'number' ? e.depth : 4,
    }));
  const blocks = originalPreset ?? buildPresetMessages(preset, worldInfoText, userText, budget);
  return { blocks, budget, guidanceBlock, wbDepthInjections, wbEntries, matchCtx,
    worldInfoText, wbKeywordText, novelVecText, wbHits, textWorldBooks };
}

export type NarrativePlan = Awaited<ReturnType<typeof planNarrative>>;
