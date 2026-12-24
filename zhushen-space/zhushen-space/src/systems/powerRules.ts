import type { PlayerProfile } from '../store/playerStore';
import type { CustomResource } from '../store/resourceStore';

export type PowerForm = {
  id: string; name: string; fuel: string;
  mode: 'spend' | 'heat';
  trigger: 'manual' | 'ready' | 'injury'; hpBelow: number;
  gate: number; cost: number; upkeep: number;
  duration: number; cooldown: number; clock: 'both' | 'combat' | 'story';
  attackPct: number; defensePct: number;
  skills: string[]; appearance: string; styleId?: number;
};
export type BarFields = Pick<PlayerProfile, 'hpLabel' | 'epLabel' | 'hpRatio' | 'epRatio' | 'barStyle'>;
export type Link = { skill: string; fuel: string; gate: number; cost: number };
export type PowerDraft = {
  enabled: boolean; name?: string; bars: BarFields; resources: CustomResource[]; forms: PowerForm[]; links: Link[]; styleId?: number;
};
export type PowerState = {
  enabled: boolean; name?: string; styleId?: number; forms: PowerForm[]; activeId: string; elapsed: number;
  cooldowns: Record<string, number>; lastStory?: number; log: string[];
  parked?: Pick<PowerDraft, 'resources' | 'links' | 'bars'>;
};
export const blankBars = (): BarFields => ({ hpLabel: '', epLabel: '', hpRatio: undefined, epRatio: undefined, barStyle: undefined });
export function emptyPower(): PowerState {
  return { enabled: true, forms: [], activeId: '', elapsed: 0, cooldowns: {}, log: [] };
}
let serial = 0;
export function powerId(kind: 'f' | 'r') {
  return kind + Date.now().toString(36) + '_' + (++serial).toString(36);
}
export function blankForm(fuel = ''): PowerForm {
  return { id: powerId('f'), name: '', fuel, mode: 'spend', trigger: 'manual', hpBelow: 30,
    gate: 0, cost: 0, upkeep: 0, duration: 0, cooldown: 0, clock: 'both',
    attackPct: 0, defensePct: 0, skills: [], appearance: '' };
}

export const safeName = (name: string) => !!name.trim() && !/[\p{C}<>|\\{}"\u2028\u2029]/u.test(name) && name.length <= 24;
export function powerError(d: PowerDraft, maximum: (r:CustomResource)=>number, caps?:{hp:number;ep:number}): string {
  if(d.name?.trim() && !safeName(d.name.trim())) return '体系名称最多 24 字，不能夹带命令符号。';
  const labels = [d.bars.hpLabel?.trim() || '生命 HP', d.bars.epLabel?.trim() || '蓝量 EP', ...d.resources.map(r=>r.name.trim())];
  if (labels.some(n => !safeName(n))) return '请填写血蓝以外的每条能量名称，最多 24 字，不能夹带命令符号。';
  if (new Set(labels).size !== labels.length) return '资源名称重复，请为每条资源选择不同的名称。';
  const coeffs = [d.bars.hpRatio, d.bars.epRatio, ...d.resources.map(r=>r.maxFormula)];
  for (const co of coeffs) if (co && Object.keys(co).length) {
    const vals = Object.values(co);
    if (!vals.some(n=>n > 0) || vals.some(n=>!Number.isFinite(n) || n < 0 || n > 100000))
      return '六维系数需至少有一个正数，清空所有系数可恢复默认。';
  }
  const ids = new Set<string>(), limits = new Map<string,number>();
  for (const r of d.resources) {
    if (!/^\w+$/.test(r.id) || ids.has(r.id) || Object.hasOwn(Object.prototype, r.id)) return '能量条编号冲突。';
    ids.add(r.id);
    if (r.maxFormula && !Object.values(r.maxFormula).some(n=>n>0)) return '请填写能量上限系数。';
    if ([r.perStory,r.combat?.onAttack,r.combat?.onHitTaken,r.combat?.onTurn,r.combat?.onKill].some(n=>n!==undefined && !Number.isSafeInteger(n))) return '每次变化须为整数。';
    const max = maximum(r);
    if ((!r.maxFormula && (!r.max || r.max<1)) || !Number.isSafeInteger(max) || max<=0) return r.name + '的上限必须是正整数。';
    if (!Number.isSafeInteger(r.cur) || r.cur<0 || r.cur>max) return r.name + '的当前值须在 0 至 ' + max + ' 之间。';
    limits.set(r.id,max);
  }
  const names = new Set<string>();
  for (const f of d.forms) {
    if (!/^\w+$/.test(f.id) || ids.has(f.id) || Object.hasOwn(Object.prototype, f.id)) return '形态编号冲突。';
    ids.add(f.id);
    const name = f.name.trim();
    if (!safeName(name)) return '请填写每个形态的名称，最多 24 字，不能夹带命令符号。';
    if (names.has(name)) return '形态名称重复。';
    names.add(name);
    const max = f.fuel==='@hp'?caps?.hp:f.fuel==='@ep'?caps?.ep:limits.get(f.fuel);
    if(f.fuel.startsWith('@') && f.mode==='heat') return '血蓝只能用于消耗，累积到上限请使用额外能量条。';
    if(f.fuel==='@hp' && max && f.cost>=max) return '启动后至少需要保留 1 点生命。';
    if (!max) return name + '需要选择一条能量作为来源。';
    if (f.gate>max || f.cost>max || (f.mode==='heat' && f.cost>=max))
      return name + '的门槛或启动用量超出可用范围。';
    if (f.mode==='spend' && f.upkeep>0 && f.cost+(f.fuel==='@hp'?1:0)>=max) return name + '开启后无法维持，请降低启动消耗。';
    if (f.trigger==='ready' && (f.mode==='heat' || !f.gate)) return name + '的自动开启需要设置大于零的蓄能门槛。';
    if (f.trigger==='injury' && (f.hpBelow<1 || f.hpBelow>100)) return name + '的生命触发比例须为 1 至 100。';
    if ([f.gate,f.cost,f.upkeep,f.duration,f.cooldown,f.attackPct,f.defensePct].some(n=>!Number.isSafeInteger(n)||n<0) ||
       f.attackPct>300 || f.defensePct>300) return name+'的数值无效，攻防加成限 0 至 300%。';
  }
  const skills=new Set<string>();
  for (const l of d.links) {
    if (!l.skill || skills.has(l.skill) || [l.cost,l.gate].some(n=>!Number.isSafeInteger(n)||n<0)) return '每项技能只能绑定一次，门槛与消耗须为非负整数。';
    skills.add(l.skill);
    const limit=limits.get(l.fuel);
    if (!limit || l.gate>limit || l.cost>limit || !(l.gate||l.cost)) return '绑定技能须填写有效门槛或消耗，不能超过能量上限。';
  }
  return '';
}
