type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const entity = /^\/(?:stat_data\/)?(?:新增)?(任务|势力)(?:\/|$)/;

// 只在本轮可写的字典内解析名称。创建仍走原有的世界归属、正文证据和编号分配流程。
export function entityPathResolver(data: Data, pointer: (path: string) => string[]) {
  const tables = new Map<string, Data>();
  for (const group of ['任务', '势力']) {
    const table = data[group];
    if (object(table) && Array.isArray(data['新增' + group])) tables.set(group, table);
  }
  if (!tables.size) return;
  const created = new Map<string, Set<string>>();
  return (item: Data): Data => {
    const match = (path: unknown) => typeof path === 'string' ? entity.exec(path)?.[1] : undefined;
    if (item.op === 'move' && (tables.has(match(item.from) ?? '') || tables.has(match(item.to) ?? '')))
      throw Error('禁止移动任务或势力，请按原编号修改字段');
    const group = match(item.path);
    if (!group || typeof item.path !== 'string') return item;
    const table = tables.get(group);
    if (!table) return item;
    const path = item.path.replace(/^\/stat_data\//, '/');
    const [root, key, ...fields] = pointer(path);
    if (!key) throw Error('不可整表修改' + group);
    if (root !== group && (key !== '-' || fields.length)) throw Error('旧版追加路径仅支持 /' + group + '/-');
    const pattern = group === '任务' ? /^T_\d{1,12}$/ : /^F\d+$/;
    if (!fields.length) {
      if (item.op !== 'insert' && item.op !== 'add') throw Error('不能整档覆盖或删除' + group + '，请按原编号修改字段');
      if (!object(item.value)) throw Error('新' + group + '的 value 必须是单个对象');
      const value = { ...item.value };
      if (key !== '-') {
        if (/^(?:T_?|F)\d+$/i.test(key)) throw Error('新' + group + '请用名称，编号由前端分配');
        if (Object.hasOwn(value, '名称') && value.名称 !== key) throw Error(group + '名称与路径不一致');
        value.名称 = key;
      }
      const name = value.名称;
      if (typeof name !== 'string' || !name.trim()) throw Error('新' + group + '缺少名称');
      const seen = created.get(group) ?? new Set<string>();
      if (seen.has(name)) throw Error('同名' + group + '不能重复创建');
      seen.add(name);
      created.set(group, seen);
      return { ...item, op: 'insert', path: '/新增' + group + '/-', value };
    }
    if (key === '-') throw Error('新' + group + '的全部字段须写在同一个 value 中');
    if (pattern.test(key)) {
      if (!Object.hasOwn(table, key)) throw Error('本轮' + group + '表中没有此编号');
      return { ...item, path };
    }
    const matches = Object.entries(table).filter(([id, row]) => pattern.test(id) && object(row) && row.名称 === key);
    if (matches.length !== 1) throw Error(group + '名称未找到或不唯一，请用表中原编号更新');
    return { ...item, path: '/' + group + '/' + matches[0][0] + '/' + path.split('/').slice(3).join('/') };
  };
}
