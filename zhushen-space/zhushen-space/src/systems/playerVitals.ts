import { useGame } from '../store/gameStore';
import { useNpc, looksDead } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useFaction } from '../store/factionStore';
import { usePlayer, type PlayerAttrs } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useTeam } from '../store/adventureTeamStore';
import { useGemSets } from '../store/gemSetStore';
import { useEquipSets } from '../store/equipSetStore';
import { isSettlingCompanion } from './companionSettlement';
import { computeAttrPool, type AttrCoef, type ratioOf } from './derivedStats';
import { bioInnate, bioPower, bioStrengthLabel } from './bioStrength';
import { playerCombatStats, npcCombatStats } from './combatStats';
import { useResource } from '../store/resourceStore';
import { isHomeWorld } from './worldScope';
import { persistWritesSuspended } from './compressedStorage';

/* isHomeWorld 的**单一真相已迁到 systems/worldScope.ts**（那里是世界身份判定的家，且 worldScope
   零重依赖、可被 npcAutonomy 等底层模块安全 import）。此处 re-export 保持全仓 ~20 处
   `from './playerVitals'` 的调用点一字不改。依赖是单向的：playerVitals → worldScope。 */
export { isHomeWorld };
/* 回归乐园后的一致性兜底（每回合开头跑，基于上一回合落库的状态）：
   ① 顶/底时间一致：home 时 worldTime = paradiseTime
   ② 任务世界的势力移出"当前世界"：home 时，worldName 属于任务世界(非家园)的势力 inCurrentWorld=false */
export function reconcileHomeWorld(): void {
  const M = useMisc.getState();
  if (!isHomeWorld(M.worldName)) return;
  if (M.paradiseTime && M.worldTime !== M.paradiseTime) M.setTime({ worldTime: M.paradiseTime });
  const F = useFaction.getState();
  for (const f of Object.values(F.factions)) {
    if (f.inCurrentWorld && f.worldName && !isHomeWorld(f.worldName)) F.setWorld(f.id, false);
  }
  // ★世界之源·回归乐园必归零（确定性保障，不靠 AI 记得发 = 0）：世界之源是「当前任务世界累计」，
  //   每个任务世界独立、绝不跨世界带入。人在轮回乐园（含专属房间/主神空间）时它恒为 0——
  //   下个任务世界从 0 重新累计。settlement 评级在任务世界内(未回归)读值，不受影响。
  const P = usePlayer.getState();
  if ((P.profile.worldSource ?? 0) !== 0 || P.profile.sourceJournal) {
    P.setProfile({ worldSource: 0, sourceJournal: undefined });
    console.log('[世界之源] 回归乐园→归零');
  }
  // ★四维声誉同为 world 作用域：人在乐园就不该还挂着某个任务世界的名声（enterWorld 那次折算之外的兜底路径，
  //   如读档、AI 直接把 worldName 改成乐园）。乐园侧的名声走「乐园声望」(paradiseFame·纯派生)。
  if (P.profile.repute) { P.setProfile({ repute: undefined }); console.log('[声誉] 回归乐园→四维重置'); }
}

/* HP/EP 兜底：主角 HP/EP 仍是旧硬编码默认(100/100 & 50/50，从未被正文改过)时，按六维(体质×20 / 智力×15)重算为满。
   解决「主角 HP/EP 永远停在 100/50、不随体质/智力变化」。任一值被正文动过(≠默认)即不再插手，避免覆盖剧情伤害。
   （NPC 的 hp/mp 默认 undefined→effectiveResource 已按属性算满，本来就正常；只有主角有硬编码默认值需兜底。）*/
export function reconcilePlayerVitals(): void {
  const g = useGame.getState();
  const p = g.player;
  if (p.hp === 100 && p.maxHp === 100 && p.mp === 50 && p.maxMp === 50) {
    const { maxHp: mh, maxEp: me } = currentPlayerStats();
    if (mh !== 100 || me !== 50) {
      g.refillPlayer(mh, me);
    }
  }
}

