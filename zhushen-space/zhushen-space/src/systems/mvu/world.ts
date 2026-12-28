import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useCalendar } from '../../store/calendarStore';
import { useArc } from '../../store/arcStore';
import { useCanonRoute } from '../../store/canonRouteStore';
import { CANON_STATIONS } from '../../data/canonRoute';
import { ECON_EVENT_CAP, PHASES, SUPPLY, TREND, seedEconomy, stepIndex, type Economy } from '../economy';
import { applyMiscCommands } from '../miscParser';
import { sanitizeWeatherCss } from '../weatherFx';
import { reconcileWorldEvents } from '../worldEvolutionSettlement';
import { isHomeWorld, sameWorld } from '../worldScope';
import { statusClockMinutes, statusClockShift } from '../gameClock';
import { captureStatusTimers, expireStatuses } from '../statusCommands';
import { checkTime } from './game';
import type { planArrival } from './arrival';
import { lifeRules, lifeView, planLife } from './worldLife';
import { change, check, int, list, pick, record, same, show, text, type Apply, type Data } from './worldValidation';

const calendarFields = ['名称', '类型', '月', '日', '持续天数', '显示日期', '备注'];
const calendarKinds = ['festival', 'birthday', 'anniversary', 'custom'] as const;
const calendarName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// 旧档在加入经济系统前已进入任务世界时，没有执行过 worldEntry 的初始化。
// 预览只生成相同的确定性初值；等这一批变量全部通过校验才落库。
function currentEconomy() {
  const { economy, worldName, turnCount } = useMisc.getState();
  if (!worldName.trim() || isHomeWorld(worldName)) return;
  if (economy?.worldName && !sameWorld(economy.worldName, worldName)) return;
  if (!economy) return seedEconomy({ worldName, turn: turnCount });
  const seed = seedEconomy({ worldName, turn: turnCount });
  const omitted = seed.commodities.filter(c => !economy.commodities.some(item => item.key === c.key));
  if (!omitted.length) return economy;
  return { ...economy, commodities: [...economy.commodities, ...omitted] };
}

function economyView(ec: Economy) {
  return {
    _世界: show(ec.worldName), _物价指数: ec.index, _更新回合: ec.updatedTurn,
    相位: ec.phase, 说明: show(ec.phaseNote),
    大宗: Object.fromEntries(ec.commodities.map(c => [c.key, {
      供需: c.supply, 趋势: c.trend, 行情: show(c.note), 影响因素: show(c.driver),
    }])),
    经济事件: ec.events.map(e => ({ 名称: show(e.name), 描述: show(e.desc), 态势: e.stage })),
  };
}

function worldView() {
  const m = useMisc.getState();
  const events = lifeView();
  const calendar = useCalendar.getState().items.filter(d => d.id && (!d.world || sameWorld(d.world, m.worldName)));
  const canon = useCanonRoute.getState();
  const station = canon.enabled ? CANON_STATIONS[canon.stationIndex] : undefined;
  const current = station && canon.stations[station.id];
  const arc = useArc.getState();
  const beat = arc.active ? arc.beats.find(b => b.status === 'active') : undefined;
  const next = beat && arc.beats.find(b => b.idx === beat.idx + 1);
  const economy = currentEconomy();
  return {
    杂项: {
      轮回历: show(m.paradiseTime), _世界阶位: show(m.worldTier), _累计回合: m.turnCount,
      契约者人数: m.contractors.count, 契约者动向: show(m.contractors.note), 真相: m.truths.map(show),
      天气特效: m.weatherFxKey && m.weatherFxKey === m.weather ? show(m.weatherFxCss) : '',
    },
    ...events,
    经济: economy ? economyView(economy) : {},
    世界历: Object.fromEntries(calendar.map(d => [d.id, {
      名称: show(d.name), 类型: d.type, 月: d.month, 日: d.day, 持续天数: d.days, 显示日期: show(d.displayDate),
      备注: show(d.note), _世界: show(d.world), 移除: false,
    }])),
    新增世界历: [],
    原著路线: station ? {
      _本站: show(station.name), _阶段上限: Math.max(1, station.suxiao.track.length),
      阶段: canon.worldPhase, 偏差度: canon.divergence, 苏晓状态: canon.suxiao.state, 动向: show(canon.suxiao.note),
      _脱轨位置: show(canon.suxiao.derailedAt), _人物编号: show(canon.suxiao.npcId),
      _玩家任务关系: show(current?.questRelation), _已相遇: (current?.encounters ?? []).map(show),
      _已达成: (current?.checklist ?? []).map(show),
      _可达成: [...(station.world.sideMissions ?? []), ...(station.world.triggerQuests ?? [])]
        .filter(x => !current?.checklist?.includes(x)).map(show),
      相遇: '', 达成: [],
    } : {},
    剧情弧: beat ? {
      _标题: show(arc.title), _贯穿线: show(arc.throughline), _难度: arc.difficulty, _红线: show(arc.redlines),
      _当前拍: beat.idx, _本拍目标: show(beat.goal), _下一拍目标: show(next?.goal),
      完成本拍: false, 触碰红线: false, 证据: '', 下一拍指引: '',
    } : {},
  };
}

