import type { RegexScript } from '../store/settingsStore';
import { localImageContext } from '../plugins/metheusRegex';
import { usesRegexMacros } from './regexEngine';
import type { ChatMessage } from './chatMessage';
import { historyText } from './settlementHistory';

type Speaker = 'assistant' | 'user';
type Row = Pick<ChatMessage, 'role' | 'id' | 'content' | 'raw' | 'settlementReceipt'>;
type Text<R> = { role: R; content: string };
type Render = (text: string, role: Speaker, depth: number, baked: boolean) => string;
interface Options {
  global: object;
  preset?: object;
  locked: boolean;
  depthSensitive: boolean;
  dynamic: boolean;
}
interface Entry { id: number; source: string; value: string; role: Speaker; depth: number; baked: boolean }

// 仅保留近期的确定性变换。深度规则逐楼失效，角色名、上一条输入等宏必须按当前状态展开。
const CHAR_LIMIT = 1024 * 1024;
const ROW_LIMIT = 512;
const cost = (entry: Entry) => entry.source.length + entry.value.length;

// 旧版可能把整段裁决追加到 raw。只匹配独占一行的固定尾句，不能按关键词截掉后续正文。
// 普通检定和旧档重放没有仲裁标题，必须同时符合卡片结构与对应尾句。
const tableCards = /(?:^|\r?\n)<检定结果>\s*(?:【联合检定】|【系统盲骰仲裁最终裁决】)[^<]*<\/检定结果>(?:\r?\n按上面的裁决叙述本轮行动，不重复投骰、不改难度、不另输出判定卡。失败时不给折中收益。长交涉未收场只推进当前论点，收场按最终兴趣度执行。不要替玩家决定后续行动。(?=\r?\n|$))?/gu;
const storyCards = /(?:^|\r?\n)(?:<检定结果>\r?\n[^<\r\n]{1,72} · [^<\r\n]{1,120}\r?\n[^<\r\n]+\r?\n本次后果为「[^<\r\n]{0,180}」\r?\n<\/检定结果>\r?\n){1,2}仅依据系统已定的成败与代价续写场景，不重掷、不改判，不额外结算战斗或掉落。有代价的成功须同时体现达成的目标和付出的代价。(?=\r?\n|$)/gu;
const replayCards = /(?:^|\r?\n)(?:<检定结果>[^<\r\n]+（[^<\r\n（）]*）d(?:20|100) 掷出 \d+，[^<\r\n]+<\/检定结果>\r?\n){1,2}请遵守原检定结果。(?=\r?\n|$)/gu;

// 动态模板可能包含随机数或依赖当前状态，因此不能跨请求复用渲染结果。
export function needsFrozenHistory(scripts: readonly RegexScript[]) {
  return scripts.some(s => !s.disabled && !s.markdownOnly && s.findRegex && usesRegexMacros(s));
}

export class PromptHistoryCache {
  private options?: Options;
  private entries = new Map<number, Entry>();
  private chars = 0;

  clear() {
    this.entries.clear();
    this.options = undefined;
    this.chars = 0;
  }

  open(rows: readonly Row[], options: Options, render: Render) {
    const previous = this.options;
    if (!previous || previous.global !== options.global || previous.preset !== options.preset ||
        previous.locked !== options.locked || previous.dynamic !== options.dynamic ||
        previous.depthSensitive !== options.depthSensitive) this.clear();
    // 调用方可以复用或修改 options。独立快照用于识别旧请求的延迟读取。
    const request = { ...options };
    this.options = request;
    const read = this.reader(rows, request, render);
    function tail(limit: number, skipSystem: true): Text<Speaker>[];
    function tail(limit: number): Text<Row['role']>[];
    function tail(limit: number, skipSystem = false) {
      if (!(limit > 0)) return [];
      const total = rows.length;
      const count = Math.min(total, Math.max(1, Math.trunc(limit)));
      let start = total - count;
      let visibleCount = count;
      if (skipSystem && (start > 0 || count > ROW_LIMIT)) {
        // 记忆窗口只统计对话，仍以原楼层计算正则深度。普通上下文直接定位起点。
        start = total;
        let remaining = count;
        while (start && remaining > 0) if (rows[--start].role !== 'system') remaining--;
        visibleCount -= remaining;
      }
      return read(start, skipSystem, visibleCount);
    }
    return { tail };
  }

