// 单独运行 npx vitest bench --run src/systems/chatTimeline.bench.ts
// 只测列表数据处理，不含 React 绘制、数据库或模型请求。
import { bench, describe } from 'vitest';
import { findFloor, indexTimeline, orderMessages, timelineIds, type FloorSearchCache } from './chatTimeline';
import { markStreamPreview } from './streamPreview';

const size = 10_000;
const paragraph = '他走进高塔，测试窗口更新。\n编号 XYZ-ABCDE 中文混排。'.repeat(32);
const rows = Array.from({ length: size }, (_, i) => ({
  id: i * 2 + 2,
  role: i % 2 ? 'assistant' : 'user',
  content: '第' + (i + 1) + '楼 ' + paragraph + (i === 9 ? ' 寒冰碎片UniqueFloor' : ''),
}));
const { index } = indexTimeline(rows);
const cache: FloorSearchCache = {};
const frame = () => {
  const next = rows.slice();
  next[size - 1] = { ...next[size - 1], content: '生成中的正文' };
  return next;
};

// 对照组沿用原来的循环查找，从最后一楼开始或从上个命中点再绕一整圈。
function fullSearch(query: string, from = size) {
  const value = query.trim().toLowerCase();
  let i = from;
  for (let n = 0; n < size; n++) {
    i = (i - 1 + size) % size;
    if (String(rows[i].content ?? '').toLowerCase().includes(value)) return i;
  }
  return -1;
}

describe('一万楼末楼预览，含数组浅拷贝', () => {
  bench('原有顺序及键检查', () => { timelineIds(orderMessages(frame()), index.ids); });
  bench('同一前缀复用索引', () => { indexTimeline(markStreamPreview(rows, frame()), index); });
});

describe('首次查找靠近开头的中文正文', () => {
  bench('逐楼全文转小写', () => { fullSearch('寒冰碎片'); });
  bench('直接查找并记录命中位置', () => { findFloor(rows, '寒冰碎片', -1, -1, {}); });
});

describe('同一个关键词循环查找', () => {
  bench('逐楼全文转小写', () => { fullSearch('uniquefloor', 9); });
  bench('复用命中记录', () => { findFloor(rows, 'uniquefloor', 9, -1, cache); });
});
