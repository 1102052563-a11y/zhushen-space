import { create } from 'zustand';
import { persist } from '../platform/persist';
import type { ApiConfig } from './settingsStore';
import type { StatusEffect } from './playerStore';
import type { DiceAttrs } from '../systems/diceEngine';
import type { PassiveMod, CombatTrigger } from '../systems/combatTags';
import type { BattlefieldAffix } from '../systems/battlefield';
import type { SpecialEvent, SpecialSource, SpecialMark } from '../systems/combatSpecial';
import type { RaidBoss, EncounterKind } from '../systems/raidBoss';

/* ════════════════════════════════════════════
   战斗系统 store（drpg-combat）—— 仿 fanren-remake 回合制战斗，重皮成轮回乐园风格。
   · config / 预设 / 独立 API：随设置长期持久（不随「新游戏」清空）
   · battle 运行态：属游戏进度，clearCombat() 由 saveManager 在新游戏时清空
   结算走 systems/diceEngine（确定性骰子），数值由代码算，AI 只叙事+判暴击。
════════════════════════════════════════════ */

export type CombatStage = 'idle' | 'awaiting_player' | 'awaiting_npc' | 'resolving' | 'ended';
export type Side = 'player' | 'enemy';
export type CombatActionKind = 'attack' | 'skill' | 'item' | 'defend' | 'protect' | 'flee' | 'charge' | 'cancel' | 'parry' | 'dodge' | 'counter';

/* 领域/阵法：展开后每回合对一方持续生效，直到时限到或主人倒下。阵法视作领域的一种，不单列。 */
export interface DomainState {
  id: string;
  ownerId: string;
  ownerName: string;
  side: Side;                                    // 主人所属方
  name: string;
  emoji: string;
  profile: 'damage' | 'heal' | 'shield' | 'buff' | 'debuff';
  affects: 'enemy' | 'ally';                     // 作用对象（相对主人）
  amountPerRound: number;                         // 伤害/治疗/护盾定值，或 buff/debuff 的倍率
  roundsLeft: number;
  effectDesc: string;
}

/* 蓄力大招进行态（轮回乐园风：高威能技能需连续几回合蓄力，蓄满才轰出，被控制会中断） */
export interface ChargeState {
  boost?: number;
  skillId: string;
  name: string;
  targetIds: string[];   // 蓄力锁定的目标
  turnsTotal: number;    // 总蓄力回合
  turnsLeft: number;     // 剩余蓄力回合（=0 时本回合释放）
  epPerTurn: number;     // 每回合灌注的 EP
}

/* BOSS 阶段定义（通用·叙事强敌）：HP 首次跌破 hpPct 时触发一次，效果全部复用现有状态/资源机制（零新修正维度）。
   raid 讨伐有自己的阶段引擎（checkRaidPhase·换技能组），transient 敌不吃这里的自动判定，两套互不干扰。 */
export interface BossPhaseDef {
  hpPct: number;        // 触发阈值（HP 占比 0~1，首次跌破触发）
  announce: string;     // 转阶段文案（进战斗日志与战报「关键」段）
  cleanse?: boolean;    // 清自身全部减益
  strength?: number;    // 获得力量层数（同名状态替换=阶段档升级）
  shieldPct?: number;   // 获得 maxHp×比例 的护盾
  healPct?: number;     // 回复 maxHp×比例 的生命
}

