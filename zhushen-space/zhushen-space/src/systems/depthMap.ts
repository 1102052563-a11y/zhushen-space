/**
 * 深度图生成 + 缓存（供全息卡 2.5D 深度视差用）。
 * 图入 → 深度图出：POST 到玩家配置的深度端点（自建 Depth Anything / 走生图网关）。
 * 生成一次缓存进 IndexedDB（drpg-depth，按图片内容 hash 做 key），同一张立绘只算一次。
 *
 * 端点约定（尽量宽松兼容）：
 *   请求  POST depthUrl  { image: "<base64(不含 data: 前缀)>" }   （带 depthKey 时加 Authorization: Bearer）
 *   响应  ① Content-Type: image/*      → 直接当深度图
 *        ② JSON { depth|image|output|url|data: "<dataURL|base64|http url>" } → 取出为深度图
 * 失败/未配置 → 返回 null（调用方回退平面图，不崩）。
 */
import { useImageGen } from '../store/imageGenStore';
import { modelFetch } from '../platform/network';
import { failureMessage, httpFailureMessage, reportGenerationFailure } from './generationDiagnostics';
import { localDepth, type DepthProgress } from './depthLocal';
export type { DepthProgress };

/* ── IndexedDB 迷你缓存 ── */
const DB = 'drpg-depth', STORE = 'depth';
let dbP: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (dbP) return dbP;
  dbP = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbP;
}
async function idbGet(key: string): Promise<string | null> {
  try {
    const d = await db();
    return await new Promise((res) => {
      const rq = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      rq.onsuccess = () => res((rq.result as string) ?? null);
      rq.onerror = () => res(null);
    });
  } catch { return null; }
}
async function idbPut(key: string, val: string): Promise<void> {
  try {
    const d = await db();
    await new Promise<void>((res) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => res(); tx.onerror = () => res();
    });
  } catch { /* 缓存失败无所谓 */ }
}

/* 快速内容 hash（djb2，取首尾+长度采样，避免对超大 dataURL 全量哈希） */
function hashImg(s: string): string {
  const sample = s.length > 4096 ? s.slice(0, 2048) + s.slice(-2048) + s.length : s;
  let h = 5381;
  for (let i = 0; i < sample.length; i++) h = ((h << 5) + h + sample.charCodeAt(i)) | 0;
  return 'd' + (h >>> 0).toString(36) + '_' + s.length.toString(36);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error ?? new Error('无法读取深度图文件'));
    fr.readAsDataURL(blob);
  });
}

type DepthResult = { data?: string; status?: number; failed?: boolean };

