import { sqlite } from '../../src/platform/sqlite';
import { isStoryImageToken } from '../../src/platform/storyImages';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// 每次独立建库、启动，控制数据库内容、时间和任务数。只读取数据，跳过 Blob 和显示。
export async function runProbe(probe, budget, rows, status) {
  const tokens = rows.flatMap(row => row.images?.map(image => image.url) ?? []);
  if (tokens.length !== 48 || new Set(tokens).size !== 48 || !tokens.every(isStoryImageToken)) {
    throw new Error('对照组图片数据不完整');
  }
  const rounds = (budget - 15000) / 100;
  const started = Date.now();
  const clock = performance.now();
  const times = [];
  let calls = 0, chars = 0, images = 0;
  const request = command => { calls++; return sqlite(command); };
  function verify(url) {
    if (typeof url !== 'string' || !url.startsWith('data:image/png;base64,')) throw new Error('对照组读图失败');
    chars += url.length;
    images++;
  }
  for (let i = 0; i < rounds; i++) {
    const start = performance.now();
    const index = (i % 6) * 8;
    const page = tokens.slice(index, index + 8);
    if (probe === 'ipc') {
      for (let j = 0; j < 8; j++) {
        const info = await request({ op: 'info' });
        if (info.messages !== 10000) throw new Error('测试楼层数不符');
      }
    } else if (probe === 'single') {
      for (const token of page) verify(await request({ op: 'storyImage', token }));
    } else if (probe === 'batch') {
      const urls = await request({ op: 'storyImages', tokens: page });
      if (!Array.isArray(urls) || urls.length !== page.length) throw new Error('对照图片必须在一批内返回');
      for (const entry of urls) verify(entry?.url);
    }
    times.push(performance.now() - start);
    if (i % 10 === 0) status.textContent = '测试进度 · ' + probe + ' · ' + i + ' / ' + rounds;
    const delay = clock + (i + 1) * 100 - performance.now();
    if (delay > 0) await pause(Math.ceil(delay));
  }
  const stopped = Date.now();
  status.textContent = '测试进度 · ' + probe + ' · 静置 15 秒';
  await pause(15000);
  times.sort((a, b) => a - b);
  const percentile = q => +times[Math.ceil(times.length * q) - 1].toFixed(2);
  const preview = { done: true, probe, rounds, started, stopped, now: Date.now(), calls, chars, images,
    medianMs: percentile(0.5), p95Ms: percentile(0.95) };
  await sqlite({ op: 'slotPut', slot: { id: 'soak-progress', preview, data: { stores: {} } } });
  status.textContent = '已完成 · ' + probe + ' · ' + rounds + ' 轮 · ' + calls + ' 次请求 · ' + images + ' 张图';
}