/* 参战者静态统计块：建战时算一次并锚定（存档/读档据此复原，避免六维漂移影响进行中的战斗） */
export interface CombatStatBlock {
  jewelKit?: import('../systems/jewelCombat').JewelKit;
  enchantKit?: Pick<import('../systems/enchantCombat').EnchantFight, 'rune'|'foil'>;
  smithKit?: import('../systems/smithCombat').SmithFight['pieces'];
  smithTags?: string[];
  /** 开战输入只在组装时使用。战中状态另存参战者，旧战斗与来宾无需职业档案。 */
  miefaInput?: import('../systems/miefa').MiefaCombatInput;
  molianInput?: import('../systems/molianCombat').MolianCombatInput;
  molianTags?: string[];
  energyKind?: 'normal' | 'foreign' | 'none' | 'unknown';
  soulStrength?: number;
  lifeCores?: { current: number; max: number };
  noExecution?: string;
  miefaLootSkill?: string;
  artificial?: boolean;
  duel?: boolean;
  specials?: SpecialSource[];
  pendingRules?: string[];
  side: Side;
  name: string;
  attrs: DiceAttrs;       // 力/敏/体/智/魅/幸
  trueBonus?: number;     // 真实属性·直加分配的总和(Σ realAttrs)；战斗真实属性总分 = trueScore(attrs) + trueBonus（直加也计入碾压因子）
  level: number;
  tier: string;           // 阶位（一阶~无上之境）
  bioStrength: string;    // 生物强度模板（T0~T9），对抗算绝对强度差
  favor?: number;         // NPC 好感（社交向修正用，战斗一般不计）
  patk: number; pdef: number; matk: number; mdef: number;  // 衍生攻防
  maxHp: number; maxEp: number;
  initHp?: number; initEp?: number;  // 入场时的当前 HP/EP（可带伤进场；缺省=满）
  isTransient?: boolean;  // battleData 内联生成的未建档敌人/召唤物
  passive?: PassiveMod;        // 聚合常驻被动修正（暴击/增伤减伤/穿透/冷却/多段；buildCombatant 据技能+天赋算·系统 C）
  triggers?: CombatTrigger[];  // 聚合条件触发器（命中/受击/击杀/回合开始/防御）
  bossPhases?: BossPhaseDef[]; // BOSS 多阶段（assembleBattle 对叙事强敌自动判定，或调用方显式传入；缺省=无）
}

/* 参战者动态运行态 */
export interface Combatant {
  jewel?: import('../systems/jewelCombat').JewelFight;
  enchant?: import('../systems/enchantCombat').EnchantFight;
  smith?: import('../systems/smithCombat').SmithFight;
  smithChill?: string;
  miefa?: import('../systems/miefaCombat').MiefaFight;
  molian?: import('../systems/molianCombat').MolianFight;
  molianHealBlock?: number; // 等待下一次实际回复时才消耗
  molianSealed?: boolean;
  molianSkillLock?: boolean;
  ruleUses?: Record<string,number>;
  ruleMarks?: SpecialMark[];
  poise?: number;
  maxPoise?: number;
  exposed?: boolean;
  stance?: 'parry' | 'dodge' | 'counter';
  shieldUntil?: string;
  shieldThrough?: number; // 领域或阶段护盾使用轮次时限，避免一生成就被先手清除
  energyStacks?: number;
  controlWard?: boolean;
  id: string;
  side: Side;
  initiative: number;
  curHp: number;
  curEp: number;
  curShield: number;
  maxShield: number;
  status: StatusEffect[];               // buff/debuff（复用主角/NPC 的限时状态结构）
  cooldowns: Record<string, number>;    // skillId -> 剩余冷却回合
  raidArmorDamage?: number;            // 核心或部位护甲期累计的伤害，下一轮统一结算。破防期与普通战斗不设该值。
  coreArmor?: number;
  coreArmorMax?: number;
  breaking?: boolean;
  defending?: boolean;                  // 本回合处于防御姿态（承伤减免）
  guardedBy?: string;                   // 被某友方「保护」中：敌方单体攻击会改由该保护者承受（回合开始清除）
  charging?: ChargeState;               // 正在蓄力的大招（蓄满释放，被控制中断）
  left?: boolean;                       // 已撤退/逃离战场（不再排进出手顺序）
  lastSkillIds?: string[];              // 最近两次施放的技能 id（敌人 AI「不连放同技」读取；settleAction 维护）
  phasesFired?: number[];               // BOSS 已触发的阶段阈值（hpPct 列表，防重复触发；随存档走）
  triggerReadyRound?: Record<number, number>; // 触发器下次可用轮次，按入场时的聚合下标记录
  firedOnce?: number[];                 // once 触发器已触发的下标（背水一战类每场一次；按聚合 triggers 数组下标记）
  shockedOnce?: boolean;                // 感电元素反应已在本场发生过（每场每目标限一次，防控制链）
  stats?: { dealt: number; taken: number; healed: number };   // 战斗统计累计（输出/承伤/治疗量；ended 统计卡+战报「数据=」段）
}

