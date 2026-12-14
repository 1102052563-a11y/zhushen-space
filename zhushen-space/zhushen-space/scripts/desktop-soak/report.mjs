import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

function median(bytes) {
  const sorted = [...bytes].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

const mib = bytes => +(bytes / 1048576).toFixed(2);

// 用同一进程树的完整样本比较首尾，避免把启动时的空页面当作基线。
export function summarize({ seconds, compare, probe }, progress, memory) {
  const { started, continuous, now, rounds, replies, aborted, decoded, blobs, live, reloads, done } = progress;
  const blocks = compare ? progress.blocks : [];
  if (compare && (blocks?.map(b => b.name).join() !== 'warm,text,blob,decode,detach,blob,text,idle' ||
      blocks.some(b => b.end <= b.start || (b.name === 'idle' ? b.rounds !== 0 : b.rounds <= 0)) ||
      blocks.reduce((sum, b) => sum + b.rounds, 0) !== rounds)) throw new Error('对照组轮次不完整');
  const operations = name => blocks.reduce((sum, b) => sum + (b.name === name ? b.rounds : 0), 0);
  const withBlobs = rounds - operations('text');
  const withDecode = withBlobs - operations('blob');
  if (probe) {
    const { calls, images, chars, stopped } = progress;
    const perRound = { idle: 0, ipc: 8, single: 8, batch: 1 }[probe];
    const reads = probe === 'single' || probe === 'batch';
    if (!done || probe !== progress.probe || rounds !== (seconds - 15) * 10 ||
        calls !== perRound * rounds || images !== (reads ? rounds * 8 : 0) ||
        !(reads ? chars > 0 : chars === 0) || !(stopped - started >= (seconds - 15) * 1000 - 20) ||
        !(now - stopped >= 14950)) throw new Error('独立对照组的计数或时长异常');
  } else if (!done || !(now - started >= seconds * 1000) || !(rounds > 0) || live !== 0 ||
      replies !== rounds * 3 || aborted !== rounds || decoded !== withDecode * 9 || blobs !== withBlobs * 8) {
    throw new Error('测试未结束或读档、回复、解码、释放计数不一致');
  }
  const offset = started - Date.parse(memory.startedUtc);
  const end = now - started;
  const warm = probe ? 0 : Math.max(continuous - started, Math.min(end / 4, 60000));
  const trace = memory.trace;
  if ((!probe && !continuous) || !Number.isFinite(offset) || !trace?.length || offset + warm < trace[0].elapsedMs ||
      offset + end > trace.at(-1).elapsedMs + memory.intervalMs * 2 || warm >= end) {
    throw new Error('采样未覆盖同页运行区间，请检查内存日志、客户端和系统时钟');
  }
  const usable = trace.filter(s => !s.skipped && s.processCount > 1);
  const roles = ['browser', 'renderer', 'gpu', 'other'];
  const hasRoles = usable.some(s => s.browserPrivateBytes != null);
  if (hasRoles && usable.some(s => roles.reduce((n, key) => n + s[key + 'PrivateBytes'],
      s.rootPrivateBytes) !== s.treePrivateBytes)) throw new Error('分进程采样与进程树统计不符');
  const stats = (from, to) => {
    const window = usable.filter(s => s.elapsedMs >= offset + from && s.elapsedMs < offset + to);
    if (!window.length) throw new Error('区间内没有完整的客户端进程树样本');
    return {
      from: Math.round(from / 1000), to: Math.round(to / 1000), samples: window.length,
      rootMiB: mib(median(window.map(s => s.rootPrivateBytes))),
      treeMiB: mib(median(window.map(s => s.treePrivateBytes))),
      peakMiB: mib(window.reduce((acc, s) => Math.max(acc, s.treePrivateBytes), 0)),
      workingSetMiB: mib(median(window.map(s => s.treeWorkingSetBytes))),
      ...(hasRoles && Object.fromEntries(roles.map(key => [
        key + 'MiB', mib(median(window.map(s => s[key + 'PrivateBytes']))),
      ]))),
    };
  };
  if (probe) {
    const { calls, chars, images, medianMs, p95Ms, stopped } = progress;
    const active = stopped - started;
    return {
      probe, rounds, calls, images, chars, medianMs, p95Ms, activeMs: active,
      maxGapMs: memory.maxGapMs, incompleteSamples: memory.incompleteSamples,
      overall: stats(0, active), first: stats(0, 10000), last: stats(active - 10000, active),
      idle: stats(end - 10000, end),
    };
  }
  const count = Math.max(2, Math.min(12, Math.round((end - warm) / 60000)));
  const step = (end - warm) / count;
  return {
    seconds: end / 1000, continuousSeconds: (now - continuous) / 1000,
    rounds, replies, aborted, decoded, blobs, live, reloads,
    maxGapMs: memory.maxGapMs, incompleteSamples: memory.incompleteSamples,
    overall: stats(0, end),
    windows: compare ? blocks.map(b => {
      const from = b.start - started, to = b.end - started;
      return {
        mode: b.name, rounds: b.rounds, ...stats(from, to),
        first5s: stats(from, from + 5000).treeMiB, last5s: stats(to - 5000, to).treeMiB,
      };
    }) : Array.from({ length: count }, (_, i) => stats(warm + step * i, warm + step * (i + 1))),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.argv[2]) throw new Error('请提供 perf:soak 输出的测试目录');
  const dir = resolve(process.argv[2]);
  const config = JSON.parse(readFileSync(join(dir, 'run.json')));
  if (!/^app\.zhushen\.lunhui\.soak[a-f0-9]{16}$/.test(config.identifier)) throw new Error('无效测试目录');
  const memory = JSON.parse(readFileSync(join(dir, 'memory.json')));
  const file = join(process.env.LOCALAPPDATA, config.identifier, 'game.sqlite3');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db.prepare("SELECT meta FROM slots WHERE id = 'soak-progress'").get();
    const count = db.prepare('SELECT count(*) AS n FROM messages').get().n;
    if (!row || count !== (config.probe ? 10000 : 10003)) throw new Error('测试档最终楼层数或进度异常');
    console.log(JSON.stringify(summarize(config, JSON.parse(row.meta).preview, memory), null, 2));
  } finally { db.close(); }
}
