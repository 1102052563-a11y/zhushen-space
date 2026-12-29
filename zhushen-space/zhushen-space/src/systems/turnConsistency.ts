import { revertSetWithLocks as dgRevertSetWithLocks, attrChangeJustified, attrsDiffer, STABLE_DIMS, profileChangeJustified, NPC_PROFILE_GUARD_FIELDS, pickFields, PLAYER_PROFILE_GUARD_FIELDS, sameName, SKILL_GUARD_FIELDS, entityChangeJustified, playerTalentChangeJustified, TRAIT_GUARD_FIELDS, ITEM_ID_FIELDS, ITEM_COMBAT_FIELDS, itemChangeJustified, FACTION_GUARD_FIELDS } from './driftGuard';
import { isLockedKey, useLocks, lockedValueOf, lkNpcAttr, lkNpcField, lkPlayerField, lkPlayerAttr, lkCharSkill, lkCharTrait, lkItemField, lkFactionField } from '../store/lockStore';
import { usePlayer } from '../store/playerStore';
import { sanitizeSixAttrs, sanitizeItemNumbers } from './numericGate';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { type EvoSnapshot, snapState } from '../store/snapshotStore';
import { type DiffEvent, diffEntityMap, diffItemList, diffFields } from './turnDiff';
import { useFaction } from '../store/factionStore';
import { useLedger } from './ledger/ledgerStore';
import { useFieldHistory } from '../store/fieldHistoryStore';
import { useCharacters } from '../store/characterStore';
import { clampBaseAttrs } from './derivedStats';
import { recordEvo } from './stateParser';
import { ensureNpcVitalsCap, npcSanitySweep } from './narrativeVitals';
import { enforceCanonLock } from './canonRoute';

/* 防漂哨：本回合演化全跑完后，拿各 NPC 六维与「回合初基线」对账——无正文理由的稳定五维改动一律退回基线
   （治"队友前回合1500血肉盾、后回合300血脆皮"：体质被无故改写→HP上限崩）。幸运由 ensureNpcLuck 独占、不在此守。 */
/* 字段级锁定：把一份字段 diff 加上锁语义——
   🔒锁定字段无视"有无正文理由"一律退回基线；未锁字段仍只在"无据"时退。返回最终要退回基线的字段集。 */
function revertSetWithLocks(base: any, cur: any, fields: readonly string[], justified: boolean, keyOf: (f: string) => string): string[] {
  return dgRevertSetWithLocks(base, cur, fields, justified, (f) => isLockedKey(keyOf(f)));
}

/* 数值校验闸门：把六维/物品数量/强化等级里的非法值（非数字/负/小数/字符串）当场夹成合法非负整数，
   给战斗(ATK/DEF 不 NaN)与交易(数量合法)一个稳定地基。在防漂哨**之前**跑——垃圾先夹成数字，再由防漂哨按基线退回。 */
function sanitizeNumericGate(): void {
  let fixes = 0;
  const prof: any = usePlayer.getState().profile;
  if (prof?.attrs) { const { attrs, fixed } = sanitizeSixAttrs(prof.attrs); if (fixed.length) { usePlayer.getState().setProfile({ attrs }); fixes += fixed.length; } }
  for (const [id, r] of Object.entries(useNpc.getState().npcs)) {
    const rec: any = r;
    if (rec?.attrs) { const { attrs, fixed } = sanitizeSixAttrs(rec.attrs); if (fixed.length) { useNpc.getState().upsertNpc(id, { attrs }); fixes += fixed.length; } }
    for (const it of (rec?.items ?? [])) { const p = sanitizeItemNumbers(it); if (p) { useNpc.getState().updateNpcItem(id, it.id, p); fixes++; } }
  }
  for (const it of useItems.getState().items) { const p = sanitizeItemNumbers(it); if (p) { useItems.getState().updateItem(it.id, p); fixes++; } }
  if (fixes) console.warn(`[数值校验] 修正 ${fixes} 处非法数值字段（非数字/负数/小数 → 夹成合法整数）`);
}

/* ④ 安全地基：把本回合「演化前(快照)→演化后(现状)」的净变化整理成事件、写进账本，让审计面板看到**完整**改动。
   在所有防漂哨之后跑——记录的是修正后的最终净变化。**仅新增记录、不改任何写入语义**，零回归。 */
