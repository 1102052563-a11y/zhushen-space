/* ════════════════════════════════════════════
   图片专用 IndexedDB（drpg-images）——头像/装备图体积大，放这里而不是 localStorage(5MB上限)。
   key→值（dataURL；shop-* 域为 dataURL 的 JSON 数组）。key 两域清单见 imageSync 文件头：
   快照域 player/npc:/item:/npcitem:/outfit:（读档先清后回填、新游戏清空）
   + 全局配置域 joy-girl:/enhance-boss:/shop-*:（名册/店铺定义不随档回滚，读档/新游戏保留）
════════════════════════════════════════════ */
import { isDesktop } from '../platform';
import { editImages, imageMeta, readImage, readImages, imageWritesSuspended, openImageDb as db, IMAGE_STORE as STORE } from '../platform/images';
import type { Changes } from '../platform/sqlite';

/** 网页切档只记录要变动的快照图。衣柜图缺失的旧档保留本机衣柜，全局名册和店铺等不参与。 */
export async function planWebImages(images: Record<string, string>, snapshotKey: (key: string) => boolean) {
  const hasOutfit = Object.keys(images).some(k => k.startsWith('outfit:'));
  const inScope = (key: string) => snapshotKey(key) && (hasOutfit || !key.startsWith('outfit:'));
  const before: Changes = {};
  const after: Changes = {};
  for (const [key, value] of Object.entries(images)) {
    if (inScope(key) && typeof value === 'string') {
      before[key] = null;
      after[key] = value;
    }
  }
  const tx = (await db()).transaction(STORE, 'readonly');
  const store = tx.objectStore(STORE);
  const keys = store.getAllKeys();
  keys.onsuccess = () => {
    for (const key of keys.result) {
      if (typeof key !== 'string' || !inScope(key)) continue;
      const read = store.get(key);
      read.onsuccess = () => {
        if (read.result === after[key]) {
          delete before[key];
          delete after[key];
        } else {
          before[key] = read.result;
          after[key] ??= null;
        }
      };
    }
  };
  await webImagesDone(tx);
  return { before, after };
}

function webImagesDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('读档图片事务已取消'));
  });
}

/** 同一事务完成删除和写入。请求已排队不代表事务已提交。 */
export async function applyWebImages(changes: Changes): Promise<void> {
  if (!Object.keys(changes).length) return;
  const tx = (await db()).transaction(STORE, 'readwrite');
  try {
    const store = tx.objectStore(STORE);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) store.delete(key);
      else store.put(value, key);
    }
  } catch (error) {
    tx.abort();
    throw error;
  }
  await webImagesDone(tx);
}

