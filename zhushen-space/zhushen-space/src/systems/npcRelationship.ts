import { isLockedKey, lkNpcField } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { DISPOSITION_COLS, useNpc, type NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { clampDispositionDelta, DISP_AXES, DISP_DEFAULT, DISP_TURN_CAP, DISP_TURN_CAP_STRONG,
  DISP_ZH, hasStrongEvent, type DispAxis } from './dispositionGuard';
import { castNames } from './mvu/castScene';
import { keyOf } from './mvu/castFields';
import { scopeOfNpc, sameWorld } from './worldScope';
import { createRelationResolver, normalizeRelationName } from './relationTargets';

export type RelationAxis = DispAxis | 'favor';
type Proposal = Partial<Record<RelationAxis, number>>;
type Decision = { base: number; proposed: number; actual: number; reason: string; events: string[] };
// 仅保留人物最近有提议的一轮，随原人物档案一起回退。该字段不进入人物提示词或 MVU 快照。
export type RelationshipTurn = { turn: number; world: string; axis: Partial<Record<RelationAxis, Decision>> };
type Context = { turn: number; world: string; eventId?: string; narrative: string; name: string; legacyRelaxed?: boolean };

export function relationBase(n: NpcRecord, axis: RelationAxis) {
  const v = n[axis] ?? (axis === 'favor' ? 0 : DISP_DEFAULT[axis]);
  return Math.max(axis === 'favor' ? -100 : 0, Math.min(100, v));
}

/** 只计算提议，不写 store。单轮上限相对行动前基准，重放按原阶段、人物、维度核对。 */
export function planRelationship(n: NpcRecord, targets: Proposal, ctx: Context): Partial<NpcRecord> {
  const prev = n.relationshipTurn;
  const axis = prev?.turn === ctx.turn && prev.world === ctx.world ? { ...prev.axis } : {};
  const patch: Partial<NpcRecord> = {};
  const strong = ctx.legacyRelaxed || hasStrongEvent(ctx.name, ctx.narrative);
  for (const key of [...DISP_AXES, 'favor'] as const) {
    const proposed = targets[key];
    if (proposed === undefined || !Number.isFinite(proposed)) continue;
    const last = axis[key];
    if (ctx.eventId && last?.events.includes(ctx.eventId)) continue;
    const current = relationBase(n, key);
    // 手动校准不受本轮旧基准牵制，也不允许重放覆写校准结果。
    const base = last?.actual === current ? last.base : current;
    const target = Math.max(key === 'favor' ? -100 : 0, Math.min(100, Math.round(proposed)));
    let actual = target;
    let reason = target === proposed ? '按本轮提议结算' : '已按取值范围取整或修正';
    if (key !== 'favor') {
      const cap = (strong ? DISP_TURN_CAP_STRONG : DISP_TURN_CAP)[key];
      const net = clampDispositionDelta(key, target - base, ctx.name, ctx.narrative, strong);
      actual = base + net;
      if (actual !== target) {
        reason = key === 'corruption' && target < base && net === 0
          ? '缺少本人救赎或决裂依据，沉沦不下降'
          : (ctx.legacyRelaxed ? '兼容校正' : strong ? '强事件' : '普通互动') +
            '，本轮' + DISP_ZH[key] + '净变化最多 ' + cap + ' 点';
      }
    }
    const events = last?.events ?? [];
    axis[key] = { base, proposed, actual, reason, events: ctx.eventId ? [...events, ctx.eventId] : events };
    patch[key] = actual;
    patch.relationshipTurn = { turn: ctx.turn, world: ctx.world, axis };
  }
  return patch;
}

/** 同名或同别名只保留普通幅度，不按他人经历放宽。 */
export function relationshipName(n: NpcRecord, narrative: string, roster = useNpc.getState().npcs) {
  const names = castNames(n).filter(name => narrative.includes(name));
  if (!names.length) return '';
  const player = keyOf(usePlayer.getState().profile.name || '');
  return names.find(name => {
    const k = keyOf(name);
    return k !== player && !Object.values(roster).some(other => other.id !== n.id &&
      castNames(other).some(alias => keyOf(alias) === k));
  }) ?? '';
}

/** 只排除明确的知情冲突。未在场不等于不知情，后文转述或本人获知可以解除冲突。 */
export function unawareOfPrivateEvent(n: NpcRecord, narrative: string) {
  if (!/耳语|悄声|私下|私密|单独|只对|只告诉|仅向|仅对|密谈|保密/.test(narrative)) return false;
  const names = castNames(n);
  let unaware = false;
  for (const part of narrative.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, ' ').split(/[。！？；，,;\n]/)) {
    for (const name of names) {
      const at = part.indexOf(name);
      if (at < 0) continue;
      const after = part.slice(at + name.length);
      const before = part.slice(0, at);
      if (/^(?:本人|对此|却|仍然|仍|也|却仍|完全|毫|并|全然|浑然)*(?:不知情|不知晓|一无所知|不知道|未听见|没听见|没听到|未听到|毫无察觉)/.test(after) ||
          /(?:瞒着|背着|没有告诉|并未告知|未转告)$/.test(before)) unaware = true;
      else if (/^(?:后来|随后|终于|这才|才|意外|也)*(?:获悉|得知|知晓|听见|听到了|听到|偷听)/.test(after) ||
          /(?:告诉|转告|通知|告知|转述给)了?$/.test(before)) unaware = false;
    }
  }
  return unaware;
}

