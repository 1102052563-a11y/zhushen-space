/* ════════════════════════════════════════════
   本地敌人 AI（战斗系统重置 Step 3）—— 纯前端启发式决策，**0 次 API**。
   取代旧的 combatHelpers.runNpcActionPhase（每回合调 LLM）。决策**确定性**：
   随机源用 battleId+round+actorId 播种，保证联机房主/来宾算出一致结果。
   也用于 AI 托管的玩家方队友（side='player' 时 foes=敌方）。
   设计文档：指导/战斗系统-重置-设计.md $6
════════════════════════════════════════════ */
import type { BattleState, CombatActionKind, Side } from '../store/combatStore';
import { combatPower, combatSkillPayment, statusForecast, actionTarget, aliveIds, effectiveSkillCost, previewAction, previewTargets, isChargeSkill, isDomainSkill, inferItemEffect, type ActionPreview } from './combatEngine';
import { type SpecialEvent, isPassiveAbility, specialAction } from './combatSpecial';
import { isStatusTag, type StatusPrediction } from './combatStatus';
import { dodgeRate } from './combatTactics';
import { parseCombatSpec, TAG_REGISTRY, isCombatTag, type CombatSpec, type CombatTag } from './combatTags';
import { useCharacters, type Skill } from '../store/characterStore';
import { useNpc } from '../store/npcStore';

export interface EnemyAction { kind: CombatActionKind; targetIds: string[]; skillId?: string; itemId?: string; line?: string }