export async function putImg(key: string, dataUrl: string): Promise<void> {
  if (isDesktop()) return editImages([[key, dataUrl]], []);
  const d = await db();
  if (imageWritesSuspended()) return;
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(dataUrl, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** 读取单键 dataURL（衣柜穿搭参考图等按需加载用；不存在返回 undefined）*/
export async function getImg(key: string): Promise<string | undefined> {
  if (isDesktop()) return readImage(key);
  const d = await db();
  return new Promise((resolve) => {
    const req = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : undefined);
    req.onerror = () => resolve(undefined);
  });
}

export async function delImg(key: string): Promise<void> {
  if (isDesktop()) return editImages([], [key]);
  const d = await db();
  if (imageWritesSuspended()) return;
  return new Promise((resolve) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/** 读取全部 key→dataURL（启动时回填用）*/
export async function getAllImg(): Promise<Record<string, string>> {
  if (isDesktop()) return readImages();
  const d = await db();
  return new Promise((resolve, reject) => {
    const out: Record<string, string> = {};
    const tx = d.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const kReq = store.getAllKeys();
    const vReq = store.getAll();
    tx.oncomplete = () => {
      const keys = kReq.result as IDBValidKey[];
      const vals = vReq.result as string[];
      keys.forEach((k, i) => { out[String(k)] = vals[i]; });
      resolve(out);
    };
    tx.onerror = tx.onabort = () => reject(tx.error ?? Error('图片库读取中断'));
  });
}

/** 批量写入（导入存档用）*/
export async function bulkPutImg(record: Record<string, string>): Promise<void> {
  if (isDesktop()) return editImages(Object.entries(record).filter(([, value]) => typeof value === 'string'), []);
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const [k, v] of Object.entries(record)) if (typeof v === 'string') store.put(v, k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllImg(): Promise<void> {
  if (isDesktop()) return editImages([], [], true);
  const d = await db();
  return new Promise((resolve) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/** 按谓词删除一批图（读档/新游戏的**按域清理**用：只清存档快照域，joy-girl:/enhance-boss:/shop-*:
    等全局配置域的图保留——此前无差别 clearAllImg 会把「名册/店铺还在」的立绘一并清光，见 imageSync.isSnapshotImageKey）。 */
export async function clearImagesWhere(pred: (key: string) => boolean): Promise<void> {
  if (isDesktop()) return editImages([], (await imageMeta()).map(([key]) => key).filter(pred));
  const d = await db();
  return new Promise((resolve) => {
    let tx: IDBTransaction; try { tx = d.transaction(STORE, 'readwrite'); } catch { return resolve(); }
    const cur = tx.objectStore(STORE).openCursor();
    cur.onsuccess = () => {
      const c = cur.result; if (!c) return;
      if (pred(String(c.key))) c.delete();
      c.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/** 诊断统计：图片张数 + 孤儿数（key 不在 live 集里）+ 按 key 前缀分桶。
    ⚠手机安全：只用 getAllKeys（廉价，不读值）数 key，字节靠**采样 ≤30 个值**估算平均×总数——
    绝不把整库（可能 2GB+）dataURL 全读进内存（那会在手机上 OOM/卡死）。 */
export async function imageDbStats(live?: Set<string>): Promise<{
  count: number; orphan: number; estBytes: number; estOrphanBytes: number; byPrefix: Record<string, number>;
}> {
  if (isDesktop()) {
    const rows = await imageMeta();
    const byPrefix: Record<string, number> = Object.create(null);
    let orphan = 0, estBytes = 0, estOrphanBytes = 0;
    for (const [key, size] of rows) {
      const prefix = key.split(':')[0] || 'other';
      byPrefix[prefix] = (byPrefix[prefix] ?? 0) + 1;
      estBytes += size;
      if (live && !live.has(key)) { orphan++; estOrphanBytes += size; }
    }
    return { count: rows.length, orphan, estBytes, estOrphanBytes, byPrefix };
  }
  const d = await db();
  const keys: string[] = await new Promise((res) => {
    let tx: IDBTransaction; try { tx = d.transaction(STORE, 'readonly'); } catch { return res([]); }
    const r = tx.objectStore(STORE).getAllKeys();
    r.onsuccess = () => res((r.result as IDBValidKey[]).map(String));
    r.onerror = () => res([]);
  });
  const count = keys.length;
  const byPrefix: Record<string, number> = {};
  let orphan = 0;
  for (const k of keys) {
    byPrefix[k.split(':')[0] || 'other'] = (byPrefix[k.split(':')[0] || 'other'] ?? 0) + 1;
    if (live && !live.has(k)) orphan++;
  }
  // 采样估算平均字节（均匀取样，别只取头部）
  const sampleKeys = count <= 30 ? keys : Array.from({ length: 30 }, (_, i) => keys[Math.floor((i * count) / 30)]);
  let sampleBytes = 0, sampled = 0;
  for (const k of sampleKeys) {
    const v: string | undefined = await new Promise((res) => {
      let tx: IDBTransaction; try { tx = d.transaction(STORE, 'readonly'); } catch { return res(undefined); }
      const r = tx.objectStore(STORE).get(k);
      r.onsuccess = () => res(typeof r.result === 'string' ? r.result : undefined);
      r.onerror = () => res(undefined);
    });
    if (typeof v === 'string') { sampleBytes += v.length; sampled++; }
  }
  const avg = sampled ? sampleBytes / sampled : 0;
  return { count, orphan, estBytes: Math.round(avg * count), estOrphanBytes: Math.round(avg * orphan), byPrefix };
}

/** 删除所有 key 不在 live 集里的图（孤儿：已删/合并的 NPC、已消耗的物品残留的头像/图）。
    单游标一次遍历、就地 delete，返回删除数与释放字节。**调用方须保证 live 已就绪**（见 imageSync.pruneOrphanImages 的防呆）。 */
export async function pruneImagesExcept(live: Set<string>): Promise<{ removed: number; freed: number; kept: number }> {
  if (isDesktop()) {
    const rows = await imageMeta();
    const remove = rows.map(([key]) => key).filter(key => !live.has(key));
    await editImages([], remove);
    // 历史存档可能仍引用同一文件，删映射不代表释放了文件空间。
    return { removed: remove.length, freed: 0, kept: rows.length - remove.length };
  }
  const d = await db();
  return new Promise((resolve) => {
    let removed = 0, freed = 0, kept = 0;
    let tx: IDBTransaction; try { tx = d.transaction(STORE, 'readwrite'); } catch { return resolve({ removed, freed, kept }); }
    const cur = tx.objectStore(STORE).openCursor();
    cur.onsuccess = () => {
      const c = cur.result; if (!c) return;
      if (!live.has(String(c.key))) { freed += typeof c.value === 'string' ? c.value.length : 0; c.delete(); removed++; }
      else kept++;
      c.continue();
    };
    tx.oncomplete = () => resolve({ removed, freed, kept });
    tx.onerror = () => resolve({ removed, freed, kept });
    tx.onabort = () => resolve({ removed, freed, kept });
  });
}
