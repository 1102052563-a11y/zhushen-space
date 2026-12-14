// npx vitest bench --run src/systems/chatDb.bench.ts
// 一次样本包含 60 次顺序更新和关闭前的全量校对。用内存替身排除 IPC 和磁盘等待。
import { bench, describe, vi } from 'vitest';
import { flushChatWrites, putChanged, type StoredMsg } from './chatDb';
import { markStreamPreview } from './streamPreview';

vi.mock('../platform', () => ({ isDesktop: () => true }));
vi.mock('../platform/sqlite', () => ({ sqlite: async () => undefined }));

let rows: StoredMsg[] = Array.from({ length: 10_000 }, (_, i) => ({
  id: i + 1,
  role: i % 2 ? 'assistant' : 'user',
  content: '第' + (i + 1) + '楼 ' + '长对话记录。'.repeat(128),
}));
async function update(mark: boolean) {
  const last = rows.length - 1;
  for (let frame = 1; frame <= 60; frame++) {
    const next = rows.slice();
    next[last] = { ...rows[last], content: '流式预览'.repeat(frame) };
    rows = mark ? markStreamPreview(rows, next) : next;
    await putChanged(rows);
  }
  await flushChatWrites();
}

describe('一万楼，连续更新末楼 60 次并校对', () => {
  bench('每次全量校对', () => update(false), { iterations: 5 });
  bench('末楼增量更新', () => update(true), { iterations: 5 });
});
