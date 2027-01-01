import type { MiscTask, QuestRing } from '../store/miscStore';
import { datedMinutes, fmtMinutes, statusClockMinutes, statusClockShift } from './gameClock';
import { cnNum } from './calendar';

/** 兼容旧档和原生回复。未知的自定义状态保留原文，不猜测达成。 */
export function ringState(raw: string): QuestRing['status'] {
  const state = String(raw ?? '').trim().toLowerCase();
  if (/^(?:done|complete[d]?|finished|已?完成|已?达成|已结束|成功)$/.test(state)) return 'done';
  if (/^(?:active|in[_ -]?progress|进行中|已激活|激活|当前|执行中)$/.test(state)) return 'active';
  if (/^(?:planned|pending|待解锁|未开始|已规划|待开启|未激活)$/.test(state)) return 'planned';
  if (/^(?:skip(?:ped)?|已?跳过|已略过)$/.test(state)) return 'skipped';
  return raw as QuestRing['status'];
}

export function questRings(task: Pick<MiscTask, 'rings'>) {
  if (!Array.isArray(task.rings)) return [];
  return task.rings.filter(Boolean).map(r => {
    const status = ringState(r.status);
    return status === r.status ? r : { ...r, status };
  });
}

export function currentQuestRing(task: Pick<MiscTask, 'rings' | 'currentRing'>) {
  const rings = questRings(task);
  const byCursor = rings.find(r => r.idx === task.currentRing);
  if (byCursor && (byCursor.status === 'active' || byCursor.status === 'planned')) return byCursor;
  return rings.find(r => r.status === 'active') ?? null;
}

/** 接单与首批交付在同一回合，只认总进度和分环回执都确认的连续交接。
 *  只在组装新任务时调用，不推测末环完成，不改写已有任务。 */
export function alignNewQuestRings(rings: QuestRing[], progress: string) {
  const normalized = progress.normalize('NFKC').replace(/\s+/g, '');
  const step = /(?:^|[，,。；;])第([零一二两三四五六七八九十\d]+)环(?:已经|已)?(?:(?:点收|验收|审核)通过|完成|达成|通过)[，,。；;]?(?:已)?(?:进入|进|转入|开启|激活|解锁)第([零一二两三四五六七八九十\d]+)环(?=$|[，,。；;：:])/g;
  for (const match of normalized.matchAll(step)) {
    const idx = cnNum(match[1]), next = cnNum(match[2]);
    const first = rings[idx - 1], second = rings[idx];
    if (next !== idx + 1 || first?.idx !== idx || second?.idx !== next ||
        first.status !== 'active' || second.status !== 'planned') continue;
    if (!/^(?:已经|已)(?:完成|达成|通过|验收通过|点收通过)(?:$|[，,。；;：:、])/.test(first.summary?.trim() || '')) continue;
    first.status = 'done';
    second.status = 'active';
  }
}

export function ringLabel(rings: QuestRing[], current?: number) {
  if (!rings.length) return '';
  const total = Math.max(rings.length, ...rings.map(r => r.idx));
  if (current) return total === 1 ? '第1环 · 进行中' : '第' + current + '/共' + total + '环';
  const done = rings.filter(r => r.status === 'done').length;
  return done ? '已达成 ' + done + '/' + total + ' 环' : '已公开 ' + total + ' 环';
}

// 任务时限中「首日」与「第一日」等价。只在比较两个任务时刻时转换，原文和存档时钟不变。
export function questClockDay(value: string) {
  return value.replace(/(^|[\s·・])首日(?=\s*(?:[01]?\d|2[0-3])[:：][0-5]\d(?:[:：][0-5]\d)?\s*$)/, '$1第一日');
}

/** 有完整时分且时间基准一致时才显示剩余时间。原文截止日期总是保留。 */
export function questDeadlineText(now: string, end?: string) {
  if (!end) return '';
  const clock = /(?:[01]?\d|2[0-3])[:：][0-5]\d/;
  if (!clock.test(now) || !clock.test(end)) return end;
  const startClock = questClockDay(now), endClock = questClockDay(end);
  const from = statusClockMinutes(startClock), until = statusClockMinutes(endClock);
  if (from == null || until == null) return end;
  const shift = statusClockShift({ worldTime: startClock, paradiseTime: '' }, { worldTime: endClock, paradiseTime: '' });
  const dated = datedMinutes(startClock, endClock);
  const minutes = dated ?? until - from - shift;
  if (Math.abs(minutes) > 31 * 1440 || (dated == null && minutes <= 0 && (!/[日号天]/.test(end) || !/[日号天]/.test(now)))) return end;
  return end + (minutes > 0 ? ' · 剩' + fmtMinutes(minutes) : ' · 已到时，请核对进度');
}
