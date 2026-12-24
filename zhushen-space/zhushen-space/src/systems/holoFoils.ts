/**
 * 全息卡箔纸配置（仿 pokemon-cards-css，纯自写 CSS+SVG 规避 GPL/素材授权）。
 * 为「物品 15 品级」+「人物 14 阶位」各定义一套箔纸，含：色带 / 花纹 / 卡框 / 宝石 / 华丽度 / 名字艺术字风格。
 *
 * 铁则（见记忆 holo-card-feature）：**低阶亮、高阶暗**——每档由自己颜色主导整卡，越高阶越暗越鎏金越繁复。
 * 多维区分：色 · 箔纹(柔光/直纹/交织/星芒/星空) · 框华丽度 0-4 · 冠冕随阶 · 异形宝石(圆/六边/菱/星)。
 *
 * 组件 HoloCard 消费本文件：foilForGrade/foilForTier 取箔 → shineCss/cardBg/frameSvg/artClass 出样式。
 */
import { ranks } from './equipmentRankData';
import { type ItemGrade } from '../store/itemStore';
import { TIERS, normalizeTier } from './derivedStats';

export type FoilPattern = 'sheen' | 'bars' | 'weave' | 'burst' | 'cosmos';
export type GemShape = 'none' | 'circle' | 'hex' | 'diamond' | 'star';
export type ArtStyle = 'silver' | 'jade' | 'teal' | 'ice' | 'indigo' | 'violet' | 'fuchsia' | 'gold' | 'crimson' | 'rainbow';

export interface HoloFoil {
  itemGrade?: number;     // 仅物品使用，0 为未标品级。人物阶位沿用原箔纸。
  cols: string[];        // 箔纸色带（随指针平移产生流光）
  pattern: FoilPattern;  // 箔纸花纹
  accent: string;        // 主色（辉光 / 眼 / 冠 / 卡框外光）
  a1: string;            // 卡框亮色
  a2: string;            // 卡框暗色 / 描边 / 卡边框
  gem: string;           // 宝石色
  rich: 0 | 1 | 2 | 3 | 4; // 华丽度 → 框繁复度 + 背景暗度 + 光环 + 冠冕
  art: ArtStyle;         // 名字艺术字风格（对应 index.css .an-<art>）
}

/* ── 程序化纹理（一次生成，全卡共用；SVG feTurbulence 噪点 + 阈值化亮片） ── */
const grainSvg = "<svg xmlns='http://www.w3.org/2000/svg' width='150' height='210'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(#g)'/></svg>";
const glitSvg = "<svg xmlns='http://www.w3.org/2000/svg' width='140' height='196'><filter id='s'><feTurbulence type='fractalNoise' baseFrequency='0.7' numOctaves='1' seed='9' stitchTiles='stitch'/><feColorMatrix type='matrix' values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 1.5 0 0 0 -0.95'/></filter><rect width='100%' height='100%' filter='url(#s)'/></svg>";
export const GRAIN_URI = `url("data:image/svg+xml,${encodeURIComponent(grainSvg)}")`;
export const GLIT_URI = `url("data:image/svg+xml,${encodeURIComponent(glitSvg)}")`;

