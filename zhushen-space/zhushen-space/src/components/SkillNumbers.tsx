import type { Skill, Talent } from '../store/characterStore';
import type { CombatStatBlock } from '../store/combatStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import {
  actionCooldown, blockRaw, buildCombatant, chargeTurns, damagePipeline, effectiveSkillCost,
  healAmount, isChargeSkill, isDomainSkill, isMagicSkill, RES_BOOST_MULT,
} from '../systems/combatEngine';
import { STRIKE_TAGS } from '../systems/combatTactics';
import { getMvuNumbers, type MvuNumbers } from '../systems/mvu/abilityNumbers';
import { AbilityNumbers } from './AbilityNumbers';

// 一页只建一份面板。未建档的分享角色不套用默认属性。
export function useSkillOwner(id: string, skills: Skill[]) {
  const enabled = skills.some(s => getMvuNumbers(s.numeric)?.scope === 'combat');
  const hero = enabled && id === 'B1';
  const npc = useNpc(s => enabled && !hero ? s.npcs[id] : undefined);
  const profile = usePlayer(s => hero ? s.profile : undefined);
  useItems(s => hero ? s.items : undefined);
  if (!profile && !npc?.attrs) return;
  return buildCombatant(id, hero ? 'player' : 'enemy');
}

// 只预估主动技能中有确定数值的直接效果；不从描写猜测被动触发次数。
function estimates(skill: Skill, owner: CombatStatBlock, charge: number, boost: boolean) {
  const spec = skill.numeric?.combat;
  if (!spec || !('effects' in spec) || !Array.isArray(spec.effects) || isDomainSkill(skill)) return [];
  const atk = isMagicSkill(skill) ? owner.matk : owner.patk;
  const totals = new Map<string, number>();
  function add(label: string, n: number) {
    if (Number.isFinite(n) && n > 0) totals.set(label, (totals.get(label) ?? 0) + n);
  }
  for (const e of spec.effects) {
    if ((e.chance ?? 1) <= 0) continue;
    if (STRIKE_TAGS.has(e.tag)) {
      const hits = (e.times ?? 1) + (e.tag === 'deal' ? owner.passive?.extraHits ?? 0 : 0);
      const base = (e.mult ?? 0) * atk + (e.flat ?? 0);
      if (base > 0) {
        const { dmg } = damagePipeline({
          base, atkTier: atk, defTier: 0, dmgDealtPct: owner.passive?.dmgDealtPct,
          chargeMult: 1 + .8 * charge, resBoostMult: boost ? RES_BOOST_MULT : 1,
        });
        add('命中总伤害', dmg * hits);
      }
    } else if (e.tag === 'heal' || e.tag === 'regen') {
      add(e.tag === 'heal' ? '治疗' : '每回合治疗', healAmount(e, atk, owner.maxHp));
    } else if (e.tag === 'block') {
      add('护盾', Math.max(1, blockRaw(e, owner.pdef, owner.maxHp)));
    }
  }
  return Array.from(totals, ([label, amount]) => ({ label, value: amount.toLocaleString('zh-CN') }));
}

function attrMetric(data: MvuNumbers, bonus?: string) {
  if (!bonus) return [];
  const pieces = bonus.split(/[、，,；;]/).map(v => v.trim()).filter(v =>
    v && !data.metrics.some(m => m.value === v || m.label + m.value === v));
  return pieces.length ? [{ label: '属性加成', value: pieces.join('、') }] : [];
}

export function SkillNumbers({ skill, owner, data, expanded }: {
  skill: Skill; owner?: CombatStatBlock; data: MvuNumbers; expanded: boolean;
}) {
  const spec = skill.numeric?.combat;
  const active = data.scope === 'combat' && spec && 'effects' in spec && spec.effects?.length;
  const context = [];
  const passive = skill.numeric?.activeProfile === 'passive';
  const charge = active && isChargeSkill(skill) ? chargeTurns(skill) : 0;
  const { resGate, resCost } = skill.numeric ?? {};
  const resources = useResource(s => owner?.side === 'player' && (resGate || resCost) ? s.resources : undefined);
  const cost = resCost && resCost.amount > 0 && resources?.find(r => r.id === resCost.id);
  const gate = resGate && resGate.amount > 0 && resources?.find(r => r.id === resGate.id);
  if (skill.target && !passive) context.push({ label: '目标', value: skill.target });
  if (owner && active) {
    const ep = effectiveSkillCost(skill, owner.maxEp, owner);
    const cd = Math.max(0, actionCooldown(skill, owner) - 1);
    context.push({ label: '消耗', value: charge ? Math.max(1, Math.round(ep / 2)) + ' EP/回合' : ep + ' EP' });
    if (charge) context.push({ label: '蓄力', value: charge + ' 回合' });
    context.push({ label: '冷却', value: cd + ' 回合' });
    if (gate) context.push({ label: '门槛', value: gate.name + ' ≥ ' + resGate.amount });
    if (cost) context.push({ label: '额外消耗', value: cost.name + ' ' + resCost.amount });
    if (expanded && skill.cost && skill.cost !== ep + ' EP') {
      context.push({ label: '原始消耗', value: skill.cost });
    }
  } else if (!passive) {
    if (skill.cost) context.push({ label: '消耗', value: skill.cost });
    if (skill.cooldown) context.push({ label: '冷却', value: skill.cooldown });
  }
  return <AbilityNumbers data={data} context={context} extra={attrMetric(data, skill.attrBonus)}
    preview={expanded && owner && active ? estimates(skill, owner, charge, !!cost) : []} />;
}

export function TalentNumbers({ trait, data }: { trait: Talent; data: MvuNumbers }) {
  return <AbilityNumbers data={data} extra={attrMetric(data, trait.attrBonus)}
    context={trait.level ? [{ label: '等级', value: trait.level }] : []} />;
}
