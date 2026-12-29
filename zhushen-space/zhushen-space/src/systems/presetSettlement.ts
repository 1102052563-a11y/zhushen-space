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
    '完成任务数量应写「' + main + '（主线）＋ ' + side + '（支线）」。',
    ...(terms.length ? ['主线尚未达成。条款只作原始记录，按公示及适用豁免核验。', ...terms] : []),
    '按编号核对任务和各环。已验收的强制环全部完成时可直接离场，未选可选环不扣分。跳过和未达成的环不计分、不发本环奖励。',
    serializeSettledTasks(done.map(t => ({ ...t, reward: taskPromises(t).find(p => !p.ring)?.reward ?? '' }))),
    ...(payments.length ? ['已实际发放（不得重复计入本次获得）', ...payments] : []),
  ].join('\n');
  return { done, summary };
}

export function settlementRating(plan: SettlementPlan): string {
  const { main, source, side, special } = plan.scores;
  const rated = plan.tasks.flatMap(questRings).filter(r => r.status === 'done');
  const mandatory = rated.filter(r => !r.optional);
  const display = (value: number | null) => value == null ? '本次无记录，权重按比例分配给其余项' : value + ' 分';
  const lines = [
    '【本世界综合评级与结算依据】',
    '主线 40% · ' + display(main) + '；世界之源 35% · ' + plan.worldSource + '% → ' + display(source),
    '支线及隐藏 15% · ' + display(side) + '；特殊表现 10% · ' + display(special),
    '已达成 ' + rated.length + ' 环，其中必选 ' + mandatory.length + ' 环、贪婪 ' + (rated.length - mandatory.length) +
      ' 环。环评级未记录时沿用任务评级，仍缺失的已达成目标以 B 为基准，不伪造原始评级。',
  ];
  if (!plan.complete && !plan.forced) {
    lines.push(plan.tasks.some(t => t.kind === '主线') ? '主线尚未全部完成，先提示确认回归，暂不发奖。' :
      '未找到本次主线记录，先按旧档原始回执核对主线完成情况，不依据世界之源推断任务结果。');
    return lines.join('\n');
  }
  lines.push(plan.forced ? '已确认强行回归，按 E 级零收益处理。' :
    '综合得分 ' + plan.score + '，综合评价 ' + plan.grade + '，不再调整档位。');
  lines.push('标准结算：' + plan.base + ' × ' + plan.multiplier + ' = ' + plan.amount + ' ' + plan.currency +
    '。已核实未付的战斗折算 ' + plan.encounterAmount + ' ' + plan.currency + '。');
  lines.push('普通属性点 +' + plan.attrPoints + '，真实属性点 +' + plan.realAttrPoints + '，技能点 +' + plan.skillPoints +
    '，黄金技能点 +' + plan.goldSkillPoints + '，潜能点 +' + plan.potential + '，等级 +' + plan.levels + '，烙印等级 +' + plan.brandLevels +
    '。升级附加点不重复计入。');
  lines.push('未开启世界专属宝箱 ' + (plan.chest ? plan.chest + ' ×1' : '无') + '，灵魂结晶 ' +
    (plan.crystal ? plan.crystal.size + ' ×' + plan.crystal.qty : '无') + '，通关勋章 ' + (plan.medal ? '×1' : '无') + '。');
  lines.push(plan.forced ? '本次为强行回归，不补发任务奖励，按原始公示与豁免办理，禁止自行写入惩罚。' :
    '以上为档位奖励。任务约定按已验收清单核对。顶层总酬与同类分环小计取较大者，明确另奖才相加。同额不同环各计一次，已领取部分须扣除。不得把已发金额或升级所得再次相加。');
  return lines.join('\n');
}
