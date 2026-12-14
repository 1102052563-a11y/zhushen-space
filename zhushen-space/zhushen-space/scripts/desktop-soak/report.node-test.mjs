import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from './report.mjs';

const config = { seconds: 16 };
const start = Date.UTC(2026, 0, 1);
const progress = {
  started: start + 1000, continuous: start + 2000, now: start + 17000, reloads: 1,
  done: true, rounds: 4, replies: 12, aborted: 4, decoded: 36, blobs: 32, live: 0,
};
const memory = {
  startedUtc: new Date(start).toISOString(), intervalMs: 1000, maxGapMs: 1000, incompleteSamples: 1,
  trace: Array.from({ length: 21 }, (_, i) => ({
    elapsedMs: i * 1000, skipped: +(i === 6), processCount: i === 7 ? 1 : 4,
    rootPrivateBytes: 2 ** 20, treePrivateBytes: (i < 5 || i === 6 || i === 7 || i >= 17 ? 500 : i) * 2 ** 20,
    treeWorkingSetBytes: 30 * 2 ** 20,
  })),
};

test('按采样起点对齐，剔除不完整样本、热身和结束后的空闲时间', () => {
  const report = summarize(config, progress, memory);
  assert.deepEqual(report.windows, [
    { from: 4, to: 10, samples: 4, rootMiB: 1, treeMiB: 8.5, peakMiB: 10, workingSetMiB: 30 },
    { from: 10, to: 16, samples: 6, rootMiB: 1, treeMiB: 13.5, peakMiB: 16, workingSetMiB: 30 },
  ]);
  assert.equal(report.overall.samples, 14);
});

test('拒绝未正常完成、计数异常和缺失后段的采样', () => {
  for (const key of ['done', 'replies', 'aborted', 'decoded', 'blobs', 'live']) {
    assert.throws(() => summarize(config, { ...progress, [key]: key === 'live' ? 1 : 0 }, memory), /计数/);
  }
  assert.throws(() => summarize(config, progress, { ...memory, trace: memory.trace.slice(0, 9) }), /采样/);
});

test('可选的 WebView2 分进程数据校验逐次采样的总量，按时间段分别计算中位数', () => {
  const trace = memory.trace.map(s => ({
    ...s, treePrivateBytes: s.rootPrivateBytes + 10 * 1048576,
    browserPrivateBytes: 1048576, rendererPrivateBytes: 2 * 1048576,
    gpuPrivateBytes: 3 * 1048576, otherPrivateBytes: 4 * 1048576,
  }));
  const result = summarize(config, progress, { ...memory, trace });
  assert.equal(result.windows[1].browserMiB, 1);
  assert.equal(result.windows[1].rendererMiB, 2);
  assert.equal(result.windows[1].gpuMiB, 3);
  assert.equal(result.windows[1].otherMiB, 4);
  trace[8].treePrivateBytes++;
  assert.throws(() => summarize(config, progress, { ...memory, trace }), /进程树/);
});

test('分组报告分别核对纯文本、读图、解码和静置阶段', () => {
  const blocks = ['warm', 'text', 'blob', 'decode', 'detach', 'blob', 'text', 'idle'].map((name, i) => ({
    name, start: start + 1000 + i * 20000, end: start + 21000 + i * 20000, rounds: i === 7 ? 0 : 1,
  }));
  const run = {
    ...progress, blocks, now: blocks.at(-1).end, reloads: 0, rounds: 7,
    replies: 21, aborted: 7, decoded: 27, blobs: 40,
  };
  const sample = { ...memory, trace: Array.from({ length: 162 }, (_, i) => ({
    ...memory.trace[2], elapsedMs: i * 1000, treePrivateBytes: i * 1048576,
  })) };
  const options = { seconds: 160, compare: true };
  const result = summarize(options, run, sample);
  assert.equal(result.windows.length, 8);
  assert.equal(result.windows[0].first5s, 3);
  assert.equal(result.windows.at(-1).last5s, 158);
  assert.throws(() => summarize(options, { ...run, blocks: blocks.slice(2) }, sample), /对照组/);
  assert.throws(() => summarize(options, { ...run, decoded: 45 }, sample), /计数/);
});

test('独立对照检查 600 轮工作量，分开统计等量取图和静置阶段', () => {
  const data = { ...memory, trace: Array.from({ length: 77 }, (_, i) => ({
    ...memory.trace[1], elapsedMs: i * 1000, treePrivateBytes: i * 1048576,
  })) };
  for (const [probe, calls, images] of [
    ['idle', 0, 0], ['ipc', 4800, 0], ['single', 4800, 4800], ['batch', 600, 4800],
  ]) {
    const options = { seconds: 75, probe };
    const run = { probe, rounds: 600, calls, images, chars: images * 100000, done: true,
      started: start + 1000, stopped: start + 61000, now: start + 76000 };
    const result = summarize(options, run, data);
    assert.equal(result.overall.samples, 60);
    assert.equal(result.first.treeMiB, 5.5);
    assert.equal(result.last.treeMiB, 55.5);
    assert.equal(result.idle.treeMiB, 70.5);
    assert.throws(() => summarize(options, { ...run, calls: calls + 1 }, data), /对照组/);
    assert.throws(() => summarize(options, { ...run, images: images + 1 }, data), /对照组/);
    assert.throws(() => summarize(options, { ...run, now: run.now - 2500 }, data), /对照组/);
  }
});
