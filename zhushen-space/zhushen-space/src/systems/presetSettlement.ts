import type { MiscTask } from '../store/miscStore';
import { serializeSettledTasks } from './miscParser';
import { questRings } from './questRings';
import { settlementComplete, settlementFailed, taskPromises, visitTasks, type SettlementInputs, type SettlementPlan } from './settlementPlan';

/** 已验收环参与逐项对账，整条任务是否完成另计。只收本次旅程，不按展示长度裁切统计。 */
export function settlementTasks(input: SettlementInputs, visit: MiscTask[] = visitTasks(input)) {
  if (!visit.length) return;
  const done = visit.filter(t => 'settledAt' in t || settlementComplete(t) || questRings(t).some(r => r.status === 'done'));
  const completed = visit.filter(settlementComplete);
  const main = completed.filter(t => t.kind === '主线').length;
  const side = completed.length - main;
  const hidden = completed.filter(t => t.hiddenQuest).length;
  const pending = visit.filter(t => t.kind === '主线' && !settlementComplete(t));
  const terms = pending.map(t => {
    const active = questRings(t).find(r => r.status === 'active' && !r.optional);
    const penalty = active?.penalty?.trim() || t.penalty?.trim() || '未公示额外惩罚';
    return t.id + ' ' + t.name + (t.awaitingNextRing ? '（等待续环）' : '') +
      (active ? ' 第' + active.idx + '环' : '') + '，原失败条款「' + penalty + '」';
  });
  const payments = visit.flatMap(t => {
    const { received, receivedGoods } = t;
    const items = [...Object.entries(received ?? {}).map(([k, n]) => k + ' ' + n),
      ...(receivedGoods ?? []).map(g => g.name + ' ×' + g.qty)];
    return items.length ? [t.id + ' ' + items.join('、')] : [];
  });
  const summary = [
    '【本世界任务完成统计】按以下数量填卡，部分达成只计已验收环，待续不算整条主线完成。',
    '- 完成主线：' + main + ' 条',
    '- 完成支线/隐藏：' + side + ' 条（支线 ' + (side - hidden) + '，隐藏 ' + hidden + '）',
    '- 失败/放弃（不计入完成数）：' + visit.filter(settlementFailed).length + ' 条',
    '任务链统计「' + main + '（主线）＋ ' + side + '（支线）」。有效项数以评级依据为准，不与链数相加。',
    ...(terms.length ? ['主线尚未达成。条款只作原始记录，按公示及适用豁免核验。', ...terms] : []),
    '按编号核对任务和各环。已验收的强制环全部完成时可直接离场，未选可选环不扣分。跳过和未达成的环不计分、不发本环奖励。',
    serializeSettledTasks(done.map(t => ({ ...t, reward: taskPromises(t).find(p => !p.ring)?.reward ?? '' }))),
    ...(payments.length ? ['已实际发放（不得重复计入本次获得）', ...payments] : []),
  ].join('\n');
  return { done, summary };
}

export function settlementRating(plan: SettlementPlan & {seedExchange?:boolean;worldKeys?:boolean}): string {
  const rated = plan.tasks.flatMap(questRings).filter(r => r.status === 'done');
  const mandatory = rated.filter(r => !r.optional);
  const lines = [
    '【本世界综合评级与结算依据】',
    '有效完成 ' + plan.effectiveCount + ' 项。' + (plan.mainRatingUnits == null ? '独立主线 ' : '主线实际验收 ') +
      plan.mainStages + '/' + plan.mainStagesTotal +
      (plan.mainRatingUnits == null ? '' : ' 环，评级折算 ' + plan.mainRatingUnits + ' 项') +
      '，支线 ' + plan.sideDone + '，隐藏 ' + plan.hiddenDone + '，贪婪 ' + plan.greedDone + '。失败 ' + plan.failed + ' 项。',
    ...(plan.gradeReasons ?? []),
    '已达成 ' + rated.length + ' 环，其中必选 ' + mandatory.length + ' 环、贪婪 ' + (rated.length - mandatory.length) +
      ' 环。环评级未记录时只记验收事实，不推断等级。',
  ];
  if (!plan.complete && !plan.forced) {
    lines.push(plan.tasks.some(t => t.kind === '主线') ? '主线尚未全部完成，先提示确认回归，暂不发奖。' :
      '未找到本次主线记录，先按旧档原始回执核对主线完成情况，不依据世界之源推断任务结果。');
    return lines.join('\n');
  }
  lines.push(plan.forced ? '已确认强行回归，按 E 级零收益处理。' :
    '综合评价 ' + plan.grade + '，不再调整档位。');
  lines.push('标准结算：' + plan.base + ' × ' + plan.multiplier + ' = ' + plan.amount + ' ' + plan.currency +
    '。已核实未付的战斗折算 ' + plan.encounterAmount + ' ' + plan.currency + '。');
  lines.push('普通属性点总额 ' + plan.attrPoints + '，真实属性点总额 ' + plan.realAttrPoints + '，技能点 +' + plan.skillPoints +
    '，黄金技能点 +' + plan.goldSkillPoints + '，潜能点 +' + plan.potential + '，等级 +' + plan.levels + '，烙印等级 +' + plan.brandLevels +
    '。升级附加点不重复计入。');
  lines.push('未开启世界专属宝箱 ' + (plan.chest ? plan.chest + ' ×1' : '无') + '，灵魂结晶 ' +
    (plan.crystal ? plan.crystal.size + ' ×' + plan.crystal.qty : '无') + '，通关勋章 ' + (plan.medal ? '×1' : '无') + '。');
  if (plan.seedExchange) lines.push('已明确转化世界之种 ×1。放弃标准通关奖，保留未付的任务约定。');
  if (plan.worldChest) lines.push('另发世界级宝箱 ×1。');
  if (plan.worldKeys) lines.push('已选择世界钥匙 ×3，替代世界级宝箱。');
  for (const item of plan.materials ?? []) lines.push(item.name + ' ×' + item.quantity);
  lines.push(plan.forced ? '本次为强行回归，不补发任务奖励，按原始公示与豁免办理，禁止自行写入惩罚。' :
    '以上为档位奖励。任务约定按已验收清单核对。顶层总酬与同类分环小计取较大者，明确另奖才相加。同额不同环各计一次，已领取部分须扣除。不得把已发金额或升级所得再次相加。');
  return lines.join('\n');
}
