// 灭法之影的角色级档案随技能树账户和回合快照保存，切换星图不重置课业、魔灵和碑点。
import type { DaomoState } from './daomo';
export const ROUTES = { duanhun: '断魂影', pokong: '破空影', shimo: '噬魔影', jizhi: '极之影', daomo:'刀魔' } as const;
export type MiefaRoute = keyof typeof ROUTES;
// 角色仓库不反向依赖技能树仓库。和共享潜能池一样，由持久化账户提供当前角色的只读查询。
let activePath: (id:string)=>MiefaState|undefined=()=>undefined
export function connectMiefaPath(read:typeof activePath) { activePath=read }
export const miefaForActor=(id:string)=>activePath(id)
export interface MiefaState {
  route?: MiefaRoute;
  daomo?: DaomoState;
  /** 仅旧四道存档有一次补选机会。新定道及已改道者写 false。 */
  daomoLegacy?: boolean;
  vessel: 'none'|'blade'|'sealed'|'half'|'full';
  eligible: boolean; early: boolean; nodes: string[]; learned: string[]; done: string[];
  traits: Record<string, number>; choice: Record<string, string>; slots: string[]; loadout: string[];
  qing: number; qStage: number; king: number; form: string; core: string; ultimate: string;
  points: number; refined: number; crystals: number; soul: number;
  day: number; sleepUntil: number; digestUntil: number; heart: number; corruption: number;
  weapon?: string; edge: number;
  trial?: { id:string; title:string; text:string; round:number; target?:string; since?:string; token:string };
  log: string[]; reports: string[]; evidence: string[];
  loot?:{name:string;value:20|50|100;ability?:string}[]; sealed: string[]; clock?: { world:string; date:number }; revision: number;
}
export type MiefaContext = {
  daomo?: {world:string; equipped:boolean; finishedWorld:boolean; transfer?:{lock?:string;desc:string}; party?:{id:string;name:string}[]};
  tier:number; level:number; skills:string[]; world:string; round:number; early?:boolean;
  skillLevels?:Record<string,number>; native?:Record<string,number>; source?:string[]; rest?:boolean;
};
export type MiefaAction = {
  id:string; group:string; title:string; desc:string; lock?:string; cost?:string; danger?:string;
  trial?:string; apply:(s:MiefaState)=>void;
};
export interface MiefaCombatInput {
  daomoSoloUsed?:boolean; daomoEcho?:boolean; daomoWorld?:string;
  state:MiefaState; charId:string; day:number; nodes:string[]; skills:string[];
  bonuses?:Record<string,number>; souls?:string[]; bladeReady:boolean; sealed?:string[];
}
export interface MiefaBattleReport {
  daomo?:import('./daomo').DaomoReport;
  battleId:string; charId:string; day:number; victory:boolean; kills:number; burned:number; damage:number;
  executions:number; shieldUses:number; maintained:number; heart:number; corruption:number; sleepDays:number;
  digestDays:number; soul:string; spirit:string; mode:string; events:string[]; failures:string[]; used:string[]; marks:string[]; loot?:{name:string;value:20|50|100;ability?:string}[];
}
export type { DaomoReport, DaomoEscort } from './daomo';
export function newMiefa(): MiefaState {
  return { eligible:false, early:false, vessel:'none', nodes:[], learned:[], done:[], traits:{}, choice:{}, slots:[], loadout:[],
    qing:0, qStage:0, king:0, form:'', core:'', ultimate:'', points:0, refined:0, crystals:0, soul:0,
    day:0, sleepUntil:0,digestUntil:0,heart:0,corruption:0,edge:0,log:[],reports:[],evidence:[],sealed:[],revision:0 };
}
export const canChangeForm=(s:MiefaState)=>!s.nodes.includes('D3') || s.learned.includes('青影化身资格') ||
  (s.qing>=85 && !!s.traits['满潜力']);
export function daomoReady(s:MiefaState) {
  return !!s.daomo?.revealed && !!s.weapon && s.vessel==='blade' && s.form!=='致命绽放' && s.qStage>=4 &&
    ['A0','A1','A4','B2','D2','D3'].every(k=>s.nodes.includes(k)) &&
    ['try.daomo','control','daomo.seal','daomo.hear'].every(k=>s.done.includes(k));
}
export function miefaGate(id:string, s?:MiefaState):string {
  if (id==='A0') return '';
  if (!s?.eligible || !s.nodes.includes('A0')) return '先点亮传承初醒';
  if (s.nodes.includes(id) && !id.includes('.')) return '';
  const [p] = id.split('.');
  if (Object.hasOwn(ROUTES,p)) {
    if (s.route!==p) return s.route ? '当前主道为'+ROUTES[s.route] : '先完成试道，在传承页选择一条主道';
    if(p==='daomo' && !daomoReady(s)) return '须持有刃内魔灵，完成封刃、压制和听令者并亲自定道';
    if(p==='jizhi' && !s.choice.focus) return '须绑定一项实修技法';
  }
  if (id==='A4' && !s.weapon) return '先在传承页指定一件合格武器';
  if (id==='B3' && s.qStage<2) return '先完成青钢影·掌控者';
  if (id==='C4' && !s.done.includes('space')) return '先做空间适性试炼';
  if (id==='D2' && (!s.done.includes('vessel') || s.vessel==='none')) return '先完成封刃试炼并选定载体';
  if (id==='D3' && (s.form==='致命绽放'||s.vessel!=='blade')) return '需刃内魔灵，且不能已选致命绽放';
  if (id==='E1' && s.qStage<3) return '先完成青钢影·灵魂感电';
  if (id==='E2' && !s.done.includes('control')) return '先通过魔灵压制试炼';
  if (id==='F2' && !s.done.includes('talent')) return '先完成猎影的传承试炼';
  if (id==='G1' && !s.done.includes('devour')) return '先完成魔灵承载试炼';
  if (id.endsWith('.R3') && !s.done.includes(p+'.mid')) return '先通过本道的应用考核';
  if (id.endsWith('.R5') && !s.done.includes(p+'.final')) return '先通过本道的逆境考核';
  return '';
}
// 旧档中的入门试炼已经退役。读档预览不写进度，实际点亮时一并清理。
export function withoutMiefaIntro(s:MiefaState):MiefaState {
  if(s.trial?.id!=='intro' && !s.evidence.includes('intro'))return s;
  const next={...s,evidence:s.evidence.filter(id=>id!=='intro')};
  if(next.trial?.id==='intro')delete next.trial;
  return next;
}
export function miefaAfterRank(state:MiefaState,id:string):MiefaState {
  if(state.nodes.includes(id)) return state;
  const s={...state,nodes:[...state.nodes,id],traits:{...state.traits},choice:{...state.choice},revision:state.revision+1};
  if(id==='A0') s.qing=Math.max(1,s.qing);
  if(id==='E1'){s.king=10;s.ultimate='影燃'}
  if(id==='duanhun.R2') s.choice.soul='青钢';
  if(id==='shimo.R2') s.vessel=s.choice.seal==='封禁'?'sealed':'half';
  if(id==='jizhi.R5') s.traits['技法上限增量']=5;
  return s;
}
