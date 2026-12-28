import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useCalendar } from '../../store/calendarStore';
import { useCanonRoute } from '../../store/canonRouteStore';
import { useMisc } from '../../store/miscStore';
import { seedEconomy } from '../economy';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildMvuGameData, planMvuGameChanges } from './game';
import { buildWorld, planWorld } from './world';

const misc = useMisc.getState();
const station = useCanonRoute.getState();
const calendar = useCalendar.getState();
const now = '第1天 10:00';
const future = '第1天 11:30';
const literal = '你成功登上了雪山之巅。';
const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
const add = (path: string, value: unknown) => ({ op: 'insert', path: path + '/-', value });
function plan(ops: object[], worldTime?: string) {
  const {data} = buildWorld();
  const after = parseMvuReply(literal + '<UpdateVariable><Analysis>Events</Analysis><JSONPatch>' + JSON.stringify(ops) +
    '</JSONPatch></UpdateVariable>', data);
  return planWorld(data, after, literal, worldTime);
}
function apply(ops: object[], worldTime?: string) {
  runStateTransaction('杂项', plan(ops, worldTime));
}

beforeEach(() => {
  useMisc.setState({ worldTime: now, paradiseTime: now, worldName: '雪山', worldTier: '一阶', turnCount: 8,
    worldRevision: 2, weather: '极光', worldEvents: [], rumors: [], settings: { ...misc.settings, enabled: true } });
});
afterEach(() => {
  useMisc.setState(misc, true);
  useCalendar.setState(calendar, true);
  useCanonRoute.setState(station, true);
});

