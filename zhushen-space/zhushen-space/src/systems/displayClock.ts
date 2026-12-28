/** 去掉标题中已有的世界名。保留年代、天数等输入，不改底层时钟。 */
export function withoutWorldPrefix(world: string, time: string) {
  const name = world.trim(), value = time.trim();
  if (!name || !value.startsWith(name)) return value;
  const rest = value.slice(name.length);
  if (!/^(?:[·・\s，,｜|：:—-]|适应期|第\d)/.test(rest)) return value;
  return rest.replace(/^[·・\s，,｜|：:—-]+/, '') || value;
}

/** 窄屏把最后一个有效时刻放在前面，完整日期由时钟详情显示。 */
export function compactClock(value: string) {
  const hits = [...value.matchAll(/(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g)];
  const last = hits.at(-1);
  return last ? last[1].padStart(2, '0') + ':' + last[2] : value.trim();
}