/* ══════════════ 物品 15 品级（白色 → 创世） ══════════════ */
export const GRADE_FOILS: Record<ItemGrade, HoloFoil> = {
  白色:   { itemGrade: 1, cols: ['#f1f5f9', '#ffffff', '#cbd5e1'], pattern: 'sheen', accent: '#94a3b8', a1: '#eef2f7', a2: '#64748b', gem: '#94a3b8', rich: 0, art: 'silver' },
  绿色:   { itemGrade: 2, cols: ['#6ee7b7', '#34d399', '#a7f3d0'], pattern: 'bars',  accent: '#10b981', a1: '#a7f3d0', a2: '#0f766e', gem: '#059669', rich: 0, art: 'jade' },
  蓝色:   { itemGrade: 3, cols: ['#7dd3fc', '#38bdf8', '#e0f2fe'], pattern: 'bars',  accent: '#0284c7', a1: '#bae6fd', a2: '#075985', gem: '#0284c7', rich: 1, art: 'ice' },
  紫色:   { itemGrade: 4, cols: ['#d8b4fe', '#c084fc', '#f3e8ff'], pattern: 'weave', accent: '#9333ea', a1: '#e9d5ff', a2: '#6b21a8', gem: '#9333ea', rich: 1, art: 'violet' },
  暗紫色: { itemGrade: 5, cols: ['#a78bfa', '#8b5cf6', '#ddd6fe'], pattern: 'bars',  accent: '#6d28d9', a1: '#c4b5fd', a2: '#4c1d95', gem: '#6d28d9', rich: 1, art: 'violet' },
  淡金:   { itemGrade: 6, cols: ['#fde68a', '#fcd34d', '#fffbeb'], pattern: 'sheen', accent: '#d97706', a1: '#fef08a', a2: '#b45309', gem: '#d97706', rich: 1, art: 'gold' },
  金色:   { itemGrade: 7, cols: ['#fde047', '#facc15', '#fff7cc'], pattern: 'bars',  accent: '#ca8a04', a1: '#fde047', a2: '#a16207', gem: '#ca8a04', rich: 2, art: 'gold' },
  暗金:   { itemGrade: 8, cols: ['#f59e0b', '#fbbf24', '#d97706', '#7c2d12'], pattern: 'weave', accent: '#b45309', a1: '#fcd34d', a2: '#7c2d12', gem: '#b45309', rich: 2, art: 'gold' },
  传说级: { itemGrade: 9, cols: ['#fb923c', '#fdba74', '#f59e0b', '#9a3412'], pattern: 'burst', accent: '#c2410c', a1: '#fed7aa', a2: '#9a3412', gem: '#c2410c', rich: 2, art: 'crimson' },
  史诗级: { itemGrade: 10, cols: ['#fb7185', '#f472b6', '#c084fc', '#9f1239'], pattern: 'weave', accent: '#e11d48', a1: '#fecdd3', a2: '#9f1239', gem: '#e11d48', rich: 2, art: 'crimson' },
  圣灵级: { itemGrade: 11, cols: ['#5eead4', '#99f6e4', '#2dd4bf', '#0d9488'], pattern: 'burst', accent: '#0d9488', a1: '#99f6e4', a2: '#115e59', gem: '#0d9488', rich: 3, art: 'teal' },
  不朽级: { itemGrade: 12, cols: ['#a5b4fc', '#818cf8', '#6366f1', '#312e81'], pattern: 'weave', accent: '#4f46e5', a1: '#c7d2fe', a2: '#3730a3', gem: '#4f46e5', rich: 3, art: 'indigo' },
  起源:   { itemGrade: 13, cols: ['#f0abfc', '#e879f9', '#c026d3', '#701a75'], pattern: 'burst', accent: '#c026d3', a1: '#f5d0fe', a2: '#86198f', gem: '#c026d3', rich: 3, art: 'fuchsia' },
  永恒:   { itemGrade: 14, cols: ['#67e8f9', '#22d3ee', '#06b6d4', '#155e75'], pattern: 'weave', accent: '#0891b2', a1: '#a5f3fc', a2: '#155e75', gem: '#0891b2', rich: 3, art: 'teal' },
  创世:   { itemGrade: 15, cols: ['#f87171', '#fbbf24', '#34d399', '#60a5fa', '#a78bfa', '#f472b6'], pattern: 'cosmos', accent: '#f59e0b', a1: '#fde68a', a2: '#b45309', gem: '#f472b6', rich: 4, art: 'rainbow' },
};