  private reader(rows: readonly Row[], request: Options, render: Render) {
    return (start: number, skipSystem: boolean, count: number) => {
      // 小窗口留两轮可见范围，至少 8 楼供相邻请求复用。大窗口仍受楼数和字符数上限约束。
      const capacity = Math.min(ROW_LIMIT, Math.max(8, count * 2));
      const first = count - ROW_LIMIT;
      const selected: Text<Row['role']>[] = [];
      let pending: Entry[] | undefined = this.entries.size > capacity ? [] : undefined;
      for (let i = start; i < rows.length; i++) {
        const row = rows[i];
        const role = row.role;
        if (skipSystem && role === 'system') continue;
        const raw = row.raw;
        // 仅处理 AI 的楼层；先转换再查缓存，切换插件时不会复用旧的提示词视图。
        const original = raw ?? row.content ?? '';
        // 新存档的 dice/diceBlock 与正文分开。旧楼可能把历史检定原文写在 raw 末尾。
        // 仅去掉系统签发的完整块，不动玩家输入中的普通引语，也不改存档或重放用的原判。
        const prose = role !== 'system' && original.includes('<检定结果>') && original.includes('</检定结果>')
          ? original.replace(tableCards, '').replace(storyCards, '').replace(replayCards, '')
          : original;
        // 先移除旧卡，再按该楼实收回执投影，避免尾卡打断结算段末尾的空行处理。
        const text = historyText(row, prose);
        const source = role === 'assistant' ? localImageContext(text) : text;
        if (!source || role === 'system') {
          selected.push({ role, content: source });
          continue;
        }
        const baked = role === 'assistant' && raw == null;
        const distance = rows.length - 1 - i;
        if (request.dynamic || this.options !== request) {
          selected.push({ role, content: render(source, role, distance, baked) });
          continue;
        }
        const id = row.id;
        const depth = request.depthSensitive ? distance : 0;
        const old = this.entries.get(id);
        if (old && old.source === source && old.role === role && old.baked === baked && old.depth === depth) {
          if (selected.length >= first) pending?.push(old);
          selected.push({ role, content: old.value });
          continue;
        }
        const value = render(source, role, distance, baked);
        if (selected.length >= first && source.length + value.length <= CHAR_LIMIT) {
          (pending ??= []).push({ id, source, value, role, depth, baked });
        }
        selected.push({ role, content: value });
      }
      if (pending && this.options === request) this.retain(pending, capacity);
      return selected;
    };
  }

  // 先按时间顺序渲染，再集中更新缓存。窗口大于容量时，早期未命中的楼层不再逐个
  // 挤掉本次还没来得及读取的尾部。暂存的只是至多 512 份原文与结果引用。
  private retain(pending: Entry[], capacity: number) {
    let first = pending.length;
    let budget = CHAR_LIMIT;
    while (first > 0) {
      const size = cost(pending[first - 1]);
      if (size > budget) break;
      budget -= size;
      first--;
    }
    let refresh = this.entries.size > capacity;
    for (let i = first; i < pending.length; i++) {
      const entry = pending[i];
      const old = this.entries.get(entry.id);
      if (!refresh && old === entry) continue;
      refresh = true;
      if (old) this.remove(old);
      const size = cost(entry);
      while (this.entries.size >= capacity || this.chars + size > CHAR_LIMIT) {
        this.remove(this.entries.values().next().value!);
      }
      this.entries.set(entry.id, entry);
      this.chars += size;
    }
    while (this.entries.size > capacity) this.remove(this.entries.values().next().value!);
  }

  private remove(entry: Entry) {
    this.entries.delete(entry.id);
    this.chars -= cost(entry);
  }
}

export function lastAssistantText(rows: readonly Pick<Row, 'role' | 'content' | 'settlementReceipt'>[]) {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].role === 'assistant') return historyText(rows[i]);
  return '';
}
