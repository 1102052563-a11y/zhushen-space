import { useMemo, useSyncExternalStore } from 'react';
import type { StoryImage } from '../systems/narrativeHtml';
import { useImageViewer } from '../store/imageViewerStore';
import { sqlite } from './sqlite';

type Images = { images?: StoryImage[]; inputImages?: string[] };

/** 异步写入回执只能替换仍然一致的图片，保留写入期间的编辑、删楼和重新生图。 */
export function replaceSavedImages<T extends Images>(rows: T[], saved: ReadonlyMap<string, string>): T[] {
  if (!saved.size) return rows;
  let next = rows;
  rows.forEach((row, i) => {
    const images = Array.isArray(row.images) && row.images.some(image => saved.has(image?.url))
      ? row.images.map(image => {
        const token = saved.get(image?.url);
        return token ? { ...image, url: token } : image;
      }) : row.images;
    const inputs = Array.isArray(row.inputImages) && row.inputImages.some(url => saved.has(url))
      ? row.inputImages.map(url => saved.get(url) ?? url) : row.inputImages;
    if (images === row.images && inputs === row.inputImages) return;
    if (next === rows) next = rows.slice();
    const updated = { ...row };
    if (images !== row.images) updated.images = images;
    if (inputs !== row.inputImages) updated.inputImages = inputs;
    next[i] = updated;
  });
  return next;
}

export function isStoryImageToken(url: unknown): url is `lunhui-img:v1:${string}` {
  return typeof url === 'string' && url.startsWith('lunhui-img:v1:');
}

function placeholder(label: string) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="128" viewBox="0 0 320 128">'
    + '<rect width="320" height="128" rx="10" fill="#101923"/>'
    + '<text x="160" y="69" fill="#98abbc" font-size="14" text-anchor="middle">' + label + '</text></svg>';
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const loading = placeholder('正在读取本机图片…');
const failed = placeholder('图片读取失败');

export function isStoryImagePlaceholder(url: unknown): boolean {
  return url === loading || url === failed;
}

function isImageData(value: unknown): boolean {
  return typeof value === 'string' && /^data:image\/[a-z0-9.+-]+(?:;[^,\r\n]{1,1024})?,[\s\S]/i.test(value);
}

// 图片路径来自本机、网页或导入的旧档。会话句柄和非图片 data URL 绝不交给浏览器加载。
export function storyImageSrc(url: unknown): string {
  if (isStoryImageToken(url)) return loading;
  if (typeof url !== 'string') return failed;
  if (isImageData(url)) return url;
  if (!url.trim() || /\p{Cc}/u.test(url)) return failed;
  const scheme = url.trimStart().match(/^([a-z][a-z0-9+.-]*):/i)?.[1];
  return !scheme || /^(https?|blob)$/i.test(scheme) ? url : failed;
}

type Result = { url: string } | { error: Error };
type Listener = (result: Result) => void;
type ImageReply = { url: string } | { error: string };

// 一个楼层更新异常时，同一张图的其他订阅、同批其余楼层和后续读图仍须完成。
function notifyAll<T extends unknown[]>(listeners: Set<(...args: T) => void>, ...args: T) {
  for (const notify of listeners) {
    try { notify(...args); }
    catch (error) { console.error('[本机图片] 通知订阅者失败', error); }
  }
}

function parseImage(reply: ImageReply): Result {
  if (reply && typeof reply === 'object') {
    if ('error' in reply && typeof reply.error === 'string') return { error: new Error(reply.error) };
    if ('url' in reply && isImageData(reply.url)) return { url: reply.url };
  }
  return { error: new Error('本机图片数据无效') };
}

// 同轮挂载的不同楼层合并读取，SQLite 始终只投递一批。滚出视口即可撤销未发出的任务。
// 同一个 token 的各楼层和导出共享在途请求，完成后这里不再保留图片。
const BATCH_LIMIT = 8;
const requests = new Map<string, Set<Listener>>();
let current: Set<Listener>[] | undefined;

