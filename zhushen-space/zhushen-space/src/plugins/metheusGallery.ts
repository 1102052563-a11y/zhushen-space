// Keep blobs out of the game save and plugin settings. The host supplies
// chatId, never the script. A compound key avoids ambiguous string prefixes.
const storeName = 'images';
let opening: Promise<IDBDatabase> | undefined;

function database() {
  if (!opening) opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lunhui-metheus-gallery', 1);
    let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore(storeName);
    req.onblocked = () => {
      blocked = true;
      reject(Error('画廊数据库被占用，请关闭其他窗口后重试。'));
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = db.onclose = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}

function imageKey(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw Error('图片标识无效。');
  return value;
}

function imageRecord(value: unknown) {
  if (!value || typeof value !== 'object') throw Error('画廊记录无效。');
  const { hash, blob, prompt, config, timestamp, message_id, seed, generation_time_ms } = value as Record<string, unknown>;
  if (!(blob instanceof Blob) || !/^image\/(jpeg|png|webp)$/.test(blob.type)
    || !blob.size || blob.size > 32 * 1024 * 1024) throw Error('画廊仅支持 32 MB 以内的 JPEG、PNG 或 WebP 图片。');
  // Keep only the script's JSON metadata. No auxiliary blobs or external keys.
  const json = JSON.stringify({ prompt, config, timestamp, message_id, seed, generation_time_ms });
  if (json.length > 512 * 1024) throw Error('画廊图片信息过大。');
  return { ...JSON.parse(json), hash: imageKey(hash), blob };
}

export async function metheusGallery(chatId: string, op: string, value: unknown): Promise<unknown> {
  if (typeof chatId !== 'string' || !chatId.trim()) throw Error('请先打开存档再使用画廊。');
  if (op !== 'get' && op !== 'getAll' && op !== 'put' && op !== 'delete') throw Error('不支持该画廊操作。');
  const record = op === 'put' ? imageRecord(value) : undefined;
  const key = op === 'getAll' ? undefined : [chatId, record?.hash ?? imageKey(value)];
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, op === 'put' || op === 'delete' ? 'readwrite' : 'readonly');
    const store = tx.objectStore(storeName);
    tx.onabort = () => reject(tx.error ?? Error('画廊存储事务已中止。'));
    // Read just this save's ASCII image keys, even for a very large library.
    const req = !key ? store.getAll(IDBKeyRange.bound([chatId, ''], [chatId, '\uffff']))
      : record ? store.put(record, key)
      : op === 'delete' ? store.delete(key) : store.get(key);
    // A write request can succeed before quota or commit errors abort the transaction.
    tx.oncomplete = () => resolve(record ? record.hash : req.result);
  });
}
