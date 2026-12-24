import type { ChatMessage } from './chatMessage';

// 数字仅是本页缓存中的主键。不会进入显示层、存档或搜索结果。
export type CachedRow = ChatMessage | number;

function primitiveCost(value: unknown) {
  if (value == null || typeof value === 'boolean') return 0;
  if (typeof value === 'string') return value.length;
  return typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0) ? 0 : Infinity;
}

function stringsCost(values: unknown[]) {
  if (Object.keys(values).length !== values.length) return Infinity;
  let cost = 0;
  for (const item of values) {
    if (typeof item !== 'string' || /^data:/i.test(item)) return Infinity;
    cost += item.length + 8;
  }
  return cost;
}

// 仅允许图片描述、检定结果这样的普通记录。扩展对象、内嵌图和不能无损压缩的值按楼回源。
function detailsCost(item: unknown, dice: boolean) {
  if (!item || typeof item !== 'object' || Object.getPrototypeOf(item) !== Object.prototype) return Infinity;
  let cost = 48;
  for (const [key, value] of Object.entries(item)) {
    if (typeof value === 'string' && /^data:/i.test(value)) return Infinity;
    cost += 8 + key.length + (dice && key === 'consequences' && Array.isArray(value)
      ? stringsCost(value) : primitiveCost(value));
  }
  return cost;
}

export function cacheRowCost(row: CachedRow) {
  if (typeof row === 'number') return Number.isSafeInteger(row) ? 8 : Infinity;
  if (row.narrativeDraft) return Infinity;
  let cost = 80;
  let blanks = 0;
  for (const [key, value] of Object.entries(row)) {
    if (!Array.isArray(value)) {
      cost += primitiveCost(value);
    } else if (key === 'images' || key === 'pendingImages' || key === 'dice') {
      if (Object.keys(value).length !== value.length) return Infinity;
      for (const item of value) {
        if (key === 'images' && item?.url === '') blanks++;
        cost += detailsCost(item, key === 'dice');
      }
    } else {
      cost += stringsCost(value);
      if (key === 'inputImages') for (const url of value) if (url === '') blanks++;
    }
  }
  // 已拆图的缓存只携带所在位置。保存时依然须在核对版本的读取事务中取图。
  if ('__webImagesV1' in row ? !blanks || row.__webImagesV1 !== blanks : blanks > 0) return Infinity;
  return cost;
}

// 每 128 楼最多单独补读 8 楼。更密集的旧图仍整段读取，避免产生大量单楼请求。
export function cacheBlock(rows: CachedRow[], budget: number) {
  let units = 0, omitted = 0;
  let copy: CachedRow[] | undefined;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cost = cacheRowCost(row);
    if (typeof row === 'number' || !Number.isFinite(cost)) {
      const key = typeof row === 'number' ? row : row.id;
      if (++omitted > 8 || !Number.isSafeInteger(key)) return;
      (copy ??= rows.slice())[i] = key;
      units += 8;
    } else units += cost;
    if (units > budget) return;
  }
  return { units, rows: copy ?? rows };
}