// 错误页有时会原样回显 image 参数或返回签名下载链接。只留文字，不保存图片和链接。
function depthErrorText(text: string) {
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) return '〔已省略二进制数据〕';
  return text.replace(/("(?:depth|image|output|url|data|b64_json)"\s*:\s*)(?:"[^"]*(?:"|$)|\[[^\]]*(?:\]|$))/gi, '$1"〔已省略图像字段〕"')
    .replace(/data:image\/[^\s,]+,[^\s"']+|https?:\/\/[^\s"']+/gi, '〔已省略链接〕')
    .replace(/[a-z0-9+/]{64,}={0,2}/gi, '〔已省略编码数据〕');
}

// 下载源图、生成、下载结果各自独立记录。下载时不转发深度服务的密钥。
async function depthRequest(label: string, url: string, key: string, image?: string, test = false, model?: string): Promise<DepthResult> {
  let status: number | undefined;
  let reply = '';
  const secrets = [key, url, ...(image ? [image] : [])];
  try {
    const res = await modelFetch(url, image === undefined ? undefined : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify({ image }),
    });
    status = res.status;
    const ct = res.headers.get('content-type')?.toLowerCase() || '';
    const binary = /^(?:image\/|audio\/|video\/|application\/(?:octet-stream|zip))/.test(ct);
    if (!res.ok) {
      if (binary) await res.body?.cancel();
      else {
        reply = depthErrorText(await res.text().catch(() => ''));
        try {
          const reportedModel = JSON.parse(reply)?.model;
          if (typeof reportedModel === 'string') model = reportedModel;
        } catch { /* 纯文本错误页无模型字段。 */ }
      }
      throw new Error(httpFailureMessage(status, reply, secrets));
    }
    if (test && binary) {
      if (!res.body || res.headers.get('content-length') === '0') throw new Error('端点响应没有图片内容');
      await res.body?.cancel();
      return { status };
    }
    if (image === undefined || ct.startsWith('image/')) {
      if (/^(?:application\/(?:problem\+)?json|text\/html)/.test(ct)) {
        reply = depthErrorText(await res.text());
        throw new Error('下载结果不是图片');
      }
      const blob = await res.blob();
      if (!blob.size) throw new Error('返回的图片为空');
      return { status, data: await blobToDataUrl(blob) };
    }
    if (binary) {
      await res.body?.cancel();
      throw new Error('深度端点需要返回 image/* 或包含图片的 JSON');
    }
    const text = await res.text();
    let j: any;
    try { j = JSON.parse(text); }
    catch {
      reply = depthErrorText(text);
      throw new Error('深度端点未返回图片或完整 JSON');
    }
    if (typeof j?.model === 'string') model = depthErrorText(j.model);
    const cand = j?.depth ?? j?.image ?? j?.output ?? j?.url ?? j?.data;
    if (typeof cand !== 'string' || !cand.trim()) {
      reply = depthErrorText(text);
      throw new Error('深度响应缺少有效的 depth、image、output、url 或 data 图片字段');
    }
    if (test) return { status }; // 端点测试不额外下载结果
    if (/^https?:\/\//i.test(cand)) return depthRequest('深度图 · 结果下载', cand, key, undefined, false, model);
    return { status, data: cand.startsWith('data:') ? cand : 'data:image/png;base64,' + cand };
  } catch (error) {
    reportGenerationFailure({
      label, status, reply, model, secrets, attempt: 1,
      stage: !status || status >= 400 ? '接口' : '校验',
      error: error instanceof Error && error.name === 'AbortError' ? error : depthErrorText(failureMessage(error)),
    });
    return { status, failed: true };
  }
}

export async function testDepthGateway(url: string, key: string): Promise<string> {
  if (!url?.trim()) return '请先填端点地址';
  const tiny = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const { status, failed } = await depthRequest('深度图 · 测试端点', url, key, tiny, true);
  if (failed) return '✗ ' + (status ? 'HTTP ' + status + ' · ' : '') + '请查看生成记录';
  return '✓ 连通（HTTP ' + status + '）';
}

async function gatewayDepth(imgSrc: string): Promise<string | null> {
  const { depthUrl, depthKey } = useImageGen.getState();
  if (!depthUrl?.trim()) return null;
  const data = imgSrc.startsWith('data:') ? imgSrc : (await depthRequest('深度图 · 源图下载', imgSrc, depthKey)).data;
  if (!data) return null;
  return (await depthRequest('深度图 · 生成', depthUrl, depthKey, data.replace(/^data:[^,]*,/, ''))).data ?? null;
}

async function checkedLocalDepth(imgSrc: string, onProgress?: DepthProgress) {
  let error = '';
  const data = await localDepth(imgSrc, info => {
    if (info.stage.startsWith('错误：')) error = info.stage;
    onProgress?.(info);
  });
  // WebGPU 不可用自动改用 WASM 属于正常回退，仅记录最终失败。
  if (!data && error) reportGenerationFailure({ label: '深度图 · 本地生成', model: 'onnx-community/depth-anything-v2-small',
    error: depthErrorText(error), secrets: [imgSrc], stage: '响应', attempt: 1 });
  return data;
}

/** 生成/取深度图（缓存优先）。provider=local(浏览器内 Depth Anything) / gateway(端点)。onProgress 仅 local 有效。 */
export async function getDepthMap(imgSrc?: string, onProgress?: DepthProgress): Promise<string | null> {
  if (!imgSrc) return null;
  const key = hashImg(imgSrc);
  const cached = await idbGet(key);
  if (cached) return cached;
  const { depthProvider } = useImageGen.getState();
  const depth = depthProvider === 'gateway' ? await gatewayDepth(imgSrc) : await checkedLocalDepth(imgSrc, onProgress);
  if (depth) await idbPut(key, depth);
  return depth;
}

/** 仅查缓存（不触发生成），供渲染时同步兜底判断。 */
export async function getCachedDepth(imgSrc?: string): Promise<string | null> {
  if (!imgSrc) return null;
  return idbGet(hashImg(imgSrc));
}

/** 深度图缓存 key（=图片内容 hash）。对外暴露，供「这张图记住切回平面」按同一把 key 记偏好（见 imageGenStore.holoFlatImgs）。 */
export function depthKeyOf(imgSrc: string): string {
  return hashImg(imgSrc);
}