async function pump() {
  current = [];
  await Promise.resolve();
  while (requests.size) {
    const tokens: string[] = [];
    current = [];
    for (const [token, listeners] of requests) {
      tokens.push(token);
      current.push(listeners);
      if (tokens.length === BATCH_LIMIT) break;
    }
    let results: Result[];
    try {
      const replies = tokens.length === 1
        ? [{ url: await sqlite<string>({ op: 'storyImage', token: tokens[0] }) }]
        : await sqlite<ImageReply[]>({ op: 'storyImages', tokens });
      if (!Array.isArray(replies) || !replies.length || replies.length > tokens.length) {
        throw new Error('本机图片批量读取结果无效');
      }
      results = replies.map(parseImage);
    } catch (error) {
      results = tokens.map(() => ({ error: error instanceof Error ? error : new Error('本机图片读取失败') }));
    }
    // 原生端达到字节预算时只返回连续前缀。仍有人等待的后续项保持原有排队顺序。
    for (let i = 0; i < tokens.length; i++) {
      const listeners = current[i];
      if (i < results.length || !listeners.size) requests.delete(tokens[i]);
      if (i < results.length) notifyAll(listeners, results[i]);
    }
  }
  current = undefined;
}

function request(token: string, notify: Listener) {
  let listeners = requests.get(token);
  if (!listeners) {
    listeners = new Set();
    requests.set(token, listeners);
  }
  listeners.add(notify);
  if (!current) void pump();
  return () => {
    listeners.delete(notify);
    if (!listeners.size && !current?.includes(listeners) && requests.get(token) === listeners) requests.delete(token);
  };
}

// data URL 直接插入 innerHTML 会让每份正文都再携带整段 base64。
// 仅大幅位图转成短的临时地址，SVG、旧编码或不支持 Blob 的环境仍用原图。
function displayUrl(data: string): string {
  if (data.length < 64 * 1024 || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof URL.revokeObjectURL !== 'function') return data;
  const header = /^data:(image\/(?:png|jpe?g|webp|gif|avif|bmp));base64,/i.exec(data);
  if (!header || /[\t\n\r\f ]/.test(data)) return data; // 旧格式中的换行会打断分段边界
  try {
    // 以 4 的倍数分段，避免超大图片再分配一份等长的二进制字符串。
    const chunks: Blob[] = [];
    const step = 128 * 1024;
    for (let i = header[0].length; i < data.length; i += step) {
      const raw = atob(data.slice(i, i + step));
      const bytes = new Uint8Array(raw.length);
      for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j);
      if (!chunks.length && i + step >= data.length) {
        return URL.createObjectURL(new Blob([bytes], { type: header[1] }));
      }
      chunks.push(new Blob([bytes]));
    }
    return URL.createObjectURL(new Blob(chunks, { type: header[1] }));
  } catch { return data; }
}

// 按本机数据库会话签发的 token 共享。楼层和灯箱共用地址，导出从不读取这里的显示地址。
const mounted = new Map<string, { url: string; refs: number }>();

function retain(token: string, data?: string): string | undefined {
  let image = mounted.get(token);
  if (!image && data) {
    image = { url: displayUrl(data), refs: 0 };
    mounted.set(token, image);
  }
  if (!image) return;
  image.refs++;
  return image.url;
}

function release(token: string, handoff = true) {
  const image = mounted.get(token);
  if (!image || --image.refs > 0) return;
  const { url } = image;
  if (url.startsWith('blob:')) {
    if (useImageViewer.getState().src === url) {
      // 灯箱接管最后一份引用。滚回原楼层时仍能复用，换图或关闭后归还。
      image.refs++;
      const stop = useImageViewer.subscribe(({ src }) => {
        if (src === url) return;
        stop();
        release(token, false);
      });
      return;
    }
    if (handoff) {
      // 同一次 React 提交会先退订再订阅，给未变的图一次交接机会。
      // 最迟下一微任务归还，不延迟撤销排队中的读图。
      image.refs++;
      queueMicrotask(() => release(token, false));
      return;
    }
    URL.revokeObjectURL(url);
  }
  mounted.delete(token);
}

function collect(message: Images, tokens: Set<string>) {
  if (Array.isArray(message?.images)) {
    for (const image of message.images) if (isStoryImageToken(image?.url)) tokens.add(image.url);
  }
  if (Array.isArray(message?.inputImages)) {
    for (const url of message.inputImages) if (isStoryImageToken(url)) tokens.add(url);
  }
}

