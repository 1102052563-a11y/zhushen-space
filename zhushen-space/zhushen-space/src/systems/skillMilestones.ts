/** 区间为 (当前等级, 目标等级]。金额和节点都从同一区间推导，不逐级循环。 */
export function skillMilestones(oldLv: number, nextLv: number) {
  const first = (Math.floor(oldLv / 10) + 1) * 10;
  const count = Math.max(0, Math.floor(nextLv / 10) - Math.floor(oldLv / 10));
  const last = first + (count - 1) * 10;
  const label = count > 10 ? `Lv.${first} 至 Lv.${last} 每整十级（共 ${count} 项）`
    : Array.from({ length: count }, (_, i) => 'Lv.' + (first + i * 10)).join('、');
  return { first, count, label };
}

export function maxAffordable(balance: number, limit: number, cost: (points: number) => number) {
  if (!Number.isFinite(balance) || balance < 1 || !Number.isSafeInteger(limit) || limit < 1) return 0;
  let lo = 0, hi = Math.min(limit, Math.floor(balance));
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2);
    const fee = cost(mid);
    if (Number.isSafeInteger(fee) && fee > 0 && fee <= balance) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

type Milestones = ReturnType<typeof skillMilestones>;
const clean = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const comparable = (v: string) => v.normalize('NFKC').replace(/[\s\p{P}]/gu, '');

// 旧预设可能只回传重写后的主效果。保留此前升级已经结算的整十节点。
function preserveMilestones(previous: string, current: string) {
  for (const line of previous.split('\n')) {
    const mark = line.match(/^【Lv\.\d+】/i)?.[0];
    if (mark && !current.includes(mark)) current += '\n' + line;
  }
  return current.trim();
}

/** 兼容只返回 effect 的旧版单节点预设。跨多个节点必须逐条核对，禁止缺项、重号、空白和错级。 */
export function milestoneEffect(oldEffect: string, raw: Record<string, unknown>, step: Milestones) {
  const base = clean(raw.effect);
  const provided = raw.milestones;
  if (step.count === 1 && provided == null && base && comparable(base) !== comparable(oldEffect))
    return preserveMilestones(oldEffect, base);
  const fail = () => { throw Error(`请重新生成。需要 ${step.label} 各一项不同的质变效果，本次未扣费`); };
  if (!Array.isArray(provided) || provided.length !== step.count) return fail();
  const entries = new Map<number, string>();
  const seen = new Set<string>();
  for (const row of provided) {
    const level = Number(String(row?.level ?? '').replace(/^Lv\.?\s*/i, ''));
    const effect = clean(row?.effect).replace(/^【Lv\.\d+】\s*/i, '');
    const key = comparable(effect);
    if (!Number.isSafeInteger(level) || level % 10 || level < step.first || level >= step.first + step.count * 10 ||
        entries.has(level) || key.length < 2 || seen.has(key) || comparable(oldEffect).includes(key)) return fail();
    seen.add(key);
    entries.set(level, effect);
  }
  // 将各级机制按次序并回既有字段，旧版详情和战斗读取器无需额外持久化字段。
  let main = base || oldEffect;
  const extra: string[] = [];
  for (let i = 0; i < step.count; i++) {
    const lv = step.first + i * 10;
    const effect = entries.get(lv)!;
    main = main.replace('【Lv.' + lv + '】' + effect, '').replace(effect, '').trim();
    extra.push('【Lv.' + lv + '】' + effect);
  }
  return [preserveMilestones(oldEffect, main.trim() || oldEffect), ...extra].filter(Boolean).join('\n');
}
