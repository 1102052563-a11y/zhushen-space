import { taskDues, type Payment } from './settlementDues';
import { currentVisit } from './settlementHonors';
import type { PlayerProfile } from '../store/playerStore';
import { canChooseWorldKeys, requestsSeedExchange, requestsWorldKeys, validateSettlementChoice } from './settlementIntent';
import type { SettlementPlan } from './settlementPlan';

export function settlementChoice(base:SettlementPlan, input:string) {
  validateSettlementChoice(input);
  const seedExchange = requestsSeedExchange(input), worldKeys = requestsWorldKeys(input);
  if ((seedExchange || worldKeys) && (!base.complete || !base.tasks.some(t=>t.kind==='主线' && !t.prof)))
    throw Error('特殊兑换必须先验收本次主线。');
  if (seedExchange && base.worldSource < 100) throw Error('本次世界之源不足 100%，无法转化世界之种。');
  if (worldKeys && !canChooseWorldKeys(base)) throw Error('本次未取得改领世界钥匙的资格。');
  const reasons = (base.gradeReasons ?? []).filter(r=>!r.includes('世界级宝箱') && (!seedExchange || !r.includes('黄金技能点')));
  if (seedExchange) return { ...base, seedExchange, worldKeys, amount:0, multiplier:0, encounterAmount:0,
    attrPoints:0, realAttrPoints:0, potential:0, skillPoints:0, goldSkillPoints:0, levels:0, brandLevels:0, chest:'',
    worldChest:false, medal:false, crystal:null, materials:[], gradeReasons:[...reasons,'主动转化世界之种，放弃常规通关奖励'] };
  if (worldKeys) return { ...base, seedExchange, worldKeys, worldChest:false,
    gradeReasons:[...reasons,'已选择世界钥匙 ×3，替代世界级宝箱'] };
  return {...base,seedExchange,worldKeys};
}

export function settlementQuote(plan:SettlementPlan, profile:PlayerProfile, legacy = new Map<string, Payment>()) {
  const { due, goodsDue, tracked, paidLines, dueLines, unknown, attributes } = taskDues(plan, legacy, profile.level >= 31);
  const prior = profile.visitAttributes;
  const recorded = prior?.visit === currentVisit() ? prior.normal + prior.real : 0;
  const attrPaid = Math.max(recorded, attributes.paid) - attributes.extraPaid;
  const attrFromLevel = 3 * plan.levels;
  // 任务承诺优先兑现。只有尚未覆盖的等级额度需要补足，独立另奖不冲抵。
  const topUp = Math.max(0, plan.attrPoints + plan.realAttrPoints - attrPaid - attrFromLevel - attributes.includedDue);
  const amounts: Required<Payment> = {
    乐园币: due.乐园币 ?? 0, 灵魂钱币: due.灵魂钱币 ?? 0,
    普通属性点: (plan.attrPoints ? topUp : 0) + (due.普通属性点 ?? 0),
    真实属性点: (plan.realAttrPoints ? topUp : 0) + (due.真实属性点 ?? 0),
    技能点: plan.skillPoints + (due.技能点 ?? 0), 黄金技能点: plan.goldSkillPoints + (due.黄金技能点 ?? 0),
    潜能点: plan.potential + (due.潜能点 ?? 0),
  };
  amounts[plan.currency] += plan.amount + plan.encounterAmount;
  if (profile.level + plan.levels < 31 && amounts.真实属性点) {
    amounts.普通属性点 += amounts.真实属性点;
    amounts.真实属性点 = 0;
  }
  return { amounts, goodsDue, tracked, paidLines, dueLines, unknown, attrPaid, attrFromLevel, attrDue:topUp + attributes.includedDue };
}
