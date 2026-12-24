import type { ItemCategory } from '../store/itemStore';

/* ── 分类颜色（与 ItemManager 一致）── */
export const CAT_CFG: Record<ItemCategory, { cls: string; dot: string; light: string }> = {
  // 装备类
  '武器':    { cls: 'bg-red-900/40 text-red-400 border-red-700/40',             dot: 'bg-red-400',     light: 'text-red-400' },
  '防具':    { cls: 'bg-sky-900/40 text-sky-400 border-sky-700/40',             dot: 'bg-sky-400',     light: 'text-sky-400' },
  '载具':    { cls: 'bg-indigo-900/40 text-indigo-400 border-indigo-700/40',   dot: 'bg-indigo-400',  light: 'text-indigo-400' },
  '饰品':    { cls: 'bg-violet-900/40 text-violet-400 border-violet-700/40',    dot: 'bg-violet-400',  light: 'text-violet-400' },
  '宝石':    { cls: 'bg-rose-900/40 text-rose-400 border-rose-700/40',          dot: 'bg-rose-400',    light: 'text-rose-400' },
  // 轮回乐园主分类
  '消耗品':  { cls: 'bg-emerald-900/40 text-emerald-400 border-emerald-700/40', dot: 'bg-emerald-400', light: 'text-emerald-400' },
  '材料':    { cls: 'bg-slate-700/40 text-slate-400 border-slate-600/40',       dot: 'bg-slate-400',   light: 'text-slate-400' },
  '工具':    { cls: 'bg-cyan-900/40 text-cyan-400 border-cyan-700/40',          dot: 'bg-cyan-400',    light: 'text-cyan-400' },
  '重要物品':{ cls: 'bg-orange-900/40 text-orange-400 border-orange-700/40',    dot: 'bg-orange-400',  light: 'text-orange-400' },
  '特殊物品':{ cls: 'bg-amber-900/40 text-amber-400 border-amber-700/40',       dot: 'bg-amber-400',   light: 'text-amber-400' },
  '凡物':    { cls: 'bg-zinc-800/40 text-zinc-500 border-zinc-700/40',          dot: 'bg-zinc-500',    light: 'text-zinc-500' },
  '其他物品':{ cls: 'bg-panel2 text-dim border-edge',                           dot: 'bg-dim',         light: 'text-dim' },
  // 旧版兼容
  '功法':    { cls: 'bg-amber-900/40 text-amber-400 border-amber-700/40',       dot: 'bg-amber-400',   light: 'text-amber-400' },
  '法宝':    { cls: 'bg-yellow-900/40 text-yellow-400 border-yellow-700/40',    dot: 'bg-yellow-400',  light: 'text-yellow-400' },
  '丹药':    { cls: 'bg-emerald-900/40 text-emerald-400 border-emerald-700/40', dot: 'bg-emerald-400', light: 'text-emerald-400' },
  '符箓':    { cls: 'bg-teal-900/40 text-teal-400 border-teal-700/40',          dot: 'bg-teal-400',    light: 'text-teal-400' },
  '灵药':    { cls: 'bg-green-900/40 text-green-400 border-green-700/40',       dot: 'bg-green-400',   light: 'text-green-400' },
  '阵具':    { cls: 'bg-cyan-900/40 text-cyan-400 border-cyan-700/40',          dot: 'bg-cyan-400',    light: 'text-cyan-400' },
};

/* ── 图标 ── */
export const CAT_ICON: Record<string, string> = {
  '武器': '⚔', '防具': '🛡', '饰品': '💍', '宝石': '💎', '消耗品': '🧪', '材料': '📦',
  '工具': '🔧', '重要物品': '📜', '特殊物品': '📖', '凡物': '👕', '其他物品': '◆',
  '功法': '📖', '法宝': '🔱', '丹药': '💊', '符箓': '📋', '灵药': '🌿', '阵具': '🔮',
};

/* SVG 图标辅助 */
export const Ico = ({ d, size = 14 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={d}/>
  </svg>
);
export const ICO_LOCK_CLOSED = 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z';
export const ICO_LOCK_OPEN   = 'M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z';
export const ICO_EDIT        = 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z';
export const ICO_TRASH       = 'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16';
export const ICO_SAVE        = 'M5 13l4 4L19 7';