/** 与主角侧栏一致，资质看基础属性，战力看计入套装、限时状态并按阶位封顶的有效属性。 */
export function playerBioStrength(): string {
  const p = usePlayer.getState().profile;
  return bioStrengthLabel(bioInnate(p.attrs, p.tier, p.level), bioPower(playerEffectiveAttrs(), p.tier, p.level));
}

// 力量体系编辑器用草稿系数预览上限，其他调用沿用已保存的角色设置。
type VitalBars = Parameters<typeof ratioOf>[0];
export function currentPlayerStats(bars?: VitalBars) {
  const p = usePlayer.getState().profile;
  const b1 = useCharacters.getState().characters.B1;
  return playerCombatStats(p, useItems.getState().items, b1?.skills, b1?.traits, bars);
}

export function playerMaxHp(bars?: VitalBars): number { return currentPlayerStats(bars).maxHp; }
export function playerMaxEp(bars?: VitalBars): number { return currentPlayerStats(bars).maxEp; }

export function vitalsBaseline() {
  const stats = currentPlayerStats();
  const pools = new Map<string, { max: number; cur: number }>();
  for (const r of useResource.getState().resources) {
    if (r.maxFormula) pools.set(r.id, { max: resourceLimit(r, stats), cur: r.cur });
  }
  return { maxHp: stats.maxHp, maxEp: stats.maxEp, player: useGame.getState().player, pools };
}

type VitalsBaseline = ReturnType<typeof vitalsBaseline>;
const nativeBaselines = new Set<(snapshot: VitalsBaseline) => void>();

/** 只跟随推导上限有变化的那一项，不覆盖原生模式明确指定的上限或越界数值。 */
export function syncDerivedVitals(before: VitalsBaseline, paths: string[] = []) {
  const next = vitalsBaseline();
  const p = next.player;
  const patch: Partial<typeof p> = {};
  if (next.maxHp !== before.maxHp && p.maxHp === before.player.maxHp && !paths.includes('/主角/生命上限')) {
    patch.maxHp = next.maxHp;
    if (p.hp > next.maxHp && p.hp === before.player.hp && !paths.includes('/主角/生命值')) patch.hp = next.maxHp;
  }
  if (next.maxEp !== before.maxEp && p.maxMp === before.player.maxMp && !paths.includes('/主角/法力上限')) {
    patch.maxMp = next.maxEp;
    if (p.mp > next.maxEp && p.mp === before.player.mp && !paths.includes('/主角/法力值')) patch.mp = next.maxEp;
  }
  if (Object.keys(patch).length) {
    next.player = { ...p, ...patch };
    useGame.setState({ player: next.player });
  }
  for (const [id, pool] of next.pools) {
    const old = before.pools.get(id);
    if (old && pool.max < old.max && pool.cur === old.cur && pool.cur > pool.max &&
        !paths.some(path => path === '/能量条' || path === '/能量条/' + id || path === '/能量条/' + id + '/当前值')) {
      useResource.getState().setCur(id, pool.max);
      pool.cur = pool.max;
    }
  }
  // 原生结算先于订阅回调完成。即使明确写回的是原值，排队中的回调也不能再按旧上限重算。
  if (paths.length) nativeBaselines.forEach(reset => reset(next));
  return next;
}

/** 装备替换和加点有多次同步写入，只取整次操作的最终状态，避免中途卸装误扣生命。 */
export function followPlayerVitals() {
  let previous = vitalsBaseline();
  const reset = (snapshot: VitalsBaseline) => { previous = snapshot; };
  nativeBaselines.add(reset);
  let queued = false, stopped = false;
  function update() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      if (stopped) return;
      // 页内读档一次替换多个域。新档已有生命和法力，不能按旧回合的装备差额再改一遍。
      try { previous = persistWritesSuspended() ? vitalsBaseline() : syncDerivedVitals(previous); }
      finally { queued = false; }
    });
  }
  const stopSources = subscribePlayerStatSources(update);
  // 受伤或治疗本身不改上限。换装前记录最新血蓝，便于区分本次操作是否显式改了当前值。
  const stopGame = useGame.subscribe((s, p) => {
    if (!queued && s.player !== p.player) previous = { ...previous, player: s.player };
  });
  const stopResources = useResource.subscribe((s, p) => { if (s.resources !== p.resources || s.power !== p.power) update(); });
  return () => { stopped = true; nativeBaselines.delete(reset); stopSources(); stopGame(); stopResources(); };
}

