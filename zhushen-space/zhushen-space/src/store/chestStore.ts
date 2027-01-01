import { create } from 'zustand';
import { chestRoller, isChest, rollChestPlan, type ChestLootPlan } from '../systems/chestEngine';
import type { InventoryItem } from './itemStore';
import { isLoanItem } from '../systems/mpExchangeGuard';

/* ════════════════════════════════════════════
   开箱 store（瞬时会话·不持久化）— 批量版
   - 选箱阶段：selection = { chestId: 要开的数量 }（每种数量 ≤ 该宝箱堆叠数）。
   - 开启阶段：把 selection 展开成 jobs——**每"一只"宝箱＝一个 job，各自掷 plan、各自独立调一次 AI**，
     所以批量里每只开出的物品互不相同（用户要求）。
   - loot 只是预览，确认前不入库、不消耗宝箱；确认才逐 job 入库 + 按 chestId 汇总消耗 → 撤销/重新生成零副作用。
   - 复用「装备强化所」API（App.runChestOpenPhase 内 resolveApiChain('enhance')），本 store 不存任何 API 配置。
════════════════════════════════════════════ */

/** AI 开出的一件产物（未入库，确认后由 App 转成 addItem）*/
export interface ChestProduct {
  name: string;
  category: string;
  gradeDesc: string;      // 品级锁死（= 该槽 plan.slots[i].gradeDesc）
  subType?: string;
  origin?: string;        // 产地/来历出处（物品演化固定格式字段·不遗漏）
  combatStat?: string;
  durability?: string;    // 耐久度（装备类）
  requirement?: string;   // 装备需求（装备类·六维门槛）
  attrBonus?: string;
  score?: string;
  affix?: string;
  effect?: string;
  intro?: string;
  appearance?: string;
  killCount?: string;
}

export type ChestJobStatus = 'pending' | 'done' | 'error';
/** 一只宝箱的开启作业（批量里每只一个·各自 plan+各自 loot）*/
export interface ChestJob {
  jobId: string;
  chestId: string;
  chestName: string;
  gradeDesc: string;
  source: string;
  plan: ChestLootPlan;
  loot: ChestProduct[] | null;
  status: ChestJobStatus;
  error?: string;
}

export type ChestPhase = 'select' | 'generating' | 'preview';

export interface ChestSession {
  selection: Record<string, number>;   // chestId → 本次要开启的数量
  tendency: string;                     // 开启者倾向提示（整批共用·可空）
  jobs: ChestJob[];                     // 展开后的逐只作业（每只一个 job）
  phase: ChestPhase;
  error?: string;                       // 批量级错误（如未配 API）
}

/** 单次批量开箱上限（防 API 轰炸 / 预览过长）。*/
export const CHEST_BATCH_MAX = 10;

// 保留旧档中漏标的物品手动开启入口，但不能把刚领到的奖励当作新宝箱反复开启。
export function canSelectChest(it: InventoryItem, manual: boolean) {
  if (it.seal || it.sealHold) return false;
  if (isLoanItem(it) || it.equipped || it.locked || it.archived ||
      !Number.isSafeInteger(it.quantity) || it.quantity <= 0) return false;
  if (isChest(it)) return true;
  // 旧存档允许补选漏标的战利品容器，避免把普通装备、钥匙或一堆矿石当作奖励箱。
  if (!manual || it.gems?.length || it.enhanceLevel || ['武器', '防具', '饰品', '宝石', '法宝', '载具'].includes(it.category) ||
      (it.tags ?? []).includes('开箱') || /钥匙|钥$|碎片|图纸|残片|兑换券|弹匣|工具箱|背包/.test(it.name)) return false;
  return /箱|匣|礼物|盒|礼包|包裹|密袋|钱袋|福袋|礼袋|锦囊|封印罐|宝罐|补给包|奖励包/.test(it.name + ' ' + (it.subType ?? '')) ||
    /(?:开启|打开|拆开|解封|开封)(?:后|可|有机会|获得|随机|时|即可)/.test((it.effect ?? '') + ' ' + (it.intro ?? ''));
}

// 只记录开箱会读到的来源字段。换装、锁定、归档另由 validateMaterials 检查。
export function chestSource(it: InventoryItem) {
  return JSON.stringify([it.id, it.addedAt, it.quantity, it.name, it.gradeDesc, it.category, it.subType,
    it.intro, it.origin, it.effect, it.appearance, it.acquisition, it.tags, it.numeric?.grade, it.score]);
}

function freshSession(): ChestSession {
  return { selection: {}, tendency: '', jobs: [], phase: 'select' };
}

interface ChestState {
  session: ChestSession;

