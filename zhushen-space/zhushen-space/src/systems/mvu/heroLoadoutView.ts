import { compactMap, object, type Row } from './contextRows';
import { entryView } from './fieldView';

/** 只精简已经过预算筛选的主角条目，不重查存档、不改变列表顺序和写入入口。 */
export function compactHeroLoadout(view: Row): Row {
  let result = view;
  for (const key of ['背包', '装备', '技能']) {
    const table = object(view[key]);
    if (!Object.keys(table).length) continue;
    if (result === view) result = { ...view };
    result[key] = compactMap(table, entryView);
  }
  return result;
}