/* 确定性 PRNG（FNV1a 播种 + LCG），同样的战况必出同样的决策 */
function seeded(str: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const ATTACK_TAGS = new Set<CombatTag>(['deal', 'execute', 'pierce', 'lifesteal', 'detonate']);
const HEAL_TAGS = new Set<CombatTag>(['heal']);
const BUFF_TAGS = new Set<CombatTag>(['strength', 'dexterity', 'block', 'regen', 'thorns', 'restore', 'cleanse']);
const CONTROL_TAGS = new Set<CombatTag>(['stun', 'silence', 'vulnerable', 'weak', 'poison', 'sunder', 'taunt', 'dispel']);

/* 行为原型（P2）：由六维粗判出手倾向——智堡=法师(偏铺垫/控场)、力/敏堡=强袭(偏直攻)、其余均衡。
   只影响 buff/控制两步的概率阈值，仍走同一确定性 rng → 同战况同决策。导出供单测。 */
export function enemyArchetype(block: { attrs: { str: number; agi: number; int: number } }): 'caster' | 'striker' | 'balanced' {
  const { str, agi, int } = block.attrs;
  if (int >= Math.max(str, agi) * 1.2) return 'caster';
  if (Math.max(str, agi) >= int * 1.2) return 'striker';
  return 'balanced';
}

// 只有普通技能的概率效果需要这份副本。试算其触发后的数值，再用标称概率估价。
// 状态本身仍交给 statusForecast 做抗性对抗，绝不修改角色背包保存的技能。
function assumeEffects(skill: Skill, spec: CombatSpec): Skill {
  if (!spec.effects.some(e => !isStatusTag(e.tag) && (e.chance ?? 1) < 1)) return skill;
  const effects = spec.effects.map(e => isStatusTag(e.tag) || e.chance === 0 ? e : { ...e, chance: 1 });
  return { ...skill, numeric: { ...skill.numeric, kind: 'skill', combat: { ...spec, effects } } };
}

function effectOdds(spec: CombatSpec, tag: CombatTag | 'damage') {
  const rows = spec.effects.filter(e => tag === 'damage' ? ATTACK_TAGS.has(e.tag) : e.tag === tag);
  return rows.length ? rows.reduce((n, e) => n + (e.chance ?? 1), 0) / rows.length : 1;
}

// AI 只能利用公开概率。假定直击通过闪避，再按双方敏捷折算收益，不读取本次闪避的实际掷骰。
function assumeContact(state: BattleState, actorId: string) {
  const dodging = state.order.filter(id => state.participants[id]?.stance === 'dodge' &&
    !state.participants[id].exposed && state.participants[id].side !== state.participants[actorId].side);
  if (!dodging.length) return state;
  const participants = { ...state.participants };
  for (const id of dodging) participants[id] = { ...participants[id], stance: undefined };
  return { ...state, participants };
}

function contactChance(state: BattleState, actorId: string, id: string) {
  const target = state.participants[id];
  if (!target || target.stance !== 'dodge' || target.exposed) return 1;
  return 1 - dodgeRate(state.initialState[id], state.initialState[actorId]) / 100;
}

function clearable(state: BattleState, id: string, debuff: boolean) {
  const c = state.participants[id];
  const effects = c.status.filter(s => s.combat?.removable !== false && (s.tone === (debuff ? 'debuff' : 'buff') || debuff && s.combat?.cannotAct));
  const marks = (c.ruleMarks ?? []).filter(m => m.left > 0 && ['healBlock', 'antiRevive', 'ignoreWard'].includes(m.kind) === debuff);
  return { effects, marks, names: [...effects, ...marks].map(s => s.name) };
}

function healingPenalty(state: BattleState, id: string) {
  const c = state.participants[id];
  return c.ruleMarks?.some(m => m.left > 0 && m.kind === 'healBlock') ? 1
    : Math.max(0, ...c.status.map(s => s.combat?.healingReduction ?? 0));
}

function cleanseValue(state: BattleState, id: string) {
  const { effects, marks, names } = clearable(state, id, true);
  if (!names.length) return 0;
  const c = state.participants[id];
  const danger = c.curHp < .45 * state.initialState[id].maxHp;
  const controlled = effects.some(s => s.combat?.cannotAct || s.combat?.silenced);
  const threatened = effects.some(s => s.combat?.tag === 'corrosion' && (s.combat.stacks ?? 0) >= 4);
  const wound = effects.some(s => s.combat?.healingReduction) || marks.some(m => m.kind === 'healBlock');
  const dot = effects.reduce((total, s) => total + (s.combat?.dotPerRound ?? 0) +
    (s.combat?.poisonStacks ?? 0) * (s.combat?.poisonUnit ?? 1), 0);
  if (dot >= c.curHp) return 205;
  if (threatened || danger && wound) return 146;
  if (controlled) return 115;
  return 42 + Math.min(30, names.length * 8) + (danger ? 10 : 0);
}

function canRecover(state: BattleState, id: string) {
  const kit = useCharacters.getState().characters[id]?.skills ?? [];
  return state.participants[id].status.some(s => s.combat?.hotPerRound) ||
    kit.some(s => parseCombatSpec(s).effects.some(e => e.tag === 'heal' || e.tag === 'regen' || e.tag === 'lifesteal')) ||
    !!useNpc.getState().npcs[id]?.items?.some(item => item.quantity > 0 && inferItemEffect(item).kind === 'heal');
}

// 独立战斗按当前局势估价。普通攻击参与比较，昂贵技能没有收益时可以留到下一轮。
// 优先级依次为收掉目标、打断蓄力、急救、利用破绽/引爆、常规输出与铺垫。
function pickDuelAction(state: BattleState, actorId: string, foes: string[], allies: string[], skills: Skill[]): EnemyAction {
  const units = state.participants, blocks = state.initialState;
  const actor = units[actorId], block = blocks[actorId];
  const role = enemyArchetype(block);
  const hp = (id: string) => units[id].curHp / Math.max(1, blocks[id].maxHp);
  const hasEffect = (id: string, kind: SpecialEvent['kind']) => {
    const c = units[id];
    if (c.ruleMarks?.some(m => m.kind === kind && m.left > 0)) return true;
    if (kind === 'undying' && c.status.some(s => s.combat?.undying)) return true;
    if (kind === 'lock' && c.status.some(s => s.combat?.hpLock)) return true;
    return !!blocks[id].specials?.some(({key, rule}) => rule.kind === kind &&
      (rule.kind !== 'revive' && rule.kind !== 'deathWard' || (c.ruleUses?.[key] ?? 0) < rule.uses));
  };
  const dot = (id: string) => units[id].status.some(s => s.tone === 'debuff' && (s.combat?.dotPerRound || s.combat?.poisonStacks));
  const taunt = actor.status.find(s => s.combat?.taunt && s.source && foes.includes(s.source))?.source;
  const targets = taunt ? [taunt] : foes;
  const willDetonate = skills.some(s => parseCombatSpec(s).effects.some(e => e.tag === 'detonate'));
  const setup = role === 'caster' ? 36 : role === 'balanced' ? 17 : 6;
  const charged = targets.find(id => units[id].charging?.turnsLeft === 1 && !units[id].status.some(s => s.combat?.cannotAct));
  const contact = assumeContact(state, actorId);
  const onHit = [actorId, ...foes].some(id => {
    const event = id === actorId ? 'onHit' : 'onHurt';
    return blocks[id].specials?.some(s => s.rule.kind === 'status' && s.rule.trigger === event) ||
      blocks[id].triggers?.some(t => t.on === event && isStatusTag(t.effect.tag));
  });
  const statusValue = (p: StatusPrediction, delayed: boolean, viaHit: boolean) => {
    const id = p.targetId, c = units[id];
    if (!c || p.chance <= 0 || c.left || c.curHp <= 0 || /已有更强效果|已达独立层数上限/.test(p.description)) return 0;
    const current = c.status.find(s => s.combat?.tag === p.tag || s.name === p.name);
    if (p.tag === 'stun' && (c.controlWard || c.status.some(s => s.combat?.cannotAct))) return 0;
    // 同种状态未增加层数时不重复施放，避免对免控者、已有强效果者反复浪费能量。
    if (p.stacks > 0 && p.nextStacks <= p.stacks && current?.combat?.stackMode !== 'independent') return 0;
    const odds = p.chance * (viaHit ? contactChance(state, actorId, id) : 1);
    let gain = setup;
    switch (p.tag) {
      case 'stun': if (c.charging && !delayed) gain = 335; break;
      case 'bleed': case 'burn': case 'poison': if (willDetonate && !dot(id)) gain = 82; break;
      case 'corrosion':
        if (p.nextStacks >= 5) gain = hasEffect(id, 'lock') ? 0 : 112;
        else if (p.stacks < 3 && p.nextStacks >= 3) gain = canRecover(state, id) ? 88 : 52;
        else gain = Math.max(setup, 20 + 5 * p.stacks);
        break;
      case 'wound':
        if (healingPenalty(state, id) > 0 || !canRecover(state, id)) return 0;
        gain = hp(id) < .55 ? 74 : setup;
        break;
      case 'regen': gain = (hp(id) < .65 ? 46 : setup) * (1 - healingPenalty(state, id)); break;
      case 'defUp': case 'thorns':
        if (charged && units[charged].charging!.targetIds.includes(id)) gain = 100;
        else if (hp(id) < .5) gain += 24;
        break;
      case 'atkUp': case 'strength':
        if (c.charging) gain += 36;
        else if (c.status.some(s => s.combat?.cannotAct)) return 0;
        break;
      case 'atkDown': case 'weak': if (c.charging && !delayed) gain = 92; break;
      case 'silence': if (c.status.some(s => s.combat?.silenced)) return 0; break;
    }
    // 对方受到攻击时反施的减益、自己获得的增益，都会降低主动攻击它的价值。
    const adverse = isCombatTag(p.tag) && (TAG_REGISTRY[p.tag].tone === 'buff') !== (c.side === actor.side);
    return (adverse ? -1 : 1) * gain * odds;
  };
  let best: EnemyAction = { kind: 'attack', targetIds: [targets[0]] };
  let value = 0;
  function offer(action: EnemyAction, score: number) {
    if (score > value) { value = score; best = action; }
  }
  // 优先考虑正在蓄力、露出破绽、可引爆和残血的敌人，限制多人战的试算次数。
  const priority = (id: string) => (units[id].charging ? 4 : 0) +
    (units[id].status.some(s => s.combat?.tag === 'corrosion' && s.combat.stacks === 4) ? 2 : 0) + (units[id].exposed ? 2 : 0) + (dot(id) ? 1 : 0) - hp(id);
  const enemies = [...targets].sort((a, b) => priority(b) - priority(a)).slice(0, 4);
  const friends = [...allies].sort((a, b) => hp(a) - hp(b));
  const attackValue = (row: ActionPreview, delayed: boolean) => {
    const id = row.targetId, foe = units[id];
    const hit = row.hpLoss ?? 0;
    const events = row.specialEvents ?? [];
    const saved = events.some(e => e.kind === 'deathWard' || e.kind === 'revive');
    const stalled = events.some(e => e.kind === 'survived' || e.kind === 'locked');
    if (stalled && hit === 0) return 0;
    const damage = (hit + (row.shieldLoss ?? 0) * 0.6) / Math.max(1, blocks[id].maxHp);
    const score = damage * 100 + (1 - hp(id)) * 12;
    if (delayed) return score / (1 + (row.chargeRounds ?? 1) * .65);
    if (hit >= foe.curHp) return 500 + score;
    // 遇到已触发保命的目标，只计消耗掉这次保护的收益，不能当作成功击倒。
    if (saved) return 33 + score;
    if (foe.charging && foe.poise && (row.poiseLoss ?? 0) >= foe.poise) return 330 + score;
    if (!hit && !row.shieldLoss) return events.some(e => e.kind === 'manaShield') ? 5 : 0;
    return score + (foe.exposed && hit > 0 ? 105 : 0);
  };
  for (const id of enemies) {
    const row = previewTargets(contact, actorId, id).find(p => p.kind === 'damage');
    const impact = row ? contactChance(state, actorId, row.targetId) * attackValue(row, false) : 0;
    const odds = onHit ? statusForecast(contact, actorId, id) : [];
    offer({ kind: 'attack', targetIds: [id] }, impact + odds.reduce((sum, p) => sum + statusValue(p, false, true), 0));
  }
  if (!value && enemies.every(id => hasEffect(id, 'lock') || (hasEffect(id, 'undying') && units[id].curHp === 1))) {
    offer({ kind: 'defend', targetIds: [] }, 1);
  }
  if (actorId !== 'B1' && !actorId.startsWith('MP_')) {
    const bag = (useNpc.getState().npcs[actorId]?.items ?? []).filter(item => (item.quantity ?? 1) > 0);
    const pot = hp(actorId) < .25 && bag.find(item => inferItemEffect(item).kind === 'heal');
    if (pot) offer({ kind: 'item', itemId: pot.id || pot.name, targetIds: [actorId] }, 150 * (1 - healingPenalty(state, actorId)));
    const remedy = bag.find(item => inferItemEffect(item).kind === 'cleanse');
    if (remedy) {
      for (const id of friends) {
        const need = cleanseValue(state, id);
        if (need >= 90) offer({ kind: 'item', itemId: remedy.id || remedy.name, targetIds: [id] }, need - 6);
      }
    }
  }
  // 拦不住对方的蓄力时，护住被点名的队友或保住自己。
  if (charged) {
    const locks = units[charged].charging!.targetIds;
    const vip = friends.find(id => id !== actorId && locks.includes(id) && hp(id) < .45 && !units[id].guardedBy);
    if (vip && hp(actorId) > .55) offer({ kind: 'protect', targetIds: [vip] }, 92);
    if (locks.includes(actorId) && !actor.exposed) {
      const kind = role === 'striker' && hp(actorId) > .5 ? 'counter' : 'defend';
      offer({ kind, targetIds: [] }, 83);
    }
  }
  if (actor.status.some(s => s.combat?.silenced || s.combat?.cannotAct)) return best;
  for (const skill of skills) {
    const spec = parseCombatSpec(skill);
    const mode = actionTarget(skill, true);
    const has = (tag: CombatTag) => spec.effects.some(e => e.tag === tag && (e.chance ?? 1) > 0);
    const delayed = isChargeSkill(skill);
    const domain = isDomainSkill(skill);
    const group = mode === 'allEnemy' || mode === 'allAlly' || mode === 'all';
    const friendly = mode === 'ally' || mode === 'self' || mode === 'allAlly';
    const ids = mode === 'self' ? [actorId] : friendly ? friends : enemies;
    const damageSkill = spec.effects.some(e => ATTACK_TAGS.has(e.tag));
    const oddsOfHit = effectOdds(spec, 'damage');
    const assumed = assumeEffects(skill, spec);
    for (const id of group ? ids.slice(0, 1) : ids) {
      const action: EnemyAction = { kind: 'skill', skillId: skill.id, targetIds: [id] };
      const targets = group ? friendly ? allies : foes : [id];
      const special = specialAction(state, actorId, skill, id);
      if (special && special.kind !== 'status') {
        if (special.pending || special.blocked || special.epCost > actor.curEp) continue;
        const ratio = hp(id);
        const expense = special.epCost / Math.max(1, block.maxEp);
        if (special.kind === 'exchange') {
          // 用一回合与生命交换能量，必须胜过免费防御回气，也不能把自己送进危险线。
          const blood = special.hpCost / Math.max(1, block.maxHp);
          const recovered = (special.epGain - special.epCost) / Math.max(1, block.maxEp);
          const low = actor.curEp / Math.max(1, block.maxEp);
          if (low <= .35 && blood <= .30 && hp(actorId) - blood >= .42 && recovered > .12 && !charged && !actor.exposed) {
            offer(action, 44 + 35 * recovered - 60 * blood + (role === 'caster' ? 12 : 0));
          }
        } else if (special.kind === 'lock' || special.kind === 'undying') {
          const threatened = !!charged && units[charged].charging!.targetIds.includes(actorId);
          if ((ratio < .34 || threatened) && !hasEffect(actorId, 'lock') && !hasEffect(actorId, 'undying')) {
            offer(action, (special.kind === 'lock' ? 135 : 115) - expense * 22);
          }
        } else if (expense < .55) {
          let benefit = 0;
          for (const enemy of targets) {
            if (hp(enemy) >= .52) continue;
            if (special.kind === 'antiRevive' && hasEffect(enemy, 'revive') &&
              !hasEffect(actorId, 'suppressRevive') && !hasEffect(enemy, 'antiRevive')) benefit += 98;
            if (special.kind === 'ignoreWard' && (hasEffect(enemy, 'deathWard') || hasEffect(enemy, 'undying')) &&
              !hasEffect(actorId, 'bypassWard') && !hasEffect(enemy, 'ignoreWard')) benefit += 98;
            if (special.kind === 'healBlock' && !hasEffect(enemy, 'healBlock') && canRecover(state, enemy)) benefit += 76;
          }
          if (benefit) offer(action, benefit - expense * 25);
        }
        continue;
      }
      if (special?.blocked || special?.pending) continue;
      if (!special && domain) {
        if (!state.activeArrays?.some(d => d.ownerId === actorId)) offer(action, setup);
        continue;
      }
      const viaHit = !special && damageSkill;
      const predict = special || onHit && viaHit || spec.effects.some(e => isStatusTag(e.tag));
      const odds = predict ? statusForecast(contact, actorId, id, special ? skill : assumed) : [];
      const rows = !special && (damageSkill || has('heal') || has('block')) ? previewTargets(contact, actorId, id, assumed) : [];
      const hits = rows.filter(r => r.kind === 'damage');
      let score = hits.reduce((sum, row) => sum + attackValue(row, delayed) * contactChance(state, actorId, row.targetId), 0);
      score *= oddsOfHit;
      if (hits.length && role === 'striker') score *= 1.1;
      score += odds.reduce((sum, p) => sum + statusValue(p, delayed, viaHit), 0) * (viaHit ? oddsOfHit : 1);
      if (!special && has('detonate') && targets.some(dot) && hits.some(row => row.total > 0)) score += 98 * effectOdds(spec, 'detonate');
      for (const row of rows) {
        const life = hp(row.targetId);
        if (row.kind === 'heal' && life < .5 && !delayed) {
          // 只给预演中真正回血的对象计分。重度减疗下先净化，再考虑急救。
          score += ((life < .25 ? 165 : 78) + (1 - life) * 25 + (row.targetId === actorId ? 3 : 0)) *
            (1 - healingPenalty(state, row.targetId)) * effectOdds(spec, 'heal');
        }
        if (row.kind === 'block' && life < .45 && !units[row.targetId].curShield) score += 43 * effectOdds(spec, 'block');
      }
      if (!special) {
        if (has('dispel')) score += effectOdds(spec, 'dispel') * targets.reduce((n, t) => n + (clearable(state, t, false).names.length ? setup + 15 : 0), 0);
        if (has('cleanse')) score += effectOdds(spec, 'cleanse') * (friendly ? targets : [actorId]).reduce((n, t) => n + cleanseValue(state, t), 0);
        if (has('restore') && targets.some(t => units[t].curEp < blocks[t].maxEp * .25)) score += 42;
        if (has('charge') && !actor.energyStacks) score += setup;
      }
      if (score <= 0) continue;
      const repeated = actor.lastSkillIds?.length === 2 && actor.lastSkillIds.every(last => last === skill.id);
      const cost = effectiveSkillCost(skill, block.maxEp, block);
      const priced = cost / Math.max(1, block.maxEp);
      if (priced >= .65 && score < 80 && score < value + 25) continue;
      offer(action, score - priced * 8 - (repeated && score < 80 ? 12 : 0));
    }
  }
  return best;
}

/* 为当前行动的 AI 角色（敌方或托管队友）选这一回合的动作。 */
export function pickEnemyAction(state: BattleState, actorId: string): EnemyAction {
  const actor = state.participants[actorId];
  const block = state.initialState[actorId];
  if (!actor || !block) return { kind: 'defend', targetIds: [] };
  if (actor.charging) {
    if (actorId === 'B1' && combatPower(state)?.locked(actor.charging.skillId)) return { kind: 'cancel', targetIds: [] };
    return { kind: 'charge', targetIds: actor.charging.targetIds };
  }

  const side: Side = block.side;
  const enemySide: Side = side === 'player' ? 'enemy' : 'player';
  const foes = aliveIds(state, enemySide);
  if (foes.length === 0) return { kind: 'defend', targetIds: [] };
  // 守门委托里，守卫看见撤离者就会尝试拦截。预告与实际行动必须指向同一对象。
  if(state.context?.daomoGate===actorId && side==='enemy' && !actor.status.some(s=>s.combat?.cannotAct||s.combat?.taunt)){
    const route=state.participants.B1?.miefa?.daomo?.passage;
    const target=route?.ids.map(id=>id.startsWith('box-')?'B1':id).find(id=>foes.includes(id));
    if(target)return {kind:'attack',targetIds:[target]};
  }
  const allies = aliveIds(state, side);

  const rng = seeded(`${state.battleId}|${state.round}|${actorId}`);
  const skills = (useCharacters.getState().characters[actorId]?.skills ?? []).filter(s=> !/被动|光环/.test(s?.skillType ?? '') && (!state.rules || !isPassiveAbility(s)));
  const specOf = (s: any): CombatSpec => parseCombatSpec(s);
  const power = actorId === 'B1' ? combatPower(state) : undefined;
  const usable = skills.filter(s => !combatSkillPayment(actor, block, s, power).reason);
  if (state.rules === 'duel-v2') {
    // 非法或待适配的规则不会退化为普攻。沉默、形态、费用已统一校验，合法目标逐个试算。
    const ready = usable.filter(skill => !specialAction(state, actorId, skill)?.pending);
    return pickDuelAction(state, actorId, foes, allies, ready);
  }
  const hasTag = (sp: CombatSpec, set: Set<CombatTag>) => sp.effects.some((e) => set.has(e.tag));
  const findUsable = (pred: (sp: CombatSpec) => boolean) => usable.find((s: any) => pred(specOf(s)));

  // 嘲讽：被嘲讽则强制打施法者（若仍在场）
  const taunt = actor.status.find((s) => s.combat?.taunt && s.source && foes.includes(s.source));
  const forcedTarget = taunt?.source;

  // 选目标：被嘲讽优先；否则 60% 集火残血、40% 随机
  function pickTarget(): string {
    if (forcedTarget) return forcedTarget;
    if (rng() < 0.6) {
      return [...foes].sort((a, b) => {
        const ra = state.participants[a].curHp / Math.max(1, state.initialState[a]?.maxHp ?? 1);
        const rb = state.participants[b].curHp / Math.max(1, state.initialState[b]?.maxHp ?? 1);
        return ra - rb;
      })[0];
    }
    return foes[Math.floor(rng() * foes.length)];
  }

  const hpRatio = actor.curHp / Math.max(1, block.maxHp);
  // 行为原型 → buff/控制两步的概率阈值（法师爱铺垫控场、强袭直奔咽喉）
  const arche = enemyArchetype(block);
  const buffP = arche === 'caster' ? 0.75 : arche === 'striker' ? 0.35 : 0.6;
  const ctrlP = arche === 'caster' ? 0.65 : arche === 'striker' ? 0.3 : 0.5;

  // 1. 濒死自救：有治疗先奶自己
  if (hpRatio < 0.25) {
    const healS = findUsable((sp) => hasTag(sp, HEAL_TAGS));
    if (healS) return { kind: 'skill', skillId: healS.id, targetIds: [actorId] };
    // 1.5 没有治疗技 → 翻背包找恢复类道具（与 settleAction item 分支同一库存来源；B1/联机来宾由玩家手操不代吃；transient 敌无档案自然跳过）
    if (actorId !== 'B1' && !actorId.startsWith('MP_')) {
      const inv = useNpc.getState().npcs[actorId]?.items ?? [];
      const pot = inv.find((i: any) => (i?.quantity ?? 1) > 0 && ['heal', 'shield'].includes(inferItemEffect(i).kind));
      if (pot) return { kind: 'item', itemId: pot.id || pot.name, targetIds: [actorId] };
    }
  }
  // 2. 奶受伤友军（辅助定位）
  const wounded = allies
    .map((id) => ({ id, r: state.participants[id].curHp / Math.max(1, state.initialState[id]?.maxHp ?? 1) }))
    .filter((x) => x.r < 0.5).sort((a, b) => a.r - b.r)[0];
  if (wounded) {
    const healS = findUsable((sp) => hasTag(sp, HEAL_TAGS));
    if (healS) return { kind: 'skill', skillId: healS.id, targetIds: [wounded.id] };
  }
  // 2.5 保护高价值残血队友（小弟护 BOSS/辅助护主坦）：自己健康、存在血池比自己大的残血未被护队友 → 按原型概率挺身
  //     （rng 仅在候选存在时消耗——无候选场景的决策序列与旧版完全一致）
  if (allies.length >= 2 && hpRatio > 0.4) {
    const vip = allies
      .filter((id) => id !== actorId)
      .map((id) => ({ id, b: state.initialState[id], c: state.participants[id] }))
      .filter((x) => x.b && x.c && x.b.maxHp > block.maxHp && x.c.curHp / Math.max(1, x.b.maxHp) < 0.35 && !x.c.guardedBy)
      .sort((a, b2) => b2.b.maxHp - a.b.maxHp)[0];
    const protP = arche === 'caster' ? 0.5 : arche === 'balanced' ? 0.3 : 0.15;
    if (vip && rng() < protP) return { kind: 'protect', targetIds: [vip.id] };
  }
  // 3. 自身无增益 → 按原型概率先强化（纯增益、不带攻击的技）
  if (!actor.status.some((s) => s.tone === 'buff') && rng() < buffP) {
    const buffS = findUsable((sp) => hasTag(sp, BUFF_TAGS) && !hasTag(sp, ATTACK_TAGS));
    if (buffS) return { kind: 'skill', skillId: buffS.id, targetIds: [actorId] };
  }
  // 4. 目标无减益 → 按原型概率上控制/减益
  const target = pickTarget();
  const targetClean = !(state.participants[target]?.status ?? []).some((s) => s.tone === 'debuff');
  if (targetClean && rng() < ctrlP) {
    const ctrlS = findUsable((sp) => hasTag(sp, CONTROL_TAGS));
    if (ctrlS) return { kind: 'skill', skillId: ctrlS.id, targetIds: [target] };
  }
  // 5. 攻击技（随机挑一个可用攻击技；对面≥3人时优先 AoE；同技连放两次后、有替代则换招——STS 式行动模式约束）
  let atk = usable.filter((s: any) => hasTag(specOf(s), ATTACK_TAGS));
  if (foes.length >= 3) {
    const aoe = atk.filter((s: any) => { const sp = specOf(s); return sp.target === 'allEnemy' || sp.target === 'all' || sp.effects.some((e) => e.target === 'allEnemy' || e.target === 'all'); });
    if (aoe.length) atk = aoe;
  }
  const rep = actor.lastSkillIds && actor.lastSkillIds.length >= 2 && actor.lastSkillIds[0] === actor.lastSkillIds[1] ? actor.lastSkillIds[0] : null;
  if (rep && atk.length > 1) atk = atk.filter((s: any) => s.id !== rep);
  if (atk.length) { const pick = atk[Math.floor(rng() * atk.length)]; return { kind: 'skill', skillId: pick.id, targetIds: [target] }; }
  // 6. 普攻兜底
  return { kind: 'attack', targetIds: [target] };
}

/* 敌人「意图预告」（面板头顶显示·**真实预告**·STS 式）：直接复用确定性 pickEnemyAction 预演本回合动作
   —— 同 state+同种子 ⇒ 与它真正出手时的决策完全一致；回合内战况变化（有人倒下/被嘲讽）时预告随渲染即时刷新。
   再用 previewAction 标出预计伤害数字，玩家可据此决定防御/保护/集火。 */
export function telegraphIntent(state: BattleState, actorId: string): { emoji: string; label: string; detail?: string } {
  const actor = state.participants[actorId];
  const block = state.initialState[actorId];
  if (!actor || !block || actor.curHp <= 0 || actor.left) return { emoji: '—', label: '' };
  if (state.rules && actor.status.some(s => s.combat?.cannotAct)) return { emoji: '💫', label: actor.charging ? '蓄力将中断' : '被控' };
  if (state.rules && actor.charging && actor.curEp < actor.charging.epPerTurn) return { emoji: '⚡', label: '能量不足，蓄力将中断' };
  if (actor.charging && (!state.rules || actor.charging.turnsLeft > 1)) return { emoji: '⚡', label: `蓄力·还${actor.charging.turnsLeft}回合`, detail: `正在蓄力「${actor.charging.name}」，${actor.charging.turnsLeft} 回合后释放——趁现在控制它可令大招溃散` };
  if (actor.status.some((s) => s.combat?.cannotAct)) return { emoji: '💫', label: '被控' };
  const act = pickEnemyAction(state, actorId);
  const nameOf = (id?: string) => (id ? (state.initialState[id]?.name ?? id) : '');
  const short = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);
  if (state.rules && act.kind === 'counter') return { emoji: '⚔️', label: '准备反击', detail: '下一次直击减伤 25%，存活时立即还击。' };
  if (state.rules && act.kind === 'defend') return { emoji: '🛡️', label: '防御回气', detail: '下次行动前受到的直击减半。' };
  if (act.kind === 'defend') return { emoji: '🛡️', label: '防御', detail: '将进入防御姿态：本回合承伤减半' };
  if (act.kind === 'flee') return { emoji: '🏃', label: '欲脱离' };
  if (act.kind === 'item') {
    const it = (useNpc.getState().npcs[actorId]?.items ?? []).find((i: any) => i?.id === act.itemId || i?.name === act.itemId);
    if (state.rules && it && inferItemEffect(it).kind === 'cleanse') {
      const id = act.targetIds[0];
      return { emoji: '🧪', label: `净化→${short(nameOf(id), 5)}`, detail: `用「${it.name}」为${nameOf(id)}清除${clearable(state, id, true).names.join('、')}。` };
    }
    return { emoji: '🧪', label: `将用「${short(String(it?.name ?? '道具'), 6)}」`, detail: `濒死之际，将取出「${it?.name ?? '随身道具'}」自救` };
  }
  if (act.kind === 'protect') return { emoji: '🛡️', label: `护→${short(nameOf(act.targetIds[0]), 4)}`, detail: `将挺身护住 ${nameOf(act.targetIds[0])}，替其承受来袭攻击` };
  const skillId = act.kind === 'skill' ? act.skillId : actor.charging?.skillId;
  const skill = skillId ? useCharacters.getState().characters[actorId]?.skills?.find(s => s.id === skillId) : undefined;
  if (state.rules === 'duel-v2') {
    const special = specialAction(state, actorId, skill, act.targetIds[0]);
    const mode = actionTarget(skill, true);
    if (special && special.kind !== 'status' && !special.blocked && !special.pending) {
      const destination = mode === 'allEnemy' ? '全体敌人' : act.targetIds[0] === actorId ? '自身' : short(nameOf(act.targetIds[0]), 6);
      const summary = special.kind === 'exchange' ? `−${special.hpCost} HP / +${special.epGain} EP` : destination;
      return { emoji: special.kind === 'exchange' ? '🩸' : '✦', label: `${short(special.name, 7)}→${summary}`, detail: special.hint };
    }
    const contact = assumeContact(state, actorId);
    const spec = skill && !special ? parseCombatSpec(skill) : undefined;
    const assumed = skill && spec ? assumeEffects(skill, spec) : skill;
    const rows = previewTargets(contact, actorId, act.targetIds[0], assumed);
    const odds = statusForecast(contact, actorId, act.targetIds[0], assumed);
    const pct = (p: number) => Number((p * 100).toFixed(1)) + '%';
    const uncertain = spec?.effects.filter(e => !isStatusTag(e.tag) && (e.chance ?? 1) < 1) ?? [];
    const condition = uncertain.length ? uncertain.map(e => `${TAG_REGISTRY[e.tag].label}触发率 ${pct(e.chance ?? 1)}`).join('、') + '。以下按触发后估算。' : '';
    const prediction = odds.map(p => {
      const target = nameOf(p.targetId);
      if (!p.chance || /已有更强效果|已达独立层数上限/.test(p.description)) {
        return `${target}的${p.name}${!p.chance ? '生效率为 0%' : '不会叠加'}（${p.description}）`;
      }
      const layers = p.nextStacks > 1 || p.stacks ? `，生效后 ${p.stacks}→${p.nextStacks} 层` : '';
      return `${target} · ${p.name} ${pct(p.chance)}（${p.school}，基础 ${pct(p.baseChance)}）${layers}，${p.description}`;
    }).join('。');
    const statusHint = odds.length === 1 ? ` · ${nameOf(odds[0].targetId) === nameOf(act.targetIds[0]) ? '' : short(nameOf(odds[0].targetId), 4)}${odds[0].name} ${pct(odds[0].chance)}` : '';
    const hits = rows.filter(row => row.kind === 'damage');
    const head = skill ? short(skill.name, 6) : '普攻';
    const winding = !actor.charging && isChargeSkill(skill);
    const lead = winding ? '蓄力·' : actor.charging ? '释放·' : '';
    const action = lead + head;
    if (hits.length) {
      const first = hits[0];
      const target = hits.length === 1 ? short(nameOf(first.targetId), 5) : `${hits.length}人`;
      const protection = (r: ActionPreview) => (r.specialEvents ?? []).map(e => {
        switch (e.kind) {
          case 'deathWard': return '触发免死';
          case 'revive': return '复活' + (e.hp ? `至 ${e.hp} HP` : '');
          case 'locked': return '锁血抵消';
          case 'survived': return '不死保底';
          case 'manaShield': return `法力盾消耗 ${e.ep ?? 0} EP`;
          case 'convert': return `受伤回能 ${e.ep ?? 0} EP`;
          case 'suppressRevive': return '复活受压制';
          case 'bypassWard': return '越过免死';
          default: return '';
        }
      }).filter(Boolean).join('，');
      const detail = hits.map(r => {
        const contact = contactChance(state, actorId, r.targetId);
        const qualifier = contact < 1 ? `若命中（闪避率 ${pct(1 - contact)}）` : '';
        const protectedBy = protection(r);
        return `${nameOf(r.targetId)} ${qualifier}${protectedBy ? protectedBy + '，' : ''}预计净损失 ${r.hpLoss ?? 0} 生命${r.shieldLoss ? `，护盾抵消 ${r.shieldLoss}` : ''}${r.poiseLoss ? `，韧性 −${r.poiseLoss}` : ''}`;
      });
      const redirected = act.targetIds[0] && !hits.some(r => r.targetId === act.targetIds[0]);
      const note = redirected ? `原目标为${nameOf(act.targetIds[0])}，按当前保护关系预估。` : '';
      const ifHit = condition ? '若触发' : hits.length === 1 && contactChance(state, actorId, first.targetId) < 1 ? '若命中' : '';
      const summary = protection(first) ? ` · ${ifHit}${protection(first)}` : ` ${ifHit}−${first.hpLoss ?? 0} HP`;
      return { emoji: lead ? '⚡' : '⚔️', label: `${action}→${target}${hits.length === 1 ? summary : ''}${statusHint}`,
        detail: note + condition + (winding ? '蓄力后释放。' : '') + detail.join('。') + '。' +
          (prediction ? '附加效果按命中时估算。' + prediction + '。' : '') + '随战况更新，不计暴击。' };
    }
    if (skill) {
      const heals = rows.filter(r => r.kind === 'heal');
      const area = ['allEnemy', 'allAlly', 'all'].includes(mode);
      const names = area ? '全体' : heals.length ? heals.map(row => nameOf(row.targetId)).join('、')
        : nameOf(odds[0]?.targetId || act.targetIds[0]);
      const clean = parseCombatSpec(skill).effects.find(e => e.tag === 'cleanse' || e.tag === 'dispel');
      let detail = condition + prediction;
      if (heals.length) detail += heals.map(r => {
        const penalty = healingPenalty(state, r.targetId);
        return `${nameOf(r.targetId)}预计回复 ${r.total} HP${penalty ? `（减疗 ${pct(penalty)}）` : ''}`;
      }).join('。');
      if (clean && !special) {
        const ally = clean.tag === 'cleanse';
        const ids = area ? aliveIds(state, ally ? actor.side : actor.side === 'player' ? 'enemy' : 'player') : act.targetIds;
        detail += ids.map(id => {
          const list = clearable(state, id, ally).names;
          return list.length ? `${ally ? '净化' : '驱散'}${nameOf(id)}的${list.join('、')}` : '';
        }).filter(Boolean).join('。');
      }
      return { emoji: heals.length ? '💚' : '✦', label: `${action}→${short(names, 6)}${statusHint}`,
        detail: `${lead}${skill.name}，目标为${names}。` + (detail ? detail + '。' : '') };
    }
  }
  const sp: CombatSpec | undefined = skill ? parseCombatSpec(skill) : undefined;
  const isAtk = act.kind === 'attack' || !!sp?.effects.some((e) => ATTACK_TAGS.has(e.tag));
  if (isAtk) {
    const pv = previewAction(state, actorId, act.targetIds[0], skill);
    const head = act.kind === 'attack' ? '普攻' : `「${short(String(skill?.name ?? '技能'), 6)}」`;
    if (pv?.chargeRounds) return { emoji: '⚡', label: `将蓄力${head}`, detail: `将开始蓄力${head}（${pv.chargeRounds} 回合），释放时预计 ~${pv.total} 伤害——趁蓄力控制它可打断` };
    const tgt = short(nameOf(pv?.targetId ?? act.targetIds[0]), 4);
    return {
      emoji: '⚔️', label: `${head}→${tgt}${pv ? ` ~${pv.total}` : ''}`,
      detail: pv ? `将以${head}攻击 ${nameOf(pv.targetId)}：预计 ~${pv.total} 伤害${pv.hits > 1 ? `（${pv.hits} 段）` : ''}${pv.critChance > 0 && pv.critTotal ? `，暴击则 ~${pv.critTotal}` : ''}——防御/保护可减半` : undefined,
    };
  }
  if (sp?.effects.some((e) => HEAL_TAGS.has(e.tag))) {
    return { emoji: '💚', label: `治疗→${short(nameOf(act.targetIds[0]), 4)}`, detail: `将施展「${skill?.name ?? ''}」治疗 ${nameOf(act.targetIds[0])}` };
  }
  if (sp?.effects.some((e) => CONTROL_TAGS.has(e.tag))) {
    return { emoji: '🕸️', label: `「${short(String(skill?.name ?? '控制'), 6)}」→${short(nameOf(act.targetIds[0]), 4)}`, detail: `将对 ${nameOf(act.targetIds[0])} 施放控制/减益「${skill?.name ?? ''}」` };
  }
  if (act.kind === 'skill') return { emoji: '✦', label: `施法「${short(String(skill?.name ?? ''), 6)}」`, detail: `将施展「${skill?.name ?? ''}」（增益/领域类）` };
  return { emoji: '⚔️', label: '进攻' };
}
