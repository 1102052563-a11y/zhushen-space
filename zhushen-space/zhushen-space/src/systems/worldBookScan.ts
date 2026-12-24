import type { WorldBook, WorldBookEntry } from '../store/settingsStore';

interface ScanOptions {
  homeBare?: string;
  when?: (entry: WorldBookEntry) => boolean;
  /** 最新到最旧，首项是本次输入。仅有楼层边界的调用才按条目 scanDepth 缩小范围。 */
  recent?: readonly string[];
}

// 一个书单共用一棵 Aho–Corasick 字典树。只缓存关键词，不保留正文、玩家输入或条件判断结果。
interface Node {
  next?: Map<number, number>;
  fail: number;
  suffix: number; // 最近的、同样能命中的非空后缀
  rows?: number[];
}

interface Plan {
  keys: (string[] | null)[];
  trie?: { nodes: Node[]; size: number };
}
const plans = new WeakMap<readonly WorldBook[], Plan>();
const MIN_WORDS = 128;
const MAX_NODES = 128 * 1024;

function keywords(entry: WorldBookEntry) {
  return entry.enabled && entry.selective && !entry.constant && Array.isArray(entry.key) && entry.key.length ? entry.key : null;
}

// 有些编辑直接修改了 key 数组。按实际词值复核，即使书 ID、条目 UID 没变也能失效。
function unchanged(books: readonly WorldBook[], plan: Plan) {
  let i = 0;
  for (const book of books) {
    if (!book.enabled) continue;
    for (const entry of book.entries) {
      const keys = keywords(entry);
      const prev = plan.keys[i++];
      if (keys === prev) continue; // 均不参与关键词匹配
      if (!keys || !prev || prev.length !== keys.length) return false;
      for (let j = 0; j < keys.length; j++) if (prev[j] !== keys[j]) return false;
    }
  }
  return i === plan.keys.length;
}

function compile(rows: Plan['keys']) {
  const nodes: Node[] = [{ fail: 0, suffix: 0 }];
  let size = rows.length;
  build: for (const [row, keys] of rows.entries()) {
    if (!keys) continue;
    for (const raw of keys) {
      if (typeof raw !== 'string' || !raw) continue;
      const key = raw.toLowerCase();
      // 限制导入超大词库时字典树的内存。剩余条目走原来的 includes，不截断关键词或结果。
      if (nodes.length + key.length > MAX_NODES) {
        size = row;
        break build;
      }
      let pos = 0;
      // 与 String.includes 一样按 UTF-16 码元匹配。斜线、括号等字符按字面量处理。
      for (let i = 0; i < key.length; i++) {
        const code = key.charCodeAt(i);
        const next = nodes[pos].next ??= new Map<number, number>();
        let child = next.get(code);
        if (child === undefined) {
          child = nodes.length;
          next.set(code, child);
          nodes.push({ fail: 0, suffix: 0 });
        }
        pos = child;
      }
      const matches = nodes[pos].rows ??= [];
      if (matches.at(-1) !== row) matches.push(row);
    }
  }

  const queue = Array.from(nodes[0].next?.values() ?? []);
  for (let i = 0; i < queue.length; i++) {
    const parent = nodes[queue[i]];
    parent.next?.forEach((child, code) => {
      let p = parent.fail;
      while (p && !nodes[p].next?.has(code)) p = nodes[p].fail;
      const fail = nodes[p].next?.get(code) ?? 0;
      nodes[child].fail = fail;
      nodes[child].suffix = nodes[fail].rows ? fail : nodes[fail].suffix;
      queue.push(child);
    });
  }
  return { nodes, size };
}

function planFor(books: readonly WorldBook[]) {
  const cached = plans.get(books);
  if (cached && unchanged(books, cached)) return cached;
  const plan: Plan = { keys: [] };
  let count = 0;
  for (const book of books) {
    if (!book.enabled) continue;
    for (const entry of book.entries) {
      const keys = keywords(entry);
      plan.keys.push(keys?.slice() ?? null);
      count += keys?.length ?? 0;
    }
  }
  if (count >= MIN_WORDS) plan.trie = compile(plan.keys);
  plans.set(books, plan);
  return plan;
}

function match(nodes: Node[], context: string, size: number) {
  const hits = new Uint8Array(size);
  const seen = new Set<number>();
  let p = 0;
  for (let i = 0; i < context.length; i++) {
    const code = context.charCodeAt(i);
    while (p && !nodes[p].next?.has(code)) p = nodes[p].fail;
    p = nodes[p].next?.get(code) ?? 0;
    // 每个终止节点及其命中后缀只需标记一次，避免长文本频繁重复同一关键词。
    let end = nodes[p].rows ? p : nodes[p].suffix;
    while (end && !seen.has(end)) {
      seen.add(end);
      for (const row of nodes[end].rows!) if (row < size) hits[row] = 1;
      end = nodes[end].suffix;
    }
  }
  return hits;
}

/** context 沿用调用方已转小写的匹配文本。按原书单和条目次序返回，排序和深度注入由调用方处理。 */
export function scanWorldBooks(books: readonly WorldBook[], context: string, { homeBare, when, recent }: ScanOptions = {}): WorldBookEntry[] {
  const plan = planFor(books);
  const hits = plan.trie?.size ? match(plan.trie.nodes, context, plan.trie.size) : undefined;
  // 条目间共用同一深度的窗口。没有单独指定深度的条目仍查原索引。
  const windows = new Map<number, string>();
  function byKey(entry: WorldBookEntry, row: number) {
    let text = context;
    const n = entry.scanDepth;
    if (recent && n != null && Number.isSafeInteger(n) && n >= 0) {
      const depth = Math.min(n, recent.length);
      if (!depth) return false;
      text = windows.get(depth) ?? recent.slice(0, depth).join(' ').toLowerCase();
      windows.set(depth, text);
    } else if (hits && row < hits.length) return !!hits[row];
    return keywords(entry)?.some(k => typeof k === 'string' && k && text.includes(k.toLowerCase()));
  }
  const home = homeBare && homeBare + '乐园';
  const out: WorldBookEntry[] = [];
  let i = 0;
  for (const book of books) {
    if (!book.enabled) continue;
    for (const entry of book.entries) {
      const row = i++;
      // random: 等条件按原顺序每轮求值，即使该条目未命中关键词。
      if (!entry.enabled || (when && !when(entry))) continue;
      if (entry.constant || byKey(entry, row) ||
        (home && (entry.comment || '').endsWith(home))) out.push(entry);
    }
  }
  return out;
}