function replaceImages<T>(message: T, resolve: (token: string) => string): T {
  const { images, inputImages } = (message ?? {}) as Images;
  const story = Array.isArray(images) && images.some(image => isStoryImageToken(image?.url));
  const input = Array.isArray(inputImages) && inputImages.some(isStoryImageToken);
  if (!story && !input) return message;
  return {
    ...message,
    ...(story && { images: images.map(image => isStoryImageToken(image?.url) ? { ...image, url: resolve(image.url) } : image) }),
    ...(input && { inputImages: inputImages.map(url => isStoryImageToken(url) ? resolve(url) : url) }),
  };
}

/** 导出前按 token 去重还原。任意一张失败都拒绝整个操作，不导出句柄或占位图。 */
export async function materializeStoryImages<T>(messages: T[]): Promise<T[]> {
  const tokens = new Set<string>();
  for (const message of messages) collect(message as Images, tokens);
  if (!tokens.size) return messages;
  const urls = new Map<string, string>();
  for (const token of tokens) {
    const url = await new Promise<string>((resolve, reject) => {
      request(token, result => 'url' in result ? resolve(result.url) : reject(result.error));
    });
    urls.set(token, url);
  }
  return messages.map(message => replaceImages(message, token => urls.get(token)!));
}

const noop = () => {};
const noSubscription = () => noop;
const noImages = { images: undefined, inputImages: undefined, error: null };
const emptyView = { getSnapshot: () => noImages, subscribe: noSubscription, retry: noop };

/** 每个已挂载楼层持有自己的快照。订阅前只提供小占位图，卸载后丢弃已完成和在途的引用。 */
export function storyImageView({ images, inputImages }: Images) {
  if (!Array.isArray(images)) images = undefined;
  if (!Array.isArray(inputImages)) inputImages = undefined;
  if (!images && !inputImages) return emptyView;
  // 旧档图片也可直接打开灯箱，预先过滤危险地址。正常数组沿用原引用。
  const safe = (url: string) => isStoryImageToken(url) ? url : storyImageSrc(url);
  if (Array.isArray(inputImages) && inputImages.some(url => safe(url) !== url)) inputImages = inputImages.map(safe);
  if (Array.isArray(images) && images.some(image => safe(image?.url) !== image?.url)) {
    images = images.map(image => ({ ...image, url: safe(image?.url) }));
  }
  const source = { images, inputImages };
  const tokens = new Set<string>();
  collect(source, tokens);
  if (!tokens.size) {
    const snapshot = { ...source, error: null };
    return { getSnapshot: () => snapshot, subscribe: noSubscription, retry: noop };
  }
  const urls = new Map<string, string | null>();
  const subscribers = new Set<() => void>();
  const waiting = new Set<string>();
  let stop: (() => void) | undefined;

  function read() {
    const data = replaceImages(source, token => urls.get(token) === null ? failed : urls.get(token) ?? loading);
    const error = [...urls.values()].includes(null) ? '部分本机图片读取失败' : null;
    return { ...data, error };
  }
  let snapshot = read();

  function update() {
    snapshot = read();
    notifyAll(subscribers);
  }

  // 每楼至多一项进入 SQLite 队列，防止一个多图楼层阻塞其他楼层的第一张图。
  function loadNext() {
    if (stop) return;
    for (const token of waiting) {
      waiting.delete(token);
      const url = retain(token);
      if (url) { urls.set(token, url); continue; }
      stop = request(token, result => {
        stop = undefined;
        urls.set(token, 'url' in result ? retain(token, result.url)! : null);
        loadNext();
        update();
      });
      break;
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      // 同一回调也能有两个独立的订阅，退订函数只能撤销自己的一份。
      const subscriber = () => notify();
      subscribers.add(subscriber);
      if (subscribers.size === 1) {
        for (const token of tokens) {
          const url = retain(token);
          if (url) urls.set(token, url);
          else waiting.add(token);
        }
        loadNext();
        if (urls.size) update();
      }
      return () => {
        if (!subscribers.delete(subscriber) || subscribers.size) return;
        stop?.();
        stop = undefined;
        waiting.clear();
        for (const [token, url] of urls) if (url) release(token);
        urls.clear();
        snapshot = read();
      };
    },
    retry() {
      if (!subscribers.size || !snapshot.error) return;
      for (const [token, url] of urls) {
        if (url !== null) continue;
        urls.delete(token);
        waiting.add(token);
      }
      loadNext();
      update();
    },
  };
}

export function useStoryImages({ images, inputImages }: Images) {
  const view = useMemo(() => storyImageView({ images, inputImages }), [images, inputImages]);
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  return { ...snapshot, retry: view.retry };
}
