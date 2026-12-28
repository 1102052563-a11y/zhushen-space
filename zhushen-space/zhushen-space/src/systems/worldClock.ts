import { cnNum } from './calendar';
import { compareWorldTimes, parseWorldTime } from './evoGuard';
import { advanceClock, clockFormat, parseDurationMinutes, validClockParts } from './gameClock';

export function clockIssue(previous: string, value: string) {
  if (!previous || previous === value) return '';
  const a = clockFormat(previous), b = clockFormat(value);
  const old = parseWorldTime(a), next = parseWorldTime(b);
  if ((old.md && !next.md) || (old.seq != null && next.seq == null) || (old.year != null && next.year == null))
    return '缺少原日期';
  const order = compareWorldTimes(a, b);
  if (order === 'same' && old.clockMin != null && next.clockMin == null) return '缺少原时分';
  // 只有时分时不能猜测已跨日。自定义月名（如霜羽月）中的日序也能证明跨日。
  if (order === 'unknown' && !old.md && !next.md && old.seq == null && next.seq == null) {
    const namedDay = /^(.*月)\s*(\d{1,2})\s*[日号]/;
    const from = namedDay.exec(a), to = namedDay.exec(b);
    if (from && !to) return '缺少原日期';
    if (from && to && (from[1] !== to[1] || +from[2] !== +to[2]))
      return from[1] === to[1] && +from[2] > +to[2] ? '倒退' : '';
  }
  if (order === 'backward' || (order !== 'forward' && old.clockMin != null && next.clockMin != null &&
      next.clockMin < old.clockMin)) return '倒退';
  return '';
}

export type Clocks = { worldTime: string; paradiseTime: string };
export type ActionClock = { worldName: string; start: string; end: string; reason: string };

