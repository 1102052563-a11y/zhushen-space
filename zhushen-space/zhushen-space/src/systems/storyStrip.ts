import { isMainQuest, type MiscTask } from '../store/miscStore';
import type { StoryThread } from '../store/miscStore';
import { activeThreads, DUN_AGE, threadAge } from './plotThreads';

export function pickThreads(threads: StoryThread[] | undefined, turn: number, cap = 6, currentWorld?: string) {
  return activeThreads(threads ?? [], currentWorld).map(t => {
    const age = threadAge(t, turn);
    const stale = age == null || age >= DUN_AGE;
    return { ...t, stale, age: stale ? age : null };
  }).sort((a,b) => {
    const rank = (t: typeof a) => t.stale ? t.age ?? Infinity : -1;
    return rank(b) - rank(a);
  }).slice(0, cap);
}

// ─── 任务（读 miscStore.tasks）───────────────────────────────────────────────

export interface QuestBrief {
  id: string;
  name: string;
  main: boolean;       // 主线
  locked: boolean;     // 玩家已锁定任务链
  prof: boolean;       // 职业任务
  ringGoal: string;    // 当前 active 环的目标；单环任务为 ''
  ringIdx: number;     // 当前环序号（1-based）；0=无环路线图
  ringTotal: number;   // 总环数；0=无环路线图
  progress: string;    // 上回合实质推进（杂项演化每轮更新）
  endTime: string;     // 截止（绝对游戏时间）
}

/** 当前正在执行的环：优先按 currentRing 对齐 idx，否则取第一个 status==='active'。 */
function activeRing(t: MiscTask) {
  const rings = t.rings;
  if (!Array.isArray(rings) || !rings.length) return null;
  const byIdx = typeof t.currentRing === 'number' ? rings.find((r) => r?.idx === t.currentRing) : undefined;
  return byIdx ?? rings.find((r) => r?.status === 'active') ?? null;
}

/** 进行中任务（miscStore.tasks 本身就只存未结算的）；主线排最前，其余保持既有顺序。 */
export function pickQuests(tasks: MiscTask[] | undefined, cap = 6): QuestBrief[] {
  const list = Array.isArray(tasks) ? tasks : [];
  const out: QuestBrief[] = list.map((t) => {
    const ring = activeRing(t);
    return {
      id: String(t?.id ?? ''),
      name: String(t?.name ?? '').trim(),
      main: isMainQuest(t),
      locked: !!t?.locked,
      prof: !!t?.prof,
      ringGoal: String(ring?.goal ?? '').trim(),
      ringIdx: Number(ring?.idx ?? 0) || 0,
      ringTotal: Array.isArray(t?.rings) ? t.rings.length : 0,
      progress: String(t?.progress ?? '').trim(),
      endTime: String(t?.endTime ?? '').trim(),
    };
  }).filter((q) => q.id && q.name);
  // 主线置顶（sort 稳定 → 同类保持原顺序）
  out.sort((a, b) => Number(b.main) - Number(a.main));
  return out.slice(0, cap);
}

// ─── 天气图标 ────────────────────────────────────────────────────────────────
// AI 写的天气是自由中文串（「小雨转阴」「血色沙暴」…），只做包含匹配 + 兜底，认不出返回 ''。
const WEATHER_GLYPHS: [RegExp, string][] = [
  [/雷|electric|暴风雨/, '⛈'],
  [/暴雨|大雨/, '🌧'],
  [/雨/, '🌦'],
  [/暴雪|大雪/, '❄'],
  [/雪/, '🌨'],
  [/雾|霾|瘴/, '🌫'],
  [/沙|尘暴/, '🌪'],
  [/风/, '🌬'],
  [/阴/, '☁'],
  [/多云|云/, '⛅'],
  [/晴|烈日/, '☀'],
  [/夜|星/, '🌙'],
];

export function weatherGlyph(weather: string | undefined): string {
  const w = String(weather ?? '').trim();
  if (!w) return '';
  for (const [re, glyph] of WEATHER_GLYPHS) if (re.test(w)) return glyph;
  return '🌡';   // 认不出的奇异天气（异界/概念天象）也给个占位，别让格子空掉
}
