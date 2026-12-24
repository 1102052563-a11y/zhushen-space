import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useArc } from '../../store/arcStore';
import { useCalendar } from '../../store/calendarStore';
import { useCanonRoute } from '../../store/canonRouteStore';
import { useMisc } from '../../store/miscStore';
import { seedEconomy, stepIndex } from '../economy';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildMvuGameData, planMvuGameChanges } from './game';
import { buildQuests, planQuests } from './quests';
import { buildWorld, planWorld } from './world';

const misc = useMisc.getState();
const station = useCanonRoute.getState();
const calendar = useCalendar.getState();
const arc = useArc.getState();
const now = '第1天 10:00';
const future = '第1天 11:30';
const literal = '你成功登上了雪山之巅。';
const event = { 名称: '山门封锁', 地点: '山门', 描述: '大雪封山', 范围: 'region', 参与角色: '卫队', 结算条件: '山雪消融', 到期: '第2天 10:00', 知情者: '村长' };
const rumor = { 名称: '雪妖', 影响力: '局部焦点', 流传范围: '镇上', 流传版本: '雪中有怪兽', 真相: '暗中护送', 偏差: '误把护卫当怪物', 诱因: '雾气', 时效: '第3天 10:00' };
const feast = { 名称: '冬祭', 月: 1, 日: 12, 类型: 'festival', 持续天数: 3, 显示日期: '一月十二日', 备注: '祈求来年丰收' };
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
  useArc.setState(arc, true);
});

