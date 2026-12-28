import { entries, object, type Row } from './contextRows';
import { emptyText, entryView, locks, missing, rememberFields } from './fieldView';

const tables = ['背包', '技能', '天赋', '称号', '限时状态'];
const extraKeys = new Set(['化名','伪装境界','驻颜理由','外貌年龄','额外寿元','位置','种族','所属势力','立场']);
function actorView(source: Row) {
  const row = { ...source }, locked = locks(source);
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith('新增') || locked.has(key) ||
        ['姓名','身份','种类','主人','类别','状态','关系','_锁定','_已初始化空栏','_记忆'].includes(key)) continue;
    if (key.startsWith('_') ? missing(value) : emptyText(value)) delete row[key];
  }
  // 只筛选内置空白键。自定义附加信息、历史记录、动作与基础外貌各有自己的含义。
  if (row.附加信息 && !locked.has('附加信息')) {
    row.附加信息 = Object.fromEntries(Object.entries(object(row.附加信息)).filter(([key, value]) =>
      !extraKeys.has(key) || !emptyText(value) || locked.has('附加信息/' + key)));
  }
  if (row._记忆 && typeof row._记忆 === 'object' && !Array.isArray(row._记忆))
    row._记忆 = Object.fromEntries(Object.entries(object(row._记忆)).filter(([, v]) => !Array.isArray(v) || v.length));
  for (const key of tables) {
    const table = row[key];
    if (table && typeof table === 'object' && !Array.isArray(table))
      row[key] = Object.fromEntries(entries(table).map(([id, item]) => [id, entryView(item, id)]));
  }
  return row;
}

export function compactNpcFields(view: Row): Row {
  const result = { ...view };
  let changed = false;
  for (const group of ['在场NPC', '宠物']) {
    const rows = entries(view[group]);
    if (!rows.some(([, row]) => row.在场 !== false)) continue;
    result[group] = Object.fromEntries(rows.map(([id, row]) => [id, row.在场 === false ? row : actorView(row)]));
    changed = true;
  }
  return changed ? rememberFields(view, result) : view;
}
