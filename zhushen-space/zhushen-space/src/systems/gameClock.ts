import { cnNum, DAYS_IN_YEAR } from './calendar';

const pad = (n: number) => String(n).padStart(2, '0');
const clockEnd = /(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

// 时钟只整理表示方式。任务时限仍可按原规则修正数值，不能用同一套夹取改变世界钟。
export function clockFormat(raw: string) {
  return raw.trim().replace(/[０-９：]/gu, c => c.normalize('NFKC'))
    .replace(/(\d+)\s*:\s*(\d+)(?:\s*:\s*(\d+))?/g, (_, h, m, sec) =>
      h.padStart(2, '0') + ':' + m.padStart(2, '0') + (sec == null ? '' : ':' + sec.padStart(2, '0')));
}

export function validClockParts(s: string) {
  if (!s || s.length > 64 || /[\p{Cc}<>]/u.test(s)) return false;
  const clocks = [...s.matchAll(/(\d+):(\d+)(?::(\d+))?/g)];
  if (clocks.length > 1 || clocks.some(([, h, m, sec]) => h.length > 2 || m.length !== 2 ||
      +h >= 24 || +m >= 60 || (sec != null && (sec.length !== 2 || +sec >= 60)))) return false;
  for (const [, h, m] of s.matchAll(/(\d+)\s*点(?:\s*(\d+)\s*分)?/g))
    if (+h >= 24 || +m >= 60) return false;
  const date = /(?:(\d+)\s*年\s*)?(\d+)\s*月\s*(\d+)\s*[日号]/.exec(s) ??
    /(\d+)\s*[-/]\s*(\d+)\s*[-/]\s*(\d+)/.exec(s);
  // 命名月份没有月长表，不能据此推算公历月末。
  if (!date) return true;
  const [, y, m, d] = date;
  if (+m < 1 || +m > 12 || +d < 1 || +d > 31) return false;
  const last = new Date(0);
  last.setUTCFullYear(y ? +y : 2000, +m, 0);
  return +d <= last.getUTCDate();
}

/** 任务与已确认行动共用同一个加法。缺跨日锚点时保留相对时长，不杜撰年份或月名。 */
export function advanceClock(start: string, minutes: number) {
  if (!Number.isSafeInteger(minutes) || minutes <= 0 || !validClockParts(start)) return;
  const time = clockEnd.exec(start);
  if (!time) return;
  const total = +time[1] * 60 + +time[2] + minutes, days = Math.floor(total / 1440);
  const hhmm = pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60) + (time[3] ? ':' + time[3] : '');
  if (!days) return start.replace(clockEnd, hhmm);
  const prefix = start.slice(0, time.index).trimEnd();
  const seq = /^(.*?第\s*)(\d+|[零〇一二两三四五六七八九十]+)([天日])$/.exec(prefix);
  if (seq) {
    const next = cnNum(seq[2]) + days;
    if (Number.isSafeInteger(next)) return seq[1] + next + seq[3] + ' ' + hhmm;
    return;
  }
  const stamp = /^(.*?)(\d{1,4})(年|[-/])(\d{1,2})(月|[-/])(\d{1,2})([日号]?)$/.exec(prefix);
  if (!stamp) return;
  const d = new Date(0);
  // setUTCFullYear 不会把轮回历 0001 年当作 1901 年。
  d.setUTCFullYear(+stamp[2], +stamp[4] - 1, +stamp[6] + days);
  if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() > 9999) return;
  return stamp[1] + String(d.getUTCFullYear()).padStart(stamp[2].length, '0') + stamp[3] +
    pad(d.getUTCMonth() + 1) + stamp[5] + pad(d.getUTCDate()) + stamp[7] + ' ' + hhmm;
}

/* 游戏时钟解析：把杂项演化的"游戏时间字符串"与"时长描述"转成可比较的分钟数。
   用于限时状态(buff/debuff)的自动过期判定。解析尽力而为，解析不出返回 null（则退回回合制）。 */

/* 解析游戏时间字符串 → 绝对分钟数（年×365天 + 月×30天 + 日 + 时:分）。
   兼容："轮回历0001年01月01日 08:00"、"二战1943年5月3日 14:30"、"第3日 黄昏"等部分含数字的格式。 */
