import type { ChatMessage } from './chatMessage';
import { cacheBlock, type CachedRow } from './historyCacheRows';
import { IdleHistory } from './idleHistory';
import { db, JOURNAL, MESSAGE_STATE, PENDING, txDone, type MessageState } from './webChatStorage';

export const SEARCH_STORE = 'messageSearch';
export const BLOCK = 128;
const MAX_BLOCKS = 512;
const SINGLE = 4096;
const PAIR = 32768;
const BYTES = (SINGLE + PAIR) / 8;
const memory = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
const CACHE_UNITS = (memory && memory <= 4 ? 2 : 6) * 1024 * 1024;

// 每块只记录可能出现的单字和相邻两字。冲突只会多查一块，命中仍由正文 includes 确认。
function pair(a: number, b: number) { return SINGLE + ((a * 257 + b) & (PAIR - 1)); }

export function blockMask(rows: readonly ChatMessage[]) {
  const mask = new Uint8Array(BYTES);
  for (const row of rows) {
    if (typeof row.content !== 'string') continue;
    const text = row.content.toLowerCase();
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      const bit = code & (SINGLE - 1);
      mask[bit >>> 3] |= 1 << (bit & 7);
      if (i) {
        const p = pair(text.charCodeAt(i - 1), code);
        mask[p >>> 3] |= 1 << (p & 7);
      }
    }
  }
  return mask;
}

export function mayContain(mask: Uint8Array | undefined, term: string) {
  if (!mask || mask.length !== BYTES || !term) return true;
  const hit = (n: number) => !!(mask[n >>> 3] & (1 << (n & 7)));
  if (!hit(term.charCodeAt(0) & (SINGLE - 1))) return false;
  for (let i = 1; i < term.length; i++) if (!hit(pair(term.charCodeAt(i - 1), term.charCodeAt(i)))) return false;
  return true;
}

type IndexEntry = [number, Uint8Array];

// 只共享匹配逻辑，不把预读对象交给页面。命中后仍须按版本读取实际显示的那一页。
export function findVisibleText(rows: readonly ChatMessage[], term: string, backward: boolean, start = 0, end = rows.length) {
  for (let i = start; i < end; i++) {
    const at = backward ? end - 1 - (i - start) : i;
    const content = rows[at].content;
    if (typeof content === 'string' && content.toLowerCase().includes(term)) return at;
  }
  return -1;
}

