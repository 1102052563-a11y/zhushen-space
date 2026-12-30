// 蓝图仅是建议，领地形态与功能均可由玩家自由描述。
export type FacilityKind = '生产' | '研究' | '训练' | '生态' | '剧情';
export interface Blueprint {
  name: string;
  kind: FacilityKind;
  appearance: string;
  effect: string;
  description?: string;
  reason?: string;
  cost: number; // 乐园币
  hours: number; // 施工时间，乐园小时
  material?: string;
  amount?: number;
  input?: string; // 生产或研究消耗的原料
  output?: string; // 每轮产物名或研究目标
  cycle?: number; // 每轮乐园小时
  branches?: string[];
  upgradeId?: string; // 原建筑 ID
  upgradeFromLevel?: number;
}
export interface TerritoryProposal {
  id: string;
  turn: number;
  summary: string;
  name?: string;
  form?: string;
  appearance?: string;
  blueprints: Blueprint[];
  event?: string;
}
export interface LandLog {
  time: string;
  text: string;
}
