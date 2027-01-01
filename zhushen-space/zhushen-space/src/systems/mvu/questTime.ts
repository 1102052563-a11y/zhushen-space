import { cnNum, earlyMonthDay } from '../calendar';
import { compareWorldTimes, parseWorldTime } from '../evoGuard';
import { questClockDay } from '../questRings';
import { advanceClock, clockFormat, parseDurationMinutes, statusClockMinutes } from '../gameClock';
import { boundedNumber } from './limits';
import { isRelaxedMvu } from './relaxed';
import { MvuValidationError } from './validation';

export const questTimeRule = '任务和分环的截止时间必须晚于其开始时间。沿用正文时限，紧急任务允许分钟、小时或天。可写同历法绝对时间，或从开始算的时长（如 30分钟、3小时、2天）。未公布时限则省略。';
export const nextRingFieldsRule = '可附提示、开始时间、截止时间、奖励、惩罚。时限写在“截止时间”中，未公布就省略。';

const clock = /(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?$/;
const pad = (n: number) => String(n).padStart(2, '0');

export function normalizeMvuTime(s: string, scope = '任务') {
  if (s.length > 256) return s;
  // 只处理有明确单位或分隔符的时间片段，保留世界名、历法、天数和时段。
  const date = (year: string, monthText: string, separator: string, dayText: string) => {
    const month = boundedNumber(monthText, scope + '月份', 1, 12);
    const last = new Date(0);
    // 没有明确年份时沿用世界历的 366 天表，允许二月二十九日。
    last.setUTCFullYear(year ? +year : 2000, month, 0);
    const day = boundedNumber(dayText, scope + '日期', 1, last.getUTCDate());
    return String(month).padStart(Math.min(monthText.length, 2), '0') + separator +
      String(day).padStart(Math.min(dayText.length, 2), '0');
  };
  return s.replace(/[０-９]/gu, d => d.normalize('NFKC'))
    .replace(/(?:(\d{1,4})(\s*年\s*))?(\d+)(\s*月\s*)(\d+)(?=\s*[日号])/g,
      (_, y, sep, m, mid, d) => (y ? y + sep : '') + date(y, m, mid, d))
    .replace(/(\d{1,4})(\s*[-/]\s*)(\d+)(\s*[-/]\s*)(\d+)/g,
      (_, y, sep, m, mid, d) => y + sep + date(y, m, mid, d))
    .replace(/(\d+)\s*[:：]\s*(\d+)(?:\s*[:：]\s*(\d+))?/g, (_, h, m, sec) =>
      pad(boundedNumber(h, scope + '小时', 0, 23)) + ':' + pad(boundedNumber(m, scope + '分钟', 0, 59)) +
      (sec == null ? '' : ':' + pad(boundedNumber(sec, scope + '秒', 0, 59))))
    .replace(/(\d+)\s*点(?:\s*(\d+)\s*分)?/g, (_, h, m) =>
      boundedNumber(h, scope + '小时', 0, 23) + '点' + (m == null ? '' : boundedNumber(m, scope + '分钟', 0, 59) + '分'));
}

function duration(s: string) {
  const value = s.normalize('NFKC').replace(/\s/g, '').replace(/^(?:限时|开始后)/, '').replace(/(?:之?内|后)$/, '')
    .replace(/半个?小时/g, '30分钟').replace(/个小时/g, '小时')
    .replace(/[零〇一二两三四五六七八九十]+/g, n => String(cnNum(n)));
  if (!value || !/^[−-]?(?:\d+(?:\.\d+)?[天日])?(?:\d+(?:\.\d+)?小时)?(?:\d+分(?:钟)?)?$/.test(value)) return;
  const minutes = parseDurationMinutes(value);
  if (/^[−-]/.test(value) || minutes === 0) throw new MvuValidationError('MVU 任务更新失败：时限须大于零');
  return minutes == null ? undefined : boundedNumber(minutes, '任务时限（分钟）', 1, Number.MAX_SAFE_INTEGER - 1440);
}

function addMinutes(start: string, minutes: number) {
  start = normalizeMvuTime(start);
  // 对只有钟点、未知历法或跨命名月份的情况保留锚定时长，不伪造下一月。
  const offset = '开始后' + (minutes % 1440 === 0 ? minutes / 1440 + '天' :
    minutes % 60 === 0 ? minutes / 60 + '小时' : minutes + '分钟');
  return advanceClock(start, minutes) ?? offset;
}

export function questStart(earliest: string, value: string) {
  return value ? normalizeMvuTime(value) : earliest;
}

// 先按现有边界修正日期和钟点，再比较时序。自定义月名只在同月内按日序排序。
function checkDeadline(start: string, end: string, label: string, deferred: boolean) {
  if (!start) return;
  const world = (s: string) => {
    const head = /^([^·・]+)[·・]/.exec(s)?.[1].trim();
    // 「正月初三·戌时」的间隔号分隔日期和时辰，日号不是世界名的一部分。
    return head && (earlyMonthDay(head)?.prefix ?? head);
  };
  const a = world(start), b = world(end);
  const fail = (why: string) => {
    throw new MvuValidationError(`MVU 任务更新失败：${label}${why}（开始「${start}」，截止「${end}」）`);
  };
  if (a && b && a !== b) fail('截止时间不能跨世界');
  const from = parseWorldTime(start), to = parseWorldTime(end);
  // 仅接受独立的次日钟点、同一世界或原时地前缀，不能用「次日」覆盖另一条明确的日期。
  const tomorrow = /(次日|翌日|明日|隔日)\s*(\d{2}:\d{2}(?::\d{2})?)$/.exec(end);
  if (tomorrow && from.clockMin != null && to.clockMin != null && !/(?:次日|翌日|明日|隔日)/.test(start)) {
    const anchor = clockFormat(start);
    const prefix = end.slice(0, tomorrow.index).trim();
    if (!prefix || prefix === anchor.replace(clock, '').trim() || prefix.replace(/[·・]$/, '') === a) {
      const relative = end.slice(0, tomorrow.index) + tomorrow[0].replace('明日', '次日');
      if (deferred) return relative;
      const next = advanceClock(anchor, 1440);
      if (next) return next.replace(clock, tomorrow[2]);
      // 只有钟点或地名时可直接显示次日倒计时。自定义历法缺少月长表时退回锚定时长。
      const minutes = 1440 + to.clockMin - from.clockMin;
      const base = statusClockMinutes(anchor);
      if (base != null && statusClockMinutes(relative) === base + minutes) return relative;
      return addMinutes(anchor, minutes);
    }
  }
  const named = (s: string) => /([^\d\s·・]+月)\s*(\d{1,2})[日号]/.exec(s);
  const oldDay = named(start), nextDay = named(end);
  const startClock = questClockDay(start), endClock = questClockDay(end);
  if (startClock !== start || endClock !== end) {
    // 「原生世界·渡口 首日」中的首个间隔号并不一定分隔世界与日期。
    const prefix = (s: string) => s.match(/^(.*?)第\s*[\d零〇一二两三四五六七八九十]+\s*[日天]/)?.[1].trim();
    const first = prefix(startClock), last = prefix(endClock);
    if (first && last && first !== last) fail('截止时间不能跨世界');
  }
  const order = compareWorldTimes(startClock, endClock);
  if (order === 'forward') return;
  if (order === 'unknown' && oldDay && nextDay) {
    if (oldDay[1] !== nextDay[1]) {
      // 世界相同但自定义月份没有排序表，原生宽松沿用明确填写的日期。
      if (isRelaxedMvu()) return;
      fail('命名月份顺序未知，请填写相对时限');
    }
    if (+nextDay[2] > +oldDay[2]) return;
    if (+nextDay[2] < +oldDay[2]) fail('截止时间必须晚于开始时间');
  }
  if (order === 'backward' || order === 'same' || start === end ||
      (from.clockMin != null && to.clockMin != null && to.clockMin <= from.clockMin))
    fail('截止时间必须晚于开始时间');
}

export function questDeadline(start: string, value: string, label: string, repairs?: string[], deferred = false) {
  if (!value) return '';
  const minutes = duration(value);
  let end = value;
  if (minutes != null) {
    end = addMinutes(deferred ? '' : start, minutes);
  } else {
    end = normalizeMvuTime(value);
    if (/^\d{1,2}[:：]\d{2}$/.test(end) && clock.test(start)) end = start.replace(clock, end);
    end = checkDeadline(start, end, label, deferred) ?? end;
  }
  if (end !== value) repairs?.push(label + '时限「' + value + '」已转换为「' + end + '」');
  return end;
}