describe('杂项按 MVU 更新', () => {
  it('正文先更新时间、天气、当地币，再落杂项', () => {
    useMisc.setState({ localCurrency: 0, localCurrencyName: '' });
    const { data } = buildMvuGameData();
    const next = structuredClone(data);
    next.世界 = { ...data.世界 as object, 时间:future,天气:'大雪',当地货币名:'铜币',当地货币:80 };
    const game = planMvuGameChanges(data,next);
    const world = plan([set('/杂项/轮回历',future)],future);
    runStateTransaction('正文',()=>{ game.apply(); world(); });
    expect(useMisc.getState()).toMatchObject({worldTime:future,paradiseTime:future,weather:'大雪',
      localCurrencyName:'铜币',localCurrency:80,worldRevision:3,worldEvents:[]});
  });

  it('规则可解析，轮回历、人口、真相、天气特效共用一次事务', () => {
    const {rules} = buildWorld();
    expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.杂项');
    const css = '.sky{background:linear-gradient(#234,#345)}';
    const apply = plan([set('/杂项/轮回历', future), set('/杂项/契约者人数', 12), set('/杂项/契约者动向', '山脚驻扎'),
      add('/杂项/真相', '雪山封闭'), set('/杂项/天气特效', css)]);
    runStateTransaction('杂项', apply);
    expect(useMisc.getState()).toMatchObject({ paradiseTime: future, worldTime: now, contractors: { count: 12, note: '山脚驻扎' },
      truths: ['雪山封闭'], weatherFxKey: '极光', weatherFxCss: css, worldRevision: 3 });
    expect(apply).toThrow();
  });

  it('任务世界的 CSS 随当轮天气写入，子选择器在下轮快照中保持原样', () => {
    const css = '.wfx-ai>span:nth-child(2){background:linear-gradient(#123,#456)}';
    const { data } = buildMvuGameData();
    const next = structuredClone(data);
    next.世界 = { ...data.世界 as object, 天气: '大雪' };
    const game = planMvuGameChanges(data, next);
    const world = plan([set('/杂项/天气特效', css)]);
    runStateTransaction('正文', () => { game.apply(); world(); });
    expect(useMisc.getState()).toMatchObject({ weather: '大雪', weatherFxKey: '大雪', weatherFxCss: css });
    expect(buildWorld().data.杂项).toMatchObject({ 天气特效: css });
    expect(buildWorld().rules).toContain('/世界/天气');
    expect(buildWorld().rules).toContain('/杂项/天气特效');
    useMisc.getState().setWeather('风沙');
    expect(useMisc.getState()).toMatchObject({ weather: '风沙', weatherFxKey: '', weatherFxCss: '' });
  });

  it('乐园内双时钟同步，不允许两个时刻冲突或倒退', () => {
    useMisc.setState({worldName:'轮回乐园'});
    expect(() => plan([set('/杂项/轮回历', future)], '第1天 11:00')).toThrow();
    expect(() => plan([set('/杂项/轮回历', '第1天 09:00')])).toThrow();
    apply([set('/杂项/轮回历', future)]);
    expect(useMisc.getState()).toMatchObject({worldTime:future,paradiseTime:future});
  });

  it('有旧档时只发送杂项，不读取或改写已移除模块', () => {
    useMisc.getState().addWorldEvent({ time: now, location: '山脚', desc: '山门封锁' });
    useMisc.getState().addRumor({ name:'雪怪', impact:'文化烙印', node:{told:'有雪怪出没'} });
    useMisc.setState({ economy: seedEconomy({ worldName: '雪山', turn: 2 }) });
    useCalendar.getState().upsert({ name:'冬祭', month:1, day:12 });
    useCanonRoute.getState().setEnabled(true);
    const retained = () => {
      const { worldEvents, rumors, economy } = useMisc.getState();
      return { worldEvents, rumors, economy, days: useCalendar.getState().items,
        divergence: useCanonRoute.getState().divergence };
    };
    const original = structuredClone(retained());
    const { data, rules } = buildWorld();
    expect(Object.keys(data)).toEqual(['杂项']);
    expect(rules).not.toMatch(/世界历|世界事件|传闻|经济|原著路线|剧情弧/);
    expect(JSON.stringify(data)).not.toMatch(/山门封锁|雪怪|冬祭/);
    apply([set('/杂项/轮回历', future)]);
    expect(retained()).toEqual(original);
    expect(useMisc.getState().paradiseTime).toBe(future);
  });

  it('精简版不为旧档生成经济表，外部日历编辑不阻止本轮杂项结算', () => {
    useMisc.setState({ economy: null });
    const write = plan([set('/杂项/契约者人数', 3)]);
    useCalendar.getState().upsert({ name:'冬祭', month:1, day:12 });
    write();
    expect(useMisc.getState()).toMatchObject({ economy: null, contractors: { count: 3 } });
    expect(useCalendar.getState().items[0].name).toBe('冬祭');
  });

  it.each(['世界历', '世界事件', '传闻', '经济', '原著路线', '剧情弧'])('不接收旧路径和整表插入 %s', group => {
    expect(() => plan([add('/' + group, {})])).toThrow();
    expect(() => plan([add('/新增' + group, {})])).toThrow();
    const { data } = buildWorld();
    expect(() => planWorld(data, { ...data, [group]: {} }, literal)).toThrow();
  });

  it('错误条目、跨世界与事务失败都不留下半批写入', () => {
    for (const bad of [set('/杂项/天气特效','url(http://example.org)'),
      set('/杂项/契约者人数', '未知'), set('/杂项/真相', ['非法\n指令'])]) {
      expect(() => plan([set('/杂项/轮回历', future), bad])).toThrow();
    }
    const stale = plan([set('/杂项/契约者人数', 8)]);
    useMisc.setState({worldName:'海岛'});
    expect(stale).toThrow();
    const write = plan([set('/杂项/轮回历', future), add('/杂项/真相', '海岛有雪')]);
    expect(() => runStateTransaction('回滚',()=>{write();throw Error('失败');})).toThrow('失败');
    expect(useMisc.getState()).toMatchObject({worldRevision:2,paradiseTime:now,truths:[]});
  });
});