export function recordTurnDiff(snap: EvoSnapshot): void {
  try {
    const turn = snap.turn;
    const evs: DiffEvent[] = [];
    const npcBefore = snapState(snap, 'drpg-npc')?.npcs ?? {};
    const npcAfter = useNpc.getState().npcs;
    evs.push(...diffEntityMap(npcBefore, npcAfter, 'npc', ['name', 'realm', 'level', 'attrs', 'hp', 'ep', 'isDead']));
    evs.push(...diffItemList(snapState(snap, 'drpg-items')?.items, useItems.getState().items));
    for (const [nid, cn] of Object.entries(npcAfter)) {
      const rec: any = cn;
      evs.push(...diffItemList((npcBefore[nid] as any)?.items, rec?.items, rec?.name || nid));
    }
    evs.push(...diffEntityMap(snapState(snap, 'drpg-faction')?.factions, useFaction.getState().factions, 'faction', ['name', 'type', 'scale', 'powerLevel', 'leader']));
    evs.push(...diffFields(snapState(snap, 'drpg-player-evo')?.profile, usePlayer.getState().profile, 'char', '主角', ['attrs', 'realm', 'level', 'profession', 'baseAppearance']));
    const led = useLedger.getState();
    for (const e of evs.slice(0, 60)) led.append({ turn, source: 'turn-diff', entity: e.entity as any, op: e.op, ref: e.ref, outcome: 'applied', detail: e.detail });   // 封顶 60 条防极端回合刷爆
  } catch (e) { console.warn('[turn-diff] 记录净变化失败', e); }
}

/* 字段历史趋势采样：每回合给主角/NPC 六维 + NPC 阶位/等级各采样一个值（只在变化时记），供审计面板"竖看趋势"。 */
export function sampleFieldHistory(turn: number): void {
  try {
    const h = useFieldHistory.getState();
    const SIX = ['str', 'agi', 'con', 'int', 'cha', 'luck'];
    const prof: any = usePlayer.getState().profile;
    if (prof?.attrs) for (const k of SIX) { const v = prof.attrs[k]; if (typeof v === 'number' && Number.isFinite(v)) h.record(`player:${k}`, turn, v); }
    for (const [id, r] of Object.entries(useNpc.getState().npcs)) {
      const rec: any = r;
      if (rec.isDead) continue;
      if (rec.attrs) for (const k of SIX) { const v = rec.attrs[k]; if (typeof v === 'number' && Number.isFinite(v)) h.record(`npc:${id}:${k}`, turn, v); }
      if (rec.realm) h.record(`npc:${id}:realm`, turn, String(rec.realm));
      if (rec.level != null && Number.isFinite(Number(rec.level))) h.record(`npc:${id}:level`, turn, Number(rec.level));
    }
  } catch { /* */ }
}

/* 字段锁·权威钉死：每回合在所有防漂哨之后跑——把每个"带值锁定"的字段**无条件**设回锁定值，
   不管是主正文(applyAllUpdates 在快照之前跑、防漂哨拦不住)还是演化阶段改的。旧式无值锁仍由防漂哨退回快照兜底。 */
