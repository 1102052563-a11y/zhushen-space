import { object, type Row } from './contextRows';
import type { VerifiedPatch } from './protocol';

const initial = /^轮回历[·・]未知年份[·・]入园日[·・]初始时刻$/u;
const worldPath = '/世界/时间', calendarPath = '/杂项/轮回历';

// 仅由首轮建档调用。起点是适应期的相对零点，不推断公历年份，也不重置已经开始的时钟。
export function repairOpeningClock(before: Row, after: Row, patch: VerifiedPatch, notes: string[]) {
  const old = object(before.世界), world = object(after.世界), misc = object(after.杂项);
  const home = object(before.主角档案).所属乐园;
  if (old.时间 || object(before.杂项).轮回历 || typeof home !== 'string' || !/^[\p{Script=Han}]{1,12}乐园$/u.test(home) ||
      (old.名称 && old.名称 !== home) || world.名称 !== old.名称 || object(after.主角档案).所属乐园 !== home ||
      typeof world.地点 !== 'string' || world.地点.split(/[·・]/, 1)[0] !== home) return;
  const label = world.时间;
  if (typeof label !== 'string' || !initial.test(label) || misc.轮回历 !== label) return;

  // 只解释两处唯一且一致的显式写入。保留原始回复及操作编号，让预览和实际写入一致。
  const paths = patch.operations.flatMap(op => op.op === 'move' ? [op.from, op.to] : [op.path]);
  if (paths.includes('/世界') || paths.includes('/杂项') ||
      [worldPath, calendarPath].some(path => paths.filter(p => p === path).length !== 1)) return;
  const clocks = patch.operations.filter(op => op.op === 'replace' &&
    (op.path === worldPath || op.path === calendarPath) && op.value === label);
  if (clocks.length !== 2) return;

  const start = home + '·适应期 第1日 00:00';
  world.时间 = misc.轮回历 = start;
  function syncDeed(value: unknown) {
    const deed = object(value);
    if (deed.时间 === label) deed.时间 = start;
  }
  if (Array.isArray(after.新增经历)) after.新增经历.forEach(syncDeed);
  for (const op of patch.operations) {
    if (op.op === 'replace' && (op.path === worldPath || op.path === calendarPath)) op.value = start;
    if (op.op === 'insert' && op.path === '/新增经历/-') syncDeed(op.value);
  }
  notes.push('入园初始时刻已按适应期第1日零点统一为「' + start + '」，同步世界时间、轮回历和同一时刻的新增经历');
}