const KEY = 'text-v1';
function get<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class HistoryIndex {
  readonly masks = new Map<number, Uint8Array>();
  private warm = new Map<number, CachedRow[]>();
  private units = 0;
  private expiry?: ReturnType<typeof setTimeout>;
  private expired?: ReadonlySet<number>;
  private compact?: IdleHistory;
  private discard?: ReturnType<typeof setTimeout>;
  private restoring?: Promise<void>;
  private pending?: ReturnType<typeof setTimeout>;
  private loaded = false;
  consumed = false;

  constructor(readonly origin: string) {}

  async load(store: IDBObjectStore) {
    if (this.loaded || !store.transaction.objectStoreNames?.contains(SEARCH_STORE)) return;
    // 读索引失败不能中止同一事务内的对话读取。
    const request = store.transaction.objectStore(SEARCH_STORE).get(KEY);
    request.addEventListener('error', event => event.preventDefault(), { once: true });
    const cached = await get(request).catch(() => undefined);
    if (cached?.origin === this.origin && Array.isArray(cached.blocks)) {
      for (const entry of cached.blocks) {
        if (this.masks.size >= MAX_BLOCKS) break;
        if (Array.isArray(entry) && Number.isSafeInteger(entry[0]) && entry[0] >= 0 && entry[0] % BLOCK === 0
            && entry[1] instanceof Uint8Array && entry[1].length === BYTES)
          this.masks.set(entry[0], entry[1]);
      }
    }
    this.loaded = true;
  }

  // 索引是可丢弃的派生数据。写入不在回合事务内，失败不会阻止回退点、正文或存档提交。
  private async persist() {
    const database = await db();
    if (active !== this || !database.objectStoreNames?.contains(SEARCH_STORE)) return;
    const tx = database.transaction([JOURNAL, SEARCH_STORE], 'readwrite');
    const done = txDone(tx);
    void done.catch(() => {});
    const meta = tx.objectStore(JOURNAL);
    const current: MessageState | undefined = await get(meta.get(MESSAGE_STATE));
    if (current?.origin === this.origin && await get(meta.getKey(PENDING)) === undefined) {
      const blocks: IndexEntry[] = [...this.masks];
      tx.objectStore(SEARCH_STORE).put({ origin: this.origin, blocks }, KEY);
    }
    await done;
  }

  hasRows(base: number) { return this.warm.has(base); }
  hasPrepared(base: number) { return this.hasRows(base) || this.compact?.has(base) === true; }

  findCached(block: number, term: string, backward: boolean, from: number, end: number) {
    const rows = this.warm.get(block);
    if (rows?.every(row => typeof row !== 'number')) return findVisibleText(rows, term, backward, from - block, end - block);
  }

  observe(base: number, rows: ChatMessage[], keep: boolean) {
    if (rows.length !== BLOCK || base % BLOCK !== 0) return;
    if (!this.masks.has(base) && this.masks.size < MAX_BLOCKS) {
      this.masks.set(base, blockMask(rows));
      if (this.loaded) {
        clearTimeout(this.pending);
        this.pending = setTimeout(() => { void this.persist().catch(() => {}); }, 125);
      }
    }
    if (keep) this.remember(base, rows);
  }

  remember(base: number, rows: CachedRow[]) {
    if (this.consumed || this.warm.has(base) || this.units >= CACHE_UNITS) return;
    const block = cacheBlock(rows, CACHE_UNITS - this.units);
    if (!block) return;
    this.units += block.units;
    this.warm.set(base, block.rows);
    this.expiry ??= setTimeout(() => {
      const text = this.releaseRows();
      this.expired = new Set(text.keys());
      // 大旧档转为短期压缩缓存，低内存设备最多 512 KiB，其他设备最多 1.5 MiB。
      // 不写存档库。没有平台支持或缓存不完整时，聚焦只补读缺失块。
      if (text.size >= 8) void this.pack(text);
    }, 30000);
  }

  private async pack(text: ReadonlyMap<number, CachedRow[]>) {
    if (this.consumed || typeof window === 'undefined' ||
        !window.CompressionStream || !window.DecompressionStream || document.hidden) return;
    const cache = this.compact ??= new IdleHistory();
    this.discard ??= setTimeout(() => this.dropCompact(), 120000);
    try { await cache.pack(text, CACHE_UNITS / 4); }
    catch { /* 当前批次改由存档时补读，不影响已压缩的批次 */ }
  }

  // 只处理已读完且放不进普通缓存的不可变块。每次最多四块，不留第二份原文队列。
  async packOverflow(start: number, rows: ChatMessage[], covered: number) {
    if (this.consumed || this.compact?.canPack === false || typeof window === 'undefined' ||
        !window.CompressionStream || !window.DecompressionStream || document.hidden) return;
    const text = new Map<number, CachedRow[]>();
    for (let i = 0; i + BLOCK <= rows.length; i += BLOCK) {
      const base = start + i;
      if (base < covered || this.hasPrepared(base)) continue;
      // 超大楼层不在后台序列化。单批最多处理约一百万个文本单位。
      const block = cacheBlock(rows.slice(i, i + BLOCK), 256 * 1024);
      if (block) text.set(base, block.rows);
    }
    if (text.size) await this.pack(text);
  }

  // 只给本次快照使用，不把解压后的大历史重新塞进常驻缓存。
  async archiveBlocks(start: number, end: number) {
    if (!this.compact || this.consumed) return;
    if (this.restoring) await this.restoring;
    const blocks = new Map<number, CachedRow[]>();
    try {
      await this.compact?.restore(
        base => base >= start && base < end && !this.hasRows(base),
        (base, rows) => blocks.set(base, rows),
      );
    } catch { this.dropCompact(); }
    if (!this.consumed && blocks.size) return blocks;
  }

  restoreIdle(wanted: (base: number) => boolean) {
    if (this.restoring || !this.compact || this.consumed) return this.restoring;
    this.restoring = this.compact.restore(
      base => !this.consumed && !this.hasRows(base) && wanted(base),
      (base, rows) => this.remember(base, rows),
    ).catch(() => { this.dropCompact(); }).finally(() => { this.restoring = undefined; });
    return this.restoring;
  }

  private dropCompact() {
    clearTimeout(this.discard);
    this.discard = undefined;
    this.compact?.dispose();
    this.compact = undefined;
  }

  takeExpired() {
    const expired = this.expired;
    this.expired = undefined;
    return expired;
  }

  private releaseRows() {
    clearTimeout(this.expiry);
    this.expiry = undefined;
    const rows = this.warm;
    this.warm = new Map();
    this.units = 0;
    return rows;
  }

  take() {
    this.consumed = true;
    this.dropCompact();
    this.expired = undefined;
    return this.releaseRows();
  }

  dispose() {
    this.take();
    this.masks.clear();
    clearTimeout(this.pending);
  }
}

let active: HistoryIndex | undefined;
export function historyIndex(origin: string) {
  if (!active || active.origin !== origin) {
    active?.dispose();
    active = new HistoryIndex(origin);
  }
  return active;
}

export function resetHistoryIndex() {
  active?.dispose();
  active = undefined;
}

// 单楼编辑不移动主键。保留其余分块的搜索掩码及尚在内存的预读结果，改动块必须从实时库重取。
// 在事务提交后调用，旧的异步扫描只持有已释放的实例。
export function transferAfterEdit(from: string, to: string, index: number) {
  if (active?.origin !== from) return;
  const previous = active;
  const changed = Math.floor(index / BLOCK) * BLOCK;
  const next = new HistoryIndex(to);
  for (const [base, mask] of previous.masks) {
    if (base !== changed) next.masks.set(base, mask);
  }
  for (const [base, rows] of previous.take()) {
    if (base !== changed) next.remember(base, rows);
  }
  previous.dispose();
  active = next;
}

export function restoreIdleBlocks(origin: string, start: number, end: number) {
  if (active?.origin === origin && start < end) return active.archiveBlocks(start, end);
}

if (typeof window !== 'undefined') window.addEventListener?.('pagehide', resetHistoryIndex);
