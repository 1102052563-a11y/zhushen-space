import { markCore } from '../continuity/core';
import { textHash } from '../turnFingerprint';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { captureBackground } from '../backgroundTasks';
import { loadForDisplay } from '../chatDb';
import type { ChatMessage } from '../chatMessage';
import { historyText } from '../settlementHistory';
import { generationScope } from '../generationDiagnostics';
import { requestStory } from './api';
import {
  applySummary, editSummary, editThread as patchThread, nextLarge, nextSmall,
  recordTurn, regeneratePlan, summaryPrompt, type SummaryPlan,
} from './summaryManager';
import type { PlotThread, StoryConfig, StoryMemory, StorySummary, StoryTurn } from './types';

const data = () => useMisc.getState().storyMemory;
const put = (m: StoryMemory) => useMisc.getState().setStoryMemory(m);
type Notice = (text:string, duration?:number) => void;
type Live = ReturnType<typeof captureBackground>;
type History = { rows: readonly ChatMessage[]; settled?: ChatMessage };

// 待总结回合仍保留原文供回看、哈希和并发校验。仅向总结模型提供同楼、同文的清算实收。
function summaryView(plan: SummaryPlan, history?: History): SummaryPlan {
  if (!history || plan.kind !== 'small') return plan;
  return { ...plan, rows: plan.rows.map(t => {
    if (!t.text.includes('<世界结算>')) return t;
    const row = history.settled?.id === t.rowId ? history.settled : history.rows.find(r => r.id === t.rowId);
    return row?.settlementReceipt && row.content === t.text ? { ...t, text: historyText(row) } : t;
  }) };
}

export interface SharedSummary {
  system: string;
  user: string;
  sent: boolean;
  reply?: string;
  traceId?: number;
}

// 一次只处理最早一段以及一组完整归档。未成功的批次仍能在剧情档案里补生成。
async function generate(m: StoryMemory, plan: SummaryPlan, cfg: StoryConfig, live: Live, shared?: SharedSummary, history?: History) {
  const trace = generationScope((plan.kind === 'large' ? '剧情大总结 ' : '剧情小总结 ') + plan.id);
  try {
    if (shared?.sent) {
      // 杂项请求本身失败时，接口和杂项阶段已经记录过原因。
      if (shared.reply === undefined) throw Error('杂项请求未完成');
      trace.watch({ content: shared.reply, traceId: shared.traceId });
      return applySummary(m, plan, shared.reply, true);
    }
    // 手动补总结时没有当前窗口，按需查询之前未总结的清算楼。重写历史总结由 readSource 直接核对。
    if (!history && plan.kind === 'small' && !plan.previous && plan.rows.some(t => t.text.includes('<世界结算>'))) {
      history = { rows: await loadForDisplay() };
      if (!live()) return m;
    }
    const prompt = summaryPrompt(summaryView(plan, history), cfg);
    const reply = await requestStory(plan.kind === 'large' ? 'large' : 'summary', prompt.system, prompt.user, live.signal);
    if (!live()) return m;
    if (!reply) throw Error('剧情总结请求未完成');
    return applySummary(m, plan, trace.watch(reply).content);
  } catch (error) {
    if (live()) trace.fail(error);
    throw error;
  }
}

async function processBatch(base: StoryMemory, m: StoryMemory, cfg: StoryConfig,
    live: Live, current: () => boolean, force: boolean, notice?: Notice, shared?: SharedSummary, history?: History) {
  const valid = () => live() && current() && data() === base;
  const saved: string[] = [];
  let failure = '';
  for (const kind of ['small', 'large'] as const) {
    if (!valid()) break;
    // 补生成未成功的大总结时，不能顺带提前压缩下一批新剧情。
    if (kind === 'small' && force && base.failedBatch === 'large' && nextLarge(m,cfg,true)) continue;
    const plan = kind === 'small' ? nextSmall(m, cfg, force) : nextLarge(m, cfg, force);
    if (!plan) continue;
    notice?.('正在整理剧情 ' + plan.id + '…');
    try {
      m = await generate(m, plan, cfg, live, kind === 'small' ? shared : undefined, history);
      saved.push(plan.id);
    } catch {
      m = { ...m, failedBatch:kind, retryTurn:m.turn + cfg.smallEvery };
      failure = plan.id + ' 总结失败，原始记录已保留，可在剧情档案里补生成';
      break;
    }
  }
  if (!valid()) return '进度已变化，本次结果未写入';
  if (failure) m = { ...m, error:failure };
  if (m !== base) put(m);
  const text = [saved.length ? '已保存 ' + saved.join('、') : '', failure].filter(Boolean).join('。');
  if (text) notice?.(text, failure ? 9000 : 4500);
  return text || '还没有待总结的剧情';
}

