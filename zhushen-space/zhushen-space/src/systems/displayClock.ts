import { isRealmHub, realmIdentity } from './realmIdentity';

function dropPrefix(world: string, time: string) {
  const name = world.trim(), value = time.trim();
  if (!name || !value.startsWith(name)) return value;
  const rest = value.slice(name.length);
  if (!/^(?:[·・\s，,｜|：:—-]|适应期|第\s*[\d一二三四五六七八九十百零两])/.test(rest)) return value;
  return rest.replace(/^[·・\s，,｜|：:—-]+/, '') || value;
}

/** 老档的时钟可能沿用旧乐园名。只在展示时去掉该前缀，保留历法、日期和时分。 */
export function realmClock(time: string, home = '') {
  const text = time.trim();
  const calendar = text.match(/^轮回历[·・\s：:]*/)?.[0] ?? '';
  const value = text.slice(calendar.length);
  const prefix = value.match(/^([\p{Script=Han}]{1,12}?乐园)/u)?.[1];
  const name = prefix && realmIdentity(prefix).builtin ? prefix : home;
  return calendar + dropPrefix(name, value);
}

/** 任务世界只去掉标题中已有的本世界名，保留原历法。 */
export function withoutWorldPrefix(world: string, time: string) {
  return isRealmHub(world) ? realmClock(time, world) : dropPrefix(world, time);
}

/** 窄屏把最后一个有效时刻放在前面，完整日期由时钟详情显示。 */
export function compactClock(value: string) {
  const hits = [...value.matchAll(/(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g)];
  const last = hits.at(-1);
  return last ? last[1].padStart(2, '0') + ':' + last[2] : value.trim();
}
