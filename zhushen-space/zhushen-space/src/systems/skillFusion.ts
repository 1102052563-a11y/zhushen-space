import { nameEq, useCharacters, type CharacterData, type Skill, type Trait } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { lkCharSkill, lkCharTrait, useLocks } from '../store/lockStore';
import { acquiredMiefa, useSkillTree } from '../store/skillTreeStore';
import { grantKey } from './miefaLoadout';
import { miefaSkillBlock } from './miefaTree';
import { isEnhanceable } from './enhanceEngine';
import { skillNameIsItemGranted } from './itemGrantedSkill';
import { recordPanelFact } from './panelHistory';
import { savePanelChange } from './panelAutoSave';
import { runStateTransaction } from './stateTransaction';
import { normalizeSkillLevel } from './skillLevelNorm';
import { inheritedSkillLevel, parseLevelNum, workshopRank, type FuseSource, type FusionOwner, type SkillFusionResult } from './skillUpgrade';
import { reviewProduct, trackProduct } from './manufacturingReview';

export type FusionMode = 'mixed' | 'skill' | 'talent';
export const FUSE_MAX = 4;
const label = '技能熔铸';
export type FusionPlan = {
  owner: FusionOwner; sources: FuseSource[]; mode: FusionMode; customInput: string;
};
export type FuseSnapshot = FusionPlan & {
  product: FuseSource; positions: number[]; receiptId: string;
};

export function sourceKey(s: FuseSource) {
  return s.kind === 'skill' ? 'skill:' + (s.entry as Skill).id : 'talent:' + s.entry.name;
}

function candidates(char: CharacterData, s: FuseSource) {
  return s.kind === 'skill' ? char.skills : char.traits;
}
function rank(s: FuseSource) {
  const quality = s.kind === 'skill'
    ? normalizeSkillLevel(s.entry.level, s.entry.rarity).rarity : s.entry.rarity;
  const n = workshopRank(quality, s.kind === 'talent');
  return n < 0 ? Infinity : n;
}

/** 在选择、提交、重新生成及撤回时重新查验。非当前职业树、旧档待归属页和星座奖励也必须保护。 */
function protection(owner: string) {
  const p = useSkillTree.getState().progress[owner];
  const refs = [p, p?.pendingLegacy, ...Object.values(p?.byTree ?? {})].flatMap(page => page?.grantedRefs ?? []);
  // 切换主修仍须保留原卡。封存法术、极之影绑定的既有技法不一定由节点授予。
  const heritage = owner === 'B1' && p?.miefa?.eligible ? p.miefa : undefined;
  // 封存只改变可见性。附带能力依然属于装备，不能当成独立素材消耗。
  const { items: bag, personalVault } = useItems.getState();
  const items = owner === 'B1' ? [...bag, ...personalVault] : useNpc.getState().npcs[owner]?.items ?? [];
  const equipment = items.filter(i => i.equipped || isEnhanceable(i.category) || i.category === '装备')
    .flatMap(i => [i.effect, i.affix, i.activeEffect].map(v => String(v ?? '')));
  return (s: FuseSource) => {
    const { entry, kind } = s;
    if (Reflect.get(entry, 'locked') || useLocks.getState().locksWithPrefix(
      (kind === 'skill' ? lkCharSkill : lkCharTrait)(owner, entry.name, '')).length) return '字段已锁定';
    if (grantKey(entry)) return '职业传承';
    if (kind === 'skill' && heritage) {
      if (heritage.sealed?.some(ref => ref === (entry as Skill).id || nameEq(entry.name, ref))) return '灭法封存';
      if (heritage.route === 'jizhi' && [heritage.choice?.focus, heritage.choice?.pair].some(
        name => name && nameEq(entry.name, name))) return '传承绑定技法';
    }
    if (refs.some(r => kind === 'skill' ? r.kind === 'skill' &&
        (r.skillId === (entry as Skill).id || nameEq(entry.name, r.name))
      : r.kind === 'trait' && (nameEq(entry.name, r.name) || !!r.traitAddedAt && r.traitAddedAt === entry.addedAt && !r.name)))
      return '职业传承';
    if (skillNameIsItemGranted(entry.name, equipment) || /装备附带|装备授予|装备赋予|卸下失效|装备自带|穿戴获得/.test(
      [Reflect.get(entry, 'source'), entry.note].join(' '))) return '装备授予';
    if (kind === 'talent' && /负面|诅咒/.test(entry.rarity ?? '')) return '负面天赋';
    return '';
  };
}