function enforceLocks(): void {
  const differs = (a: any, b: any) => JSON.stringify(a) !== JSON.stringify(b);
  let n = 0;
  for (const key of Object.keys(useLocks.getState().locks)) {
    const v = lockedValueOf(key);
    if (v === undefined) continue;   // 无值锁（旧档）→ 交给防漂哨退回快照
    const p = key.split(':');
    if (p[0] === 'player') {
      const prof: any = usePlayer.getState().profile;
      if (p[1] === 'attr' && differs(prof.attrs?.[p[2]], v)) { usePlayer.getState().setProfile({ attrs: { ...prof.attrs, [p[2]]: v } }); n++; }
      else if (p[1] === 'field' && differs(prof[p[2]], v)) { usePlayer.getState().setProfile({ [p[2]]: v } as any); n++; }
    } else if (p[0] === 'npc') {
      const rec: any = useNpc.getState().npcs[p[1]];
      if (!rec || rec.isDead) continue;
      if (p[2] === 'attr' && differs(rec.attrs?.[p[3]], v)) { useNpc.getState().upsertNpc(p[1], { attrs: { ...rec.attrs, [p[3]]: v } }); n++; }
      else if (p[2] === 'field' && differs(rec[p[3]], v)) { useNpc.getState().upsertNpc(p[1], { [p[3]]: v } as any); n++; }
    } else if (p[0] === 'item') {
      const it: any = useItems.getState().items.find((x) => x.id === p[1]);
      if (it && differs(it[p[3]], v)) { useItems.getState().updateItem(p[1], { [p[3]]: v } as any); n++; }
    } else if (p[0] === 'faction') {
      const f: any = useFaction.getState().factions[p[1]];
      if (f && differs(f[p[3]], v)) { useFaction.getState().upsertFaction(p[1], { [p[3]]: v } as any); n++; }
    } else if (p[0] === 'char') {
      const cs = useCharacters.getState().characters[p[1]];   // char:<id>:skill|trait:<name>:<field>
      if (!cs) continue;
      if (p[2] === 'skill') { const sk: any = (cs.skills ?? []).find((x: any) => x.name === p[3]); if (sk && differs(sk[p[4]], v)) { useCharacters.getState().updateSkill(p[1], sk.id, { [p[4]]: v } as any); n++; } }
      else if (p[2] === 'trait') { const tr: any = (cs.traits ?? []).find((x: any) => x.name === p[3]); if (tr && differs(tr[p[4]], v)) { useCharacters.getState().updateTrait(p[1], p[3], { [p[4]]: v } as any); n++; } }
    }
  }
  if (n) console.warn(`[🔒锁] 强制 ${n} 个锁定字段回到锁定值（权威·覆盖正文+演化）`);
}

function guardNpcAttrDrift(narrative: string, snap: EvoSnapshot, mvu: boolean): void {
  const turn = snap.turn;
  const baseNpcs = snapState(snap, 'drpg-npc')?.npcs;
  if (!baseNpcs) return;
  const npcs = useNpc.getState().npcs;
  const attrReverted: string[] = [];
  const changedAttrs = new Set<string>();
  let profReverted = 0;
  let clampedCount = 0;
  let lockedAttr = 0;
  for (const [id, snap0] of Object.entries(baseNpcs)) {
    const snap: any = snap0;
    const rec: any = npcs[id];
    if (!rec || rec.isDead) continue;
    const justified = attrChangeJustified(rec.name || id, snap.realm || '', rec.realm || '', narrative);
    // ① 六维（→HP上限）：先把基线与现值都夹到「该阶位上限」(治"一阶却资质T7·半神"=六维超阶·与机械 clampBaseAttrs 一致、不打架)，
    //    再对账：夹后仍有差异且无正文理由 → 退回(夹后基线)；否则只把现值夹回。🔒锁定维无视一切、钉死锁定值。
    if (rec.attrs && snap?.attrs) {
      const realm = rec.realm || '';
      const baseC: any = clampBaseAttrs({ ...(snap.attrs as any) }, realm);
      const curC: any = clampBaseAttrs({ ...(rec.attrs as any) }, realm);
      const drifted = attrsDiffer(baseC, curC);
      const tgt: any = (drifted && !justified) ? baseC : curC;
      const merged: any = { ...rec.attrs };
      let changed = false; let lockHit = false;
      for (const k of STABLE_DIMS) {
        const locked = isLockedKey(lkNpcAttr(id, k));
        const want = locked ? (snap.attrs as any)[k] : tgt[k];   // 🔒锁定维→钉死锁定值(基线)，无视漂移/夹取
        if (want !== undefined && merged[k] !== want) { merged[k] = want; changed = true; if (locked) lockHit = true; }
      }
      if (changed) {
        useNpc.getState().upsertNpc(id, { attrs: merged });
        changedAttrs.add(id);
        if (lockHit) {
          lockedAttr++;
          recordEvo('npc', { source: 'field-lock', turn }, 'attr-lock', rec.name || id, 'applied', '🔒锁定六维被改→钉回锁定值');
        } else if (drifted && !justified) {
          attrReverted.push(rec.name || id);
          recordEvo('npc', { source: 'drift-guard', turn }, 'attr-revert', rec.name || id, 'fail', '六维无据漂移→退回基线');
        } else {
          clampedCount++;
          recordEvo('npc', { source: 'attr-clamp', turn }, 'attr-clamp', rec.name || id, 'applied', '六维超阶位上限→夹回');
        }
      }
    }
    // ② 描述/身份字段（外貌基底/性别/性格/职业）：无据改写 或 🔒锁定 → 退回（治"外貌乱变""肉盾→法师"角色翻转）
    const nm = rec.name || id;
    const profJustified = justified || (nm.length >= 2 && narrative.includes(nm) && profileChangeJustified(narrative));
    const pRevert = revertSetWithLocks(snap, rec, NPC_PROFILE_GUARD_FIELDS, profJustified, (f) => lkNpcField(id, f));
    if (pRevert.length) {
      useNpc.getState().upsertNpc(id, pickFields(snap, pRevert));
      profReverted++;
      recordEvo('npc', { source: 'drift-guard', turn }, 'profile-revert', nm, 'fail', `档案字段无据/锁定改写→退回(${pRevert.join(',')})`);
    }
  }
  if (attrReverted.length || clampedCount || lockedAttr) {
    ensureNpcVitalsCap(id => changedAttrs.has(id), mvu);
    if (attrReverted.length) console.warn(`[防漂] ${attrReverted.length} 个 NPC 六维被无据改动 → 已退回基线：`, attrReverted);
    if (clampedCount) console.warn(`[夹回] ${clampedCount} 个 NPC 六维超阶位上限 → 已夹回（治资质虚高，如"一阶却资质T7"）`);
    if (lockedAttr) console.warn(`[🔒锁] ${lockedAttr} 个 NPC 锁定六维被改 → 已钉回锁定值`);
  }
  if (profReverted) console.warn(`[防漂] ${profReverted} 个 NPC 档案字段(外貌/性格/职业等)被无据/锁定改写 → 已退回基线`);
}

