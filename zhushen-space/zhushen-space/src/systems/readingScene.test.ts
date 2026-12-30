import { expect, it } from 'vitest';
import { readingScene } from './readingScene';

it('从当前存档提取场景，不重复世界名', () => {
  expect(readingScene('原野', '原野·高架桥 · 北侧排水渠', '原野·第 2 日 07:22')).toEqual({
    title: '北侧排水渠', context: '高架桥 · 第 2 日 07:22',
  });
  expect(readingScene('原野', '旧站台', '')).toEqual({ title: '旧站台', context: '原野' });
});

it('没有有效位置或地点为长段落时只显示已有时间', () => {
  expect(readingScene('原野', '原野', '')).toEqual({ title: '', context: '' });
  expect(readingScene('', '未知', '09:24')).toEqual({ title: '', context: '09:24' });
  expect(readingScene('', '站台'.repeat(25), '07:30')).toEqual({ title: '', context: '07:30' });
});