export function fusionChoices(owner: string, skills: Skill[], traits: Trait[], mode: FusionMode) {
  const guard = protection(owner);
  const all: FuseSource[] = [
    ...skills.map(entry => ({ kind: 'skill' as const, entry })),
    ...traits.map(entry => ({ kind: 'talent' as const, entry })),
  ];
  return all.filter(s => mode === 'mixed' || s.kind === mode).map(s => {
    const reason = guard(s);
    return { ...s, reason, low: !reason && rank(s) <= 2 };
  }).sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || rank(a) - rank(b) ||
      parseLevelNum(a.entry.level) - parseLevelNum(b.entry.level));
}

function requireOwner(id: string) {
  const char = useCharacters.getState().characters[id];
  const npc = useNpc.getState().npcs[id];
  if (!char || (id !== 'B1' && (!npc || npc.isDead || npc.npcTag === '竞技对手'))) throw Error('融合对象不可用，请重新选择');
  return char;
}

export function assertFusionReady(plan: FusionPlan, previous?: FuseSnapshot) {
  const { owner, sources, mode } = plan;
  const char = requireOwner(owner.id);
  if (sources.length < 2 || sources.length > FUSE_MAX || new Set(sources.map(sourceKey)).size !== sources.length ||
      sources.some(s => mode !== 'mixed' && s.kind !== mode)) throw Error('请重新选择 2 至 4 项不同的素材');
  const guard = protection(owner.id);
  for (const source of sources) {
    const match = candidates(char, source).filter(e => nameEq(e.name, source.entry.name) ||
      (source.kind === 'skill' && (e as Skill).id === (source.entry as Skill).id));
    if (previous ? match.some(e => e !== previous.product.entry) : match.length !== 1 || match[0] !== source.entry)
      throw Error('素材或存档已变化，请重新选择');
    const reason = guard(source);
    if (reason) throw Error('「' + source.entry.name + '」' + reason + '，不能熔铸');
  }
  if (previous && (previous.owner.id !== owner.id || previous.sources !== sources || previous.mode !== mode ||
    !useItems.getState().panelEvents.some(e => e.source === label && e.id === previous.receiptId) ||
    !candidates(char, previous.product).some(v => v === previous.product.entry) || guard(previous.product)))
    throw Error('产物已变化、锁定或回执已结算，不能再撤回或重铸');
  return char;
}

function consume(owner: string, source: FuseSource) {
  const { removeSkill, removeTrait } = useCharacters.getState();
  const before = candidates(requireOwner(owner), source);
  if (source.kind === 'skill') removeSkill(owner, (source.entry as Skill).id);
  else removeTrait(owner, source.entry.name);
  const after = candidates(requireOwner(owner), source);
  if (after.length !== before.length - 1 || after.some(v => v === source.entry)) throw Error('素材消耗未完成，已回滚');
}

function forgetReceipt(snap: FuseSnapshot) {
  useItems.setState(s => ({ panelEvents: s.panelEvents.filter(e => e.id !== snap.receiptId) }));
}

