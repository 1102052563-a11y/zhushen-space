import { expect, it } from 'vitest';
import { lastRow, pendingNarratives, recentNarrative } from './recentNarrative';
import type { ChatMessage } from './chatMessage';

const row = (id: number, role: ChatMessage['role'] = 'assistant'): ChatMessage => ({ id, role, content: '楼' + id });

it('流式草稿已显示或 React 尚未提交时均保留上一轮，结算只用清洗后的正文', () => {
  const rows = [row(1), row(2, 'system'), row(3), row(4, 'user')];
  const expected = '【前2回合正文】\n楼1\n\n【前1回合正文】\n楼3\n\n【本回合正文】\n已清洗';
  expect(recentNarrative(rows, '已清洗', 3, 5)).toBe(expected);
  expect(recentNarrative([...rows, row(5)], '已清洗', 3, 5)).toBe(expected);
  expect(recentNarrative([...rows, row(5), row(6)], '已清洗', 3, 5)).toBe(expected);
  expect(recentNarrative([...rows, row(5)], '已清洗', 3)).toBe(expected);
  expect(recentNarrative([], '开局', 1, 1)).toBe('开局');
  expect(recentNarrative([], '开局', 3)).toBe('开局');
});

it('万楼历史只向前找所需正文，不复制整个数组', () => {
  const rows = new Proxy(Array.from({ length: 10000 }, (_, i) => row(i + 1)), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key) && +key < 9998) throw Error('读取了范围外历史');
      return Reflect.get(target, key, receiver);
    },
  });
  expect(recentNarrative(rows, '本轮', 3, 10001)).toContain('楼9999');
  expect(lastRow(rows, m => m.id < 10000)?.id).toBe(9999);
  expect(lastRow([], () => true)).toBeUndefined();
});

it('参考和追补共用正式楼编号，跳过草稿、空楼和未来楼，追补不跨越 MVU', () => {
  const rows = [row(1), { ...row(2), mvu: { code: '已结算' } }, row(3), { ...row(4), narrativeDraft: 'run' },
    { ...row(5), content: ' ' }, row(6, 'user'), row(7), row(8)];
  expect(recentNarrative(rows, '当前', 4, 7)).toBe('【前3回合正文】\n楼1\n\n【前2回合正文】\n楼2\n\n【前1回合正文】\n楼3\n\n【本回合正文】\n当前');
  expect(pendingNarratives(rows, '当前', 7, 4, 4, 4)).toEqual([{ turn: 4, content: '当前' }, { turn: 3, content: '楼3' }]);
});