const origins = new WeakMap<object, { world: string; boundary: number; revision: number }>();
export function buildWorld(_input = ''): { data: Data; rules: string } {
  const m = useMisc.getState();
  const data = worldView();
  origins.set(data.杂项, { world: m.worldName, boundary: m.lastWorldSettleAt, revision: m.worldRevision });
  const rules = [
    '  杂项:',
    '    type: object',
    '    check:',
    '      - 轮回历按剧情推进且不倒退，保留日期和原历法。身处乐园时轮回历和世界时间一致。契约者人数为本世界其余契约者的非负整数，动向简述相应变化。世界阶位与回合只读。',
    '      - 真相只记录已确认的硬事实，数组最多 12 条。仅奇异天气可选填天气特效，限 4000 字符的单行纯 CSS，禁止外链或脚本。',
    lifeRules,
    '  世界历:',
    '    type: object',
    '    check:',
    '      - 只维护当前世界与跨世界纪念日。按编号改单项，确认作废才将移除设为 true。',
    '      - insert /世界历/- 必填名称、月、日。可选类型（festival、birthday、anniversary、custom）、持续天数、显示日期、备注、跨世界（布尔值，默认 false）。同名同世界只更新一次。',
    '      - 首次填明实际类型、持续天数、当地历法及纪念缘由，只有明确适用于其他世界才跨世界。示例 {"名称":"冬祭","类型":"festival","月":1,"日":12,"持续天数":3,"显示日期":"一月十二日","备注":"纪念开山先民"}',
    '  经济:',
    '    type: object',
    '    check:',
    '      - 已有经济表时可改相位（繁荣、复苏、衰退、萧条）、说明。大宗按品类改供需（紧缺、平稳、过剩）、趋势（↑、→、↓）、行情、影响因素。物价指数由前端计算。',
    '      - 经济事件最多 3 条，各含名称、描述、态势（酝酿、推进中、趋稳、消退、转折）。',
    ...('_本站' in data.原著路线 ? [
      '  原著路线:',
      '    check:',
      '      - 阶段只向前，一轮不超过两阶段且不超过本站上限。偏差度为 0 至 100 的整数。苏晓状态为 on-track、derailed、allied 或 dead。动向写简述，相遇写本轮事实。达成数组只追加实际完成的可达成条目原文。',
    ] : ['  原著路线:', '    check:', '      - 当前无有效原著站点，此组只读。']),
    ...('_当前拍' in data.剧情弧 ? [
      '  剧情弧:',
      '    check:',
      '      - 只有本拍目标达成或触碰红线才将对应布尔值改为 true，证据可省略。完成本拍时可附下一拍指引，不要泄露幕后内容。',
    ] : ['  剧情弧:', '    check:', '      - 当前没有活动剧情拍，此组只读。']),
  ].join('\n');
  return { data, rules };
}

