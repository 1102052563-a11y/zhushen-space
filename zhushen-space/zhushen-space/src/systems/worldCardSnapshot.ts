import type { WorldOption } from '../components/WorldSelector';

export const cardFields = {
  name: '世界名', tier: '阶位', worldType: '类型', dangerLevel: '危险度',
  peakPower: '巅峰战力', contractorDist: '契约者分布', region: '地区', desc: '简介',
  entryPoint: '切入点', identity: '初始身份', mainMission: '主线', sideMission: '支线',
  warning: '警告', reward: '奖励预览', priorLegacy: '前人遗产', plotDrift: '剧情偏移',
  ecology: '本局生态', objective: '行动方向', atmosphere: '题材风貌',
} as const;
type Key = keyof typeof cardFields;
const keys = Object.keys(cardFields) as Key[];

// 只收录卡片的可见字段。世界书原文、生成请求和接口设置不属于入场记录。
export function snapshotWorldCard(world: WorldOption): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of keys) {
    if (world[key] == null && ['priorLegacy', 'plotDrift', 'ecology', 'objective', 'atmosphere'].includes(key)) continue;
    result[key] = String(world[key] ?? '');
  }
  return result;
}

export function revisedCardFields(before: Record<string, string> | undefined, current: Record<string, string>) {
  if (!before) return [];
  return keys.filter(key => (before[key] || '') !== (current[key] || ''));
}

/** 只指出入场时改动的事实，勿让旧世界观推翻它或让新一轮重新执行入场事件。 */
export function entryCorrections(snapshot?: Record<string, string>, changes?: string[]) {
  if (!snapshot || !changes?.length) return '';
  const fields = keys.filter(key => changes.includes(key))
    .map(key => cardFields[key] + '：' + (snapshot[key]?.trim() || '（已清空）'));
  if (!fields.length) return '';
  return '【本次入场修订】以下是入场时的初始设定，优先于旧世界观。后续以实际进度为准，勿重复执行入场事件、收取费用或发奖。\n' + fields.join('\n');
}
