import type { RegexScript } from '../store/settingsStore';

type Speaker = 'assistant' | 'user';
interface Row { role: Speaker | 'system'; id: number; content: string; raw?: string }
type Text<R> = { role: R; content: string };
type Render = (text: string, role: Speaker, depth: number, baked: boolean) => string;
interface Options {
  global: object;
  preset?: object;
  locked: boolean;
  depthSensitive: boolean;
  dynamic: boolean;
}
interface Entry { source: string; value: string; role: Speaker; depth: number; baked: boolean }

// 仅保留近期的确定性变换。深度规则逐楼失效，角色名、上一条输入等宏必须按当前状态展开。
const CHAR_LIMIT = 1024 * 1024;
// 动态模板可能包含随机数或随回合变化的变量。仍需保留首次计算的完整视图，保证续写一致。
export function needsFrozenHistory(scripts: readonly RegexScript[]) {
  return scripts.some(s => !s.disabled && !s.markdownOnly && s.findRegex &&
    (/\{\{(?!match\}\})|\$\{/.test(s.replaceString || '') ||
      (!!s.substituteRegex && /\{\{|\$\{/.test(s.findRegex))));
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
    this.options = options;
    const transform = (row: Row, i: number, total = rows.length) => {
      const source = row.raw ?? row.content ?? '';
      if (!source || row.role === 'system') return source;
      const baked = row.role === 'assistant' && row.raw == null;
      const distance = total - 1 - i;
      if (options.dynamic || this.options !== options) return render(source, row.role, distance, baked);
      const depth = options.depthSensitive ? distance : 0;
      const old = this.entries.get(row.id);
      if (old && old.source === source && old.role === row.role && old.baked === baked && old.depth === depth) return old.value;
      const value = render(source, row.role, distance, baked);
      if (old) this.remove(row.id, old);
      const cost = source.length + value.length;
      if (cost <= CHAR_LIMIT) {
        while (this.entries.size >= 512 || this.chars + cost > CHAR_LIMIT) {
          const first = this.entries.entries().next().value!;
          this.remove(first[0], first[1]);
        }
        this.entries.set(row.id, { source, value, role: row.role, depth, baked });
        this.chars += cost;
      }
      return value;
    };

    // 只有 Agent 的历史搜索和未限制上下文的通道需要完整列表。
    let all: Text<Row['role']>[] | undefined;
    function full() {
      return all ??= rows.map((row, i) => ({ role: row.role, content: transform(row, i) }));
    }
    function tail(limit: number, skipSystem: true): Text<Speaker>[];
    function tail(limit: number): Text<Row['role']>[];
    function tail(limit: number, skipSystem = false) {
      const selected: Text<Row['role']>[] = [];
      if (!(limit > 0)) return selected;
      let start = rows.length;
      let remaining = Math.max(1, Math.trunc(limit));
      while (start && remaining > 0) {
        if (rows[--start].role !== 'system' || !skipSystem) remaining--;
      }
      for (let i = start; i < rows.length; i++) {
        const row = rows[i];
        if (skipSystem && row.role === 'system') continue;
        // 普通上下文保留原有 system 楼层。叙事记忆只统计对话楼层，但正则深度仍按原位置计算。
        selected.push({ role: row.role, content: all ? all[i].content : transform(row, i) });
      }
      return selected;
    }
    // 工具检索使用真实的整局下标，不能按这一页最后一楼重新计算正则深度。
    function page(part: readonly Row[], start: number, total: number) {
      return part.map((row, i) => ({ role: row.role, content: transform(row, start + i, total) }));
    }
    return { full, tail, page };
  }

  private remove(id: number, entry: Entry) {
    this.entries.delete(id);
    this.chars -= entry.source.length + entry.value.length;
  }
}

export function lastAssistantText(rows: readonly Pick<Row, 'role' | 'content'>[]) {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].role === 'assistant') return rows[i].content;
  return '';
}