/* ══════════════ 人物 14 阶位（一阶 → 无上之境） ══════════════ */
type TierName = (typeof TIERS)[number];
export const TIER_FOILS: Record<TierName, HoloFoil> = {
  一阶:     { cols: ['#fffaf0', '#f5f3ea', '#e8e0c8'], pattern: 'sheen', accent: '#b8a878', a1: '#f5f3ea', a2: '#8a7f5c', gem: '#b8a878', rich: 0, art: 'silver' },
  二阶:     { cols: ['#e2e8f0', '#cbd5e1', '#94a3b8'], pattern: 'weave', accent: '#64748b', a1: '#cbd5e1', a2: '#475569', gem: '#64748b', rich: 0, art: 'silver' },
  三阶:     { cols: ['#6ee7b7', '#34d399', '#a7f3d0'], pattern: 'bars',  accent: '#059669', a1: '#a7f3d0', a2: '#047857', gem: '#059669', rich: 0, art: 'jade' },
  四阶:     { cols: ['#34d399', '#10b981', '#6ee7b7'], pattern: 'bars',  accent: '#047857', a1: '#6ee7b7', a2: '#065f46', gem: '#047857', rich: 1, art: 'jade' },
  五阶:     { cols: ['#5eead4', '#2dd4bf', '#99f6e4'], pattern: 'weave', accent: '#0d9488', a1: '#5eead4', a2: '#115e59', gem: '#0d9488', rich: 1, art: 'teal' },
  六阶:     { cols: ['#67e8f9', '#22d3ee', '#cffafe'], pattern: 'bars',  accent: '#0891b2', a1: '#67e8f9', a2: '#155e75', gem: '#0891b2', rich: 2, art: 'ice' },
  七阶:     { cols: ['#7dd3fc', '#38bdf8', '#e0f2fe'], pattern: 'weave', accent: '#0284c7', a1: '#7dd3fc', a2: '#075985', gem: '#0284c7', rich: 2, art: 'ice' },
  八阶:     { cols: ['#38bdf8', '#22d3ee', '#a5f3fc', '#0ea5e9'], pattern: 'burst', accent: '#0369a1', a1: '#7dd3fc', a2: '#0c4a6e', gem: '#0369a1', rich: 3, art: 'indigo' },
  九阶:     { cols: ['#0ea5e9', '#0284c7', '#38bdf8', '#0c4a6e'], pattern: 'weave', accent: '#075985', a1: '#7dd3fc', a2: '#0c4a6e', gem: '#075985', rich: 3, art: 'indigo' },
  绝强:     { cols: ['#fde68a', '#f59e0b', '#facc15', '#92400e'], pattern: 'burst', accent: '#b45309', a1: '#fde68a', a2: '#92400e', gem: '#b45309', rich: 3, art: 'gold' },
  巅峰绝强: { cols: ['#fcd34d', '#d97706', '#f59e0b', '#7c2d12'], pattern: 'weave', accent: '#92400e', a1: '#fcd34d', a2: '#7c2d12', gem: '#92400e', rich: 3, art: 'gold' },
  至强:     { cols: ['#c084fc', '#a855f7', '#7c3aed', '#581c87'], pattern: 'burst', accent: '#7e22ce', a1: '#d8b4fe', a2: '#581c87', gem: '#7e22ce', rich: 3, art: 'violet' },
  巅峰至强: { cols: ['#fb923c', '#f97316', '#ef4444', '#7c2d12'], pattern: 'cosmos', accent: '#dc2626', a1: '#fdba74', a2: '#7c2d12', gem: '#dc2626', rich: 3, art: 'crimson' },
  无上之境: { cols: ['#fef3c7', '#fbbf24', '#f472b6', '#a78bfa', '#60a5fa', '#34d399', '#fbbf24'], pattern: 'cosmos', accent: '#f59e0b', a1: '#fde68a', a2: '#b45309', gem: '#f472b6', rich: 4, art: 'rainbow' },
};

/* ── 解析器（品级按「更具体在前」，阶位走 normalizeTier；均含噪声容错） ── */
const GRADE_MATCH: [string, ItemGrade][] = [
  ['创世', '创世'], ['永恒', '永恒'], ['起源', '起源'], ['不朽', '不朽级'], ['圣灵', '圣灵级'],
  ['史诗', '史诗级'], ['传说', '传说级'], ['暗金', '暗金'], ['淡金', '淡金'], ['金', '金色'],
  ['暗紫', '暗紫色'], ['紫', '紫色'], ['蓝', '蓝色'], ['绿', '绿色'], ['白', '白色'],
];

