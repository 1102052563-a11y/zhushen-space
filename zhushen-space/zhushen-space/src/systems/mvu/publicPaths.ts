import { retiredActorField, retiredRoot } from './retiredFields';
import { restingPet } from './castPet';
import { importantDeeds } from './heroDeeds';
import { isRelaxedMvu } from './relaxed';

type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (v: Data, k: string) => Object.hasOwn(v, k);
const field = (key: string) => key === '在场NPC' ? 'NPC' : key === '背包' ? '物品'
  : key === '主角经历' ? '经历' : key.replace(/^新增/, '');

// 字典是唯一公开入口。只对协议定义的容器作转换，名称、自由文本、额外资料和自定义变量原样保留。
// 结算时仍用独立缓冲区校验新行，避免把新条目当成既有 ID 或绕过写锁。
const root = ['物品', '装备', '技能', '天赋', '称号', '限时状态', '经历', 'NPC', '宠物', '任务', '势力'];
const actor = ['物品', '技能', '天赋', '称号', '限时状态', '经历', '记忆', '小传', '心声'];
const children: Record<string, string[]> = {
  NPC: actor, 在场NPC: actor, 宠物: actor, 势力: ['大事'], 副职业: ['配方'],
};
function fields(parts: string[]) {
  if (!parts.length) return root;
  if (parts.length === 2 && own(children, parts[0])) return children[parts[0]];
}

function publicKey(key: string, keys: string[]) {
  if (keys === actor && key === '新增装备') return '装备';
  if (key === '背包' && (keys === root || keys === actor)) return '物品';
  if (keys === root && (key === '在场NPC' || key === '主角经历')) return field(key);
  return key.startsWith('新增') && keys.includes(key.slice(2)) ? key.slice(2) : key;
}

