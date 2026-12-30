import {
  CRITICAL_AT, CRITICAL_STEPS, MAX_ACTIVE_ERAS, VERDICT_LABEL, defaultCriticalName,
  applyMerge, canMergeEra, planMerges, netIntervention, normDirection, normIntensity, phaseOf, stepProgress, verdictOf,
  type ChainNode, type EraOutcome, type PotentialEra,
} from './eraModel';

type EraContext = { turn: number; date: string };
type RecordRow = Record<string, unknown>;
const record = (raw: unknown): raw is RecordRow => !!raw && typeof raw === 'object' && !Array.isArray(raw);
const clean = (v: unknown, limit: number) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, limit) : '';
const keyOf = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase();
const namesOf = (era: PotentialEra | EraOutcome) => [era.name, ...(era.aliases ?? [])].map(keyOf);
const criticalName = (row?: RecordRow) => clean(row?.criticalEvent ?? row?.['临界事件'], 60);

/** 已经到临界的事件和有过裁决的分支保留各自的因果，不再因为描述相似而合并。 */
function mergeRelated(list: PotentialEra[], protectedNames: Set<string>, updates: string[]) {
  const candidates = list.filter(e => canMergeEra(e) && !protectedNames.has(keyOf(e.name)));
  for (const plan of planMerges(candidates)) {
    list = applyMerge(list, plan);
    updates.push(`「${plan.absorb.join('、')}」并入「${plan.keep}」`);
  }
  return list;
}

/** 缺方向、强度或事实的空节点不能按默认“推动、中”给进度。兼容旧版中文字段。 */
function readNode(raw: unknown, context: EraContext): (ChainNode & { desc: string }) | undefined {
  if (!record(raw)) return;
  const direction = clean(raw.direction ?? raw['干预方向'], 12);
  const intensity = clean(raw.intensity ?? raw['干预强度'], 12);
  const desc = clean(raw.desc ?? raw['描述'], 80);
  if (!/^(推动|促进|抑止|抑制|阻止|遏制|压制)$/.test(direction) ||
      !/^([高中低](强度)?|强|弱|剧烈|轻微)$/.test(intensity) || !keyOf(desc)) return;
  return { turn: context.turn, date: context.date, direction: normDirection(direction), intensity: normIntensity(intensity), desc };
}

