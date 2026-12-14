/* global __SOAK_ID__, __SOAK_SECONDS__, __COMPARE__, __PROBE__ */
import { sqlite } from '../../src/platform/sqlite';
import { isStoryImageToken, storyImageView } from '../../src/platform/storyImages';
import { useImageViewer } from '../../src/store/imageViewerStore';
import { readMessageWindow } from '../../src/systems/messageWindow';
import { readNarrativeStream } from '../../src/systems/narrativeStream';
import { runProbe } from './probe.js';

const size = 10_000;
const status = document.querySelector('#status');
const photos = document.querySelector('#photos');
const id = 'soak-base';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (ok, text) => { if (!ok) throw new Error(text); };
const progress = { rounds: 0, reloads: 0, started: 0, continuous: 0, decoded: 0, replies: 0, aborted: 0, blobs: 0 };
let mode = 'decode';
const live = new Set();
const create = URL.createObjectURL.bind(URL);
const revoke = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = blob => {
  const url = create(blob);
  live.add(url);
  progress.blobs++;
  return url;
};
URL.revokeObjectURL = url => { live.delete(url); revoke(url); };

// 48 张确定性噪声位图，每张都超过真实故事图的 Blob 门槛。
function bitmap(seed) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const data = ctx.createImageData(width, height);
  for (let i = 0; i < data.data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
  }
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL();
}

async function seed() {
  const messages = Array.from({ length: size }, (_, i) => ({
    id: i + 1, role: i % 2 ? 'assistant' : 'user',
    content: '楼层 ' + (i + 1) + '。' + '这是独立的对话分页、读档和持续写入测试。'.repeat(5),
    ...(i < 96 && i % 2 && { images: [{ url: bitmap(i) }] }),
  }));
  await sqlite({ op: 'migrationBegin' });
  await sqlite({ op: 'migrationCommit', slots: 0, messages, archive: [], states: {} });
  const { version } = await readMessageWindow();
  await sqlite({ op: 'slotPutLive', expected: version, embedUndo: false,
    slot: { id, name: id, preview: { turn: 0 }, data: { stores: {}, messages: [] } } });
}

async function mount(row) {
  check(isStoryImageToken(row.images[0].url), '未取得图片句柄');
  const view = storyImageView(row);
  let stop, timer, img;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('读图或解码超时')), 15000);
  });
  try {
    const ready = new Promise((resolve, reject) => {
      stop = view.subscribe(() => {
        const { images, error } = view.getSnapshot();
        if (error) reject(new Error(error));
        else if (images[0].url.startsWith('blob:')) resolve(images[0].url);
      });
    });
    const url = await Promise.race([ready, timeout]);
    if (mode === 'blob') return { url, remove: stop };
    img = new Image();
    img.src = url;
    photos.append(img);
    await Promise.race([img.decode(), timeout]);
    check(img.naturalWidth === 160 && img.naturalHeight === 160, '位图解码异常');
    progress.decoded++;
    return { url, remove() {
      if (mode === 'detach') img.removeAttribute('src');
      img.remove();
      stop();
    } };
  } catch (e) {
    img?.remove();
    stop?.();
    throw e;
  } finally { clearTimeout(timer); }
}

async function browse(rows) {
  const images = rows.filter(row => row.images);
  check(images.length === 8, '配图数量不符');
  const results = await Promise.allSettled(images.map(mount));
  const views = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const failed = results.find(r => r.status === 'rejected');
  let again;
  try {
    if (failed) throw failed.reason;
    const url = views[0].url;
    useImageViewer.getState().open(url);
    for (const view of views) view.remove();
    views.length = 0;
    await pause(5);
    again = await mount(images[0]);
    check(url === again.url && live.has(url), '灯箱中的原图未被复用');
  } finally {
    useImageViewer.getState().close();
    again?.remove();
    for (const view of views) view.remove();
  }
  await pause(10);
  check(live.size === 0, '存在未回收的 Blob 地址');
}

// 在本机拼接带多字节分片的 SSE，走游戏正文解码、预览、停止和结束标记处理。
async function reply(number, interrupt) {
  const controller = new AbortController();
  const pieces = Array.from({ length: 64 }, (_, i) => '模拟回复 ' + number + ' 的第 ' + i + ' 段正文。');
  const encoder = new TextEncoder();
  let released = false;
  const body = new ReadableStream({
    async start(source) {
      for (let i = 0; i < pieces.length; i++) {
        const line = encoder.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: pieces[i] } }] }) + '\n\n');
        source.enqueue(line.slice(0, -8));
        source.enqueue(line.slice(-8));
        if (i === 7) {
          await pause(12);
          if (released) return;
        }
      }
      source.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
    cancel() { released = true; },
  });
  let preview = '';
  const result = await readNarrativeStream(body, 'openai', controller.signal, text => {
    preview = text;
    if (interrupt) controller.abort();
  });
  check(released && !body.locked && preview && result.aborted === interrupt, '流式连接或预览异常');
  check(result.accumulated === (interrupt ? preview : pieces.join('')), '流式正文不符');
  if (interrupt) progress.aborted++;
  else progress.replies++;
  return result.accumulated;
}

