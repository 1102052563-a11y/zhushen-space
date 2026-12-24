import type { TextGenPreset } from '../store/settingsStore';
import { apiDebugLog, useApiDebugLog } from './apiDebugLog';
import type { NarrativePlan } from './narrativeSources';
import type { ModelContext } from './narrativeContext';

export type PromptMessage = { role: string; content: string };

/** 日志只持有文本消息，图像只挂在发给模型的副本上。查看输入、复制或展开时才拼接全文。 */
export function formatPrompt(messages: readonly PromptMessage[], debug = false) {
  const divider = debug ? '\n\n' : '\n';
  const rows: string[] = [];
  for (let i = 1; i < messages.length; i++) rows.push('[' + messages[i].role + '] ' + messages[i].content);
  return '=== SYSTEM ===\n' + (messages[0]?.content ?? '') +
    (debug ? '\n\n=== MESSAGES ===\n' : '\n\n=== HISTORY ===\n') + rows.join(divider);
}

interface Diagnostics {
  context: ModelContext;
  plan: NarrativePlan;
  preset?: TextGenPreset;
  presets: readonly TextGenPreset[];
  isOutline: boolean;
  useStream: boolean;
}

function debugParts({ context, plan, preset, presets, isOutline, useStream }: Diagnostics) {
  const { system: sysPrompt, history, effectivePrefill } = context;
  const { wbDepthInjections, wbHits, wbEntries, textWorldBooks, wbKeywordText, novelVecText, worldInfoText, budget } = plan;
  const { depthInjections } = plan.blocks;
  const { sysSegments, examples, tail } = isOutline
    ? { sysSegments: [], examples: [], tail: [] } : plan.blocks;
  const duplicates = preset ? presets.filter(p => p.id === preset.id).length : 0;
  return [
    ...(budget ? [{ role: 'info', label: '正文输入统计', content: budget.report(sysPrompt, history) }] : []),
    { label: '📊 概览（本回合实际发送结构）', role: 'info', content:
      '激活预设：' + (preset?.name ?? '（无 → 最简默认）') + (preset ? (preset.builtin ? ' · ⚠️builtin(未固化,改动可能被补种覆盖)' : ' · ✓玩家副本') + ' · id=' + preset.id : '') + '\n' +
      (preset && duplicates > 1 ? '⚠️ 同 id 副本 ' + duplicates + ' 个 → 已优先取你编辑过的非 builtin 版（修「改预设没用」）\n' : '') +
      '世界书：启用 ' + textWorldBooks.filter((b) => b.enabled).length + '/' + textWorldBooks.length + ' 本 · 命中 ' + wbHits.length + ' 条 · 选用 ' + wbEntries.length + ' 条 → 常规注入 ' + wbKeywordText.length + ' 字' + (novelVecText ? ' +向量 ' + novelVecText.length + ' 字' : '') + (worldInfoText ? '' : ' · ⚠️本回合世界书空！(书未加载或全未命中)') + '\n' +
      '预设条目：' + ((preset?.entries ?? []).length) + ' 总 / ' + ((preset?.entries ?? []).filter((e) => e.enabled && !e.marker).length) + ' 启用\n' +
      '拆分去向：system 分段 ' + sysSegments.length + ' 段 · 少样本 ' + examples.length + ' 条 · 后历史块 ' + tail.length + ' 块 · 深度注入 ' + depthInjections.length + '（+世界书 ' + wbDepthInjections.length + '）· prefill ' + (effectivePrefill ? '有' : '无') + '\n' +
      (isOutline ? '细纲使用独立系统指令，仅沿用信息和深度注入。\n' : tail.length ? '已识别 chatHistory 标记。\n' : '无 chatHistory 标记。\n') +
      '总消息条数：' + (1 + history.length) + '（1 条合并 system ＋ ' + history.length + ' 条历史/注入/输入/prefill）\n' +
      '合并 system 总长：~' + sysPrompt.length + ' 字符 · 流式 ' + (useStream ? '开' : '关') },
    ...(!isOutline ? [{ label: '📦 预设原文（仅预设块合并 · 不含前端规则/世界书）', role: 'preset', content: sysSegments.filter((s) => s.label.startsWith('预设块')).map((s) => s.content).join('\n\n') || '（本预设无 system 块）' }] : []),
    ...sysSegments.map((s) => ({ label: (s.label.startsWith('预设块') ? '🧩 ' : s.label.includes('世界书') ? '📚 ' : '🔧 ') + s.label, role: 'system', content: s.content })),
    ...examples.map((e, i) => ({ label: '💬 少样本示例 #' + (i + 1) + '（' + e.role + '）', role: e.role as string, content: e.content })),
    ...tail.map((t) => ({ label: '📜 后历史块 · ' + t.label, role: t.role as string, content: t.content })),
    ...depthInjections.map((inj) => ({ label: '⚡ 深度注入 · ' + (inj.label ?? '块') + ' · depth ' + inj.depth, role: inj.role, content: inj.content })),
    ...wbDepthInjections.map((inj) => ({ label: '⚡ 世界书·深度注入 · depth ' + inj.depth, role: inj.role, content: inj.content })),
    ...(effectivePrefill ? [{ label: '🅰 末尾预填充 prefill（assistant 续写）', role: 'assistant', content: effectivePrefill }] : []),
    { label: '① 合并后 system（模型适配前）', role: 'system', content: sysPrompt },
  ];
}

export function prepareNarrativeMessages(details: Diagnostics) {
  const { system, history } = details.context;
  const prepared: PromptMessage[] = [{ role: 'system', content: system }];
  for (const { role, content } of history) prepared.push({ role, content });
  const narrLogId = useApiDebugLog.getState().capturing
    ? apiDebugLog.push(details.isOutline ? '📝 细纲' : '📖 正文', prepared, debugParts(details))
    : -1;
  return { prepared, narrLogId };
}
