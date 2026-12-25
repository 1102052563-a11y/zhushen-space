import { publicMvuPath } from './publicPaths';
import { isNpcNameKey, resolveNpcKey } from './npcPaths';

type Kind = 'batch' | 'single';
type Row = Record<string, unknown>;
type Change = { op: string; path: string; value: unknown };
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const change = (op: string, path: string, value: unknown): Change => ({ op, path, value });

// 只用于辨认文本和追加数组。可写字段、人物范围、锁定与实际数据类型仍由补录快照逐条校验。
const heroText = new Set(['身份', '职业', '原职业', '头衔', '外貌基底', '体型', '性别', '种族', '种族详情', '性格', '性格详情', '背景']);
const npcText = new Set(['性别', '形态', '性格', '对主角称呼', '背景', '外观', '常驻外貌', '当前动机', '短期目标',
  '长期目标', '外貌详情', '头衔', '职业', '年龄', '自述', '范例台词', '原则底线']);
const arrays = new Map([
  ['新增物品', '新增物品'], ['新增装备', '新增物品'], ['装备', '新增物品'], ['物品', '新增物品'], ['背包', '新增物品'],
  ['新增技能', '新增技能'], ['技能', '新增技能'], ['新增天赋', '新增天赋'], ['天赋', '新增天赋'],
  ['新增称号', '新增称号'], ['称号', '新增称号'],
]);
const identifier = /^(?:(?:人物|角色|物品|技能|天赋|装备|目标|所属|NPC)?(?:id|编号)|uid|ownerId|itemId|skillId|归属者|持有者|主人|所有者|所属NPC)$/i;
const ambiguous = (row: Row) => Object.keys(row).some(k => identifier.test(k) || k.startsWith('_'));
function newRow(row: unknown) {
  return object(row) && typeof row.名称 === 'string' && !!row.名称.trim() && !ambiguous(row) &&
    (!Object.hasOwn(row, '数量') || typeof row.类型 === 'string');
}

// 新人内部数组没有存量条目。两种键若指向同一组，保留整条原操作交由严格校验，不合并或覆盖。
function newcomer(row: unknown) {
  if (!object(row) || ambiguous(row) || typeof row.姓名 !== 'string') return;
  const pairs: [string, unknown][] = [];
  let changed = false;
  for (const [key, value] of Object.entries(row)) {
    if (key === '外貌') {
      pairs.push(['外观', value]);
      changed = true;
      continue;
    }
    const target = arrays.get(key);
    if (!target) pairs.push([key, value]);
    else {
      if (target === '新增称号' || !Array.isArray(value) || !value.every(newRow)) return;
      pairs.push([target, value]);
      if (target !== key) changed = true;
    }
  }
  if (new Set(pairs.map(([k]) => k)).size !== pairs.length) return;
  return changed ? Object.fromEntries(pairs) : row;
}

function append(op: string, path: string, key: string, index: string | undefined, value: unknown) {
  // replace 仅可能是把明确标为“新增”的整个收集数组一次写满。存量表和已有索引禁止解释为追加。
  if (op === 'replace' && (!key.startsWith('新增') || index !== undefined || !Array.isArray(value))) return;
  if (index !== undefined && index !== '-' && (index !== '0' || Array.isArray(value))) return;
  const rows = Array.isArray(value) ? value : [value];
  if (!rows.length) return;
  if (key === '新增NPC') {
    const people = rows.map(newcomer);
    if (people.some(p => !p)) return;
    return people.map(person => change('insert', path + '/-', person));
  }
  if (rows.every(newRow)) return rows.map(row => change('insert', path + '/-', row));
}

function expand(op: string, path: string, value: unknown, kind: Kind, names?: Record<string, string>): Change[] | undefined {
  const people = /^\/新增NPC(?:\/([^/]+))?$/.exec(path);
  if (people && kind === 'batch') return append(op, '/新增NPC', '新增NPC', people[1], value);
  const parts = /^(\/在场NPC\/C\d+|\/主角档案|\/主角)(?:\/([^/]+)(?:\/([^/]+))?)?$/.exec(path);
  if (!parts) return;
  const [, root, key, index] = parts;
  const npc = root.startsWith('/在场NPC/');
  if (!npc && kind === 'single') return;

  if (!key || (npc && kind === 'batch' && key === '补充说明' && !index)) {
    if (!object(value)) return;
    if (npc && Object.hasOwn(value, '外貌') && Object.hasOwn(value, '外观')) return;
    if (Object.hasOwn(value, '姓名')) {
      const id = npc ? root.split('/')[2] : 'B1';
      if (key || !names || !Object.hasOwn(names, id) || typeof value.姓名 !== 'string' ||
          !value.姓名.trim() || value.姓名 !== names[id]) return;
    }
    // 整组中与快照完全一致的姓名仅供校对，不生成写入只读字段的操作。
    const children = Object.entries(value).filter(([k]) => k !== '姓名');
    // 字段名只允许一个路径分量。不能把对象键里的斜线当作额外指令，或忽略冲突的身份编号。
    if (!children.length || children.some(([k]) => !k || /[/~]/.test(k) || identifier.test(k))) return;
    return children.flatMap(([k, v]) => {
      const child = path + '/' + k;
      return expand(op, child, v, kind, names) ?? [change(op, child, v)];
    });
  }
  const group = arrays.get(key);
  if (npc && group && (group !== '新增称号' || kind === 'single')) {
    return append(op, root + '/' + group, key, index, value);
  }
  if (kind !== 'batch' || typeof value !== 'string') return;
  if (npc && key === '补充说明' && index && /^E[1-9]\d*$/.test(index)) return [change('replace', path, value)];
  if (index) return;
  if (npc && key === '外貌') return [change('replace', root + '/外观', value)];
  if (npc && npcText.has(key)) return [change('replace', path, value)];
  if (!npc && heroText.has(key)) return [change('replace', '/主角档案/' + key, value)];
  if (!npc && key === '外观') return [change('replace', '/主角/外观', value)];
}

