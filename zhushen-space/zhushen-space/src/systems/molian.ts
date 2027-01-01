/** 魔镰传承。只随玩家亲选主树创建。 */
export const MOLIAN_TREE_ID = 'tree_molian_v1';
export type MolianRoute = 'blood' | 'dance' | 'hunt';
export interface MolianState {
  eligible: boolean; // 星图初醒资格，兼容旧档井底记录
  route?: MolianRoute;
  weapon: string; // 武器物品 ID
  nodes: string[]; // 实际有效的节点
  done: string[]; // 完成的课程、试炼
  stage: number; // 0..14 当前已学最高阶段
  fire: number; // 0..14 黑焰进阶
  relic?: string; // 真品编号
  eyes: number; // 真品已开放上限 0..5
  revision: number;
  trial?: { id: string; title: string; text: string; round: number; token: string; world?: string };
  evidence: string[];
  log: string[];
  reports: string[];
  lastBattle?: string;
  marks: string[];
  practice?: string;
  ordinary?: boolean; // 归鞘
  backup?: string;
  adapt?: number;
  refused?: boolean;
  origin?: number;
  lockLast?: boolean;
  observation?: MolianRoute;
  // 分世界限制。同名世界以独立实例计，切树不重置。
  scopes?: Record<string, { noHeal?: boolean; lightSpent?: boolean; overdrawn?: boolean; reserve?: boolean; retreated?: boolean; bladeBan?:boolean; helpers?:string[] }>;
  weaponReady?: boolean; relicOn?: boolean; skillIds?: string[]; // 仅快照
  noHeal?: boolean; lightSpent?: boolean; overdrawn?: boolean; reserve?: boolean; retreat?: boolean; bladeBan?:boolean; // 仅快照
  // 已完成世界的时间戳基线，防止利用早期存档中的记录重复换修或领补助。
  routeSince?: number;
  lessonSince?: number;
  credit?: number;
  avatars?: string[]; // 按编号保留永久伤势，空字符串为完好
  favors?: string[];
  history?: string[];
  bridge?: string;
  eyeFate?: string;
  source?: string;
  tracked?: string;
  pursuit?: {world:string;id:string;name:string}; // 只续接同世界同实体的身份，不携带钩、判定和血样
  mentor?: string;
  testimony?: string; // 等待交付的见证摘要
  beneficiary?: string;
}
export function newMolian(): MolianState {
  return {eligible:false, weapon:'', nodes:[], done:[], stage:0,fire:0, eyes:0,
    revision:0, evidence:[], log:[], reports:[], marks:[]};
}
