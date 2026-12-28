/** 识别本轮结算操作，不扫描历史中的回归提示。 */
export function requestsSettlement(input: string) {
  return input.includes('【结算任务】') || /^(?:确认|强行)回归[。！!]?$/u.test(input.trim());
}