export function parseGameMinutes(s?: string | null): number | null {
  if (!s) return null;
  const y  = /(\d+)\s*年/.exec(s);
  const mo = /(\d+)\s*月/.exec(s);
  const d  = /(\d+)\s*[日号]/.exec(s);
  const hm = /(\d{1,2})\s*[:：]\s*(\d{1,2})/.exec(s);
  if (!y && !mo && !d && !hm) return null;   // 完全无数字时间，放弃
  const Y = y ? Number(y[1]) : 0;
  const Mo = mo ? Number(mo[1]) : 0;
  const D = d ? Number(d[1]) : 0;
  const H = hm ? Number(hm[1]) : 0;
  const Mi = hm ? Number(hm[2]) : 0;
  return (((Y * 365 + Mo * 30 + D) * 24) + H) * 60 + Mi;
}

// 已存入状态条目的开始、到期分钟使用旧计数法。保留其原点，真实经过的时长单独求差。
export function statusClockMinutes(worldTime?: string, paradiseTime?: string) {
  for (const text of [worldTime, paradiseTime]) {
    if (!text) continue;
    const value = parseGameMinutes(clockFormat(text));
    if (Number.isSafeInteger(value)) return value;
  }
  return null;
}

function calendarPoint(raw: string) {
  const text = clockFormat(raw);
  if (!validClockParts(text)) return;
  const clock = clockEnd.exec(text);
  const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : 0;
  const seq = /第\s*(\d+|[零〇一二两三四五六七八九十]+)\s*[天日]/.exec(text);
  if (seq) {
    const day = cnNum(seq[1]);
    if (Number.isSafeInteger(day)) return { unit: '序日', day, minutes };
    return;
  }
  const stamp = /(?:(\d{1,4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/.exec(text) ??
    /(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})/.exec(text);
  if (!stamp) return;
  const value = new Date(0);
  value.setUTCFullYear(Number(stamp[1] ?? 2000), Number(stamp[2]) - 1, Number(stamp[3]));
  return { unit: stamp[1] ? '公历' : '月日', day: value.valueOf() / 86400000, minutes };
}

export function datedMinutes(from: string, until: string) {
  const start = calendarPoint(from), end = calendarPoint(until);
  if (!start || !end || start.unit !== end.unit) return;
  let days = end.day - start.day;
  // 省略年份时与世界历和 compareWorldTimes 采用相同的跨年判断。
  if (start.unit === '月日' && Math.abs(days) > DAYS_IN_YEAR / 2) days -= Math.sign(days) * DAYS_IN_YEAR;
  return days * 1440 + end.minutes - start.minutes;
}

type ClockState = { worldTime: string; paradiseTime: string };
/** 只平移已经存在的计时器。进入另一历法时保留原剩余时长。 */
export function statusClockShift(before: ClockState, after: ClockState, entering = false) {
  const from = statusClockMinutes(before.worldTime, before.paradiseTime);
  const to = statusClockMinutes(after.worldTime, after.paradiseTime);
  if (from == null || to == null) return 0;
  if (entering || (!before.worldTime && after.worldTime)) return to - from;
  const elapsed = datedMinutes(before.worldTime || before.paradiseTime, after.worldTime || after.paradiseTime);
  return elapsed == null || elapsed < 0 ? 0 : to - from - elapsed;
}

/* 解析时长描述 → 分钟数。"5分钟"→5、"2小时"→120、"3天"→4320、"1天2小时"→累加。
   含"回合/turn"则返回 null（交给回合制处理）。解析不出也返回 null。 */
export function parseDurationMinutes(s?: string | null): number | null {
  if (!s) return null;
  if (/回合|turn/i.test(s)) return null;
  let total = 0; let matched = false;
  const day = /(\d+(?:\.\d+)?)\s*[天日]/.exec(s);   if (day) { total += Number(day[1]) * 1440; matched = true; }
  const hr  = /(\d+(?:\.\d+)?)\s*(?:小时|个?时|hours?|h)/.exec(s); if (hr) { total += Number(hr[1]) * 60; matched = true; }
  const min = /(\d+(?:\.\d+)?)\s*(?:分钟|分|min)/.exec(s); if (min) { total += Number(min[1]); matched = true; }
  return matched ? Math.round(total) : null;
}

/* 解析"回合数"描述 → 回合数。"3回合"→3、"持续5回合"→5。无则 null。 */
export function parseDurationTurns(s?: string | null): number | null {
  if (!s) return null;
  const m = /(\d+)\s*回合/.exec(s);
  return m ? Number(m[1]) : null;
}

/* 把剩余分钟数格式化成简短可读串，用于胶囊展示。 */
export function fmtMinutes(min: number): string {
  if (min <= 0) return '即将结束';
  if (min < 60) return `${Math.ceil(min)}分钟`;
  if (min < 1440) { const h = Math.floor(min / 60); const m = Math.round(min % 60); return m ? `${h}时${m}分` : `${h}小时`; }
  const dDays = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60);
  return h ? `${dDays}天${h}时` : `${dDays}天`;
}