export interface CombatLogEntry {
  id: string;
  round: number;
  type: 'action' | 'system' | 'context' | 'opening';
  actorId?: string;
  text: string;          // 结算明细（命中/伤害/治疗/状态/d20 明细）
  narration?: string;    // AI 叙事
  dialogue?: string;     // 角色台词
  timestamp: number;
}

export interface BattleContext {
  daomoGate?: string;            // 正式守门委托的追兵编号，决定开路后真正尝试拦截的对象
  arena?: boolean;
  reason: string;
  location: string;
  playerTeam: string[];
  enemyTeam: string[];
  endConditions: string[];
}

export interface RaidProgress {
  boss: RaidBoss;
  phase: number;
  roomId?: string;
  dread?: number;                 // 撤销时只同步回同一房间、同一副本
  lastRound?: number;
  marked?: {
    id: string;
    round: number;
    // 只给跨轮落下的这一次点名使用，不把上一轮的防护延长到普通攻击。
    cover?: Record<string, Pick<Combatant, 'defending' | 'guardedBy' | 'curShield'>>;
  };
  toughness?: number;
  bossHpMark?: number;
  poison?: number;
  armor?: number;
  armorMax?: number;
  breakUntil?: number;
  partArmor?: number;
  partIdx?: number;
}

export interface RaidEncounter { encId: string; kind: EncounterKind; dungeonId?: string }

export interface BattleState {
  roam?: import('../systems/roamCombat').RoamFight;
  seal?: import('../systems/sealCombat').SealFight;
  mechanic?: import('../systems/mechanicCombat').MechanicFight;
  alchemy?: import('../systems/alchemyCombat').AlchemyFight;
  rules?: 'duel-v2';
  retreat?: boolean;
  specialEvents?: SpecialEvent[];
  statusEvents?: import('../systems/combatStatus').StatusEvent[];
  statusOdds?: import('../systems/combatStatus').StatusPrediction[]; // 仅存在于试算快照
  training?: boolean;
  active: boolean;
  battleId: string;
  raid?: { progress: RaidProgress; encounter: RaidEncounter | null }; // 随本场撤销、读档恢复，普通战斗和旧档可缺省
  stage: CombatStage;
  round: number;
  turn: number;                                   // order 中当前行动者下标
  order: string[];                                // 按先攻降序的参战者 id
  participants: Record<string, Combatant>;
  initialState: Record<string, CombatStatBlock>;
  context: BattleContext;
  log: CombatLogEntry[];
  transientEntities: Record<string, { name: string; side: Side; kind: string }>;
  activeArrays: DomainState[];                     // 已展开的领域/阵法
  battlefieldAffixes?: BattlefieldAffix[];         // 战场词缀（开战时由天气/地点确定性推导烘焙·P1 环境入数值；旧存档缺省=无）
  maxHit?: { actorId: string; targetId: string; dmg: number; label: string };   // 最痛一击（高光时刻·进战报「最痛=」段与 ended 统计卡）
  endReason: string | null;
  victor: Side | null;
}

/* 4 阶段提示词预设（空串=用 promptRules.ts 的内置默认规则） */
export interface CombatPreset {
  id: string;
  name: string;
  isBuiltIn?: boolean;
  summaryPrompt: string;   // 战斗结束据 BATTLE_RECORD 一次性润色（空=用 COMBAT_NARRATE_RULE 内置默认）。旧的 battleData/npcAction/result 三阶段已随重置移除。
}

export interface CombatConfig {
  enabled: boolean;
  settlementMode: 'code' | 'ai';     // code=骰子引擎确定性结算（默认）/ ai=交给 AI 兜底裁定
  turnDriverMode: 'llm' | 'local';   // NPC 回合由 AI 决策 / 本地启发式（第二层）
  manualAllyControl: boolean;        // 手动控制玩家方队友（默认 AI 托管）
  retryCount: number;                // AI 阶段解析失败重试次数
  combatSpeed?: number;              // 战斗节奏倍速 1/2/4（缩短回合间停顿）
  autoBattle?: boolean;             // 自动战斗：玩家回合也交给本地 AI 代打
  sfxOn?: boolean;                   // 战斗音效开关（默认开）
  battlefieldOn?: boolean;           // 战场词缀（天气/地点入战斗数值）开关（默认开；缺省视为开）
  skillLabel?: string;               // 「技能」按钮文案（默认技能；武侠世界可改武功）
  itemLabel?: string;                // 「道具」按钮文案（默认道具；可改物品）
  activePresetId: string;
  savedPresets: CombatPreset[];
}

