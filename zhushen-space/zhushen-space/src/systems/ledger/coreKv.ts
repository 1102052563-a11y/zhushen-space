/* ── 事件核心快照的 IndexedDB 持久层（drpg-core-kv）── 阶段1：把 npc-core/items-core/wallet 从
   localStorage(全域~5MB) 挪进 IndexedDB(GB 级·可申请持久化)，根除长档（上千回合·事件日志越滚越大）把
   localStorage 顶爆 → 写入失败（改 API/存记忆/物品演化全崩）。key=核心名（沿用旧 localStorage 键），
   value=压缩后的快照串（compressWithMark·与旧 localStorage 值格式一致，迁移零解析差异）。

   与 localStorage 的关键差别：IndexedDB 读是**异步**的 → 核心改为「启动 await preload 一次性载入内存、
   之后同步用」；写走 fire-and-forget（像 imageDb）。存档不再快照这几个核心（snapshotStores 读 localStorage
   为空即跳过），读档/新游戏时清掉 IDB → 靠 seedIfEmpty 从现场 store 重新播种影子基线（影子账本本就该跟随现态）。 */

const DB_NAME = 'drpg-core-kv';
const STORE = 'kv';
const VERSION = 1;

/** 三个事件核心的键（= 旧 localStorage 键，迁移时按此读旧值）。saveManager 读档/新游戏用它统一清 IDB。 */
export const EVENT_CORE_KEYS = ['drpg-npc-core', 'drpg-items-core', 'drpg-wallet'] as const;

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    let blocked = false;
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => {
      const d = req.result;
      if (blocked) { d.close(); return; }
      d.onversionchange = () => { d.close(); dbp = null; };
      d.onclose = () => { dbp = null; };
      resolve(d);
    };
    req.onblocked = () => {
      blocked = true;
      reject(Error('事件账本被其他窗口占用。'));
    };
    req.onerror = () => reject(req.error);
  }).catch(error => { dbp = null; throw error; });
  return dbp;
}

async function transaction(mode: IDBTransactionMode, run: (store: IDBObjectStore) => void) {
  const d = await db();
  return new Promise<void>((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error('事件账本事务已中止。'));
    try { run(tx.objectStore(STORE)); }
    catch (error) { tx.abort(); reject(error); }
  });
}

/** 旧格式与新库存的都是快照串。只在迁移事务提交后移除同一份旧值。 */
export async function coreKvGet(key: string): Promise<string | null> {
  let legacy: string | null = null, result: string | null = null;
  try { legacy = localStorage.getItem(key); } catch { /* 仍可读取数据库 */ }
  let migrating = false;
  try {
    await transaction(legacy ? 'readwrite' : 'readonly', store => {
      const read = store.get(key);
      read.onsuccess = () => {
        if (typeof read.result === 'string') result = read.result;
        else if (read.result === undefined && legacy) {
          // 已确认新库为空。若迁移中断，本次只读旧副本，下次启动仍会尝试迁移。
          migrating = true;
          result = legacy;
          store.put(legacy, key);
        }
      };
    });
  } catch (error) {
    if (migrating && legacy) return legacy;
    throw error;
  }
  if (legacy && result) {
    try { if (localStorage.getItem(key) === legacy) localStorage.removeItem(key); } catch { /* 保留副本 */ }
  }
  return result;
}

/** 读档时必须等事务提交以后才能移除恢复标记。 */
export function commitCoreValue(key: string, val: string): Promise<void> {
  return transaction('readwrite', store => store.put(val, key));
}

export async function coreKvPut(key: string, val: string): Promise<void> {
  try { await commitCoreValue(key, val); }
  catch { /* 影子账本下次提交会再写 */ }
}

export async function coreKvDel(key: string): Promise<void> {
  try { await transaction('readwrite', store => store.delete(key)); }
  catch { /* 单项复位还有读档时的整体重置兜底 */ }
}

/** 三项属于同一个进度。全部提交以后再清旧键，事务中止则保留原账本供重试。 */
export async function resetEventCoresIdb(): Promise<void> {
  await transaction('readwrite', store => {
    for (const key of EVENT_CORE_KEYS) store.delete(key);
  });
  for (const key of EVENT_CORE_KEYS) {
    try { localStorage.removeItem(key); } catch { /* 旧库可能不可用 */ }
  }
}
