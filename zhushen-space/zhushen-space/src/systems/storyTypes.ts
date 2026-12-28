import type { AttrKey, DiceAttrs, Difficulty, DiceMode } from './diceEngine';

export type StoryKind = 'check' | 'save' | 'pass' | 'blocked' | 'external';
export interface StoryIntent {
  action: string;
  actorName?: string;
  dcOverride?: number;
  pool?: 'P'|'A'|'E';
  kind: StoryKind;
  attr: AttrKey;
  difficulty: Difficulty;
  skill: string; // 例如「谈判」「开锁」，不适用为空
  reason: string;
  good: string;
  bad: string;
  cost?: string; // 存在此选项才允许带价成功
  advantage?: string; // 有利事实
  disadvantage?: string;
  target?: string;
  targetTier?: string;
  physical?: boolean; // 允许硬实力压制
}
export interface StoryFeature {
  name: string;
  level?: string;
  rarity?: string;
  effect?: string;
  type: 'skill' | 'talent' | 'equipment';
}
export interface StoryActor {
  level?: number;
  attrs: DiceAttrs;
  tier: string;
  features: StoryFeature[];
}
export interface StoryOptions {
  mode?: DiceMode;
  strict?: boolean; // 严格模式禁带价
  diffOverride?: Partial<Record<Difficulty, {rate:number; dc:number}>>;
  roll?: (sides:number)=>number; // 仅供自动测试
}
export type StoryOutcome = '大胜' | '严重失败' | 'pending' | '直接成功' | '无法完成' | '交由专属系统' | '大成功' | '成功' | '有代价的成功' | '失败' | '大失败';
export interface StoryResult {
  intent: StoryIntent;
  mode: DiceMode;
  outcome: StoryOutcome;
  success: boolean;
  dice: number[];
  chosen: number;
  total: number;
  dc: number; // D100 时普通成功的阈值
  chance: number; // 0..100 含带价
  cleanChance: number; // 0..100 不含带价
  modifier: number;
  breakdown: {label:string; value:number}[];
  edge: 'adv' | 'dis' | 'norm';
  consequence: string;
  reason: string;
}