function publicRow(row: Data, keys: string[]) {
  const out: Data = {};
  for (const [k, v] of Object.entries(row)) {
    if (keys === root && (k === '_离场原卡编号' || k === '返场NPC' || retiredRoot(k))) continue;
    if (keys === actor && retiredActorField(k)) continue;
    const key = publicKey(k, keys);
    // 新行队列为空时也不要覆盖存量表，含空的对象、缩减快照和只写的小传、心声。
    if (key !== k && k.startsWith('新增') && (own(row, key) || (key === '物品' && own(row, '背包')) ||
      (key === '经历' && keys === root && own(row, '主角经历')) || (key === 'NPC' && own(row, '在场NPC')))) continue;
    let value = v;
    if (object(v)) {
      const nested = keys === root && own(children, key) ? children[key] : undefined;
      if (nested) value = Object.fromEntries(Object.entries(v).map(([id, entry]) => {
        if (!object(entry)) return [id, entry];
        return [id, publicRow(key === '宠物' && entry.在场 === false ? restingPet(entry) : entry, nested)];
      }));
      else if (keys === actor && key === '_记忆') {
        // 仅隐藏客户端写入时间，保留剧情时间、地点、正文及原存档。
        value = Object.fromEntries(Object.entries(v).map(([layer, rows]) => {
          if (!['shortTerm', 'longTerm', 'core'].includes(layer) || !Array.isArray(rows)) return [layer, rows];
          return [layer, rows.map(entry => {
            if (!object(entry) || !own(entry, 'addedAt')) return entry;
            const copy = { ...entry };
            delete copy.addedAt;
            return copy;
          })];
        }));
      }
      else if (key === '_尚缺') value = Object.fromEntries(Object.entries(v).map(([name, count]) => [publicKey(name, actor), count]));
    } else if (Array.isArray(v) && (keys === actor && k === '_经历' || keys === root && key === '经历' && !k.startsWith('新增'))) {
      value = importantDeeds(v);
    } else if (Array.isArray(v) && ['_锁定', '_锁定字段', '_已初始化空栏', '锁定字段'].includes(k)) {
      value = [...new Set(v.map(t => typeof t === 'string' ? publicKey(t, keys) : t))];
    }
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

export function publicMvuData(data: Data): Data {
  return publicRow(data, root);
}

// 通用别名都指向同一个世界钱包。仅匹配完整路径，不修改同名自定义变量。
function walletAlias(path: string) {
  const match = /^\/(?:世界\/)?(?:当地|本地)货币(名|名称|余额)?$/.exec(path);
  return match ? '/世界/当地货币' + (match[1]?.startsWith('名') ? '名' : '') : path;
}

// 旧回复有时把只读摘要「_近期大事」去掉下划线当作追加入口。仅识别编号下的末尾追加路径。
function factionDeedPath(path: string) {
  return path.replace(/^(\/势力\/F\d+)\/近期大事\/-$/, '$1/大事/-');
}

export function publicMvuPath(path: string) {
  if (!path.startsWith('/')) return path;
  const source = factionDeedPath(path.replace(/^\/stat_data\//, '/'));
  const parts = walletAlias(source).slice(1).split('/');
  for (let i = 0; i < Math.min(4, parts.length); i++) {
    const scope = fields(parts.slice(0, i));
    if (scope) parts[i] = publicKey(parts[i], scope);
  }
  return '/' + parts.join('/');
}

// 历史失败记录仍保留原文，仅供本地修复入口识别旧版场景拦截。
export const legacySceneFailure = (reason: string) =>
  /(?:离场|返场)依据|不能直接离场|新人物缺少本人在场|不为已离场的人物建档|不能按新人物返场并离场/.test(reason);

// 只处理系统编写的提示和诊断，不对真实物品名、返回原文或用户变量进行全局替换。
export function publicMvuText(text: string) {
  return text.replace(/\/在场NPC(?=\/|$)/g, '/NPC').replace(/\/背包(?=\/|$)/g, '/物品')
    .replace(/\/主角经历(?=\/|$)/g, '/经历')
    .replace(/新增(?=NPC|装备|物品|宠物|天赋|技能|称号|限时状态|经历|记忆|小传|心声|任务|势力|配方|大事)/g, '');
}

function tradeValue(v: unknown, external: boolean) {
  if (!object(v)) return v;
  const result = { ...v };
  for (const side of ['收到', '交出']) {
    const rows = v[side];
    if (Array.isArray(rows)) result[side] = rows.map(row => !object(row) || typeof row.编号 !== 'string' ? row : {
      ...row, 编号: external ? row.编号.replace(/^\/新增(物品|装备)\/(\d+)$/, '/$1/$2')
        : row.编号.replace(/^\/(物品|装备)\/(\d+)$/, '/新增$1/$2'),
    });
  }
  return result;
}

function rowKeys(path: string) {
  if (/^\/(?:NPC|宠物)\/[^/]+$/.test(path)) return actor;
  if (/^\/势力\/[^/]+$/.test(path)) return children.势力;
}

export function publicMvuOperation(item: Data): Data {
  const op = { ...item };
  for (const k of ['path', 'from', 'to']) {
    const path = op[k];
    if (typeof path === 'string') op[k] = publicMvuPath(path);
  }
  if (op.op === 'insert' && op.path === '/返场NPC/-' && typeof op.value === 'string' && /^[CG]\d{1,12}$/.test(op.value)) {
    return { ...op, op: 'replace', path: '/NPC/' + op.value + '/在场', value: true };
  }
  if (op.op === 'insert' && op.path === '/返场NPC/-' && object(op.value) &&
      typeof op.value.原编号 === 'string' && /^[CG]\d{1,12}$/.test(op.value.原编号) && object(op.value.记忆)) {
    return { ...op, path: '/NPC/' + op.value.原编号 + '/记忆/-', value: op.value.记忆 };
  }
  if (typeof op.path === 'string' && object(op.value)) {
    const keys = rowKeys(op.path);
    if (keys) op.value = publicRow(op.value, keys);
    else if (op.path.startsWith('/交易事件/')) op.value = tradeValue(op.value, true);
  }
  return op;
}

function internalRow(value: Data, keys: string[]) {
  const row = { ...value };
  for (const key of keys) {
    if (!own(row, key)) continue;
    // 原卡也支持以名字为键的技能、装备等，由原卡解析器校验并转换；标准数组直接使用原生中文字段。
    if (keys === actor && ['技能', '物品', '天赋', '称号'].includes(key) && !Array.isArray(row[key])) continue;
    const target = '新增' + key;
    if (own(row, target)) throw Error(key + '只需提交一次，不能同时使用两套字段名');
    row[target] = row[key];
    delete row[key];
  }
  return row;
}

function childKey(scope: string[], key: string) {
  if (scope === actor && ['装备', '新增装备', '物品栏'].includes(key)) return '物品';
  return publicKey(key, scope);
}

// NPC 姓名和原卡 UID 必须先由 npcPathResolver 解析，不能越过在场、归属与唯一性检查。
export function internalMvuOperation(item: Data, data: Data, pointer: (s: string) => string[]): Data {
  if (typeof item.path !== 'string') return item;
  const rawPath = item.path.replace(/^\/stat_data\//, '/');
  // “-”在末尾没有可替换的旧行。仅把明确的势力大事对象转换为追加，仍校验编号、锁和内容。
  const appendDeed = item.op === 'replace' && isRelaxedMvu() && /^\/势力\/F\d+\/大事\/-$/.test(rawPath) &&
    object(item.value) && typeof item.value.描述 === 'string';
  const insert = item.op === 'add' || item.op === 'insert' || appendDeed;
  const source = !insert ? rawPath : rawPath === '/主角/经历/-' ? '/经历/-' : factionDeedPath(rawPath);
  const path = object(data.世界) && own(data.世界, '当地货币') ? walletAlias(source) : source;
  const parts = pointer(path);
  const encoded = path.slice(1).split('/');
  let value = item.value;
  for (let i = 0; i < Math.min(4, parts.length); i++) {
    const scope = fields(parts.slice(0, i));
    if (!scope) continue;
    const raw = parts[i], key = childKey(scope, raw);
    if (!scope.includes(key)) continue;
    if (scope === root && ['NPC', '任务', '势力'].includes(key)) continue;
    let parent: unknown = data;
    for (const p of parts.slice(0, i)) parent = object(parent) && own(parent, p) ? parent[p] : undefined;
    if (!object(parent)) continue;
    const queue = '新增' + key;
    if (scope === actor && (key === '小传' || key === '心声') && own(parent, queue)) {
      encoded[i] = queue;
      break;
    }
    const table = key === '物品' ? '背包' : key === '经历' && scope === root ? '主角经历' : key;
    const last = parts[i + 1];
    const direct = parts.length === i + 2;
    const named = !!last && last !== '-' && !/^\d+$/.test(last) &&
      ['物品','装备','技能','天赋','称号','限时状态','宠物','配方'].includes(key);
    if (insert && direct && Array.isArray(parent[queue]) && (last === '-' || named && raw !== queue)) {
      if (last !== '-') {
        if (!object(value)) throw Error(key + '须逐条提交完整对象');
        const source = parent[table];
        if (object(source) && own(source, last)) throw Error('已有' + key + '请按原键修改具体字段');
        if (i === 0 && (key === '物品' || key === '装备') && /^I_B1_\d+$/.test(last)) {
          const other = parent[key === '物品' ? '装备' : '背包'];
          if (object(other) && own(other, last)) throw Error('该编号已在物品或装备表中，请按原编号修改具体字段');
        }
        const label = key === '宠物' ? '姓名' : '名称';
        // 仅丢弃模型猜测的空闲编号。仍交给正式新增队列分配编号、校验数量和重名。
        const generated = i === 0 && key === '物品' && isRelaxedMvu() && /^I_B1_\d+$/.test(last)
          && typeof value.名称 === 'string' && value.名称.trim();
        if (!generated) {
          if (own(value, label) && value[label] !== last) throw Error(key + '名称与路径不一致');
          value = { ...value, [label]: last };
        }
      }
      encoded[i] = queue;
      encoded[i + 1] = '-';
      break;
    }
    if (raw !== queue && own(parent, table)) encoded[i] = table;
  }
  const result: Data = { ...item, path: '/' + encoded.join('/') };
  if (insert) {
    const publicPath = publicMvuPath(result.path as string);
    const keys = rowKeys(publicPath);
    if (keys && object(value)) {
      value = internalRow(value, keys);
      // 模型偶尔会把人物子表与 value 并列，沿用原有的错位修复和冲突检查。
      if (keys === actor && encoded[0] === '新增NPC') {
        for (const key of actor) {
          const target = '新增' + key;
          if (Array.isArray(result[key]) && !own(result, target)) {
            result[target] = result[key];
            delete result[key];
          }
        }
      }
    }
    if (publicPath === '/交易事件/-') value = tradeValue(value, false);
    if (encoded.at(-1) === '-' && encoded.at(-2)?.startsWith('新增')) result.op = 'insert';
  }
  if (own(item, 'value')) result.value = value;
  return result;
}