describe('杂项按 MVU 更新', () => {
  it('首建样例可在同一回合提交，事件与传闻不能靠全角或标点变体重复建档', () => {
    const rows = [...buildWorld().rules.matchAll(/示例 (\{.+\})$/gm)].map(m => JSON.parse(m[1]));
    expect(rows).toHaveLength(3);
    apply([add('/新增世界事件', rows[0]), add('/新增传闻', rows[1]), add('/新增世界历', rows[2])]);
    expect(useMisc.getState().worldEvents[0]).toMatchObject({ name: '山门封锁', actors: '守门卫队', time: now });
    expect(useMisc.getState().rumors[0]).toMatchObject({ name: '雪妖出没', scope: '城北集市' });
    expect(() => plan([add('/新增世界事件', { ...event, 名称: '山门·封锁' })])).toThrow('重复');
    expect(() => plan([add('/新增传闻', { ...rumor, 名称: '雪妖 出没' })])).toThrow('重复');
    expect(() => plan([add('/新增世界事件', event), set('/世界事件/W_1/名称', '雪灾')])).toThrow('重复');
  });
  it('正文先更新时间、天气、当地币，再落杂项，新增事件沿用推进后的时间', () => {
    useMisc.setState({ localCurrency: 0, localCurrencyName: '' });
    const { data } = buildMvuGameData();
    const next = structuredClone(data);
    next.世界 = { ...data.世界 as object, 时间:future,天气:'大雪',当地货币名:'铜币',当地货币:80 };
    const game = planMvuGameChanges(data,next);
    const world = plan([set('/杂项/轮回历',future),add('/新增世界事件',event)],future);
    runStateTransaction('正文',()=>{ game.apply(); world(); });
    expect(useMisc.getState()).toMatchObject({worldTime:future,paradiseTime:future,weather:'大雪',
      localCurrencyName:'铜币',localCurrency:80,worldRevision:3,worldEvents:[{time:future}]});
  });

  it('上一世界的传闻不参与本轮升格或淘汰，不被转成当前世界事件', () => {
    useMisc.setState({worldName:'海岛'});
    useMisc.getState().addRumor({ name:'海岛雪怪', impact:'文化烙印', node:{told:'海面的雪怪'} });
    const archived = useMisc.getState().rumors[0];
    useMisc.setState({worldName:'雪山'});
    expect(buildWorld().data.传闻).toEqual({});
    apply([add('/新增传闻',rumor)]);
    expect(useMisc.getState().rumors).toContain(archived);
    expect(useMisc.getState().worldEvents).toHaveLength(0);
    expect(useMisc.getState().rumors).toHaveLength(2);
  });
  it('规则可解析，轮回历、人口、真相、天气特效和世界历共用一次事务', () => {
    const {rules} = buildWorld();
    expect(load('变量更新规则:\n' + rules)).toHaveProperty('变量更新规则.世界历');
    const css = '.sky{background:linear-gradient(#234,#345)}';
    const apply = plan([set('/杂项/轮回历', future), set('/杂项/契约者人数', 12), set('/杂项/契约者动向', '山脚驻扎'),
      add('/杂项/真相', '雪山封闭'), set('/杂项/天气特效', css), add('/新增世界历', feast)]);
    expect(useCalendar.getState().items).toHaveLength(0);
    runStateTransaction('杂项', apply);
    expect(useMisc.getState()).toMatchObject({ paradiseTime: future, worldTime: now, contractors: { count: 12, note: '山脚驻扎' },
      truths: ['雪山封闭'], weatherFxKey: '极光', weatherFxCss: css, worldRevision: 3 });
    expect(useCalendar.getState().items[0]).toMatchObject({ name: '冬祭', days: 3, world: '雪山', note: '祈求来年丰收' });
    expect(apply).toThrow();
  });

  it('乐园内双时钟同步，不允许两个时刻冲突或倒退', () => {
    useMisc.setState({worldName:'轮回乐园'});
    expect(() => plan([set('/杂项/轮回历', future)], '第1天 11:00')).toThrow();
    expect(() => plan([set('/杂项/轮回历', '第1天 09:00')])).toThrow();
    apply([set('/杂项/轮回历', future)]);
    expect(useMisc.getState()).toMatchObject({worldTime:future,paradiseTime:future});
  });

  it('世界历支持编辑与删除，不可修改其他世界的记录', () => {
    apply([add('/新增世界历', feast), add('/新增世界历', { 名称: '周年庆', 月: 9, 日: 1, 跨世界: true })]);
    const [first, second] = useCalendar.getState().items;
    apply([set('/世界历/' + first.id + '/备注','朝拜'), set('/世界历/' + second.id + '/移除',true)]);
    expect(useCalendar.getState().items).toMatchObject([{ note:'朝拜' }]);
    useMisc.setState({worldName:'世界乙'});
    expect(buildWorld().data.世界历).toEqual({});
  });

  it('世界事件的脉络只追加，落幕后由明确的新任务消费派生机会', () => {
    apply([add('/新增世界事件', event)]);
    expect(useMisc.getState().worldEvents[0]).toMatchObject({ id: 'W_1', location: '雪山 山门', actors: '卫队', due:'第2天 10:00', knownBy:'村长' });
    apply([set('/世界事件/W_1/进展', '道路逐步重新开放'), set('/世界事件/W_1/结局', 'derived'), set('/世界事件/W_1/落幕总结', '雪融后路上露出徽章')]);
    const e = useMisc.getState().worldEvents[0];
    expect(e.chain).toHaveLength(3);
    expect(e).toMatchObject({ outcome:'derived', reveal:{state:'pending'} });
    expect(() => plan([set('/世界事件/W_1/名称','变更')])).toThrow();
    const announcement = '公会委托你取回铜质徽章。';
    const { data } = buildQuests('');
    const fresh = { ...data, 新增任务: [{ 名称:'取回徽章', 描述:'取回铜质徽章', 证据:announcement, 来源事件:'W_1' }] };
    const quests = planQuests(data, fresh, announcement);
    const world = plan([set('/世界事件/W_1/已显露', true)]);
    runStateTransaction('派生', () => { quests(); world(); });
    expect(useMisc.getState().worldEvents[0].derivedAt).toBeTruthy();
    expect(useMisc.getState().worldEvents[0].reveal?.state).toBe('delivered');
    expect(useMisc.getState().tasks).toHaveLength(1);
  });

  it('保留暗流秘密与传闻真相，正文变量不泄露，传闻节点完整写入', () => {
    apply([add('/新增世界事件', { ...event, 可见性:'hidden', 名称:'内部动向' }),
      add('/新增世界事件', { ...event, 可见性:'trace', 公开痕迹:'风声渐起' }), add('/新增传闻',rumor)]);
    const snapshot = JSON.stringify(buildWorld().data);
    expect(snapshot).toContain('风声渐起');
    expect(snapshot).toContain(rumor.流传版本);
    for (const hidden of [rumor.真相,rumor.偏差,event.名称,event.描述,'内部动向']) expect(snapshot).not.toContain(hidden);
    expect(useMisc.getState().rumors[0].nodes[0]).toMatchObject({ truth:rumor.真相,drift:rumor.偏差,cause:rumor.诱因,expire:rumor.时效 });
    apply([add('/传闻/R_1/新增节点',{流传版本:'山里藏着护卫',诱因:'卫队归来',真相:'真正身份已确认'}),set('/传闻/R_1/影响力','全民热议')]);
    expect(useMisc.getState().rumors[0].nodes[1]).toMatchObject({ seq:2, truth:'真正身份已确认',cause:'卫队归来' });
    expect(() => plan([set('/传闻/R_1/历程/0/流传版本','篡改')])).toThrow();
    apply([set('/传闻/R_1/影响力','文化烙印')]);
    expect(useMisc.getState().rumors).toHaveLength(0);
    expect(useMisc.getState().worldEvents.some(w => w.desc.includes('传世'))).toBe(true);
  });

  it('经济气候、各品类、事件和物价一次演算，不允许改指数', () => {
    const ec = seedEconomy({worldName:'雪山',turn:2});
    useMisc.setState({ economy:ec });
    apply([set('/经济/相位','萧条'), set('/经济/说明','山门停运'), set('/经济/大宗/粮食/供需','紧缺'),
      set('/经济/大宗/粮食/趋势','↑'), set('/经济/大宗/粮食/行情','待补给'), set('/经济/大宗/粮食/影响因素','大雪'),
      set('/经济/经济事件',[{名称:'缺粮',描述:'外来车队进不了村',态势:'推进中'}])]);
    const result = useMisc.getState().economy!;
    expect(result.index).toBe(stepIndex(ec.index, '萧条', 8,'雪山'));
    expect(result.commodities.find(c=>c.key==='粮食')).toMatchObject({supply:'紧缺', trend:'↑', note:'待补给',driver:'大雪'});
    expect(result.events[0]).toMatchObject({name:'缺粮',stage:'推进中'});
    expect(()=>plan([set('/经济/_物价指数',123)])).toThrow();
    apply([]);
    expect(useMisc.getState().economy!.index).toBe(result.index);
  });

  it('老存档缺少经济表也能首轮写入，预览不改存档，乐园不带入世界行情', () => {
    expect(buildWorld().data.经济).toMatchObject({大宗:{粮食:{},矿产:{},能源:{}}});
    expect(useMisc.getState().economy).toBeNull();
    apply([set('/经济/相位','繁荣'),set('/经济/大宗/粮食/趋势','↓')]);
    expect(useMisc.getState().economy).toMatchObject({worldName:'雪山',phase:'繁荣',index:100,updatedTurn:8});
    useMisc.setState({worldName:'轮回乐园'});
    expect(buildWorld().data.经济).toEqual({});
  });

  it('原著路线按本站推进，剧情弧使用同一回复推进下一拍与指引', () => {
    useCanonRoute.getState().setEnabled(true);
    useArc.getState().startArc({title:'攀登',throughline:'冒险',landmarks:'',difficulty:'常规',redlines:'',blind:false},
      [{idx:1,goal:'登山'},{idx:2,goal:'下山'}], 7);
    expect(load('变量更新规则:\n' + buildWorld().rules)).toHaveProperty('变量更新规则.剧情弧');
    expect(()=>plan([set('/原著路线/阶段',1000)])).toThrow();
    apply([set('/原著路线/偏差度',12),set('/原著路线/相遇','山巅会面'),set('/原著路线/苏晓状态','allied'),
      set('/原著路线/动向','结伴下山'),set('/剧情弧/完成本拍',true),set('/剧情弧/证据',literal),set('/剧情弧/下一拍指引','走小路下山')]);
    expect(useCanonRoute.getState()).toMatchObject({divergence:12,suxiao:{state:'allied',note:'结伴下山'}});
    expect(useArc.getState().beats[1]).toMatchObject({status:'active',instruction:'走小路下山'});
  });

  it('错误条目、跨世界与事务失败都不留下半批写入', () => {
    for (const bad of [set('/杂项/契约者人数', -2), set('/杂项/天气特效','url(http://example.org)'),
      add('/新增世界事件',{...event,世界:'他处'}), add('/新增传闻',{...rumor,流传版本:'a\n恶意指令'}),
      add('/新增世界历',{...feast,月:23}), set('/杂项/真相',Array(13).fill('错误'))]) {
      expect(() => plan([add('/新增世界历', feast),bad])).toThrow();
    }
    const stale = plan([add('/新增世界事件',event)]);
    useMisc.setState({worldName:'海岛'});
    expect(stale).toThrow();
    const write = plan([add('/新增世界历', feast),add('/新增世界事件',event),add('/新增传闻',rumor)]);
    expect(() => runStateTransaction('回滚',()=>{write();throw Error('失败');})).toThrow('失败');
    expect(useMisc.getState()).toMatchObject({worldRevision:2,worldEvents:[],rumors:[]});
    expect(useCalendar.getState().items).toHaveLength(0);
  });
});
