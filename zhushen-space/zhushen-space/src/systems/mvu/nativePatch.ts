import { archiveReplacement, hiddenArchivePath, npcProfileInsert, privatePath, privateCard, privateColumn } from './privateCast';
import { readMvuEnvelope, readNativeJson } from './envelope';
import { publicMvuPath } from './publicPaths';
import { chestTarget } from './chestPaths';
import { stackTarget, tradeStockId } from './stockPaths';
import { mvuNumericInput } from './limits';
import type { PatchContext, VerifiedPatch } from './protocol';

export type Data = Record<string, unknown>;
type Operation = VerifiedPatch['operations'][number];
export const record = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
export const row = (v: unknown): Data => record(v) ? v : {};
export const list = (v: unknown): Data[] => Array.isArray(v) ? v.filter(record) : [];
export const different = (a: unknown, b: unknown) => a !== b && JSON.stringify(a) !== JSON.stringify(b);
const reserved = (key: string) => ['__proto__', 'constructor', 'prototype'].includes(key);
const pointer = (keys: string[]) => '/' + keys.map(k => k.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
class AmbiguousStock extends Error {}

// 这里只读取数据。不把更新块作为指令脚本求值，也不把模型提供的键交给 store.setState。
function decode(body: string) {
  const parsed: unknown = readNativeJson(body.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
  const data = row(parsed);
  return Array.isArray(parsed) ? parsed : data.更新 ?? data.JSONPatch ?? data.patch ?? (data.op ? [data] : undefined);
}
export function readNativePatch(text: string, separate: boolean): unknown[] {
  const blocks = [...text.matchAll(/<JSONPatch\s*>([\s\S]*?)(?=<\/(?:JSONPatch|UpdateVariable)\s*>|$)/gi)];
  try {
    const parts = blocks.length ? blocks.map(m => decode(m[1])) : [decode(text)];
    if (parts.every(Array.isArray)) return parts.flat();
  } catch { /* 兼容复制出来的转义标签、尾逗号和无 JSONPatch 标签的旧回复。 */ }
  const patch = readMvuEnvelope(text, separate ? 'separate' : 'joint').patch;
  if (!Array.isArray(patch)) throw Error('未找到可读取的 MVU 操作数组。');
  return patch;
}

function jsonCopy(value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('数值无法存储为 JSON');
  if (Array.isArray(value)) return value.map(jsonCopy);
  if (!record(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => {
    if (reserved(key)) throw Error('无法作为数据键存储');
    return [key, jsonCopy(v)];
  }));
}

function locate(root: Data, source: unknown, append: boolean, value?: unknown) {
  if (typeof source !== 'string' || !source.startsWith('/')) throw Error('缺少变量路径');
  const path = append && (source === '/主角/经历/-' || source === '/stat_data/主角/经历/-') ? '/经历/-' : source;
  const parts = publicMvuPath(path).slice(1).split('/').map(k => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (parts.some(reserved)) throw Error('无法寻址该数据键');
  const literal = path.replace(/^\/stat_data\//, '/').slice(1).split('/');
  // 编号不存在时不能按名称命中另一份势力档案。
  if (parts[0] === '势力' && /^F\d+$/.test(parts[1]) && parts[2] === '大事' && parts[3] === '-' && parts.length === 4) {
    if (!Object.hasOwn(row(root.势力), parts[1])) throw Error('本轮势力表中没有此编号');
    if (literal[2] === '近期大事' && !append) throw Error('势力大事仅支持追加');
  }
  let parent: unknown = root;
  for (let i = 0; i < parts.length; i++) {
    const scope = i === 0 || i === 2 && ['在场NPC','新增NPC','宠物','新增宠物','副职业','势力','新增势力'].includes(parts[0]);
    if (scope) {
      const name = i === 2 && ['在场NPC','新增NPC','宠物','新增宠物'].includes(parts[0]) &&
        ['装备','物品栏'].includes(parts[i]) ? '物品' : parts[i] === '人物档案库' ? 'NPC'
        : i === 2 && parts[i] === '记忆' && ['shortTerm','longTerm','core'].includes(parts[i + 1]) ? '_记忆' : parts[i];
      const table = name === 'NPC' ? '在场NPC' : name === '物品' ? '背包'
        : name === '经历' ? (i === 0 ? '主角经历' : '_经历') : name;
      const queue = '新增' + name, next = parts[i + 1], obj = row(parent);
      // 同一份回复新建的人物还没有正式档案的空表。只为实际寻址的追加项建立容器。
      if (i === 2 && (parts[0] === '新增NPC' || parts[0] === '新增宠物') && record(parent)) {
        if (append && parts.length === 4 && next === '-' && !Object.hasOwn(obj, queue) &&
            ['物品', '技能', '称号', '天赋', '限时状态', '记忆', '经历'].includes(name)) obj[queue] = [];
        if (append && name === '_记忆' && parts.length === 5 && parts[4] === '-' &&
            ['shortTerm', 'longTerm', 'core'].includes(next) && !Object.hasOwn(obj, name))
          obj[name] = { shortTerm: [], longTerm: [], core: [] };
      }
      const rows = row(obj[table]);
      const label = name === 'NPC' || name === '宠物' ? '姓名' : '名称';
      const asset = table === '装备' || table === '背包';
      const assetId = asset && /^I_(?:B1|[CG]\d+)_\d+$/.test(next);
      const queued = list(obj[queue]);
      const byIndex = asset && /^(?:0|[1-9]\d*)$/.test(next) && Array.isArray(obj[queue]) &&
        (literal[i] === queue || !Object.hasOwn(rows, next) && Number(next) < queued.length);
      if (asset && !assetId && !byIndex && next && next !== '-' && (!append || i + 2 < parts.length) &&
          !Object.hasOwn(rows, next)) {
        const stock = Object.values(rows).filter(value => row(value).名称 === next);
        if (stock.length + queued.filter(it => it.名称 === next).length > 1)
          throw new AmbiguousStock('同名物品有多组，请按原编号或新增索引修改库存');
      }
      if (assetId && append && parts.length === i + 2 && (Object.hasOwn(rows, next) ||
          i === 0 && Object.hasOwn(row(obj[table === '装备' ? '背包' : '装备']), next)))
        throw new AmbiguousStock('该编号已在物品或装备表中，请按原编号修改具体字段');
      const known = next && (Object.hasOwn(rows, next) ? next : assetId ? undefined : Object.keys(rows).find(id => {
        const data = row(rows[id]);
        return data[label] === next || data._原卡编号 === next || data._名称 === next;
      }));
      const position = next === undefined ? -1 : queued.findIndex(r => r[label] === next);
      if (i === 0 && name === 'NPC' && parts.length > 2 && position >= 0 &&
          (known || queued.slice(position + 1).some(r => r[label] === next)))
        throw Error('同名人物无法唯一寻址');
      if (byIndex) parts[i] = queue;
      else if (known && !(append && i + 2 === parts.length && known !== next && Array.isArray(obj[queue]))) {
        parts[i] = table;
        parts[i + 1] = known;
      } else if (literal[i] === queue && Array.isArray(obj[queue])) {
        parts[i] = queue;
      } else if (position >= 0 && (!append || i + 2 < parts.length)) {
        parts[i] = queue;
        parts[i + 1] = String(position);
      } else if (append && i + 2 === parts.length && Array.isArray(obj[queue])) {
        parts[i] = queue;
        parts[i + 1] = '-';
        if (next !== '-' && record(value) && !Object.hasOwn(value, label)) value = { ...value, [label]: next };
      } else if (Object.hasOwn(obj, table)) parts[i] = table;
      else if (Array.isArray(obj[queue])) parts[i] = queue;
    }
    if (i === 2 && ['在场NPC','宠物','新增NPC','新增宠物'].includes(parts[0])) {
      const field = privatePath(parts.slice(2).join('/'));
      if (field.startsWith('私密档案')) parts.splice(2, parts.length - 2, ...field.split('/'));
    }
    if (i === 2 && ['在场NPC','宠物','新增NPC','新增宠物'].includes(parts[0]) &&
        (parts[i] === '离场' || parts[i] === '是否已离场')) {
      parts[i] = '在场';
      if (typeof value === 'boolean') value = !value;
    }
    parent = child(parent, parts[i]);
  }
  if (['在场NPC','宠物','新增NPC','新增宠物'].includes(parts[0])) {
    if (parts.length === 2 && record(value)) value = privateCard(value);
    if (parts[2] !== '私密档案' && hiddenArchivePath(parts)) throw Error('请用本人私密档案路径');
    const extra = parts.length === 2 ? row(value).附加信息 : parts[2] === '附加信息' && parts.length === 3 ? value : undefined;
    if (Object.keys(row(extra)).some(privateColumn)) throw Error('附加信息不能写私密字段');
  }
  if (parts[0] === '交易事件' && record(value)) {
    for (const key of ['收到', '交出']) for (const entry of list(value[key]))
      if (typeof entry.编号 === 'string') entry.编号 = tradeStockId(root, entry.编号).replace(/^\/(物品|装备)\/(\d+)$/, '/新增$1/$2');
  }
  return { parts, value, path: pointer(parts) };
}
function child(parent: unknown, k: string): unknown {
  return parent && typeof parent === 'object' && Object.hasOwn(parent, k) ? Reflect.get(parent, k) : undefined;
}

function write(root: Data, keys: string[], op: string, value?: unknown) {
  let node: unknown = root;
  for (const key of keys.slice(0, -1)) node = child(node, key);
  const last = keys[keys.length - 1];
  const old = child(node, last);
  if (op === 'replace' && old !== undefined) value = archiveReplacement(keys, old, value);
  if (op === 'delta') {
    value = Number(old ?? 0) + Number(value);
    if (!Number.isFinite(value)) throw Error('增量不能转换为数字');
  }
  if (Array.isArray(node)) {
    const index = last === '-' ? node.length : Number(last);
    if (!Number.isInteger(index) || index < 0 || index > node.length) throw Error('无法定位数组元素');
    if (op === 'remove') return node.splice(index, 1)[0] as unknown;
    if (op === 'insert') node.splice(index, 0, value);
    else node[index] = value;
  } else if (record(node)) {
    if (op === 'remove' && old === undefined && (keys[0] === '背包' || keys[0] === '装备') &&
        keys.length === 2 && /^I_B1_\d+$/.test(last)) throw Error('该表中找不到物品原编号');
    if (op === 'remove') delete node[last];
    else node[last] = value;
  } else throw Error('找不到目标的父路径');
  return old;
}

// 与受审核的协议执行器分开。操作依次读取刚刚写入的结果，不预检快照、划分依赖组或修正值。
export function nativePatch(data: Data, raw: unknown[], debitEcho?: PatchContext['debitEcho']) {
  let after = structuredClone(data);
  const operations: Operation[] = [], indices: number[] = [], errors: string[] = [];
  const stockSources = new Map<string, boolean>();
  raw.forEach((entry, i) => {
    try {
      const item = row(entry);
      const verb = String(item.op).toLowerCase();
      const action = verb === 'add' ? 'insert' : verb;
      if (action === 'move') {
        const draft = structuredClone(after);
        const from = locate(draft, item.from, false);
        if (hiddenArchivePath(from.parts) || (['在场NPC','新增NPC'].includes(from.parts[0]) && from.parts.length <= 2))
          throw Error('不得移动私密档案或整个人物');
        const moved = write(draft, from.parts, 'remove');
        if (moved === undefined) throw Error('找不到移动来源');
        const to = locate(draft, item.to ?? item.path, true, moved);
        if (hiddenArchivePath(to.parts)) throw Error('不得移动到私密档案');
        write(draft, to.parts, 'insert', to.value);
        after = draft;
        operations.push({ op: action, from: from.path, to: to.path });
      } else {
        if (action !== 'replace' && action !== 'delta' && action !== 'insert' && action !== 'remove') throw Error('无法识别操作名');
        if (action !== 'remove' && !Object.hasOwn(item, 'value')) throw Error('缺少操作值');
        let source = item.path;
        let input = jsonCopy(item.value);
        const pathKey = typeof source === 'string' && action !== 'insert' ? publicMvuPath(source) : '';
        const box = chestTarget(after, pathKey) ?? stackTarget(after, pathKey);
        if (box && (action === 'remove') === (box.path === box.base)) {
          if (box.duplicate) throw new AmbiguousStock('物品和装备编号重复，无法确认扣减目标');
          if (stockSources.has(box.id) && stockSources.get(box.id) !== box.alias)
            throw Error('同一物品编号不能跨表重复扣减');
          if (box.alias) {
            if (!box.available) throw Error('请核对物品原编号、锁定状态和库存');
            const qty = Number(box.row.数量);
            const amount = mvuNumericInput(input);
            const left = action === 'remove' ? 0 : amount === undefined ? NaN : action === 'delta' ? qty + amount : amount;
            const echo = (action === 'delta' && left < 0 || action === 'replace' && left === qty) &&
              debitEcho?.(box.id, box.row.名称, qty, left - qty);
            if (!Number.isSafeInteger(left) || !echo && (left < 0 || left >= qty)) throw Error('跨表扣减物品数量无效');
            input = amount;
            source = box.path;
          }
          stockSources.set(box.id, box.alias);
        }
        const target = locate(after, source, action === 'insert', input);
        const { path, value } = target;
        const resolved = action === 'insert' ? npcProfileInsert(data, after, path, value) : undefined;
        if (resolved === 'blocked') throw Error('已有 NPC 档案的 insert 与原值或锁定状态冲突');
        const op = resolved ?? action;
        if (op === 'remove' && hiddenArchivePath(target.parts)) throw Error('不得删除私密档案');
        write(after, target.parts, op, value);
        operations.push(op === 'remove' ? { op, path } : op === 'delta' ? { op, path, value: Number(value) }
          : { op, path, value: structuredClone(value) });
      }
      indices.push(i);
    } catch (e) {
      if (e instanceof AmbiguousStock) throw Error('第 ' + (i + 1) + ' 条' + e.message);
      errors.push('第 ' + (i + 1) + ' 条' + (e instanceof Error ? e.message : '无法解析'));
    }
  });
  if (errors.length && !operations.length) throw Error(errors[0]);
  return { after, patch: { operations, indices }, errors };
}