  setSelectQty: (chestId: string, qty: number, maxQty: number) => void;
  clearSelection: () => void;
  setTendency: (t: string) => void;

  /** 展开 selection → jobs（每只掷一次 plan·计入开启者幸运）+ 进入 generating。chests=当前背包快照，luck=开启者有效幸运。 */
  startBatch: (chests: InventoryItem[], luck?: number, manual?: boolean) => { ok: boolean; why?: string };
  setJobLoot: (jobId: string, loot: ChestProduct[]) => void;
  setJobError: (jobId: string, msg: string) => void;
  toPreview: () => void;
  setError: (msg: string) => void;
  resetResults: (failedOnly?: boolean) => void;
  backToSelect: () => void;     // 放弃预览：清 jobs 回选箱台（保留 selection/tendency·未消耗任何东西）
  endSession: () => void;       // 关面板/确认后：整会话清空
}

export const useChest = create<ChestState>((set, get) => ({
  session: freshSession(),

  setSelectQty: (chestId, qty, maxQty) =>
    set((s) => {
      if (s.session.phase !== 'select' || !chestId || !Number.isFinite(qty) || !Number.isFinite(maxQty)) return s;
      const n = Math.max(0, Math.min(Math.floor(qty), Math.floor(maxQty)));
      const selection = { ...s.session.selection };
      if (n <= 0) delete selection[chestId]; else selection[chestId] = n;
      return { session: { ...s.session, selection } };
    }),

  clearSelection: () => set((s) => s.session.phase === 'select' ? { session: { ...s.session, selection: {}, error: undefined } } : s),
  setTendency: (t) => set((s) => s.session.phase === 'select' ? { session: { ...s.session, tendency: t } } : s),

  startBatch: (chests, luck = 0, manual = false) => {
    if (get().session.phase !== 'select') return { ok: false, why: '当前批次尚未结束' };
    const sel = get().session.selection;
    const total = Object.values(sel).reduce((a, b) => a + b, 0);
    if (total <= 0) return { ok: false, why: '请先勾选要开启的宝箱' };
    if (total > CHEST_BATCH_MAX) return { ok: false, why: `一次最多开启 ${CHEST_BATCH_MAX} 只宝箱（当前 ${total} 只）` };
    const jobs: ChestJob[] = [];
    const stamp = Date.now();
    for (const [chestId, count] of Object.entries(sel)) {
      const chest = chests.find((x) => x.id === chestId);
      if (!chest || !canSelectChest(chest, manual) || !Number.isSafeInteger(count) || count < 1 || count > chest.quantity) {
        return { ok: false, why: '所选宝箱数量不足或已不可用，请重新选择。' };
      }
      const source = chestSource(chest);
      for (let i = 0; i < count; i++) {
        jobs.push({
          jobId: `${chestId}#${i}#${stamp}${Math.random().toString(36).slice(2, 6)}`,
          chestId, chestName: chest.name, gradeDesc: chest.gradeDesc,
          source, plan: rollChestPlan(chest, luck, chestRoller(chest, i)), loot: null, status: 'pending',
        });
      }
    }
    if (!jobs.length) return { ok: false, why: '所选宝箱已不在储存空间' };
    set((s) => ({ session: { ...s.session, selection: { ...sel }, jobs, phase: 'generating', error: undefined } }));
    return { ok: true };
  },

  setJobLoot: (jobId, loot) =>
    set((s) => ({ session: { ...s.session, jobs: s.session.jobs.map((j) => (j.jobId === jobId ? { ...j, loot, status: 'done', error: undefined } : j)) } })),
  setJobError: (jobId, msg) =>
    set((s) => ({ session: { ...s.session, jobs: s.session.jobs.map((j) => (j.jobId === jobId ? { ...j, status: 'error', error: msg } : j)) } })),

  toPreview: () => set((s) => ({ session: { ...s.session, phase: 'preview' } })),
  setError: (msg) => set((s) => ({ session: { ...s.session, error: msg, phase: s.session.phase === 'generating' ? 'select' : s.session.phase } })),
  resetResults: (failedOnly = false) => set((s) => {
    if (s.session.phase !== 'preview' || (failedOnly && !s.session.jobs.some(j => j.status === 'error'))) return s;
    const jobs = s.session.jobs.map((j): ChestJob => failedOnly && j.status === 'done'
      ? j : { ...j, loot: null, status: 'pending', error: undefined });
    return { session: { ...s.session, phase: 'generating', error: undefined, jobs } };
  }),
  backToSelect: () => set((s) => ({ session: { ...s.session, jobs: [], phase: 'select', error: undefined } })),

  endSession: () => set({ session: freshSession() }),
}));