// 只接受玩家明确指定且本轮正文逐项确认的单次定时行动。引语、计划、模糊时长和多段旅程仍走绝对时间协议。
function elapsed(text: string, story: boolean) {
  const clean = text.normalize('NFKC').replace(/<(?:state|think|upstore|edit|analysis|updatevariable)\b[\s\S]*?<\/\w+>/gi, '')
    .replace(/[“「『"][^”」』"\n]*[”」』"]/g, '').replace(/[ \t]/g, '');
  const matches = [...clean.matchAll(/(休息|等待|静候|睡眠)(了|完|足足|整整)?(\d{1,6}|[一二两三四五六七八九十]+)(分钟|个?小时|天)/g)];
  if (matches.length !== 1) return;
  const hit = matches[0];
  const prefix = clean.slice(0, hit.index).split(/[。！？；\n]/).at(-1)!;
  const suffix = clean.slice(hit.index! + hit[0].length);
  if (/昨天|昨日|上回|上次|回忆|如果|假如|打算|准备|计划|可以|没有|尚未|曾经|明天|“|「|『|"/.test(prefix) ||
      /^(?:左右|以上|以内|不到|之前|吗|么|[?？]|\d|[一二三四五六七八九十])/.test(suffix)) return;
  const subject = prefix.split(/[,，]/).at(-1)!;
  if (story ? !/^(?:随后|然后|接着)?(?:主角|你|我)(?:原地|就地|又|再|随后|便|已经|已)*$/.test(subject) ||
      (!hit[2] && !/^(?:后|结束|完毕)/.test(suffix)) : !/^(?:我|先|再|然后|随后|原地|就地|确认|接着)*$/.test(subject)) return;
  const minutes = parseDurationMinutes(String(cnNum(hit[3])) + hit[4].replace('个', ''));
  if (minutes && Number.isSafeInteger(minutes)) return { name: hit[1], minutes };
}

export function fixedActionClock(state: Clocks & { worldName: string }, input: string, narrative: string): ActionClock | undefined {
  const action = elapsed(input, false);
  if (!action) return;
  const confirmed = elapsed(narrative, true);
  if (!confirmed || action.name !== confirmed.name || action.minutes !== confirmed.minutes) return;
  const end = advanceClock(clockFormat(state.worldTime), action.minutes);
  if (!end) return;
  return { worldName: state.worldName, start: state.worldTime, end, reason: action.name + action.minutes + '分钟' };
}

const bare = /^\d\d:\d\d(?::\d\d)?$/;
function withDate(previous: string, value: string) {
  if (!bare.test(value) || !previous) return value;
  const anchor = clockFormat(previous);
  const end = /\d\d:\d\d(?::\d\d)?$/;
  if (end.test(anchor)) return anchor.replace(end, value);
  if (parseWorldTime(anchor).clockMin == null) return anchor + ' ' + value;
  return value;
}

// 提案的缺省与“显式写回旧值”必须区分。返回值只交给原来的预检及事务，不在此处修改 store。
export function planClocks(before: Clocks, proposed: Partial<Clocks>, options: {
  home: boolean; entering?: boolean; fixed?: ActionClock; narrative?: string;
  reject(reason: string): void; note(reason: string): void;
}) {
  const { home, entering, fixed, narrative, note, reject } = options;
  const result = { ...before };
  const candidate = (raw: string | undefined, old: string, label: string) => {
    if (raw === undefined || raw === old) return raw;
    const formatted = clockFormat(raw);
    if (!validClockParts(formatted)) {
      reject(label + '格式不正确，已保留行动前时刻');
      return old;
    }
    const time = withDate(old, formatted);
    const issue = clockIssue(old, time);
    if (issue) {
      reject(label + issue + '，已保留行动前时刻');
      return old;
    }
    if (time !== formatted) note(label + '仅提供时分，已补回原日期');
    return time;
  };
  const world = proposed.worldTime, paradise = proposed.paradiseTime;
  // 角色只约定将来见面，不产生“已过去一天”的事实。
  const future = narrative && /(?:明天|明日|后天|下周)(?:再|见|来)/.test(narrative) &&
    !/翌日|次日|一夜过去|到了(?:第二天|明天)|翌晨|睡醒|时间(?:过去|流逝)|\d+\s*(?:分钟|小时|天)后/.test(narrative);
  if (!entering && fixed) {
    const mismatch = [world, ...(home ? [paradise] : [])].some(v => v != null &&
      withDate(fixed.start, clockFormat(v)) !== fixed.end && !(bare.test(clockFormat(v)) && fixed.end.endsWith(clockFormat(v))));
    result.worldTime = fixed.end;
    if (home) result.paradiseTime = fixed.end;
    note(fixed.reason + (mismatch ? '，提议时刻冲突，采用确认终点 ' : '，终点 ') + fixed.end);
    if (home) return result;
  } else if (!entering && future && [[world, before.worldTime], [paradise, before.paradiseTime]].some(([next, old]) =>
    next && old && !bare.test(clockFormat(next)) &&
      clockFormat(next).replace(/\d\d:\d\d(?::\d\d)?$/, '') !== clockFormat(old).replace(/\d\d:\d\d(?::\d\d)?$/, ''))) {
    reject('仅约定未来时间，已保留行动前时刻');
    return result;
  } else if (home && !entering) {
    if (world === undefined && paradise === undefined) return result;
    // 旧档可能刚从任务世界归来，轮回历尚空，世界时间仍带旧世界年份。
    // 仅允许第一次明确的轮回历校准，已有轮回历时仍执行同历法保护。
    const initialCalendar = !before.paradiseTime && !before.worldTime.includes('轮回历') &&
      /^轮回历/.test(world ?? paradise ?? '') && parseWorldTime(before.worldTime).year != null;
    const anchor = initialCalendar ? '' : before.paradiseTime || before.worldTime;
    if (world !== undefined && paradise !== undefined &&
        withDate(anchor, clockFormat(world)) !== withDate(anchor, clockFormat(paradise))) {
      reject('乐园两个时刻冲突，已保留行动前时刻');
      return result;
    }
    const next = candidate(world ?? paradise, anchor, world !== undefined ? '世界时间' : '轮回历');
    if (next !== undefined && next !== anchor) result.worldTime = result.paradiseTime = next;
    return result;
  } else {
    result.worldTime = candidate(world, entering ? '' : before.worldTime, '世界时间') ?? before.worldTime;
  }
  result.paradiseTime = candidate(paradise, before.paradiseTime, '轮回历') ?? before.paradiseTime;
  return result;
}
