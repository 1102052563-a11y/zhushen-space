import type { Dose } from './doseEffect';

export type Review = { proposal?: number | string; rule?: string };
export type Reviews = Map<string, Review>;

// 在本地修复前，只摘取已核准操作涉及的公开标量。既不保存变量表也不重放指令。
const publicFields = new Map([
  ['/主角/生命值', 'hp'], ['/主角/法力值', 'mp'], ['/主角/乐园币', '乐园币'],
  ['/主角/灵魂钱币', '灵魂钱币'], ['/世界/当地货币', '当地货币'],
  ['/世界/时间', '世界时间'], ['/杂项/轮回历', '轮回历'],
]);
export function reviewMvu(data: Record<string, unknown>, operations: readonly ({ path: string } | { op: 'move' })[]) {
  const rows: Reviews = new Map();
  for (const operation of operations) {
    if (!('path' in operation)) continue;
    const { path } = operation;
    const item = /^\/(?:物品|背包)\/([^/]+)\/数量$/.exec(path);
    const key = item ? 'item:' + item[1] : publicFields.get(path);
    if (!key) continue;
    const parts = item ? ['背包', item[1], '数量'] : path.slice(1).split('/');
    let proposal: unknown = data;
    for (const part of parts) {
      if (proposal && typeof proposal === 'object' && Object.hasOwn(proposal, part)) proposal = Reflect.get(proposal, part);
      else { proposal = undefined; break; }
    }
    if ((typeof proposal === 'number' && Number.isFinite(proposal)) ||
        (typeof proposal === 'string' && ['世界时间', '轮回历'].includes(key) && proposal.length <= 80 && !/[<>]/.test(proposal))) {
      rows.set(key, { proposal });
    }
  }
  return rows;
}

// 只有实际写入的药效才有回执。使用写入时的真实上限和净回复，避开形态维持费等后续调整。
export function reviewEffects(rows: Reviews, doses: readonly Dose[], notes: string[], clock?: string) {
  for (const key of ['hp', 'mp'] as const) {
    const matches = notes.filter(text => doses.some(d => d.key === key &&
      text.startsWith(d.name + ' · ' + key.toUpperCase() + ' 药效 +')));
    const rejected = notes.find(text => text.endsWith(key.toUpperCase() + ' 未核实消耗，未单独回复'));
    if (rejected) rows.set(key, { ...rows.get(key), rule: rejected });
    if (matches.length) rows.set(key, { ...rows.get(key), rule: matches.join('，') });
  }
  const reason = clock ?? notes.find(text => /分钟，(?:终点|提议时刻冲突)|时刻冲突|保留行动前时刻|已补回原日期/.test(text));
  if (reason) for (const key of ['世界时间', '轮回历']) rows.set(key, { ...rows.get(key), rule: reason });
}