const DEFAULT_PRESET: CombatPreset = {
  id: 'default', name: '默认战斗预设', isBuiltIn: true, summaryPrompt: '',
};

export const DEFAULT_COMBAT_CONFIG: CombatConfig = {
  enabled: false,
  settlementMode: 'code',
  turnDriverMode: 'llm',
  manualAllyControl: false,
  retryCount: 2,
  combatSpeed: 1,
  autoBattle: false,
  sfxOn: true,
  battlefieldOn: true,
  skillLabel: '技能',
  itemLabel: '道具',
  activePresetId: 'default',
  savedPresets: [{ ...DEFAULT_PRESET }],
};

export function emptyBattle(): BattleState {
  return {
    active: false, battleId: '', stage: 'idle', round: 0, turn: 0,
    order: [], participants: {}, initialState: {},
    context: { reason: '', location: '', playerTeam: [], enemyTeam: [], endConditions: [] },
    log: [], transientEntities: {}, activeArrays: [], endReason: null, victor: null,
  };
}

let logSeq = 0;
export function newLogId(): string { return `clog_${Date.now()}_${logSeq++}`; }

interface CombatState {
  battle: BattleState;
  config: CombatConfig;
  combatApi: ApiConfig;
  combatUseSharedApi: boolean;
  combatAvailableModels: string[];
  combatModelsLoading: boolean;
  combatModelsError: string;

  // UI 选择态（面板内）
  selectedAction: CombatActionKind | null;
  selectedSkillId: string | null;
  selectedItemId: string | null;
  selectedTargetIds: string[];
  actionInput: string;
  apiBusy: boolean;
  apiStatus: string;
  undoSnapshot: BattleState | null; // 玩家本回合出手前的战况快照（撤销用，不持久化）

  // ── 战斗运行态 ──
  setBattle: (b: BattleState) => void;
  updateBattle: (fn: (b: BattleState) => BattleState) => void;
  setStage: (stage: CombatStage) => void;
  addLog: (entry: Omit<CombatLogEntry, 'id' | 'timestamp'>) => void;
  endBattle: (victor: Side | null, reason: string) => void;
  exitCombat: () => void;
  clearCombat: () => void;

  // ── 配置 / 预设 ──
  setConfig: (patch: Partial<CombatConfig>) => void;
  getActivePreset: () => CombatPreset;
  setActivePreset: (id: string) => void;
  addPreset: () => string;
  updatePreset: (id: string, patch: Partial<Omit<CombatPreset, 'id'>>) => void;
  deletePreset: (id: string) => void;

  // ── API ──
  setCombatApi: (patch: Partial<ApiConfig>) => void;
  setCombatUseSharedApi: (v: boolean) => void;

  // ── UI ──
  setSelectedAction: (a: CombatActionKind | null) => void;
  setSelectedSkillId: (id: string | null) => void;
  setSelectedItemId: (id: string | null) => void;
  setSelectedTargetIds: (ids: string[]) => void;
  setActionInput: (t: string) => void;
  resetSelection: () => void;
  setApiBusy: (v: boolean) => void;
  setApiStatus: (s: string) => void;
  setUndoSnapshot: (s: BattleState | null) => void;
}