/* 防漂哨·主角档案：基底外观(不可变)/职业 被无剧情事件地改写 → 退回基线。
   六维由前端加点掌控、技能由 characterStore 哨兵守，故此处只守描述/身份。 */
function guardPlayerDrift(narrative: string, snap: EvoSnapshot): void {
  const turn = snap.turn;
  const base: any = snapState(snap, 'drpg-player-evo')?.profile;
  if (!base) return;
  const prof: any = usePlayer.getState().profile;
  const justified = profileChangeJustified(narrative);
  // 档案字段：无据 或 🔒锁定 → 退回
  const fRevert = revertSetWithLocks(base, prof, PLAYER_PROFILE_GUARD_FIELDS, justified, (f) => lkPlayerField(f));
  // 主角六维：被改的🔒锁定维 → 钉回基线（六维平时由前端加点掌控、无防漂，故只在锁定时才守）
  const ba: any = base.attrs || {}; const ca: any = prof.attrs || {};
  const lockedAttrs: Record<string, any> = {};
  for (const k of STABLE_DIMS) { if (isLockedKey(lkPlayerAttr(k)) && ba[k] !== undefined && ba[k] !== ca[k]) lockedAttrs[k] = ba[k]; }
  if (fRevert.length === 0 && Object.keys(lockedAttrs).length === 0) return;
  const patch: any = pickFields(base, fRevert);
  if (Object.keys(lockedAttrs).length) patch.attrs = { ...ca, ...lockedAttrs };
  usePlayer.getState().setProfile(patch);
  const all = [...fRevert, ...Object.keys(lockedAttrs)];
  console.warn(`[防漂/🔒] 主角档案/六维被无据或锁定改写 → 已退回基线：${all.join(',')}`);
  recordEvo('char', { source: 'drift-guard', turn }, 'player-revert', '主角', 'fail', `${all.join(',')}无据/锁定漂移→退回`);
}

/* 防漂哨·技能/天赋：本回合演化全跑完后，拿每个角色(B1+NPC)的技能/天赋与「回合初基线」对账——
   已确立(基线非空)的 效果/等级/品级/加成 等字段被改写、但本轮正文没点该技能名+升级/受创类词 → 只退回漂掉的那几个字段。
   治"一个技能5回合改3次效果""队友天赋乱变"。基线为空的字段=首次补全，放行（不与 FIRST_UPDATE_COMPLETE_RULE 打架）。 */