export function expandFillOperation(value: unknown, kind: Kind, names?: Record<string, string>): {
  operations: unknown[]; notes: string[]; problem?: string;
} {
  const original = { operations: [value], notes: [] };
  if (!object(value) || Object.keys(value).length !== 3 || !Object.hasOwn(value, 'value')) return original;
  const { op, path } = value;
  if ((op !== 'add' && op !== 'insert' && op !== 'replace') || typeof path !== 'string') return original;
  let source = path.replace(/^\/stat_data\//, '/'), body = value.value;
  const npc = /^\/(?:NPC|在场NPC)\/([^/]+)(\/.*)?$/.exec(source);
  // 旧表可用本次快照中唯一的姓名定位，绝不把陌生姓名当成新增指令。
  const publicPath = source.startsWith('/NPC/');
  if (npc && names) {
    const [, key, rest] = npc;
    let id: string | undefined;
    try { id = resolveNpcKey(key, names); }
    catch (error) {
      return { ...original, problem: error instanceof Error ? error.message : 'NPC 姓名不唯一，请使用原编号' };
    }
    if (id) source = '/在场NPC/' + id + (rest ?? '');
    else if (!publicPath) return original;
    else if (kind === 'batch' && !rest && (op === 'insert' || op === 'add') &&
        (key === '-' || isNpcNameKey(key)) &&
        object(body) && typeof body.身份 === 'string' && body.身份.trim()) {
      const name = key === '-' ? body.姓名 : key;
      if (typeof name !== 'string' || !isNpcNameKey(name)) return { ...original, problem: '新人物须有中文姓名' };
      if (Object.hasOwn(body, '姓名') && body.姓名 !== name) return { ...original, problem: '路径与新人物姓名不一致' };
      source = '/新增NPC/-';
      body = { ...body, 姓名: name };
    } else return { ...original, problem: kind === 'single' ? '只能给本次选中的 NPC 补录' :
      '未匹配本轮在场 NPC。请用表中原编号，新人物须按中文姓名 insert 含身份的完整对象' };
  }
  // 只接受已解析为本轮人物的单条名称路径。编号、旧索引和 replace 不可解释成创建。
  const named = /^(\/在场NPC\/C\d+\/)(物品|装备|技能|天赋|称号)\/([^/]+)$/.exec(source);
  if (npc && names && named && !['-', '0'].includes(named[3]) && op !== 'replace') {
    const [, actor, group, token] = named;
    const name = token.replace(/~1/g, '/').replace(/~0/g, '~');
    if (/~(?![01])/.test(token) || /^(?:_|[IS]_[BCG]\d+_|constructor$|prototype$|\d+$)/i.test(name) ||
        !name.trim() || name !== name.trim() || name.length > 80 || !object(body)) {
      return { ...original, problem: '补录须使用条目名称与完整对象，不能改写原编号' };
    }
    if (Object.hasOwn(body, '名称') && body.名称 !== name) return { ...original, problem: group + '名称与路径不一致' };
    if (kind === 'batch' && group === '称号') return { ...original, problem: '批量补档不补称号，可用单人补录' };
    const row = { ...body, 名称: name };
    if (!newRow(row)) return { ...original, problem: group + '不能指定编号或其他持有者' };
    const target = actor + arrays.get(group) + '/-';
    return { operations: [change('insert', target, row)], notes: [] };
  }
  const operations = expand(op, source, body, kind, names);
  if (!operations) return original;
  const first = operations[0];
  if (operations.length === 1 && first.op === op && first.path === path && first.value === value.value) return original;
  // 新协议正常读写只在内部改用在场表和新增队列，不把它误报为格式错误。
  if (npc && publicPath && operations.length === 1 && first.op === op) {
    const creation = source === '/新增NPC/-' && first.path === source && object(body) && !Object.hasOwn(body, '外貌');
    const sameEntry = first.value === body && publicMvuPath(first.path) === publicMvuPath(source);
    if (creation || sameEntry) return { operations, notes: [] };
  }
  // 组级对象中未经校验的子键不写进说明，即使只有一个子键。
  const group = /^\/(?:主角(?:档案)?|在场NPC\/C\d+(?:\/补充说明)?)$/.test(source);
  const summary = group || operations.length > 1 ? '拆为 ' + operations.length + ' 条独立操作'
    : first.path === path && first.op === op ? '规范条目结构' : '转为 ' + first.op + ' ' + publicMvuPath(first.path);
  const note = op + ' ' + publicMvuPath(path) + ' 已' + summary + '。';
  return { operations, notes: [note.length > 160 ? note.slice(0, 159) + '…' : note] };
}