function writeProduct(plan: FusionPlan, result: SkillFusionResult): FuseSource {
  const { owner: { id }, sources, mode } = plan;
  const { apply, outKind: kind } = result;
  const name = typeof apply.name === 'string' ? apply.name.trim() : '';
  if (!name || typeof apply.effect !== 'string' || !apply.effect.trim() ||
      (mode !== 'mixed' && mode !== kind)) throw Error('生成结果缺少名称、效果或类型不符，未消耗素材');
  const current = requireOwner(id);
  const before = kind === 'skill' ? current.skills : current.traits;
  if (before.some(s => nameEq(s.name, name))) throw Error('新名称与已有条目重名，未消耗素材');
  const chars = useCharacters.getState();
  const fields = { ...apply, name, effect: apply.effect.trim(), desc: String(apply.desc ?? '') };
  if (kind === 'skill') {
    const level = inheritedSkillLevel(sources);
    const skill = { ...fields, id: 'S_' + id + '_f' + Date.now().toString(36), level: 'Lv.' + level };
    const reason = miefaSkillBlock(acquiredMiefa(id), skill, level);
    if (reason) throw Error(reason);
    chars.addSkill(id, skill);
  } else {
    chars.addTrait(id, { ...fields, rarity: apply.rarity || 'B' });
  }
  const now = requireOwner(id);
  const after = kind === 'skill' ? now.skills : now.traits;
  const entry = after.find(v => nameEq(v.name, name));
  if (!entry || after.length !== before.length + 1 || !entry.effect) throw Error('产物未写入，已还原素材');
  return { kind, entry };
}

export function settleFusion(plan: FusionPlan, result: SkillFusionResult, previous?: FuseSnapshot): FuseSnapshot {
  const { owner, sources } = plan;
  const settled = runStateTransaction(label, () => {
    const char = assertFusionReady(plan, previous);
    const positions = previous?.positions ?? sources.map(s => candidates(char, s).findIndex(v => v === s.entry));
    if (previous) {
      consume(owner.id, previous.product);
      forgetReceipt(previous);
    } else for (const source of sources) consume(owner.id, source);
    const product = writeProduct(plan, result);
    const kind = product.kind === 'skill' ? '技能' : '天赋';
    const name = product.entry.name;
    recordPanelFact(label, (owner.id === 'B1' ? '主角' : owner.name) + '熔铸出' + kind + '「' + name + '」' +
      [product.entry.rarity, product.entry.level].filter(Boolean).join('·'), { owner: owner.id, kind, name });
    for (const s of sources) {
      recordPanelFact(label, '已消耗「' + s.entry.name + '」', {
        owner: owner.id, kind: s.kind === 'skill' ? '技能' : '天赋', name: s.entry.name,
      });
    }
    return { ...plan, positions, product };
  });
  const receipt = useItems.getState().panelEvents.at(-1);
  const snapshot = { ...settled, receiptId: receipt?.source === label ? receipt.id : '' };
  trackProduct(snapshot, result.apply);
  reviewProduct(snapshot, '已核对角色及素材，写入一个新产物。');
  if (previous) reviewProduct(previous, '玩家已重新熔铸该产物。');
  return snapshot;
}

/** 只恢复消费的条目及原位置，保留期间其他变化。产物已修改或回执已消费时不允许覆盖。 */
export function undoFusion(snap: FuseSnapshot) {
  runStateTransaction('撤回技能熔铸', () => {
    assertFusionReady(snap, snap);
    const id = snap.owner.id;
    consume(id, snap.product);
    const current = requireOwner(id);
    const skills = [...current.skills], traits = [...current.traits];
    snap.sources.map((s, i) => ({ ...s, pos: snap.positions[i] })).sort((a, b) => a.pos - b.pos).forEach(s => {
      if (s.kind === 'skill') skills.splice(s.pos, 0, s.entry as Skill);
      else traits.splice(s.pos, 0, s.entry as Trait);
    });
    useCharacters.setState(s => ({ characters: { ...s.characters, [id]: { ...current, skills, traits } } }));
    forgetReceipt(snap);
    savePanelChange();
  });
  reviewProduct(snap, '玩家已撤回本次熔铸。');
}
