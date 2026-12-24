import type { ArchivedTask, MiscTask } from '../store/miscStore';
import { serializeSettledTasks } from './miscParser';
import { isHomeWorld } from './worldScope';

interface SettlementInputs {
  worldName: string;
  lastWorldSettleAt: number;
  archivedTasks: readonly ArchivedTask[];
  tasks: readonly MiscTask[];
}

// 进入世界后地点可能被写入世界名（如「甲铁城·金刚郭」），允许同根任务早于边界戳。
function sameRoot(a?: string, b?: string): boolean {
  const x = String(a || '').trim(), y = String(b || '').trim();
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const rx = x.split(/[·\s/、]/)[0], ry = y.split(/[·\s/、]/)[0];
  return rx.length >= 2 && rx === ry;
}

function forcedDone(task: MiscTask): boolean {
  const rings = Array.isArray(task.rings) ? task.rings : [];
  const forced = rings.filter(r => !r.optional);
  return forced.length > 0 && forced.every(r => r.status === 'done' || r.status === 'skipped');
}

/** 进行中但强制环全达成的任务也计入完成数。清单与评分只看前 40 条，完成数统计全部。 */
export function settlementTasks({ worldName, lastWorldSettleAt, archivedTasks, tasks }: SettlementInputs) {
  const cur = worldName || '';
  const since = lastWorldSettleAt || 0;
  const archived = archivedTasks.filter(t => !isHomeWorld(t.worldName || cur) &&
    (t.settledAt > since || sameRoot(t.worldName, cur)));
  const active = isHomeWorld(cur) ? [] : tasks.filter(t => Array.isArray(t.rings) && t.rings.some(r => r.status === 'done'));
  const done = [...active, ...archived].slice(0, 40);
  if (!done.length) return undefined;

  const finished = archived.filter(t => /完成|达成|成功/.test(t.status || '') && !/失败|放弃|作废|取消|未完成/.test(t.status || ''));
  const completed = [...finished, ...active.filter(forcedDone)];
  const mainDone = completed.filter(t => t.kind === '主线').length;
  const sideDone = completed.length - mainDone;
  const failCnt = archived.filter(t => /失败|放弃|作废|取消/.test(t.status || '')).length;
  const summary =
    `【本世界任务完成统计（系统已精确统计·结算面板的「完成任务数量」必须原样照抄下面的数字，严禁自己另数、漏数、或只报当前进行中那一条）】\n` +
    `- 完成主线：${mainDone} 条\n- 完成支线/隐藏：${sideDone} 条\n- 失败/放弃（不计入完成数）：${failCnt} 条\n` +
    `⇒ 结算面板【完成任务数量】这一行必须写成：「${mainDone}（主线）＋ ${sideDone}（支线）」，一字不差。\n\n` +
    `【逐条清单（每条含各环目标·评级·主角行为总结，供逐环评价与发奖参考；勿遗漏）】\n${serializeSettledTasks(done)}\n` +
    `— 上列为主角在本结算世界内已完成/已达成的任务线与每一环（**含"进行中但强制环已全部达成、玩家见好就收就地结算"的主线/任务——这类一律算已完成、已计入上面的完成条数，绝不能因为它状态还写"进行中"就报成 0**）。【综合评价】逐环评分直接采用各环已给评级；【完成任务数量】照抄上面统计、逐条/逐环列举须覆盖全部。综合评级与发奖档位见下方【综合评级·系统建议】。`;
  return { done, summary };
}

const grades = ['E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
const gradePoints = new Map(grades.map((grade, index) => [grade, index]));

/** 已达成及跳过环的评分占 75%，世界之源占 25%。贪婪环只奖励实际完成的环。 */
export function settlementRating(done: readonly MiscTask[], ws: number): string {
  const wsPts = ws <= 0 ? 0 : ws < 30 ? 1 : ws < 55 ? 2 : ws < 80 ? 3 : ws < 100 ? 4 : ws < 120 ? 5 : ws < 145 ? 6 : 7;
  const rings = done.flatMap(t => Array.isArray(t.rings) ? t.rings : []);
  const ringPts = rings
    .filter(r => (r.status === 'done' || r.status === 'skipped') && r.rating)
    .map(r => gradePoints.get(String(r.rating).toUpperCase().trim()))
    .filter((p): p is number => typeof p === 'number');
  const avgRing = ringPts.length ? ringPts.reduce((a, b) => a + b, 0) / ringPts.length : wsPts;
  const greedyDoneN = rings.filter(r => r.optional && r.status === 'done').length;
  const greedyBonus = Math.min(2, greedyDoneN * 0.5);
  const finalPts = Math.max(0, Math.min(7, Math.round(wsPts * 0.25 + avgRing * 0.75 + greedyBonus)));
  return `【本世界综合评级·系统建议（结算面板【综合评价】以此为准）】\n` +
    `- 各已达成环平均评分（主导·占七成半）→ ${grades[Math.round(avgRing)] || '—'}（共 ${ringPts.length} 环计入·含已完成的贪婪环）\n` +
    `- 世界之源 ${ws}%（辅助·占两成半）→ 档位 ${grades[wsPts]}\n` +
    `- 贪婪环完成加成：**+${greedyBonus} 档**（本世界打通 ${greedyDoneN} 个贪婪环·高风险高回报，打通即拔评级）\n` +
    `- **综合评级 = 各环平均评分×0.75 ＋ 世界之源档位×0.25 ＋ 贪婪加成·四舍五入 = 【${grades[finalPts]}】**（以各环评分为主导）\n` +
    `⇒ 结算的【综合评价】与奖励乘数**采用此建议评级 ${grades[finalPts]}**：任务结算**不只看世界之源%，每一环的评分同样计入**——各环打得漂亮(S/A)就把综合评级往上拉，别只因世界之源低就压到 D。除非有明确剧情理由，最多微调 ±1 档并写明原因。`;
}
