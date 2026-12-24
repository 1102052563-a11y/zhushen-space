import type { ChatMessage } from './chatMessage';

export const STORE = 'messages';
export const JOURNAL = 'restore';
export const CHAT_IMAGES = 'messageImages';
export const IMAGE_DB_VERSION = 4;

// 只有实际含内嵌图片的楼层需要读取图片表。锚点、提示词、外链等仍在原数组中。
type ImageRow = ChatMessage & { __webImagesV1?: number };
type Attachment = ['images' | 'inputImages', number, string];
const inline = (url: unknown): url is string => typeof url === 'string' && /^data:image\//i.test(url);

export function webChatTables(db: IDBDatabase) {
  return db.version >= IMAGE_DB_VERSION ? [STORE, JOURNAL, CHAT_IMAGES] : [STORE, JOURNAL];
}

function imageStore(store: IDBObjectStore) {
  const tx = store.transaction;
  return tx?.db?.version >= IMAGE_DB_VERSION ? tx.objectStore(CHAT_IMAGES) : undefined;
}

/** 同一事务中同步排队，不能让 IDB 内部的占位内容改写 React 对象或增量比较基线。 */
export function putWebMessage(store: IDBObjectStore, row: ChatMessage, afterClear = false) {
  if ('__webImagesV1' in row) throw Error('不能用未还原的图片引用覆盖对话。');
  const images = imageStore(store);
  if (!images) { store.put(row); return; }
  if (!Array.isArray(row.images) && !Array.isArray(row.inputImages)) {
    if (!afterClear) images.delete(row.id);
    store.put(row);
    return;
  }
  const attachments: Attachment[] = [];
  const packed: ImageRow = { ...row };
  if (Array.isArray(row.images)) {
    packed.images = row.images.map((image, index) => {
      if (!inline(image?.url)) return image;
      attachments.push(['images', index, image.url]);
      return { ...image, url: '' };
    });
  }
  if (Array.isArray(row.inputImages)) {
    packed.inputImages = row.inputImages.map((url, index) => {
      if (!inline(url)) return url;
      attachments.push(['inputImages', index, url]);
      return '';
    });
  }
  if (attachments.length) {
    packed.__webImagesV1 = attachments.length;
    images.put(attachments, row.id);
    store.put(packed);
  } else {
    // 楼号可能在分支重写后复用。该楼改为纯文本也要清掉旧图。
    if (!afterClear) images.delete(row.id);
    store.put(row);
  }
}

export function clearWebMessages(store: IDBObjectStore) {
  imageStore(store)?.clear();
  store.clear();
}

export function deleteWebMessage(store: IDBObjectStore, id: number) {
  imageStore(store)?.delete(id);
  store.delete(id);
}

// 仅对从 IDB 读出的临时对象回填。丢图、位置不符或重复引用时阻断整次读取，避免残缺内容进入新存档。
function restoreImages(row: ImageRow, attachments: Attachment[]) {
  const invalid = () => Error('第 ' + row.id + ' 楼的图片记录不完整，已停止读取。');
  if (!Array.isArray(attachments) || !attachments.length || attachments.length !== row.__webImagesV1) throw invalid();
  for (const part of attachments) {
    if (!Array.isArray(part)) throw invalid();
    const [field, index, url] = part;
    if (!Number.isSafeInteger(index) || index < 0 || !inline(url)) throw invalid();
    if (field === 'images' && row.images?.[index]?.url === '') {
      row.images[index].url = url;
    } else if (field === 'inputImages' && row.inputImages?.[index] === '') {
      row.inputImages[index] = url;
    } else throw invalid();
  }
  delete row.__webImagesV1;
}

/** 直接在原读取事务内发出所有需要的请求。纯文本列表、统计和正文搜索不取图片。 */
export async function hydrateWebMessages<T extends ChatMessage>(store: IDBObjectStore, rows: T[]): Promise<T[]> {
  const pending: Promise<void>[] = [];
  const images = imageStore(store);
  for (const row of rows) {
    const packed: ImageRow = row;
    if (!('__webImagesV1' in packed)) continue;
    if (!images) throw Error('缺少对话图片表，无法还原完整对话。');
    pending.push(new Promise<void>((resolve, reject) => {
      const req = images.get(row.id);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        try { restoreImages(packed, req.result); resolve(); }
        catch (error) { reject(error); }
      };
    }));
  }
  if (pending.length) await Promise.all(pending);
  return rows;
}