/** 联机角色卡与本地资源上限同步跟踪同一批属性来源。 */
export function subscribePlayerStatSources(update: () => void) {
  const stops = [
    useGame.subscribe((s, p) => { if (s.player.atk !== p.player.atk || s.player.def !== p.player.def) update(); }),
    usePlayer.subscribe((s, p) => { if (s.profile !== p.profile) update(); }),
    useItems.subscribe((s, p) => { if (s.items !== p.items) update(); }),
    useCharacters.subscribe((s, p) => { if (s.characters.B1 !== p.characters.B1) update(); }),
    useSkillTree.subscribe((s, p) => { if (s.progress.B1 !== p.progress.B1 || s.trees !== p.trees) update(); }),
    useTeam.subscribe((s, p) => {
      if (s.established !== p.established || s.disbanded !== p.disbanded || s.perks !== p.perks) update();
    }),
    useEquipSets.subscribe((s, p) => { if (s.sets !== p.sets) update(); }),
    useGemSets.subscribe((s, p) => { if (s.sets !== p.sets) update(); }),
  ];
  return () => stops.forEach(stop => stop());
}
export function playerEffectiveAttrs(): PlayerAttrs { return currentPlayerStats().attrs; }
export function playerLuck(): number {
  return Math.max(0, Math.floor(Number(playerEffectiveAttrs().luck) || 0));
}

/** 自定义能量公式沿用 HP/EP 的有效六维与真实倍率，固定上限独立。 */
type ResourceFormula = { max?: number; maxFormula?: AttrCoef };
function resourceLimit(def: ResourceFormula, stats?: ReturnType<typeof currentPlayerStats>): number {
  const f = def.maxFormula;
  if (!f || Object.keys(f).length === 0) return Math.max(1, Math.round(def.max ?? 100));
  const { attrs, realMult } = stats ?? currentPlayerStats();
  return Math.max(1, computeAttrPool(attrs, f, realMult));
}
export function playerResourceMax(def: ResourceFormula): number { return resourceLimit(def); }

/* 战斗内累积（仅 B1·在战斗驱动 resolveAndNarrate 里调，不碰战斗引擎）：每次出手后调一次（actorId=出手者）；
   advanceTurn 后回合开始的 DoT/领域持续伤害也补调一次（actorId='__dot__'，只走 onHitTaken）。
   b1HpDelta=B1 本次 HP 变化(负=受伤)；killed=本次 B1 击杀的敌人数。
   据每条能量条的 combat 规则增减并钳到 [0,上限]；无 combat 配置的能量条不受影响。 */
export function applyCombatResourceGains(actorId: string, kind: string, b1HpDelta: number, killed: number): void {
  const R = useResource.getState();
  if (!R.resources.some((r) => r.combat)) return;
  for (const r of R.resources) {
    const cb = r.combat; if (!cb) continue;
    let gain = 0;
    if (actorId === 'B1') {
      if ((kind === 'attack' || kind === 'skill' || kind === 'charge') && cb.onAttack) gain += cb.onAttack;
      if (cb.onTurn) gain += cb.onTurn;
      if (killed > 0 && cb.onKill) gain += cb.onKill * killed;
    }
    if (b1HpDelta < 0 && cb.onHitTaken) gain += cb.onHitTaken;   // B1 掉血（任意来源的直接出手命中）
    if (gain === 0) continue;
    const max = playerResourceMax(r);
    R.setCur(r.id, Math.min(max, Math.max(0, Math.round((r.cur ?? 0) + gain))));
  }
}
/* 每场战斗开始：把标了 resetEachBattle 的能量条归零（如怒气从 0 攒起）。 */
export function resetCombatResources(): void {
  const R = useResource.getState();
  for (const r of R.resources) if (r.combat?.resetEachBattle && (r.cur ?? 0) !== 0) R.setCur(r.id, 0);
}