// 旧档有姓名、编号或自由文字。只覆盖本次出现的分段，保留原有顺序和未涉及的关系。
export function mergeRelations(old: string, update: string, source?: NpcRecord) {
  const rows = (text: string) => (text ?? '').split(/[;；\n]/).map(s => s.trim()).filter(Boolean);
  // 未登场时按姓名记录，建档后模型会改用编号。两种写法指向同一人时就地更新。
  const resolve = source && createRelationResolver(Object.values(useNpc.getState().npcs), usePlayer.getState().profile.name);
  const id = (entry: string) => {
    const target = /^([^:：]+)[:：]/.exec(entry)?.[1].trim();
    return target && (resolve?.(target, source) ?? normalizeRelationName(target));
  };
  const parts = rows(old);
  for (const entry of rows(update)) {
    const key = id(entry);
    const index = parts.findIndex(v => id(v) === key);
    if (index === -1) parts.push(entry);
    else parts[index] = entry;
  }
  const merged = parts.join(';');
  return merged.length <= 240 ? merged : old;
}

export type RelationshipBatch = {
  turn: number;
  eventId: string;
  columns: Map<string, Proposal>;
  observed?: Readonly<Record<string, NpcRecord>>;
};

/** 传统 add 的绝对值与短指令走同一套校验。按角色收拢字段，避免 add 与短指令重复落值。 */
export function takeRelationshipColumns(n: NpcRecord, data: Record<string, unknown>, batch: RelationshipBatch, narrative: string) {
  const cols = { ...data };
  const targets = batch.columns.get(n.id) ?? {};
  for (const [col, raw] of Object.entries(cols)) {
    if (col === '13') {
      const original = batch.observed?.[n.id];
      if (isLockedKey(lkNpcField(n.id, 'relations')) || typeof raw !== 'string' || unawareOfPrivateEvent(n, narrative) ||
          (original && original.relations !== n.relations)) delete cols[col];
      else cols[col] = mergeRelations(n.relations, raw, n);
      continue;
    }
    const key = col === '15' ? 'favor' : Object.hasOwn(DISPOSITION_COLS, col) ? DISPOSITION_COLS[col] : undefined;
    if (!key) continue;
    delete cols[col];
    if (typeof raw === 'number' || (typeof raw === 'string' && /^[+-]?\d+$/.test(raw.trim()))) targets[key] = Number(raw);
  }
  if (Object.keys(targets).length) batch.columns.set(n.id, targets);
  return cols;
}

export function applyShortRelationships(reply: string, scope: (id: string) => boolean, narrative: string, turn: number,
  batch?: RelationshipBatch) {
  const roster = useNpc.getState().npcs;
  const world = useMisc.getState().worldName;
  const changes = new Map<string, Proposal>();
  // 仅执行状态块内的指令。兼容没有标签的独立短指令，排除经历、摘要等文本里的伪指令。
  const state = /<(?:state|upstore|edit)\b/i.test(reply)
    ? [...reply.matchAll(/<state\b[^>]*>([\s\S]*?)<\/state>/gi)].map(m => m[1]).join('\n') : reply;
  const pattern = /(?:^|[\n;；])\s*character\.([CG]\d+)\.(?:stats\.(favor)|disp\.(信任|尊重|情欲|沉沦|trust|respect|lust|corruption))\s*(\+=|-=|=)\s*([+-]?\d+)(?=\s*(?:$|[\n;；]))/g;
  for (const [, id, favor, label, op, raw] of state.matchAll(pattern)) {
    const n = roster[id];
    if (!scope(id) || !n) continue;
    const key = favor ? 'favor' : DISPOSITION_COLS[label];
    const targets = changes.get(id) ?? {};
    const current = targets[key] ?? relationBase(n, key);
    targets[key] = op === '=' ? Number(raw) : current + Number(raw) * (op === '-=' ? -1 : 1);
    changes.set(id, targets);
  }
  for (const [id, cols] of batch?.columns ?? []) changes.set(id, { ...cols, ...changes.get(id) });
  let count = 0;
  for (const [id, targets] of changes) {
    const n = roster[id];
    if (!n || !scope(id) || n.archived || n.frozenAt != null || n.isCanonLocked || unawareOfPrivateEvent(n, narrative) ||
        (scopeOfNpc(n) === 'world' && n.worldName && !sameWorld(n.worldName, world))) continue;
    const observed = batch?.observed?.[id];
    for (const axis of Object.keys(targets) as RelationAxis[]) {
      if (isLockedKey(lkNpcField(id, axis)) || (observed && observed[axis] !== n[axis])) delete targets[axis];
    }
    const patch = planRelationship(n, targets, { turn: batch?.turn ?? turn, world,
      eventId: batch?.eventId, narrative, name: relationshipName(n, narrative, roster) });
    if (!patch.relationshipTurn) continue;
    useNpc.getState().upsertNpc(id, patch);
    count += Object.keys(patch).length - 1;
  }
  return count;
}