function guardCharDrift(narrative: string, snap: EvoSnapshot): void {
  const turn = snap.turn;
  const baseChars = snapState(snap, 'drpg-characters')?.characters;
  if (!baseChars) return;
  const store = useCharacters.getState();
  const cur = store.characters;
  let reverted = 0;
  for (const [charId, baseC0] of Object.entries(baseChars)) {
    const baseC: any = baseC0;
    const curC: any = cur[charId];
    if (!curC) continue;
    // 技能：基线技能按 id（跨回合稳定）匹配当前，找不到再按名兜底
    for (const bs of (baseC.skills ?? [])) {
      const cs = (curC.skills ?? []).find((x: any) => x.id === bs.id) ?? (curC.skills ?? []).find((x: any) => sameName(x.name, bs.name));
      if (!cs) continue;   // 被删/不在 → 本哨不管（删除另议）
      const revertSet = revertSetWithLocks(bs, cs, SKILL_GUARD_FIELDS, entityChangeJustified(cs.name || bs.name, narrative), (f) => lkCharSkill(charId, cs.name || bs.name, f));
      if (revertSet.length === 0) continue;
      store.updateSkill(charId, cs.id, pickFields(bs, revertSet));   // 退回漂移/🔒锁定的字段
      reverted++;
      recordEvo('char', { source: 'drift-guard', turn }, 'skill-revert', `${charId}:${cs.name}`, 'fail', `技能无据/锁定改写→退回(${revertSet.join(',')})`);
    }
    // 天赋：按名匹配（updateTrait 用名）
    for (const bt of (baseC.traits ?? [])) {
      const ct = (curC.traits ?? []).find((x: any) => sameName(x.name, bt.name));
      if (!ct) continue;
      const name = ct.name || bt.name;
      const justified = charId === 'B1' ? playerTalentChangeJustified(name, narrative) : entityChangeJustified(name, narrative);
      const revertSet = revertSetWithLocks(bt, ct, TRAIT_GUARD_FIELDS, justified, (f) => lkCharTrait(charId, name, f));
      if (revertSet.length === 0) continue;
      store.updateTrait(charId, ct.name, pickFields(bt, revertSet));
      reverted++;
      recordEvo('char', { source: 'drift-guard', turn }, 'trait-revert', `${charId}:${ct.name}`, 'fail', `天赋无据/锁定改写→退回(${revertSet.join(',')})`);
    }
  }
  if (reverted) console.warn(`[防漂] ${reverted} 条技能/天赋被无据改写 → 已退回回合初基线`);
}

/* 防漂哨·物品：主角背包里已有物品的字段被无据改写 → 退回回合初基线。
   身份字段(名/类/子类/产地/需求)恒守；战斗字段(效果/词缀/攻防/品级/评分/简介)仅当本回合该物**没被强化/镶嵌/改数量**时才守
   （被这些确定性系统动过→那几项是合法结果，不退）。基线为空的字段=首次补全，放行。 */
