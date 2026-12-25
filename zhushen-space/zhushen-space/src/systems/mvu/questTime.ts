import { cnNum } from '../calendar';
import { parseWorldTime } from '../evoGuard';
import { parseDurationMinutes } from '../gameClock';
import { boundedNumber } from './limits';

export const questTimeRule = '任务和分环的截止时间必须晚于其开始时间。沿用正文时限，紧急任务允许分钟、小时或天。可写同历法绝对时间，或从开始算的时长（如 30分钟、3小时、2天）。未公布时限则省略。';

const clock = /(\d{1,2})[:：](\d{2})(?:[:：]\d{2})?$/;
const dayCount = /^(.*?第\s*)(\d+|[一二两三四五六七八九十]+)([天日])$/;
const calendar = /^(.*?)(\d{1,4})(年|[-/])(\d{1,2})(月|[-/])(\d{1,2})([日号]?)$/;
const pad = (n: number) => String(n).padStart(2, '0');
const withoutClock = (s: string) => s.replace(clock, '').trim();

function dateAt(m: RegExpExecArray) {
  // 避免 Date.UTC 将游戏历法中的 0001 年换算成 1901 年。
  const date = new Date(0);
  date.setUTCFullYear(+m[2], +m[4] - 1, +m[6]);
  return date;
}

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
  if (!value || !/^(?:\d+(?:\.\d+)?[天日])?(?:\d+(?:\.\d+)?小时)?(?:\d+分(?:钟)?)?$/.test(value)) return;
  const minutes = parseDurationMinutes(value);
  return minutes == null ? undefined : boundedNumber(minutes, '任务时限（分钟）', 1, Number.MAX_SAFE_INTEGER - 1440);
}

function addMinutes(start: string, minutes: number) {
  start = normalizeMvuTime(start);
  const time = parseWorldTime(start);
  // 对只有钟点、未知历法或跨命名月份的情况保留锚定时长，不伪造下一月。
  const offset = '开始后' + (minutes % 1440 === 0 ? minutes / 1440 + '天' :
    minutes % 60 === 0 ? minutes / 60 + '小时' : minutes + '分钟');
  if (time.clockMin == null || !clock.test(start)) return offset;
  const total = time.clockMin + minutes, days = Math.floor(total / 1440);
  const hhmm = pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60);
  if (!days) return start.replace(clock, hhmm);
  const date = withoutClock(start);
  const seq = dayCount.exec(date);
  if (seq && time.seq != null) return seq[1] + (time.seq + days) + seq[3] + ' ' + hhmm;
  const stamp = calendar.exec(date);
  if (stamp) {
    const d = dateAt(stamp);
    d.setUTCDate(d.getUTCDate() + days);
    if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() > 9999) return offset;
    return stamp[1] + String(d.getUTCFullYear()).padStart(stamp[2].length, '0') + stamp[3] +
      pad(d.getUTCMonth() + 1) + stamp[5] + pad(d.getUTCDate()) + stamp[7] + ' ' + hhmm;
  }
  return offset;
}

export function questStart(earliest: string, value: string) {
  return value ? normalizeMvuTime(value) : earliest;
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
  }
  if (end !== value) repairs?.push(label + '时限「' + value + '」已转换为「' + end + '」');
  return end;
}
