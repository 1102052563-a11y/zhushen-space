import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { sanitizeWeatherCss } from '../weatherFx';
import { statusClockMinutes, statusClockShift } from '../gameClock';
import { expireStatuses } from '../statusCommands';
import { isHomeWorld } from '../worldScope';
import { checkTime } from './game';
import type { planArrival } from './arrival';
import { change, check, int, list, record, same, show, text, type Apply, type Data } from './worldValidation';

function worldView() {
  const m = useMisc.getState();
  return {
    杂项: {
      轮回历: show(m.paradiseTime), _世界阶位: show(m.worldTier), _累计回合: m.turnCount,
      契约者人数: m.contractors.count, 契约者动向: show(m.contractors.note), 真相: m.truths.map(show),
      天气特效: m.weatherFxKey && m.weatherFxKey === m.weather ? show(m.weatherFxCss) : '',
    },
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
    const time = home && clock !== m.worldTime ? clock : patch.轮回历;
    if (home && clock !== m.worldTime && '轮回历' in patch) check(clock === patch.轮回历, '乐园中两个时间应一致');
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

/** 只结算当前世界杂项、入场与计时。其他系统的存档由原面板维护。 */
export function planWorld(before: Data, after: Data, _narrative: string, worldTime?: string,
  arrival?: ReturnType<typeof planArrival>): Apply {
  const m = useMisc.getState();
  const current = worldView();
  same(current, before);
  const origin = before.杂项 && typeof before.杂项 === 'object' ? origins.get(before.杂项) : undefined;
  check(!origin || (origin.world === m.worldName && origin.boundary === m.lastWorldSettleAt &&
    origin.revision === m.worldRevision), '杂项所属世界或版本已变化');
  const next = record(after, Object.keys(current));
  const steps: Apply[] = [];
  planMisc(current.杂项, next.杂项, steps, worldTime, !!arrival);
  return () => {
    const now = useMisc.getState();
    check(now.worldTime === (worldTime ?? m.worldTime) && now.worldName === m.worldName &&
      now.worldRevision === m.worldRevision && now.turnCount === m.turnCount &&
      now.lastWorldSettleAt === m.lastWorldSettleAt && now.paradiseTime === m.paradiseTime &&
      now.contractors === m.contractors && now.truths === m.truths, '世界进度已变化');
    arrival?.apply();
    now.bumpWorldRevision();
    const tier = usePlayer.getState().profile.tier;
    if (!arrival && now.worldName && !isHomeWorld(now.worldName) && !now.worldTier && tier) now.setWorldTier(tier);
    for (const apply of steps) apply();
    const shift = statusClockShift(m, useMisc.getState(), !!arrival);
    expireStatuses(undefined, statusClockMinutes(now.worldTime, now.paradiseTime), shift);
  };
}