async function round() {
  const head = await sqlite({ op: 'slotRestoreHead', id });
  const { version } = await readMessageWindow({ limit: 1 });
  await sqlite({ op: 'restoreSlot', id, token: head.token, expected: version, changes: {} });
  const page = await readMessageWindow({ start: progress.rounds % 6 * 16, limit: 16 });
  check(page.total === size && page.userCount === size / 2, '读档后对话数量不符');
  if (mode === 'text') await pause(15);
  else await browse(page.rows);
  const found = await readMessageWindow({ query: '楼层 9876。', limit: 8, expected: page.version });
  check(found.match === 9875, '历史检索未命中');
  const tail = await readMessageWindow({ expected: page.version });
  let expected = tail.version;
  await reply(0, true);
  for (let i = 1; i <= 3; i++) {
    const content = await reply(progress.rounds * 3 + i, false);
    const put = [{ id: size + i, role: 'assistant', content }];
    const result = await sqlite({ op: 'messagesPatchTail', expected, firstId: tail.rows[0].id, put, remove: [] });
    expected = result.version;
    const saved = await readMessageWindow({ expected, limit: 1 });
    check(saved.total === size + i && saved.rows[0].content === content, '写入尾页后正文不符');
  }
  progress.rounds++;
}

async function record(done) {
  const now = Date.now();
  const elapsed = Math.round((now - progress.started) / 1000);
  await sqlite({ op: 'slotPut', slot: { id: 'soak-progress', preview: { ...progress, now, done, live: live.size },
    data: { stores: {} } } });
  status.textContent = (done ? '已完成' : '测试进度') + ' · ' + elapsed + ' 秒 · ' + progress.rounds + ' 轮读档\n'
    + progress.replies + ' 次回复 · ' + progress.aborted + ' 次停止 · ' + progress.decoded + ' 次解码\n'
    + progress.reloads + ' 次刷新 · 未回收图片地址 ' + live.size;
}

async function run() {
  const info = await sqlite({ op: 'info', startup: true });
  check(/^app\.zhushen\.lunhui\.soak[a-f0-9]{16}$/.test(__SOAK_ID__) &&
    info.path.replaceAll('\\', '/').endsWith('/' + __SOAK_ID__ + '/game.sqlite3'), '非隔离数据库，已停止');
  const resume = sessionStorage.getItem(__SOAK_ID__);
  sessionStorage.removeItem(__SOAK_ID__);
  if (resume) {
    Object.assign(progress, JSON.parse(resume));
    check(info.migrated && info.messages === size + 3 && info.slots === 2, '刷新后的测试档不完整');
  } else {
    check(!info.migrated && !info.messages && !info.slots && !info.states && !info.archive, '测试目录已有数据，请重新构建');
    status.textContent = '正在建立万楼测试档…';
    await seed();
    progress.started = Date.now();
  }
  // 先覆盖页面重载，随后固定在同一页面上连续运行，不用刷新掩盖内存增长。
  const budget = __SOAK_SECONDS__ * 1000;
  if (__PROBE__) {
    const page = await readMessageWindow({ start: 0, limit: 96 });
    return runProbe(__PROBE__, budget, page.rows, status);
  }
  if (__COMPARE__) {
    // 同一客户端、同一份快照，不刷新。两段纯文本和两段读图包围解码实验。
    const modes = ['warm', 'text', 'blob', 'decode', 'detach', 'blob', 'text', 'idle'];
    progress.continuous = progress.started;
    progress.blocks = [];
    for (const name of modes) {
      mode = name;
      const end = progress.started + (progress.blocks.length + 1) * budget / modes.length;
      const block = { name, start: Date.now(), before: progress.rounds };
      while (Date.now() < end) {
        if (name === 'idle') await pause(250);
        else {
          await round();
          await record(false);
        }
      }
      progress.blocks.push({ ...block, end: Date.now(), rounds: progress.rounds - block.before });
    }
    await record(true);
    return;
  }
  do {
    if (!progress.continuous && (progress.reloads >= 10 || Date.now() - progress.started >= budget / 5)) {
      progress.continuous = Date.now();
    }
    await round();
    const elapsed = Date.now() - progress.started;
    await record(elapsed >= budget);
    if (elapsed >= budget) return;
    if (!progress.continuous && progress.rounds % 3 === 0) {
      progress.reloads++;
      sessionStorage.setItem(__SOAK_ID__, JSON.stringify(progress));
      location.reload();
      return;
    }
  } while (true);
}
run().catch(e => { status.textContent = '测试失败 · 第 ' + (progress.rounds + 1) + ' 轮 · ' + String(e); });
