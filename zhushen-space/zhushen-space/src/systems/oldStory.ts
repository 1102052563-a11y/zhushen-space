import type { StoryThread } from '../store/miscStore';
import { compressWithMark, decompressMaybe, isCompressed } from './compressedStorage';

// 仅旧档入口认识这些键。存档原件保持不变，正文与回退点各自转换，不能互相借用进度。
export const obsoleteStoryKeys = ['drpg-tables', 'drpg-row-scope', 'drpg-table-journal', 'drpg-dbadvance', 'drpg-entry-judge', 'drpg-advisor'] as const;

type Raw = Record<string, string>;
type Fields = Record<string, unknown>;
function object(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function decode(raw: string | undefined) {
  if (raw == null) return {};
  const plain = decompressMaybe(raw);
  if (!plain) throw Error('无法读取旧档剧情，原记录保留。');
  const parsed = JSON.parse(plain);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('旧档剧情格式不正确，原记录保留。');
  return object(parsed);
}

// 旧的行定位信息只用于补充所属世界和回合。索引损坏时仍应保留能读出的剧情。
function optionalIndex(raw?: string) {
  try { return object(decode(raw).state); }
  catch { return {}; }
}

/** 早期档没有杂项快照时，不能借用上一局或未来回合的记忆。其余本机资料仍由读档逻辑处理。 */
export function clearMissingStory(state: Fields) {
  for (const key of ['storyThreads', 'archivedNotes', 'narrativeFacts', 'truths', 'smallSummaries', 'largeSummaries', 'summaryRound', 'storyMemory', 'worldRevision']) {
    delete state[key];
  }
}

const text = (val: unknown) => typeof val === 'string' || typeof val === 'number' ? String(val).trim() : '';

function combine(existing: unknown, historical: string[]) {
  const current: string[] = Array.isArray(existing) ? existing : [];
  const seen = new Set(current);
  const extra: string[] = [];
  for (const note of historical) {
    if (note && !seen.has(note)) { extra.push(note); seen.add(note); }
  }
  // 保留当前摘要顺序与最近窗口。历史档的补充内容只放在它们之前。
  return [...extra, ...current];
}

function convertNotes(stores: Raw): string | undefined {
  const legacy = object(decode(stores['drpg-tables']).state);
  const sheets = object(legacy.tables);
  if ('drpg-tables' in stores && legacy.tables !== sheets) throw Error('旧档剧情结构异常，原记录保留。');
  const rows = (key: string): string[][] => {
    if (!Object.hasOwn(sheets, key)) return [];
    const data = object(sheets[key]).content;
    if (!Array.isArray(data) || !data.every(Array.isArray)) throw Error('无法读取旧档剧情条目，原记录保留。');
    return data.slice(1).map(row => row.map(text));
  };
  const threadRows = rows('foreshadowing');
  const short = rows('chronicle').filter(r => r[3]).map(r => r.slice(1, 4).filter(Boolean).join(' · '));
  const long = rows('big_summary').map(r => r[1]).filter(Boolean);
  const notes: string[] = [];
  const previous = text(optionalIndex(stores['drpg-dbadvance']).lastTabletop);
  if (previous) notes.push('【旧档规划 · 未核实】' + previous);
  for (const uid of Object.keys(sheets)) {
    if (!uid.startsWith('custom:') && uid !== 'pacts' && uid !== 'progress') continue;
    const sheet = object(sheets[uid]);
    const labels = Array.isArray(sheet.content) && Array.isArray(sheet.content[0]) ? sheet.content[0] : [];
    for (const cells of rows(uid)) {
      const body = cells.slice(1).map((value, i) => value && [text(labels[i + 1]), value].filter(Boolean).join(' ')).filter(Boolean).join(' · ');
      if (!body) continue;
      const title = text(sheet.name) || (uid === 'pacts' ? '约定' : uid === 'progress' ? '进程' : '旧档笔记');
      if (uid.startsWith('custom:')) notes.push('【' + title + '】' + body);
      else short.push('【历史记录 · ' + title + '】' + body);
    }
  }
  if (!threadRows.length && !short.length && !long.length && !notes.length) return;
  const raw = stores['drpg-misc'];
  const old = decode(raw);
  const misc = object(old.state);
  if (raw && (!old.state || old.state !== misc)) throw Error('无法安全合并旧档记忆，原记录保留。');
  const threads: StoryThread[] = Array.isArray(misc.storyThreads) ? [...misc.storyThreads] : [];
  const ids = new Set(threads.map(t => t.id));
  const scopes = object(optionalIndex(stores['drpg-row-scope']).scopes);
  const entries = optionalIndex(stores['drpg-table-journal']).entries;
  const last = new Map<string, number>();
  if (Array.isArray(entries)) for (const entry of entries) {
    const { uid, rowId, turn } = object(entry);
    if (uid === 'foreshadowing' && typeof turn === 'number' && turn >= 0)
      last.set(text(rowId), Math.max(turn, last.get(text(rowId)) ?? 0));
  }
  for (const [index, row] of threadRows.entries()) {
    const [key, title, time, subject, state, expect, note] = row;
    if (!title) continue;
    let id = key || 'legacy-' + index;
    if (ids.has(id) && threads.some(t => t.id === id && t.title === title)) continue;
    while (ids.has(id)) id += '-old';
    ids.add(id);
    const scope = object(scopes['foreshadowing:' + key]);
    const touched = last.get(key) ?? (typeof scope.turn === 'number' ? scope.turn : undefined);
    threads.push({ id, title, time, subject, state: state || '埋下', expect, note, world: text(scope.world), touched });
  }
  const updated = JSON.stringify({ version: 0, ...old, state: {
    ...misc, storyThreads: threads, archivedNotes: combine(misc.archivedNotes, notes),
    smallSummaries: combine(misc.smallSummaries, short), largeSummaries: combine(misc.largeSummaries, long),
  } });
  return !raw || isCompressed(raw) ? compressWithMark(updated) : updated;
}

export function migrateOldStory(stores: Raw): Raw {
  if (!obsoleteStoryKeys.some(key => key in stores)) return stores;
  const next = { ...stores };
  const merged = convertNotes(stores);
  if (merged) next['drpg-misc'] = merged;
  for (const key of obsoleteStoryKeys) delete next[key];
  return next;
}

/** 新状态和要释放的旧键必须一起提交。 */
export function oldStoryChanges(stores: Raw) {
  const next = migrateOldStory(stores);
  const changes: Record<string, string | null> = {};
  if (next['drpg-misc'] !== stores['drpg-misc']) changes['drpg-misc'] = next['drpg-misc'];
  for (const key of obsoleteStoryKeys) if (key in stores) changes[key] = null;
  return changes;
}

export function webStoryChanges(storage: Storage) {
  const data: Raw = {};
  for (const key of obsoleteStoryKeys) {
    const value = storage.getItem(key);
    if (value != null) data[key] = value;
  }
  if (!Object.keys(data).length) return;
  const misc = storage.getItem('drpg-misc');
  if (misc != null) data['drpg-misc'] = misc;
  return oldStoryChanges(data);
}