/** 纯结算。仅根据成功应用的新事件推进，不从正文轮数或现实时间推算。 */
export function evolveEras(eras: PotentialEra[], history: EraOutcome[], raw: unknown[], context: EraContext) {
  const protectedNames = new Set(history.flatMap(namesOf));
  const closed = new Set(history.filter(h => h.verdict !== 'derive').flatMap(namesOf));
  const outcomes: EraOutcome[] = [];
  const updates: string[] = [];
  const initial = mergeRelated(eras, protectedNames, updates);
  const active = new Map(initial.map(e => [keyOf(e.name), e]));
  const aliases = new Map(initial.flatMap(e => namesOf(e).map(k => [k, keyOf(e.name)] as const)));
  const seen = new Set<string>();
  const facts = new Set<string>();
  const rows = raw.filter(record).map(row => {
    const name = clean(row.name ?? row['名称'], 60);
    const id = keyOf(name);
    return { row, name, key: aliases.get(id) ?? id };
  });
  // 先结算旧线，新线只占空位。即便回包把新线写在最前也不会挤掉在途事件。
  rows.sort((a, b) => Number(active.has(b.key)) - Number(active.has(a.key)));
  for (const { row, name, key: id } of rows) {
    if (!id || seen.has(id) || closed.has(id) || row.remove || row['移除']) continue;
    const node = readNode(row.node ?? row['脉络'] ?? row['本期进展'], context);
    if (!node) continue;
    const desc = clean(row.desc ?? row['描述'], 120);
    // 满五条时，先用既有的关键词判据识别同义更新，再判断是否需要新名额。
    let old = active.get(id);
    if (!old && desc) {
      const probe: PotentialEra = { name, desc, pct: 0, phase: '萌芽', drivers: '', blockers: '', chain: [] };
      const related = [...active.values()].filter(e => canMergeEra(e) && !protectedNames.has(keyOf(e.name))
        && planMerges([e, probe]).length > 0);
      if (related.length === 1) old = related[0];
    }
    const key = old ? keyOf(old.name) : id;
    if (seen.has(key) || (!old && active.size >= MAX_ACTIVE_ERAS)) continue;
    const chain = old?.chain ?? [];
    const fact = keyOf(node.desc);
    if (facts.has(fact) || chain.some(n => n.turn === context.turn || keyOf(n.desc ?? '') === fact)) continue;
    seen.add(key);
    facts.add(fact);

    const pct = stepProgress(old?.pct ?? 0, [node]);
    const era: PotentialEra = {
      ...old,
      name: old?.name ?? name,
      startDate: old?.startDate || context.date || undefined,
      desc: desc || old?.desc || '',
      drivers: clean(row.drivers ?? row['推动因子'], 60) || old?.drivers || '',
      blockers: clean(row.blockers ?? row['抑止因子'], 60) || old?.blockers || '',
      chain: [...chain, node], pct, phase: phaseOf(pct),
    };
    if (key !== id) {
      era.aliases = [...new Set([...(era.aliases ?? []), name])];
      updates.push(`「${name}」并入「${era.name}」`);
    }
    active.set(key, era);
    if (pct < CRITICAL_AT) {
      if (!old) updates.push(`「${era.name}」萌芽，${node.desc}`);
      else if (old.phase !== era.phase) updates.push(`「${era.name}」进入发展期，${node.desc}`);
      continue;
    }

    if (!era.criticalEvent) {
      era.criticalEvent = criticalName(row) || defaultCriticalName(era);
      updates.push(`「${era.name}」达临界，派生临界事件「${era.criticalEvent}」`);
    }
    era.criticalSteps = (old?.pct ?? 0) >= CRITICAL_AT ? (old?.criticalSteps ?? 0) + 1 : 0;
    if (pct < 100 && era.criticalSteps < CRITICAL_STEPS) continue;

    const net = netIntervention(era.chain);
    const verdict = verdictOf(net);
    const result: EraOutcome = {
      name: era.name, turn: context.turn, date: context.date, verdict, net,
      criticalEvent: era.criticalEvent, summary: node.desc,
      ...(era.aliases ? { aliases: era.aliases } : {}),
    };
    outcomes.push(result);
    if (verdict === 'derive') {
      // 势均力敌只结束本次临界事件。保留原脉络和进度，下一次实质进展可打破僵局。
      const ordinal = 2 + history.filter(h => keyOf(h.name) === key).length;
      era.criticalEvent = `${era.name}·第${ordinal}次转折`;
      era.criticalSteps = 0;
      updates.push(`「${era.name}」未决，派生后续「${era.criticalEvent}」`);
    } else {
      active.delete(key);
      updates.push(`「${era.name}」${VERDICT_LABEL[verdict]}，${result.summary}`);
    }
  }
  // 兼容老档已达临界却缺事件名的记录。空回包可修复名称，不代表事件有了新进展。
  for (const [key, era] of active) {
    if (era.pct < CRITICAL_AT || era.criticalEvent) continue;
    const proposal = rows.find(r => r.key === key && !r.row.remove && !r.row['移除'] && criticalName(r.row));
    const criticalEvent = criticalName(proposal?.row) || defaultCriticalName(era);
    active.set(key, { ...era, phase: '临界', criticalEvent, criticalSteps: 0 });
    updates.push(`「${era.name}」达临界，派生临界事件「${criticalEvent}」`);
  }
  return {
    eras: seen.size || updates.length ? mergeRelated([...active.values()], protectedNames, updates) : eras,
    history: outcomes.length ? [...outcomes.reverse(), ...history] : history,
    updates,
  };
}

/** 历史按新到旧完整存档，模型只读最近结局，避免跨世界游玩时提示词无界增长。 */
export function serializeEraHistory(history: EraOutcome[]): string {
  if (!history.length) return '';
  return '【近期时代裁决（新到旧，后续需承接）】\n' + history.slice(0, 5).map(h =>
    `- ${h.date || '第' + h.turn + '回合'} 「${h.name}」${VERDICT_LABEL[h.verdict]} · ${h.criticalEvent} · ${h.summary}`
  ).join('\n');
}