/* HP/EP 上限同步（忠于正文末尾结算·2026-06-18 用户最终拍板：刷新只夹到正确上限、不强行拉满）。
   当前 HP/EP 一律由正文末尾 <状态结算>(applyNarrativeVitals)、战斗结算、hp.B1 指令驱动并**原样保留**——本函数绝不补血。
   只把存储上限 game.player.maxHp/maxMp 同步到真实上限(playerMaxHp/EP，含技能树)，让 StatusBar/钳制口径正确；
   setPlayerField 经 gameStore.clampPlayer(hp=min(hp,maxHp)) 顺带处理：上限调小(洗点/卸装)时当前自动夹回新上限，上限调大时当前原样不动(不回血)。
   在 刷新挂载 / 每回合 callApi 开头 / 关技能树面板 各跑一次。 */
export function syncPlayerVitalsMax(): void {
  const g = useGame.getState();
  const p = g.player;
  const { maxHp: liveHp, maxEp: liveEp } = currentPlayerStats();
  if (p.maxHp !== liveHp) g.setPlayerField('maxHp', liveHp);   // clampPlayer 顺带把超出新上限的 hp 夹回(只降不升)
  if (p.maxMp !== liveEp) g.setPlayerField('maxMp', liveEp);
}

/* 手动「回满 HP/EP」（主角 + 在场/常驻队友）——纯前端确定性满血满蓝。
   设计上当前 HP/EP 忠于正文、不自动补血（auto-forcefill 被否决过）；但**玩家主动点**的回满是允许的逃生口，
   专治"队友总是 400/4000 残疾状态、刷新也回不满"。回满到各自**当前真实上限**——主角含技能树/装备/团队；
   NPC 现算 fullMaxHp/EP（六维+装备/技能/天赋上限加成·四阶起×5，与浮窗/详情/钳制同口径）。
   ⚠曾按存储的 rec.maxHp 回满——那是陈旧缓存（换装/学技能后无人重算）→"回满"仍差一截、装备加成形同虚设；
   无六维的档案才回退存储值。*/
export function refillPreview() {
  const p = useGame.getState().player;
  const { maxHp: mh, maxEp: me } = currentPlayerStats();
  const hero = { id: 'B1', name: usePlayer.getState().profile.name || '主角', hp: p.hp, mp: p.mp, maxHp: mh, maxMp: me };
  const npc = useNpc.getState();
  const chars = useCharacters.getState().characters;
  const away = useTeam.getState().dispatchActive?.memberIds;
  const team = [];
  for (const rec of Object.values(npc.npcs)) {
    if (!isSettlingCompanion(rec) || rec.archived || rec.frozenAt != null || looksDead(rec.status) ||
        (rec.ownerId && rec.ownerId !== 'B1') || away?.includes(rec.id) || rec.npcTag === '竞技对手') continue;
    let cmh = rec.maxHp ?? 0, cmm = rec.maxMp ?? 0;
    if (rec.attrs) {
      const nc = chars[rec.id];
      ({ maxHp: cmh, maxEp: cmm } = npcCombatStats(rec, nc?.skills, nc?.traits));
    }
    if (cmh > 0 || cmm > 0) team.push({ id: rec.id, name: rec.name, hp: rec.hp, mp: rec.mp, maxHp: cmh, maxMp: cmm });
  }
  return { hero, team };
}

export function refillAllVitals(confirmed?: ReturnType<typeof refillPreview>) {
  const plan = refillPreview();
  if (confirmed && JSON.stringify(confirmed) !== JSON.stringify(plan)) return { team: 0, changed: true };
  useGame.getState().refillPlayer(plan.hero.maxHp, plan.hero.maxMp);
  for (const { id, maxHp, maxMp } of plan.team) {
    useNpc.getState().upsertNpc(id, {
      ...(maxHp > 0 && { hp: maxHp, maxHp }),
      ...(maxMp > 0 && { mp: maxMp, maxMp }),
    });
  }
  return { team: plan.team.length, changed: false };
}
