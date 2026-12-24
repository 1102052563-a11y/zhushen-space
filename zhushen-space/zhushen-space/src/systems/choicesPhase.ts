import { generationScope } from './generationDiagnostics';
import { useLayoutEffect, useState } from 'react';
import { useFact } from '../store/factStore';
import { useFanfic } from '../store/fanficStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { choicesLabels, parseChoicesOutput } from './choicesOutput';
import { choicesMessages, rerollDirection } from './choicesPrompt';
import { evolutionReply } from './evolutionRequest';
import { lastRow } from './recentNarrative';

interface Context {
  rows(): readonly ChatMessage[];
  updateFloor(id: number, change: (rows: ChatMessage[]) => ChatMessage[]): void;
}
interface Status {
  busy(value: boolean): void;
  failed(value: boolean): void;
  notice(value: string): void;
}

export function latestChoicesRow(rows: readonly ChatMessage[]) {
  const row = lastRow(rows, m => m.role === 'assistant');
  return row && !row.narrativeDraft && row.content.trim() ? row : undefined;
}

export function createChoicesPhase(ctx: Context, ui: Status) {
  const running = new Map<number, symbol>();
  let latest: symbol | undefined;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let publish: (() => void) | undefined;

  function resetChoicesPhase(silent = false) {
    generation++;
    running.clear();
    publish = latest = undefined;
    clearTimeout(timer);
    if (!silent) { ui.busy(false); ui.failed(false); ui.notice(''); }
  }

  // 普通回合允许并行。旧回合只能补齐自己的楼层，不能覆盖新回合的设定、事实或失败标记。
  async function runChoicesPhase(narrative: string, id: number | undefined, displayed = narrative, direction = '') {
    const source = captureBackground();
    const ss = useSettings.getState();
    const text = narrative.trim();
    if (!source() || id == null || !text || !choicesLabels(ss).length || running.has(id)) return;
    const token = latest = Symbol();
    const epoch = generation;
    const current = () => source() && generation === epoch;
    const matches = (row: ChatMessage) =>
      row.id === id && row.role === 'assistant' && !row.narrativeDraft && row.content === displayed;
    const report = (message: string, failed: boolean) => {
      if (token !== latest || !current()) return;
      clearTimeout(timer);
      ui.failed(failed);
      ui.notice(message);
      timer = setTimeout(() => { if (token === latest && current()) ui.notice(''); }, 8000);
    };
    publish = undefined;
    clearTimeout(timer);
    running.set(id, token);
    ui.busy(true);
    ui.failed(false);
    ui.notice('');
    const responseCheck = generationScope();
    try {
      const chain = resolveApiChain('plot', ss.textUseSharedApi ? ss.api : ss.textApi);
      if (!chain.some(a => a?.baseUrl && a.apiKey)) {
        report('请先配置剧情选项或正文接口，再重算。', true);
        return;
      }
      const messages = await choicesMessages(ss, ctx.rows(), text, id, direction, current);
      if (!messages || !current()) return;
      const { content } = responseCheck.watch(await apiChatFallback(chain, messages, {
        promptTask: 'choices',
        signal: source.signal, requireContent: true, timeoutMs: ss.miniTheater ? 180000 : 140000,
        extra: { temperature: ss.miniTheater ? 1.0 : 0.9, max_tokens: ss.miniTheater ? 9000 : 6000 },
      }));
      if (!current()) return;
      const target = ctx.rows().find(row => row.id === id);
      if (target && !matches(target)) {
        report('正文已修改，本次结果已忽略。可对新正文重算。', false);
        return;
      }
      const reply = evolutionReply(content, '剧情选项、同人、事实或小剧场', false);
      const { patch, entries, anchors, missing } = parseChoicesOutput(reply, ss);
      const changed = Object.keys(patch).length > 0;
      if (changed) {
        if (token === latest && (entries.length || anchors.length)) {
          // 等 React 确认楼层已写入，再更新跨回合资料。不能在可重放的状态更新函数中写 store。
          publish = () => {
            const row = latestChoicesRow(ctx.rows());
            if (!current() || !row || !matches(row) ||
              (entries.length && row.fanficNote !== patch.fanficNote) ||
              (anchors.length && row.factNote !== patch.factNote)) return;
            publish = undefined;
            try {
              entries.forEach(entry => useFanfic.getState().upsert(entry));
              if (anchors.length) useFact.getState().add(anchors);
            } catch (error) {
              console.warn('[同人/事实] 跨回合资料写入失败', error);
              report('本楼已更新，同人或事实资料未完整保存。可从重算菜单重试。', true);
            }
          };
        }
        // 长档可能需要异步展开。落笔时再核对一次楼号、身份、原文和进度。
        ctx.updateFloor(id, rows => {
          if (!current()) return rows;
          const index = rows.findIndex(matches);
          if (index < 0) return rows;
          const next = rows.slice();
          next[index] = { ...rows[index], ...patch };
          return next;
        });
      }
      if (missing.length) report(missing.join('、') + '未生成，已保留原结果。可从重算菜单重试。', true);
      else if (!changed && /^<skip\s*\/>$/i.test(reply)) report('本轮没有需要补充的同人或事实。', false);
      else if (!changed) report('未识别到有效结果，已保留原内容。可从重算菜单重试。', true);
    } catch (error) {
      responseCheck.fail(error);
      if (current()) {
        if (token === latest) publish = undefined;
        console.warn('[选项/同人/事实/小剧场] 生成失败', error);
        report('生成失败，已保留原结果。可从重算菜单重试。', true);
      }
    } finally {
      if (running.get(id) === token) {
        running.delete(id);
        if (!running.size) ui.busy(false);
      }
    }
  }

  function rerunChoices(direction: string) {
    const row = latestChoicesRow(ctx.rows());
    if (!row || running.size) return;
    const prev = useSettings.getState().plotChoices ? row.choices ?? [] : [];
    return runChoicesPhase(row.content, row.id, row.content, rerollDirection(direction, prev));
  }

  return { runChoicesPhase, rerunChoices, resetChoicesPhase, sync: () => publish?.() };
}

export function useChoicesPhase(ctx: Context, rows: readonly ChatMessage[], failed: Status['failed']) {
  const [choicesRunning, busy] = useState(false);
  const [choicesNotice, notice] = useState('');
  const [actions] = useState(() => createChoicesPhase(ctx, { busy, failed, notice }));
  useLayoutEffect(() => { actions.sync(); }, [actions, rows]);
  useLayoutEffect(() => () => actions.resetChoicesPhase(true), [actions]);
  return { ...actions, choicesRunning, choicesNotice };
}
