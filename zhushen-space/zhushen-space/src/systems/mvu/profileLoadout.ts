import { mvuNumericInput } from './limits';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import { isLockedKey, lkCharSkill, lkCharTrait, lkNpcField, useLocks } from '../../store/lockStore';
import { check, keyOf, line, plain, rows, type Data } from './castFields';
import { shortEffect, type DetailReport } from './detailLength';
import { itemKey } from './inventory';
import { baselineOptions } from './loadoutDefaults';
import { loadoutContext, planLoadoutAdditions } from './loadoutAdditions';
import { deficits, isGear, labels, loadoutCounts, loadoutKey, minimumGroups, targets } from './loadoutMinimum';

type Context = ReturnType<typeof loadoutContext>;
type Group = typeof minimumGroups[number];
function gaps({ old, npc }: Context) {
  return deficits(loadoutCounts(old.新增物品, old.新增技能, old.新增天赋), npc.mvuLoadoutReady);
}

export function minimumPrompt(id: string, paths: Set<string>, satisfied: Set<string>): Data {
  const s = loadoutContext(id, {}), need = gaps(s);
  const result: Data = {}, missing: Data = {};
  for (const k of minimumGroups) {
    if (!s.writable.includes(k)) continue;
    const path = '/在场NPC/' + id + '/' + k + '/-';
    if (!need[k]) { satisfied.add(path); continue; }
    paths.add(path);
    missing[loadoutKey(k)] = need[k];
    result['_已有' + loadoutKey(k)] = s.old[k]
      .filter(it => k !== '新增物品' || ('category' in it && isGear(it.category)))
      .map(it => plain(it.name));
    result[k] = [];
  }
  return Object.keys(missing).length ? { _职业: plain(s.npc.profession), _阶位: plain(s.npc.realm), _尚缺: missing, ...result } : {};
}

export function minimumReport() {
  return { generated: 0, local: 0, completed: 0, missing: [] as string[] };
}

function missingReason(s: Context, left: ReturnType<typeof gaps>) {
  const reasons = minimumGroups.filter(k => left[k]).map(k =>
    labels[targets[k]] + '缺' + left[k] + (s.writable.includes(k) ? '（无可用的不同条目）' : '（已锁定）'));
  return reasons.length ? s.npc.name.split('|')[0] + ' · ' + reasons.join('、') : undefined;
}

// 使用已规划的新人编号。校验、去重和职业候选全部在预览阶段完成，返回的函数才会写入。
export function planMinimum(id: string, row: Data, story: string, report: ReturnType<typeof minimumReport>,
  detail: DetailReport, staged?: NpcRecord) {
  const s = loadoutContext(id, {}, staged), need = gaps(s);
  const localNames: string[] = [];
  const used = new Set(Object.values(s.old).flatMap(list => list.map(it => keyOf(it.name))));
  const gearNames = new Set(s.old.新增物品.map(it => itemKey(it.name)));
  const additions: Data = {};
  let options: ReturnType<typeof baselineOptions> | undefined;
  function take(k: Group, candidates: Data[], source: 'generated' | 'local') {
    for (const entry of candidates) {
      if (!need[k]) break;
      const name = line(entry.名称, loadoutKey(k) + '名称', 80), key = keyOf(name);
      if (used.has(key)) continue;
      if (k === '新增物品') {
        check(isGear(entry.类型), '补全档案仅接受装备');
        // 补档每个条目对应一件装备，不能把多件静默折成一件。
        if (entry.数量 !== undefined) {
          check(mvuNumericInput(entry.数量) === 1, '补全档案每条只能添加一件装备');
          entry.数量 = 1;
        }
        if (gearNames.has(itemKey(name))) continue;
      } else {
        const lock = k === '新增技能' ? lkCharSkill : lkCharTrait;
        if (useLocks.getState().locksWithPrefix(lock(id, name, '')).length) continue;
      }
      const short = shortEffect(k, entry);
      if (short) {
        // 仅将合法但过短的条目留给职业候选。无效字段、槽位冲突等仍按原规则报错。
        planLoadoutAdditions({ [k]: [entry] }, loadoutContext(id, {}, staged), story);
        check(source !== 'local', '职业候选未达到字数要求');
        detail.skipped.push(s.npc.name.split('|')[0] + ' · ' + short);
        continue;
      }
      if (k === '新增物品') gearNames.add(itemKey(name));
      used.add(key);
      const list = (additions[k] ??= []) as Data[];
      list.push(entry);
      need[k]--;
      if (source === 'local') localNames.push(labels[targets[k]] + '「' + name + '」');
      report[source]++;
    }
  }
  for (const k of minimumGroups) {
    if (s.writable.includes(k) && need[k] && Object.hasOwn(row, k)) take(k, rows(row[k], loadoutKey(k)), 'generated');
  }
  for (const k of minimumGroups) {
    if (!s.writable.includes(k) || !need[k]) continue;
    options ??= baselineOptions(s.npc);
    take(k, options[k], 'local');
  }
  const write = Object.keys(additions).length ? planLoadoutAdditions(additions, s, story).apply : undefined;
  return {
    missing: missingReason(s, need),
    summary: localNames.length ? s.npc.name.split('|')[0] + '（' + id + '） · 本地补齐 ' + localNames.join('、') : undefined,
    apply() {
      write?.();
      const live = loadoutContext(id, {}), remaining = gaps(live);
      const ready = { ...live.npc.mvuLoadoutReady };
      for (const k of minimumGroups) if (live.writable.includes(k) && !remaining[k]) ready[targets[k]] = true;
      if (!isLockedKey(lkNpcField(id, 'mvuLoadoutReady')) && minimumGroups.some(k =>
        ready[targets[k]] && !live.npc.mvuLoadoutReady?.[targets[k]])) {
        useNpc.getState().upsertNpc(id, { mvuLoadoutReady: ready });
        const saved = useNpc.getState().npcs[id]?.mvuLoadoutReady;
        check(minimumGroups.every(k => !ready[targets[k]] || saved?.[targets[k]]), '人物基础装备和能力的补齐标记未保存');
      }
      reportMinimum(id, report);
    },
  };
}

export function reportMinimum(id: string, report: ReturnType<typeof minimumReport>) {
  const s = loadoutContext(id, {}), missing = missingReason(s, gaps(s));
  if (missing) report.missing.push(missing);
  else report.completed++;
}