// 杂项阶段只能预生成。待本轮所有关键变量和快照成功，再一次性发布本轮记忆。
export function prepareStoryTurn(turn: number, rowId: number | undefined, input: string, text: string, notice?: Notice, history?: History) {
  if (rowId == null || !text.trim()) return;
  const live = captureBackground();
  const ss = useSettings.getState(), cfg = ss.storyConfig, initial = data();
  const t = { turn, rowId, input, text, world:useMisc.getState().worldName || '轮回乐园' };
  const staged = recordTurn(initial, t);
  if (initial === staged) return;
  // 显式指定总结模型或独立记忆接口时，不能发给杂项模型代办。
  const reuse = !cfg.summaryModel.trim() && ss.nmUseSharedApi && !ss.apiRoutes?.nm?.length;
  const plan = reuse && turn >= (initial.retryTurn ?? 0) ? nextSmall(staged, cfg) : undefined;
  const shared: SharedSummary | undefined = plan ? { ...summaryPrompt(summaryView(plan, history), cfg, true), sent:false } : undefined;
  async function settle(current: () => boolean, options?: { localOnly: boolean }) {
    if (!live() || !current()) return;
    const base = data();
    const m = initial === base ? staged : recordTurn(base,t);
    if (m === base) return;
    if (!cfg.autoSummary) {
      // 关闭自动总结时保留单个手动总结窗口，既有失败记录不被滚动挤掉。
      const held = base.pending.filter(row => !row.manual);
      const recent = base.pending.filter(row => row.manual);
      put({ ...m, pending:[...held,...[...recent,{...t,manual:true}].slice(-cfg.smallEvery)] });
      return;
    }
    if (options?.localOnly || turn < (base.retryTurn ?? 0)) { put(m); return; }
    await processBatch(base,m,cfg,live,current,false,notice,base === initial ? shared : undefined,history);
    // 编辑档案或伏笔使异步结果过期时，只补登记本轮原文，避免覆盖手动修改。
    if (live() && current() && data().turn < t.turn) put(recordTurn(data(),t));
  }
  return { shared, settle };
}

async function readSource(m: StoryMemory, id: string, forSummary = false) {
  const s = m.small.find(v=>v.id === id);
  if (!s) return regeneratePlan(m,id);
  if (!s.rowIds.length) throw Error('旧档没有保存原文楼号，可手动编辑');
  const rows = await loadForDisplay();
  const byId = new Map(rows.map((r,i)=>[r.id,i]));
  const turns: StoryTurn[] = s.rowIds.map((rowId,i) => {
    const index = byId.get(rowId);
    if (index == null || rows[index]?.role !== 'assistant') throw Error('对应原文已不在当前对话中，已保留原总结');
    if (s.rowHashes?.[i] && s.rowHashes[i] !== textHash(rows[index].content)) {
      throw Error('原文已变更或楼号已被其他世界使用，已保留原总结');
    }
    const prev = rows[index-1];
    return { turn:s.from+i, rowId, world:s.world, input:prev?.role==='user' ? prev.content : '',
      text:forSummary ? historyText(rows[index]) : rows[index].content };
  });
  return regeneratePlan(m,id,turns);
}

export async function storySource(id: string): Promise<string> {
  const m = data(), live = captureBackground();
  try {
    const plan = await readSource(m,id);
    if (!live() || m !== data()) return '存档已变化，请重新打开';
    return plan.kind === 'large'
      ? plan.children.map(c=>c.id + ' · ' + c.title + '\n' + c.text).join('\n\n')
      : plan.rows.map(r=>'第 ' + r.turn + ' 回合\n' + (r.input ? r.input+'\n' : '') + r.text).join('\n\n');
  } catch (e) { return e instanceof Error ? e.message : '暂时无法读取原文'; }
}

let manual: Live | undefined;
export async function summarizeNow(id?: string): Promise<string> {
  if (manual?.()) return '已有一次总结正在进行';
  const live = captureBackground();
  if (!live()) return '进度正在切换';
  manual = live;
  const cfg = useSettings.getState().storyConfig, base = data();
  try {
    if (!id) return await processBatch(base,base,cfg,live,live,true);
    const plan = await readSource(base,id,true);
    if (!live() || data() !== base) return '进度已变化，本次操作已取消';
    const result = await generate(base,plan,cfg,live);
    if (!live() || data() !== base) return '进度已变化，本次结果未写入';
    put({ ...result, error:base.error, failedBatch:base.failedBatch, retryTurn:base.retryTurn });
    return '已重新生成 ' + id;
  } catch {
    return '未能完成总结，请检查原文和模型配置，原记录已保留';
  } finally { if (manual===live) manual=undefined; }
}

export async function closeStoryWorld() {
  const cfg = useSettings.getState().storyConfig, m = data();
  if (!cfg.autoSummary || !m.pending.length || m.error) return;
  await summarizeNow();
}

export function pinStory(id: string, pinned: boolean) {
  const memory = data();
  put({ ...memory, small: markCore(memory.small, id, pinned), large: markCore(memory.large, id, pinned) });
}

export function editStory(id:string, patch:Pick<StorySummary,'title'|'text'> & Partial<Pick<StorySummary,'characters'|'items'>>) {
  put(editSummary(data(),id,patch));
}
export function editThread(id:string, patch:Pick<PlotThread,'text'|'status'>) {
  put(patchThread(data(),id,patch));
}