type View = ReturnType<typeof worldView>;

function planMisc(prev: View['杂项'], value: unknown, steps: Apply[], worldTime?: string, entering = false) {
  const m = useMisc.getState();
  const patch = change(prev, value, ['轮回历', '契约者人数', '契约者动向', '真相', '天气特效']);
  const clock = worldTime ?? m.worldTime;
  const home = !entering && isHomeWorld(m.worldName);
  if ('轮回历' in patch || (home && clock !== m.worldTime)) {
    if (home && clock !== m.worldTime && '轮回历' in patch) check(clock === patch.轮回历, '乐园时钟冲突');
    const time = home && clock !== m.worldTime ? clock : patch.轮回历;
    checkTime(m.paradiseTime, time);
    steps.push(() => m.setTime({ paradiseTime: time, ...(home ? { worldTime: time } : {}) }));
  }
  if ('契约者人数' in patch || '契约者动向' in patch) {
    const count = '契约者人数' in patch ? int(patch.契约者人数, 0, Number.MAX_SAFE_INTEGER, '契约者人数') : m.contractors.count;
    const note = '契约者动向' in patch ? text(patch.契约者动向, 320) : undefined;
    steps.push(() => m.setContractors(count, note));
  }
  if ('真相' in patch) {
    const truths = [...new Set(list(patch.真相).map(v => text(v, 512)))].slice(0, 12);
    steps.push(() => m.setTruths(truths));
  }
  if ('天气特效' in patch) {
    const css = patch.天气特效;
    check(typeof css === 'string' && css === sanitizeWeatherCss(css) &&
      !/[\p{Cc}\p{Cf}<>\\]|(?:url|image-set|expression)\s*\(|@import|\/\*/iu.test(css), '天气特效只允许安全的纯 CSS');
    steps.push(() => m.setWeatherFx(useMisc.getState().weather, css));
  }
}

function planCalendar(prev: View['世界历'], next: Data, steps: Apply[], targetWorld?: string) {
  const c = useCalendar.getState();
  const world = targetWorld ?? useMisc.getState().worldName;
  const entries = record(next.世界历, Object.keys(prev));
  const names = new Set<string>();
  function item(row: Data, owner: string) {
    const name = text(row.名称, 40);
    const key = owner + '|' + calendarName(name);
    check(!names.has(key), '同世界的纪念日名称重复');
    names.add(key);
    return {
      name, month: int(row.月, 1, 12, name + '月份'), day: int(row.日, 1, 31, name + '日期'), world: owner,
      type: row.类型 === undefined ? 'custom' as const : pick(row.类型, calendarKinds),
      days: row.持续天数 === undefined ? 1 : int(row.持续天数, 1, 366, name + '持续天数'),
      displayDate: text(row.显示日期, 20, true), note: text(row.备注, 80, true),
    };
  }
  for (const [id, old] of Object.entries(prev)) {
    const patch = change(old, entries[id], [...calendarFields, '移除']);
    if (!Object.keys(patch).length) {
      names.add(old._世界 + '|' + calendarName(old.名称));
      continue;
    }
    check(c.items.filter(i => i.id === id).length === 1, '世界历编号重复');
    if ('移除' in patch) {
      check(patch.移除 === true && Object.keys(patch).length === 1, '移除世界历不能同时修改');
      steps.push(() => c.remove(id));
    } else {
      const replacement = item({ ...old, ...patch }, old._世界);
      steps.push(() => c.upsert(replacement, id));
    }
  }
  for (const added of list(next.新增世界历)) {
    const row = record(added, ['名称', '月', '日'], [...calendarFields, '跨世界']);
    check(row.跨世界 === undefined || typeof row.跨世界 === 'boolean', '跨世界须为布尔值');
    const value = item(row, row.跨世界 || isHomeWorld(world) ? '' : world);
    steps.push(() => c.upsert(value));
  }
}

function planEconomy(prev: View['经济'], next: unknown, steps: Apply[]) {
  const m = useMisc.getState();
  const ec = currentEconomy();
  if (!ec || !('相位' in prev)) { same(prev, next); return; }
  const v = change(prev, next, ['相位', '说明', '大宗', '经济事件']);
  const patch: Partial<Economy> = {};
  if ('相位' in v) patch.phase = pick(v.相位, PHASES);
  if ('说明' in v) patch.phaseNote = text(v.说明, 60, true);
  if ('大宗' in v) {
    const old = economyView(ec).大宗;
    const raw = record(v.大宗, Object.keys(old));
    patch.commodities = ec.commodities.map(c => {
      const changes = change(old[c.key], raw[c.key], ['供需', '趋势', '行情', '影响因素']);
      return {
        ...c, ...('供需' in changes ? { supply: pick(changes.供需, SUPPLY) } : {}),
        ...('趋势' in changes ? { trend: pick(changes.趋势, TREND) } : {}),
        ...('行情' in changes ? { note: text(changes.行情, 40, true) } : {}),
        ...('影响因素' in changes ? { driver: text(changes.影响因素, 40, true) } : {}),
      };
    });
  }
  if ('经济事件' in v) patch.events = list(v.经济事件).slice(0, ECON_EVENT_CAP).map(row => {
    const e = record(row, ['名称', '描述', '态势']);
    return { name: text(e.名称, 24), desc: text(e.描述, 80), stage: pick(e.态势, ['酝酿', '推进中', '趋稳', '消退', '转折']) };
  });
  if (ec.updatedTurn !== m.turnCount) {
    patch.index = stepIndex(ec.index, patch.phase ?? ec.phase, m.turnCount, ec.worldName || 'w');
    patch.updatedTurn = m.turnCount;
  }
  if (m.economy !== ec) steps.push(() => m.setEconomy({ ...ec, ...patch }));
  else if (Object.keys(patch).length) steps.push(() => m.patchEconomy(patch));
}

function planCanon(prev: View['原著路线'], value: unknown, steps: Apply[]) {
  if (!prev._阶段上限 || !prev._可达成) { same(prev, value); return; }
  const canon = useCanonRoute.getState();
  const v = change(prev, value, ['阶段', '偏差度', '苏晓状态', '动向', '相遇', '达成']);
  const lines: string[] = [];
  if ('阶段' in v) {
    const high = Math.min(canon.worldPhase + 2, prev._阶段上限);
    const phase = int(v.阶段, Math.min(canon.worldPhase + 1, high), high, '原著路线阶段');
    if (phase > canon.worldPhase) lines.push('canonPhase(' + phase + ')');
  }
  if ('偏差度' in v) lines.push('canonDivergence(' + int(v.偏差度, 0, 100, '偏差度') + ')');
  if ('苏晓状态' in v || '动向' in v) {
    const state = '苏晓状态' in v ? pick(v.苏晓状态, ['on-track', 'derailed', 'allied', 'dead']) : prev.苏晓状态;
    const note = text(v.动向, 120, true);
    lines.push('canonSuxiao("' + state + '", "' + note + '")');
  }
  if ('相遇' in v) lines.push('canonEncounter("' + text(v.相遇, 80) + '")');
  const done = new Set<string>();
  if ('达成' in v) for (const raw of list(v.达成)) {
    const entry = text(raw, 1024);
    check(prev._可达成.includes(entry), '原著收集条目不存在');
    if (done.has(entry)) continue;
    done.add(entry);
    lines.push('canonChecklist("' + entry + '")');
  }
  if (lines.length) steps.push(() => {
    check(useCanonRoute.getState() === canon, '原著进度已经变化');
    check(applyMiscCommands(lines.join('\n'), { domain: 'world' }) === lines.length, '原著路线更新失败');
  });
}

function planArc(prev: View['剧情弧'], next: unknown, steps: Apply[]) {
  if (!('_当前拍' in prev)) { same(prev, next); return; }
  const arc = useArc.getState();
  const v = change(prev, next, ['完成本拍', '触碰红线', '证据', '下一拍指引']);
  if (!Object.keys(v).length) return;
  check((v.完成本拍 === true && !('触碰红线' in v)) || (v.触碰红线 === true && !('完成本拍' in v)), '剧情弧判定冲突');
  const quote = text(v.证据, 320, true);
  const hint = text(v.下一拍指引, 512, true);
  steps.push(() => {
    check(useArc.getState() === arc, '剧情弧已改变');
    if (v.触碰红线) arc.exitArc('触碰红线，弧线自动退出' + (quote ? '：' + quote : ''));
    else {
      const idx = arc.advanceBeat('第 ' + prev._当前拍 + ' 拍完成' + (quote ? '，' + quote : ''), useMisc.getState().turnCount || undefined);
      if (idx > 0 && hint) arc.setBeatInstruction(idx, hint);
    }
  });
}

/** 只接收经过严格解析的结构化数据。与主角、任务等共用外层正文事务，最后按原流程计算物价与传闻。 */
export function planWorld(before: Data, after: Data, _narrative: string, worldTime?: string,
  arrival?: ReturnType<typeof planArrival>): Apply {
  const m = useMisc.getState();
  const originalTimers = arrival || worldTime != null && worldTime !== m.worldTime ? captureStatusTimers() : undefined;
  const current = worldView();
  same(current, before);
  const origin = before.杂项 && typeof before.杂项 === 'object' ? origins.get(before.杂项) : undefined;
  check(!origin || (origin.world === m.worldName && origin.boundary === m.lastWorldSettleAt &&
    origin.revision === m.worldRevision), '杂项所属世界或版本已变化');
  const next = record(after, Object.keys(current));
  const steps: Apply[] = [];
  planMisc(current.杂项, next.杂项, steps, worldTime, !!arrival);
  planLife(current, next, steps);
  planCalendar(current.世界历, next, steps, arrival?.entry.worldName);
  planEconomy(current.经济, next.经济, steps);
  planCanon(current.原著路线, next.原著路线, steps);
  planArc(current.剧情弧, next.剧情弧, steps);
  const calendar = useCalendar.getState().items;
  return () => {
    const now = useMisc.getState();
    check(now.worldTime === (worldTime ?? m.worldTime) && now.worldName === m.worldName &&
      now.worldRevision === m.worldRevision && now.turnCount === m.turnCount &&
      now.lastWorldSettleAt === m.lastWorldSettleAt && now.paradiseTime === m.paradiseTime &&
      now.contractors === m.contractors && now.truths === m.truths && now.economy === m.economy &&
      now.rumors === m.rumors && useCalendar.getState().items === calendar,
    '世界进度已变化');
    // 同一批新任务可能已消费待派生事件，只放行该处的派生标记。
    if (now.worldEvents !== m.worldEvents) {
      check(now.worldEvents.length === m.worldEvents.length && now.worldEvents.every((e, i) => {
        const prev = m.worldEvents[i];
        return e === prev || (e.derivedAt && !prev.derivedAt && prev.outcome === 'derived' &&
          JSON.stringify({ ...e, derivedAt: undefined }) === JSON.stringify(prev));
      }), '世界事件已变化');
    }
    if (arrival) {
      arrival.apply();
      useMisc.getState().setEconomy(seedEconomy({ worldName: arrival.entry.worldName, turn: now.turnCount }));
    }
    now.bumpWorldRevision();
    const tier = usePlayer.getState().profile.tier;
    if (!arrival && now.worldName && !isHomeWorld(now.worldName) && !now.worldTier && tier) now.setWorldTier(tier);
    for (const apply of steps) apply();
    reconcileWorldEvents();
    const live = useMisc.getState();
    if (arrival || live.worldTime !== m.worldTime || live.paradiseTime !== m.paradiseTime) {
      const shift = statusClockShift(m, live, !!arrival);
      expireStatuses(undefined, statusClockMinutes(m.worldTime, m.paradiseTime), shift, originalTimers);
    }
  };
}
