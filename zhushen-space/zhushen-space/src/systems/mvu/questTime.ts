import { cnNum } from '../calendar';
import { compareWorldTimes, parseWorldTime } from '../evoGuard';
import { parseDurationMinutes } from '../gameClock';
import { MvuValidationError } from './validation';

export const questTimeRule = '任务和分环的截止时间必须晚于其开始时间。沿用正文时限，紧急任务允许分钟、小时或天。可写同历法绝对时间，或从开始算的时长（如 30分钟、3小时、2天）。未公布时限则省略。';

const clock = /(\d{1,2})[:：](\d{2})$/;
const dayCount = /^(.*?第\s*)(\d+|[一二两三四五六七八九十]+)([天日])$/;
const namedMonth = /^(.{0,48}\p{Script=Han}月)\s*(\d{1,2})([日号])$/u;
const calendar = /^(.*?)(\d{1,4})(年|[-/])(\d{1,2})(月|[-/])(\d{1,2})([日号]?)$/;
const pad = (n: number) => String(n).padStart(2, '0');
const withoutClock = (s: string) => s.replace(clock, '').trim();

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 任务更新失败：' + reason);
}

function dateAt(m: RegExpExecArray) {
  // 避免 Date.UTC 将游戏历法中的 0001 年换算成 1901 年。
  const date = new Date(0);
  date.setUTCFullYear(+m[2], +m[4] - 1, +m[6]);
  check(date.getUTCFullYear() === +m[2] && date.getUTCMonth() === +m[4] - 1 &&
    date.getUTCDate() === +m[6], '任务日期无效，请核对年月日');
  return date;
}

function validTime(s: string) {
  check([...s.matchAll(/(\d+)\s*[:：]\s*(\d+)/g)].every(([,h,m]) =>
    h.length <= 2 && +h < 24 && +m < 60 && m.length === 2) &&
    !/(?:2[4-9]|[3-9]\d|\d{3,})\s*点/.test(s), '任务时间无效，请核对时分');
  const date = calendar.exec(withoutClock(s));
  if (date) dateAt(date);
}

function order(start: string, end: string) {
  validTime(start);
  validTime(end);
  const from = withoutClock(start), to = withoutClock(end);
  const left = /^([^·・]+)[·・]/.exec(from)?.[1];
  const right = /^([^·・]+)[·・]/.exec(to)?.[1];
  if (left && right && left !== right) return 'unknown';
  const a = parseWorldTime(start), b = parseWorldTime(end);
  if (from === to && a.clockMin != null && b.clockMin != null)
    return b.clockMin > a.clockMin ? 'forward' : b.clockMin < a.clockMin ? 'backward' : 'same';
  // 命名月份只能在同一世界、同一月内对比日数，不推测每月天数。
  const x = namedMonth.exec(from), y = namedMonth.exec(to);
  if (x || y) {
    if (!x || !y || x[1] !== y[1] || [x,y].some(m => +m[2] < 1 || +m[2] > 31)) return 'unknown';
    if (+y[2] !== +x[2]) return +y[2] > +x[2] ? 'forward' : 'backward';
    if (a.clockMin == null || b.clockMin == null) return 'same';
    return b.clockMin > a.clockMin ? 'forward' : b.clockMin < a.clockMin ? 'backward' : 'same';
  }
  return compareWorldTimes(start, end);
}

function duration(s: string) {
  const value = s.normalize('NFKC').replace(/\s/g, '').replace(/^(?:限时|开始后)/, '').replace(/(?:之?内|后)$/, '')
    .replace(/半个?小时/g, '30分钟').replace(/个小时/g, '小时')
    .replace(/[零〇一二两三四五六七八九十]+/g, n => String(cnNum(n)));
  if (!value || !/^(?:\d+(?:\.\d+)?[天日])?(?:\d+(?:\.\d+)?小时)?(?:\d+分(?:钟)?)?$/.test(value)) return;
  const minutes = parseDurationMinutes(value);
  check(minutes && Number.isSafeInteger(minutes) && minutes > 0, '任务时限必须为正，至少一分钟');
  return minutes;
}

function addMinutes(start: string, minutes: number) {
  validTime(start);
  const time = parseWorldTime(start);
  // 对只有钟点、未知历法或跨命名月份的情况保留锚定时长，不伪造下一月。
  const offset = '开始后' + (minutes % 1440 === 0 ? minutes / 1440 + '天' :
    minutes % 60 === 0 ? minutes / 60 + '小时' : minutes + '分钟');
  if (time.clockMin == null || !clock.test(start)) return offset;
  const total = time.clockMin + minutes, days = Math.floor(total / 1440);
  check(Number.isSafeInteger(total), '任务时限超出可计算范围');
  const hhmm = pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60);
  if (!days) return start.replace(clock, hhmm);
  const date = withoutClock(start);
  const seq = dayCount.exec(date);
  if (seq && time.seq != null) return seq[1] + (time.seq + days) + seq[3] + ' ' + hhmm;
  const stamp = calendar.exec(date);
  if (stamp) {
    const d = dateAt(stamp);
    d.setUTCDate(d.getUTCDate() + days);
    check(Number.isFinite(d.getTime()) && d.getUTCFullYear() <= 9999, '任务时限超出可计算范围');
    return stamp[1] + String(d.getUTCFullYear()).padStart(stamp[2].length, '0') + stamp[3] +
      pad(d.getUTCMonth() + 1) + stamp[5] + pad(d.getUTCDate()) + stamp[7] + ' ' + hhmm;
  }
  return offset;
}

export function questStart(earliest: string, value: string) {
  if (!value || value === earliest) return earliest;
  const direction = order(earliest, value);
  check(direction === 'forward' || direction === 'same' || (!earliest && Object.values(parseWorldTime(value)).some(v => v != null)),
    '开始时间须与接取时间使用相同历法，不能早于接取时间');
  return value;
}

export function questDeadline(start: string, value: string, label: string, repairs?: string[], deferred = false) {
  if (!value) return '';
  const minutes = duration(value);
  let end = value;
  if (minutes != null) {
    end = addMinutes(deferred ? '' : start, minutes);
  } else {
    if (/^\d{1,2}[:：]\d{2}$/.test(value) && clock.test(start)) end = start.replace(clock, value);
    check(order(start, end) === 'forward', label + '截止时间须晚于开始时间，请核对日期或填写正数时长');
  }
  check(end.length <= 64, label + '截止时间过长');
  if (end !== value) repairs?.push(label + '时限「' + value + '」已按开始时间换算为「' + end + '」');
  return end;
}