const unknownItem: HoloFoil = { ...GRADE_FOILS['白色'], itemGrade: 0 };
// 物品调用方以 equipmentGradeNumber 规范化后传入。直接使用旧卡面接口时仍只取开头的品级，避免读到材料名或成长上限。
export function foilForGrade(grade?: string): HoloFoil {
  const g = String(grade ?? '').trim().replace(/^(?:品级|品质)?[：:\s【\[]*/, '');
  for (const [kw, key] of GRADE_MATCH) if (g.startsWith(kw)) return GRADE_FOILS[key];
  if (/^\d+$/.test(g)) return Object.values(GRADE_FOILS).find(f=>f.itemGrade === Number(g)) ?? unknownItem;
  return unknownItem;
}
export function foilForTier(tier?: string): HoloFoil {
  const t = normalizeTier(tier) as TierName;
  return TIER_FOILS[t] ?? TIER_FOILS['一阶'];
}
export function foilFor(opts: { grade?: string; tier?: string }): HoloFoil {
  if (opts.grade) {
    const f = foilForGrade(opts.grade);
    if (f.itemGrade || !opts.tier) return f;
  }
  if (opts.tier) return foilForTier(opts.tier);
  return GRADE_FOILS['白色'];
}

/* ── 纯样式构造器（供 HoloCard 渲染） ── */

/** hex 向白(f>0)/黑(f<0)混色，返回 rgb()。 */
export function shade(hex: string, f: number): string {
  const h = hex.replace('#', '');
  let r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  else { const k = -f; r *= 1 - k; g *= 1 - k; b *= 1 - k; }
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

/** 卡面底色渐变：低阶亮、高阶暗（每档由自己颜色主导）。 */
export function cardBg(f: HoloFoil): string {
  const top = shade(f.cols[0], f.rich <= 1 ? 0.3 : 0.08);
  const mid = shade(f.cols[0], -(0.12 + f.rich * 0.14));
  const bot = f.rich >= 3 ? '#0a0812' : shade(f.cols[0], -(0.34 + f.rich * 0.12));
  return `linear-gradient(165deg,${top} 0%,${mid} 46%,${bot} 100%)`;
}

/** 箔纸花纹 → background-image + size。 */
export function shineCss(f: HoloFoil): { backgroundImage: string; backgroundSize: string } {
  if (f.itemGrade != null && itemShines[f.itemGrade]) return itemShines[f.itemGrade];
  const cols = f.cols;
  const b = (w: number, an: number, al = '') => `repeating-linear-gradient(${an}deg,${cols.map((c, i) => `${c}${al} ${i * w}% ${(i + 1) * w}%`).join(',')})`;
  switch (f.pattern) {
    case 'sheen': return { backgroundImage: `linear-gradient(115deg,transparent 30%,${cols[0]}66 45%,#ffffffcc 50%,${cols[0]}66 55%,transparent 70%)`, backgroundSize: '300% 300%' };
    case 'weave': return { backgroundImage: `${b(6, 58)},${b(6, -58, '88')}`, backgroundSize: '200% 200%,200% 200%' };
    case 'burst': return { backgroundImage: `conic-gradient(from 0deg at 50% 42%,${cols.concat([cols[0]]).map((c, i, a) => `${c} ${Math.round(i * 360 / (a.length - 1))}deg`).join(',')})`, backgroundSize: '250% 250%' };
    case 'cosmos': return { backgroundImage: `${b(4, 74)},radial-gradient(circle at 50% 40%,#ffffff55,rgba(255,255,255,0) 45%)`, backgroundSize: '240% 240%,180% 180%' };
    default: return { backgroundImage: b(5, 78), backgroundSize: '220% 220%' };
  }
}

const GEM_OF: Record<FoilPattern, GemShape> = { sheen: 'none', bars: 'circle', weave: 'hex', burst: 'diamond', cosmos: 'star' };

function gemMark(shape: GemShape, cx: number, cy: number, r: number, gem: string, id: string): string {
  let body: string;
  if (shape === 'diamond') body = `<path d='M${cx} ${cy - r} L${cx + r} ${cy} L${cx} ${cy + r} L${cx - r} ${cy} Z' fill='${gem}'/>`;
  else if (shape === 'hex') body = `<path d='M${cx - r} ${cy} L${(cx - r / 2).toFixed(1)} ${(cy - r * 0.87).toFixed(1)} L${(cx + r / 2).toFixed(1)} ${(cy - r * 0.87).toFixed(1)} L${cx + r} ${cy} L${(cx + r / 2).toFixed(1)} ${(cy + r * 0.87).toFixed(1)} L${(cx - r / 2).toFixed(1)} ${(cy + r * 0.87).toFixed(1)} Z' fill='${gem}'/>`;
  else if (shape === 'star') { let p = ''; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r; p += `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)} `; } body = `<polygon points='${p}' fill='${gem}'/>`; }
  else body = `<circle cx='${cx}' cy='${cy}' r='${r}' fill='${gem}'/>`;
  return `${body}<circle cx='${cx}' cy='${cy}' r='${r}' fill='none' stroke='url(#${id})' stroke-width='1.4'/><circle cx='${(cx - r * 0.35).toFixed(1)}' cy='${(cy - r * 0.35).toFixed(1)}' r='1.3' fill='#fff' opacity='.85'/>`;
}

/** 卡框 SVG（viewBox 150×210；华丽度越高越繁复；uid 保证渐变 id 唯一）。 */
export function frameSvg(f: HoloFoil, uid: string): string {
  if (f.itemGrade != null && ranks[f.itemGrade]) return itemFrame(f.itemGrade, uid);
  const id = `hf${uid}`, { a1, a2, gem, rich } = f;
  let s = `<svg viewBox='0 0 150 210' preserveAspectRatio='none' style='position:absolute;inset:0;width:100%;height:100%'>`;
  s += `<defs><linearGradient id='${id}' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='${a1}'/><stop offset='50%' stop-color='${a2}'/><stop offset='100%' stop-color='${a1}'/></linearGradient></defs>`;
  s += `<rect x='3' y='3' width='144' height='204' rx='11' fill='none' stroke='url(#${id})' stroke-width='${rich >= 1 ? 3.5 : 2.5}'/>`;
  if (rich >= 1) s += `<rect x='8.5' y='8.5' width='133' height='193' rx='8' fill='none' stroke='${a1}' stroke-width='0.9' opacity='.6'/>`;
  if (rich >= 2) ([[9, 9, 1, 1], [141, 9, -1, 1], [9, 201, 1, -1], [141, 201, -1, -1]] as const).forEach(([x, y, sx, sy]) => {
    s += `<path d='M${x} ${y + sy * 15} q0 ${-sy * 9} ${sx * 9} ${-sy * 9}' fill='none' stroke='${a1}' stroke-width='1.5'/>`;
    if (rich >= 3) s += `<circle cx='${x}' cy='${y}' r='1.7' fill='${a1}'/>`;
  });
  if (rich >= 2) s += gemMark(GEM_OF[f.pattern], 126, 23, 7, gem, id);
  if (rich >= 4) s += `<path d='M75 5 l4 6 l-4 6 l-4 -6 z' fill='${a1}'/>`;
  s += `</svg>`;
  return s;
}

/** 名字艺术字 class（对应 index.css）。 */
export function artClass(f: HoloFoil): string { return `an-${f.art}`; }

// 物品的角饰采用左上角局部坐标，另三角由同一轮廓镜像。
// 纹理为 24×24 连续刻线，只在卡面四周显现，避免遮盖主图细节。
const motifs = [
  ['', ''],
  ['M0 16L16 0M8 24L24 8', 'M5 22V11L11 5H22'],
  ['M0 24 24 0M4 20Q1 4 20 4 20 20 4 20ZM9 15V9M13 11H18', 'M5 30Q3 8 28 5 26 20 7 22L22 10'],
  ['M0 6Q6 0 12 6T24 6M0 11Q6 5 12 11T24 11M0 18Q6 12 12 18T24 18', 'M5 35Q4 18 14 16T21 6H34M8 24Q9 4 29 8'],
  ['M0 0 12 12 24 0M0 24 12 12 24 24M12 5 14 10 19 12 14 14 12 19 10 14 5 12 10 10Z', 'M6 32 9 16 5 11 11 5 16 9 32 6M10 27 14 14 27 10'],
  ['M0 0 9 12 0 24M15 0 24 12 15 24 6 12ZM4 12 12 0 20 12 12 24Z', 'M5 30 6 10 11 5 36 6 20 10 10 21ZM12 25 14 14 25 12 17 17Z'],
  ['M0 3H10L14 7H24M24 17H14L10 21H0M0 7 7 14 17 4 24 11M0 13 7 20 17 10 24 17', 'M5 41V14L14 5H41L25 8 18 15 8 23ZM10 32Q10 10 32 10'],
  ['M0 12H24M12 0V24M4 4 20 20M20 4 4 20M12 5 19 12 12 19 5 12Z', 'M5 40 10 18 5 10 10 5 18 10 40 5 26 13 14 14 13 26ZM16 24 23 15'],
  ['M0 0 6 6H18L24 0M6 6V18L0 24M6 18H18V6M18 18 24 24M12 8 16 12 12 16 8 12Z', 'M5 39V12L12 5H39L25 11H13V25L5 39ZM9 28 19 14 29 10 22 19Z'],
  ['M1 18Q10 17 8 8L13 13Q18 11 15 1C27 11 18 23 11 22Q4 22 1 18Z', 'M4 43Q9 35 6 23L12 29Q17 20 7 12 9 5 31 5L23 10 43 6Q34 15 19 13L13 19Q19 33 4 43Z'],
  ['M0 12 8 4 12 8 16 4 24 12 12 24ZM0 12 12 15 24 12M8 4 12 15 16 4', 'M6 44 5 13 14 4 44 6 24 13 13 24ZM9 30 13 14 20 8M11 40 23 19 38 10'],
  ['M0 5 12 18 24 5M3 1 12 11 21 1M2 13 12 23 22 13M12 5V20', 'M6 46 10 27 5 10 10 5 34 9 47 5 32 14 18 10 12 15 15 26ZM12 39 20 17 34 15 24 20Z'],
  ['M12 3A9 9 0 1 0 12 21 9 9 0 0 0 12 3ZM0 0 24 24M0 24 24 0M4 12H20', 'M6 44Q21 33 11 21T25 10Q34 14 44 6M12 42Q9 9 42 12M4 20 18 4 24 12 12 24Z'],
  ['M0 5 10 12 4 21 18 22 16 9 24 5M16 9 10 12 9 0M16 9 11 3', 'M4 47 17 25 7 16 20 7 30 12 48 4 30 18 23 11 13 15 22 22ZM10 36 7 28 13 21M21 9 33 6'],
  ['M0 11Q6 2 12 11T24 11M0 15Q6 6 12 15T24 15M0 4Q6-3 12 4T24 4M0 22Q6 15 12 22T24 22', 'M5 49C31 28 3 3 14 9S41 30 48 6C30 26 25 6 11 6 2 7 24 31 5 49ZM11 44Q9 15 44 11'],
  ['M12 0 15 8 24 12 15 16 12 24 9 16 0 12 9 8ZM4 4 12 9 20 4 15 12 20 20 12 15 4 20 9 12Z', 'M4 54 6 17 12 5 54 4 35 11 20 9 10 20 12 36ZM9 47 16 25 12 16 26 13 44 10 26 20 19 17 21 27Z'],
] as const;

export function holoMaterial(foil?: HoloFoil) {
  const level = foil?.itemGrade;
  return level == null ? undefined : ranks[level];
}

// 同档物品共用反射材质。低档只保留单向柔光，之后依次加入复合折射和微雕。
const itemShines = ranks.map(({tone,edge,tilt}, level) => {
  const a = 104 + tilt;
  const sweep = `linear-gradient(${a}deg,transparent 29%,${tone}55 41%,${edge}b8 48%,#ffffffd9 50%,${tone}77 52%,transparent 66%)`;
  const lines = `repeating-linear-gradient(${a-81}deg,${tone}55 0 1px,transparent 1px ${13-level/2}px)`;
  const crossing = `linear-gradient(${a+71}deg,transparent 31%,${edge}88 40%,transparent 43%,${tone}66 57%,transparent 69%)`;
  const prism = `conic-gradient(from ${a}deg at 45% 44%,${tone}88,transparent 14%,${edge}bb,transparent 39%,${tone}88,transparent 70%,${edge}aa,${tone}88)`;
  const bands = level === 15
    ? [sweep, 'linear-gradient(142deg,#f48ea866,#ffda9566,#9bfff566,#b69bff77,#f48ea866)', crossing, lines]
    : level >= 11 ? [sweep,prism,crossing,lines]
    : level >= 7 ? [sweep,crossing,lines]
    : level >= 3 ? [sweep,lines] : [sweep];
  const texture = motifs[level][0];
  const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="${texture}" stroke="${edge}" stroke-width=".78" fill="none"/></svg>`;
  return {
    backgroundImage: bands.join(','),
    backgroundSize: bands.map((_,i)=>i === 0 ? '245% 250%' : '160% 170%').join(','),
    engraving: texture ? 'url("data:image/svg+xml,' + encodeURIComponent(tile) + '")' : undefined,
  };
});

export function itemEtching(f: HoloFoil) {
  return f.itemGrade != null ? itemShines[f.itemGrade]?.engraving : undefined;
}

function itemFrame(level: number, uid: string): string {
  const {tone,edge,weight} = ranks[level];
  const path = motifs[level][1];
  const id = 'hf' + uid.replace(/[^a-z0-9_-]/gi,'');
  const metal = 'url(#'+id+'-metal)';
  const stone = 'url(#'+id+'-gem)';
  const border = level >= 12 ? 4.2 : level >= 6 ? 3 : 2;
  const corner = `<g id="${id}-corner">
    ${level >= 4 ? `<path fill="${metal}" opacity=".55" d="M3 34 3 10Q3 3 10 3H34L18 10 10 18Z"/>` : ''}
    ${path ? `<path d="${path}" fill="none" stroke="${edge}" stroke-width="${level>=8?1.13:.87}"/>` : ''}
    ${level >= 3 ? `<path d="M10 5 15 10 10 15 5 10Z" fill="${stone}" stroke="${edge}" stroke-width=".85"/>` : ''}
    ${level >= 10 ? `<path d="M10 3 11 9 17 10 11 11 10 17 9 11 3 10 9 9Z" fill="white"/>` : ''}
  </g>`;
  const crest = level >= 7
    ? `<g id="${id}-crest">
      <path fill="${metal}" d="M44 3H106L89 7 75 11 61 7Z"/>
      ${level>=9 ? `<path fill="${stone}" stroke="${edge}" stroke-width=".5" d="M75 1 81 6 75 13 69 6Z"/>` : ''}
      ${level>=11 ? `<path stroke="${edge}" stroke-width=".7" fill="none" d="M44 8 63 9 71 13M106 8 87 9 79 13"/>` : ''}
      ${level===15 ? `<path stroke="#fff4bb" stroke-width=".9" fill="${metal}" d="M57 3 68 8 75 2 82 8 93 3 87 12 78 14 75 20 72 14 63 12Z"/><path d="M75 5 79 10 75 16 71 10Z" fill="#fffbe8"/>` : ''}
    </g>` : '';
  const rails = level >= 5 ? `<g id="${id}-rail">
    <path fill="${metal}" d="M3 59 9 99 9 111 3 151Z"/>
    ${level>=8 ? `<path stroke="${edge}" stroke-width=".65" fill="none" d="M4 65 11 90 9 104 11 120 4 145"/>` : ''}
    ${level>=12 ? `<path fill="${stone}" stroke="${edge}" stroke-width=".7" d="M7 92 13 105 7 118 1 105Z"/><path fill="#fff" d="M7 97 8 104 11 105 8 106 7 113 6 106 3 105 6 104Z"/>` : ''}
  </g>` : '';
  return `<svg aria-hidden="true" viewBox="0 0 150 210" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none" stroke-linejoin="round">
    <defs>
      <linearGradient id="${id}-metal" x1="0" y1=".08" x2="1" y2=".79">
        <stop stop-color="${edge}"/><stop offset=".17" stop-color="${shade(tone,-.54)}"/>
        <stop offset=".33" stop-color="${tone}"/><stop offset=".41" stop-color="#fffcdb"/>
        <stop offset=".48" stop-color="${tone}"/><stop offset=".69" stop-color="${shade(tone,-.6)}"/>
        <stop offset=".87" stop-color="${edge}"/><stop offset="1" stop-color="${tone}"/>
      </linearGradient>
      <linearGradient id="${id}-gem" x2=".8" y2="1">
        <stop stop-color="#fff"/><stop offset=".44" stop-color="${tone}"/>
        <stop offset=".48" stop-color="${shade(tone,-.58)}"/><stop offset="1" stop-color="${edge}"/>
      </linearGradient>
      ${corner}${crest}${rails}
    </defs>
    <rect x="3" y="3" width="144" height="204" rx="10" fill="none" stroke="#080914" stroke-width="${border+3.4}" opacity=".85"/>
    <rect x="3" y="3" width="144" height="204" rx="10" fill="none" stroke="${metal}" stroke-width="${border}"/>
    ${level>=2 ? `<rect x="7" y="7" width="136" height="196" rx="8" stroke="${edge}" stroke-width=".7" fill="none" opacity=".${weight}"/>` : ''}
    ${level>=6 ? `<rect x="5.7" y="5.7" width="138.6" height="198.6" rx="9" stroke="${edge}" stroke-width=".7" stroke-dasharray="${level>=12?'3 3 1 1':'1 3'}" fill="none"/>` : ''}
    ${['','translate(150 0) scale(-1 1)','translate(0 210) scale(1 -1)','translate(150 210) scale(-1 -1)'].map(t=>`<use href="#${id}-corner" transform="${t}"/>`).join('')}
    ${crest ? `<use href="#${id}-crest"/><use href="#${id}-crest" transform="translate(0 210) scale(1 -1)"/>` : ''}
    ${rails ? `<use href="#${id}-rail"/><use href="#${id}-rail" transform="translate(150 0) scale(-1 1)"/>` : ''}
  </svg>`;
}
