import { normalizeTier, TIERS } from './derivedStats';

export const seedExchangeInput = '【结算任务】【确认转化世界之种】';
export const worldKeysInput = '【结算任务】【领取世界钥匙】';
export const requestsSeedExchange = (input:string) => input.trim() === seedExchangeInput;
export const requestsWorldKeys = (input:string) => input.trim() === worldKeysInput;
export function validateSettlementChoice(input:string) {
  if (/【(?:确认转化世界之种|领取世界钥匙)】/.test(input) && !requestsSeedExchange(input) && !requestsWorldKeys(input))
    throw Error('世界之种或世界钥匙需单独确认，不能与其他行动同时提交。');
}

export function canChooseWorldKeys(plan: {worldChest?:boolean;playerTier:string;worldTier:string}) {
  return !!plan.worldChest && [plan.playerTier,plan.worldTier].every(t =>
    TIERS.findIndex(value => value === normalizeTier(t)) >= 7);
}

/** 识别本轮结算操作，不扫描历史中的回归提示。 */
export function requestsSettlement(input: string) {
  return input.includes('【结算任务】') || /^(?:确认|强行)回归[。！!]?$/u.test(input.trim());
}
