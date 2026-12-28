import index from '../../assets/opening/j52/index.json';

// V5.2 is one continuous, silent H.264 track. File boundaries are random-access
// points in the supplied preview, not scene boundaries. Never switch players at a cut.
const urls = import.meta.glob<string>('../../assets/opening/j52/j52-*.mp4', { eager: true, query: '?url', import: 'default' });
export const duration = index.frames / index.fps;
const mime = 'video/mp4; codecs="' + index.codec + '"';
const parts = index.fragments.map(([frame, bytes], i) => ({
  url: urls['../../assets/opening/j52/j52-' + String(i + 1).padStart(2, '0') + '.mp4'],
  start: frame / index.fps, end: (index.fragments[i + 1]?.[0] ?? index.frames) / index.fps, bytes,
}));

// Keep the initialization and first 5 s for native looping. Read roughly 10 s
// ahead, and leave some decoder history at the playhead. Manual seeks take priority.
export function windowAt(time: number, playing: boolean) {
  const at = Math.max(0, Math.min(duration - .001, time));
  const current = parts.findIndex(p => p.end > at);
  const wanted = new Set([0, current]);
  if (playing) {
    for (let i = 1; i < parts.length; ++i) {
      const start = parts[i].start;
      if ((start >= at ? start - at : duration - at + start) < 10) wanted.add(i);
    }
  }
  // The last B-frames may need the following keyframe to drain the decoder.
  // A paused seek has no playback event to request it later.
  if (!playing && current + 1 < parts.length && parts[current].end - at < .75) wanted.add(current + 1);
  const keep = new Set(wanted);
  if (current > 0 && at - parts[current].start < 1.5) keep.add(current - 1);
  // Pausing the movie should not throw away an already buffered next scene.
  if (!playing && current + 1 < parts.length) keep.add(current + 1);
  return { current, wanted, keep };
}

async function readPart(i: number, signal: AbortSignal) {
  const part = parts[i];
  if (!part?.url) throw Error('缺少影片分片');
  // Custom WebView schemes may expose an opaque origin. Check the scheme
  // and authority of the resolved Vite URL against the current document.
  const base = new URL(location.href);
  const url = new URL(part.url, base);
  if (url.protocol !== base.protocol || url.host !== base.host) throw Error('影片必须来自游戏本地资源');
  const request = new AbortController();
  const cancel = () => request.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = window.setTimeout(cancel, 20000);
  try {
    const response = await window.fetch(url, {
      signal: request.signal, redirect: 'error', cache: import.meta.env.PROD ? 'force-cache' : 'default',
    });
    if (!response.ok) throw Error('影片分片请求失败');
    const data = await response.blob();
    if (data.size !== part.bytes) throw Error('影片分片不完整');
    return data;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

export type FilmSource = { sync: (active: boolean) => void; close: () => void };
export type ConnectFilm = (video: HTMLVideoElement, show: (url: string) => void, fail: () => void) => FilmSource;

export const connectFilm: ConnectFilm = (video, show, fail) => {
  const events = new AbortController();
  const options = { signal: events.signal };
  let active = true;
  let url = '';
  let media: MediaSource | undefined;
  let buffer: SourceBuffer | undefined;
  let reading: { i: number; abort: AbortController } | undefined;
  let retry = 0;
  let retryTimer = 0;

  function attach(data: MediaSource | Blob) {
    url = URL.createObjectURL(data);
    show(url);
  }
  function close() {
    events.abort();
    clearTimeout(retryTimer);
    reading?.abort.abort();
    if (url) URL.revokeObjectURL(url);
  }
  // A browser without MediaSource can play the same bytes as a regular MP4.
  // Keep native Blob parts instead of allocating a second full-length JS buffer.
  async function compatible() {
    const files: Blob[] = [];
    try {
      for (let i = 0; i < parts.length; ++i) {
        if (events.signal.aborted) return;
        files.push(await readPart(i, events.signal));
      }
      if (!events.signal.aborted) attach(new Blob(files, { type: 'video/mp4' }));
    } catch {
      if (!events.signal.aborted) fail();
    }
  }
  async function append(i: number) {
    const abort = new AbortController();
    reading = { i, abort };
    try {
      const data = await readPart(i, abort.signal);
      const bytes = await data.arrayBuffer();
      if (abort.signal.aborted || !buffer || events.signal.aborted) return;
      retry = 0;
      buffer.appendBuffer(bytes);
    } catch {
      if (abort.signal.aborted || events.signal.aborted) return;
      if (retry++ === 0) {
        retryTimer = window.setTimeout(() => { retryTimer = 0; pump(); }, 400);
      } else fail();
    } finally {
      if (reading?.abort === abort) reading = undefined;
    }
  }
  function present(ranges: TimeRanges, i: number) {
    const p = parts[i];
    for (let r = 0; r < ranges.length; ++r) {
      if (ranges.start(r) <= p.start + .005 && ranges.end(r) >= p.end - .005) return true;
    }
    return false;
  }
  function pump() {
    if (!buffer || !media || media.readyState === 'closed' || events.signal.aborted || buffer.updating) return;
    const { current, wanted, keep } = windowAt(video.currentTime, !video.paused);
    if (reading && (!active || !wanted.has(reading.i))) {
      reading.abort.abort();
      reading = undefined;
      retry = 0;
    }
    if (!active || reading || retryTimer) return;
    const ranges = buffer.buffered;
    for (const i of wanted) {
      if (!present(ranges, i)) {
        void append(i);
        return;
      }
    }
    for (let i = 1; i < parts.length; ++i) {
      if (keep.has(i) || !present(ranges, i)) continue;
      // Use a sub-frame tolerance so timestamp rounding cannot remove the next IDR.
      buffer.remove(parts[i].start - .005, parts[i].end - .005);
      return;
    }
    if (current === parts.length - 1 && media.readyState === 'open') media.endOfStream();
  }
  function open() {
    if (!media || events.signal.aborted) return;
    try {
      media.duration = duration;
      buffer = media.addSourceBuffer(mime);
      buffer.addEventListener('updateend', pump, options);
      buffer.addEventListener('error', fail, options);
      for (const event of ['playing', 'timeupdate', 'seeking', 'seeked', 'waiting', 'play', 'pause']) {
        video.addEventListener(event, pump, options);
      }
      pump();
    } catch {
      URL.revokeObjectURL(url);
      media = undefined;
      void compatible();
    }
  }
  if (typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(mime)) {
    media = new MediaSource();
    media.addEventListener('sourceopen', open, { ...options, once: true });
    attach(media);
  } else void compatible();
  return { sync(value) { active = value; pump(); }, close };
};
