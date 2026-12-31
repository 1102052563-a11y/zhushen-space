/** 控制本轮变量视图、更新协议和 NPC 建档规则，不裁剪已有存档。 */
export interface MvuContextOptions {
  enabled: boolean;
  battleFocus?: boolean;
  fullTurns: number;
  mode: 'economy' | 'balanced' | 'extended' | 'full';
  maxChars: number;
  npcDetail: number;
  npcIndex: number;
  sleepTurns: number;
  itemDetail: number;
  skillDetail: number;
  recentDeeds: number;
  sideQuests: number;
  autoWake: boolean;
  dynamicRules: boolean;
  sceneRules: boolean;
  tieredNpcs: boolean;
  compactNpcLoadout: boolean;
  compactNpcFields: boolean;
  compactHeroFields: boolean;
  compactProtocol: boolean;
}

const defaults: MvuContextOptions = {
  enabled: true, battleFocus: true, fullTurns: 5, mode: 'balanced', maxChars: 0,
  npcDetail: 3, npcIndex: 20, sleepTurns: 30, itemDetail: 15, skillDetail: 12,
  recentDeeds: 5, sideQuests: 3, autoWake: true, dynamicRules: true, sceneRules: true,
  tieredNpcs: true, compactNpcLoadout: true, compactNpcFields: true,
  compactHeroFields: true, compactProtocol: true,
};

const switchFields = [
  'enabled', 'battleFocus', 'autoWake', 'dynamicRules', 'sceneRules', 'tieredNpcs', 'compactNpcLoadout', 'compactNpcFields',
  'compactHeroFields', 'compactProtocol',
] as const;
export type MvuContextSwitch = typeof switchFields[number];

export const contextLimits = {
  maxChars: 1000000,
  fullTurns: 9999, npcDetail: 200, npcIndex: 2000, sleepTurns: 9999,
  itemDetail: 500, skillDetail: 500, recentDeeds: 100, sideQuests: 100,
};

export const contextBudgets = { economy: 24000, balanced: 42000, extended: 68000, full: 0 } as const;

/** 只统计变量快照和更新规则。0 表示不限，关键资料可以超出软上限。 */
export function contextBudget(o: MvuContextOptions): number {
  return o.enabled && o.mode !== 'full' ? o.maxChars || contextBudgets[o.mode] : 0;
}

export function readMvuContext(value?: unknown): MvuContextOptions {
  const result = { ...defaults };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const input = value as Record<string, unknown>;
  for (const key of switchFields) {
    const v = input[key];
    if (typeof v === 'boolean') result[key] = v;
  }
  for (const key of Object.keys(contextLimits) as (keyof typeof contextLimits)[]) {
    const v = input[key];
    if (typeof v === 'number' && Number.isFinite(v))
      result[key] = Math.max(0, Math.min(contextLimits[key], Math.floor(v)));
  }
  const mode = input.mode;
  if (mode === 'economy' || mode === 'balanced' || mode === 'extended' || mode === 'full') result.mode = mode;
  return result;
}