export const useCombat = create<CombatState>()(
  persist(
    (set, get) => ({
      battle: emptyBattle(),
      config: { ...DEFAULT_COMBAT_CONFIG },
      combatApi: {
        baseUrl: 'https://api.openai.com/v1', apiKey: '', modelId: 'gpt-4o',
        temperature: 0.8, maxTokens: 2048, topP: 1,
      },
      combatUseSharedApi: true,
      combatAvailableModels: [],
      combatModelsLoading: false,
      combatModelsError: '',

      selectedAction: null,
      selectedSkillId: null,
      selectedItemId: null,
      selectedTargetIds: [],
      actionInput: '',
      apiBusy: false,
      apiStatus: '',
      undoSnapshot: null,

      setBattle: (b) => set({ battle: b }),
      updateBattle: (fn) => set((s) => ({ battle: fn(s.battle) })),
      setStage: (stage) => set((s) => ({ battle: { ...s.battle, stage } })),
      addLog: (entry) => set((s) => ({
        battle: { ...s.battle, log: [...s.battle.log, { ...entry, id: newLogId(), timestamp: Date.now() }] },
      })),
      endBattle: (victor, reason) => set((s) => ({
        battle: { ...s.battle, ...(s.battle.roam&&{roam:undefined}), active: false, stage: 'ended', victor, endReason: reason },
        undoSnapshot: null,
      })),
      exitCombat: () => set({
        battle: emptyBattle(), selectedAction: null, selectedSkillId: null, selectedItemId: null,
        selectedTargetIds: [], actionInput: '', apiBusy: false, apiStatus: '', undoSnapshot: null,
      }),
      clearCombat: () => set({ battle: emptyBattle(), apiBusy: false, apiStatus: '', undoSnapshot: null }),

      setConfig: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),
      getActivePreset: () => {
        const c = get().config;
        return c.savedPresets.find((p) => p.id === c.activePresetId) ?? c.savedPresets[0] ?? { ...DEFAULT_PRESET };
      },
      setActivePreset: (id) => set((s) => ({ config: { ...s.config, activePresetId: id } })),
      addPreset: () => {
        const id = `combat_preset_${Date.now()}`;
        set((s) => {
          const base = s.config.savedPresets.find((p) => p.id === s.config.activePresetId) ?? DEFAULT_PRESET;
          const preset: CombatPreset = { ...base, id, name: `${base.name.replace(/-自定义$/, '')}-自定义`, isBuiltIn: false };
          return { config: { ...s.config, savedPresets: [...s.config.savedPresets, preset], activePresetId: id } };
        });
        return id;
      },
      updatePreset: (id, patch) => set((s) => ({
        config: { ...s.config, savedPresets: s.config.savedPresets.map((p) => (p.id === id ? { ...p, ...patch } : p)) },
      })),
      deletePreset: (id) => set((s) => {
        if (s.config.savedPresets.length <= 1) return s;
        const savedPresets = s.config.savedPresets.filter((p) => p.id !== id);
        const activePresetId = s.config.activePresetId === id ? (savedPresets[0]?.id ?? 'default') : s.config.activePresetId;
        return { config: { ...s.config, savedPresets, activePresetId } };
      }),

      setCombatApi: (patch) => set((s) => ({ combatApi: { ...s.combatApi, ...patch } })),
      setCombatUseSharedApi: (v) => set({ combatUseSharedApi: v }),

      setSelectedAction: (a) => set({ selectedAction: a }),
      setSelectedSkillId: (id) => set({ selectedSkillId: id }),
      setSelectedItemId: (id) => set({ selectedItemId: id }),
      setSelectedTargetIds: (ids) => set({ selectedTargetIds: ids }),
      setActionInput: (t) => set({ actionInput: t }),
      resetSelection: () => set({ selectedAction: null, selectedSkillId: null, selectedItemId: null, selectedTargetIds: [], actionInput: '' }),
      setApiBusy: (v) => set({ apiBusy: v }),
      setApiStatus: (s) => set({ apiStatus: s }),
      setUndoSnapshot: (snap) => set({ undoSnapshot: snap }),
    }),
    {
      name: 'drpg-combat',
      version: 2,
      // v2：战斗系统重置——预设裁成单条 summaryPrompt，剥掉旧的 battleData/npcAction/result 三字段。
      migrate: (persisted: any) => {
        const sp = persisted?.config?.savedPresets;
        if (Array.isArray(sp)) {
          persisted.config.savedPresets = sp.map((p: any) => ({ id: p.id, name: p.name, isBuiltIn: p.isBuiltIn, summaryPrompt: p.summaryPrompt ?? '' }));
        }
        return persisted;
      },
      // 模型列表/瞬时 UI 不持久化
      partialize: (s) => ({
        battle: s.battle, config: s.config,
        combatApi: s.combatApi, combatUseSharedApi: s.combatUseSharedApi,
      }) as CombatState,
    },
  ),
);