/* 一份物品清单的防漂对账（主角背包 / 某 NPC 持有物共用；applyPatch 区分更新方法）。*/
function guardItemList(turn: number, baseItems: any, curItems: any[], applyPatch: (id: string, patch: any) => void, owner: string, narrative: string): number {
  if (!Array.isArray(baseItems) || !Array.isArray(curItems)) return 0;
  let n = 0;
  for (const bi of baseItems) {
    const ci: any = curItems.find((x) => x.id === bi.id) ?? curItems.find((x) => sameName(x.name, bi.name));
    if (!ci) continue;   // 卖/删/转出 → 物品离场由看门狗管，本哨不碰
    // 本回合是否被确定性系统动过（强化/镶嵌/堆叠）→ 是则不守战斗字段，避免误退合法结果
    const touched = bi.enhanceLevel !== ci.enhanceLevel || bi.maxEnhanceLevel !== ci.maxEnhanceLevel
      || JSON.stringify(bi.gems) !== JSON.stringify(ci.gems) || (bi.quantity ?? 1) !== (ci.quantity ?? 1);
    const fields = touched ? ITEM_ID_FIELDS : [...ITEM_ID_FIELDS, ...ITEM_COMBAT_FIELDS];
    // 即便被强化/镶嵌/堆叠动过（touched），被🔒锁的战斗字段也纳入检查——用户显式钉死，强化也不许改
    const checkFields = touched ? Array.from(new Set([...fields, ...ITEM_COMBAT_FIELDS.filter((f) => isLockedKey(lkItemField(ci.id, f)))])) : fields;
    const revertSet = revertSetWithLocks(bi, ci, checkFields, itemChangeJustified(ci.name || bi.name, narrative), (f) => lkItemField(ci.id, f));
    // 名称=硬锚点：物品一旦入库，name 绝不该被演化/对账改写（改名≈重造漂移·治"正文买的东西隔一回合名字就变了"）——name 一变就无条件退回基线名，不看 justified
    if (bi.name && ci.name !== bi.name && !revertSet.includes('name')) revertSet.push('name');
    if (revertSet.length === 0) continue;
    applyPatch(ci.id, pickFields(bi, revertSet));
    n++;
    recordEvo('item', { source: 'drift-guard', turn }, 'item-revert', `${owner === 'B1' ? '' : owner + ':'}${ci.name || ci.id}`, 'fail', `物品无据/锁定改写→退回(${revertSet.join(',')})`);
  }
  return n;
}
function guardItemDrift(narrative: string, base: EvoSnapshot): void {
  const turn = base.turn;
  let reverted = guardItemList(turn, snapState(base, 'drpg-items')?.items, useItems.getState().items, (id, p) => useItems.getState().updateItem(id, p), 'B1', narrative);
  const baseNpcs = snapState(base, 'drpg-npc')?.npcs ?? {};
  const curNpcs = useNpc.getState().npcs;
  for (const [nid, bn] of Object.entries(baseNpcs)) {
    const cn: any = curNpcs[nid];
    if (!cn?.items) continue;
    reverted += guardItemList(turn, (bn as any).items, cn.items, (id, p) => useNpc.getState().updateNpcItem(nid, id, p), nid, narrative);
  }
  if (reverted) console.warn(`[防漂] ${reverted} 件物品被无据改写 → 已退回回合初基线`);
}

/* 防漂哨·势力：身份/实力锚点（类型/规模/实力/首领）被无剧情翻写 → 退回基线（大宗门不再凭空变小帮派、首领不再乱换）。*/
function guardFactionDrift(narrative: string, snap: EvoSnapshot): void {
  const turn = snap.turn;
  const baseFacs = snapState(snap, 'drpg-faction')?.factions;
  if (!baseFacs) return;
  const cur = useFaction.getState();
  let reverted = 0;
  for (const [fid, bf0] of Object.entries(baseFacs)) {
    const bf: any = bf0;
    const cf: any = cur.factions[fid];
    if (!cf) continue;
    const revertSet = revertSetWithLocks(bf, cf, FACTION_GUARD_FIELDS, entityChangeJustified(cf.name || bf.name, narrative), (f) => lkFactionField(fid, f));
    if (revertSet.length === 0) continue;
    cur.upsertFaction(fid, pickFields(bf, revertSet));
    reverted++;
    recordEvo('faction', { source: 'drift-guard', turn }, 'faction-revert', cf.name || fid, 'fail', `势力锚点无据/锁定改写→退回(${revertSet.join(',')})`);
  }
  if (reverted) console.warn(`[防漂] ${reverted} 个势力锚点被无据改写 → 已退回回合初基线`);
}

/** 同步修复顺序会改变结果。体检在纠偏之后，最终以原著约束和玩家锁定值为准。 */
export function enforceTurnConsistency(narrative: string, baseline?: EvoSnapshot, mvu = false) {
  sanitizeNumericGate();
  // MVU 已按补丁结算。不要再用常规演化的阶位上限、关键词或历史快照覆盖它。
  if (baseline && !mvu) guardNpcAttrDrift(narrative, baseline, mvu);
  npcSanitySweep(mvu);
  enforceCanonLock();
  if (baseline && !mvu) {
    guardCharDrift(narrative, baseline);
    guardItemDrift(narrative, baseline);
    guardFactionDrift(narrative, baseline);
    guardPlayerDrift(narrative, baseline);
  }
  enforceLocks();
}
