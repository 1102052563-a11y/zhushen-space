import { expect, it, afterEach } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import type { WorldOption } from '../components/WorldSelector';
import { missionGuide, missionApproach, newMissionBrief, newMissionPenalty, ongoingMissionBrief } from './paradiseMission';
import { worldEntryText } from './worldEntry';
import { worldSelectionMessages } from './worldSelectionPrompt';
import { buildQuestInjection } from './promptInjections';
import { applyMiscCommands, serializeTasks } from './miscParser';
import { buildQuests, planQuests } from './mvu/quests';
import { realmIdentity } from './realmIdentity';

const saved = usePlayer.getState(), initial = useMisc.getState(), records = useWorldRecord.getState();
afterEach(() => {
  usePlayer.setState(saved,true);
  useMisc.setState(initial,true);
  useWorldRecord.setState(records,true);
});
const task: MiscTask = { id:'T_1', name:'护航', desc:'回收信标', kind:'主线', status:'进行中',
  penalty:'', reward:'', startTime:'', endTime:'', addedAt:1 };

it.each([['轮回','独行','抹杀'],['天启','勘探','采矿'],['死亡','斩首','战斗'],['圣域','教团','能力'],
  ['圣光','净化','下降1点'],['守望','屏障','下降2点'],['曙光','渗透','报酬']])('%s的主线契约只随所属乐园变化', (home,goal,penalty) => {
  usePlayer.getState().setProfile({homeParadise:home+'乐园',identity:'契约者'});
  expect(missionGuide()).toContain(goal);
  const fresh = {...task};
  newMissionPenalty(fresh,'夜港');
  expect(fresh.penalty).toContain(penalty);
  const existing = {...task, penalty:'豁免一次'};
  newMissionPenalty(existing,'夜港');
  expect(existing.penalty).toBe('豁免一次');
});

const card = {
  name: '烽火渡口', worldType: '原生世界', tier: '一阶', identity: '巡堤人',
  entryPoint: '南堤闸口，最后一班船尚未开出。', mainMission: '在第1日 18:00前恢复南堤通行，确保末班船离岸。',
} as WorldOption;
const story = '【主线任务】南堤通航：核对水闸，恢复南堤通行，确保末班船离岸。';
const goals = ['核对水闸', '恢复南堤通行', '确保末班船离岸'];
function arrive(name: string) {
  usePlayer.getState().setProfile({ homeParadise: name, identity: card.identity });
  useMisc.setState({ tasks: [], archivedTasks: [], worldName: card.name, turnCount: 66, worldTier: card.tier,
    worldTime: '第1日 08:00', lastWorldSettleAt: 60, settings: { ...initial.settings, questInjectEnabled: true } });
}

const ongoing: MiscTask = { ...task, worldName: card.name, currentRing: 2, penalty: '退还原定金', locked: true,
  rings: [{ idx: 1, goal: '寻找堤图', status: 'done', summary: '堤图已交闸工' },
    { idx: 2, goal: '开闸通航', status: 'active', hint: '以末班船通过为准', endTime: '第1日 17:30' },
    { idx: 3, goal: '渡口旧账', status: 'planned', optional: true }] };

it.each([
  ['轮回','破绽','阻力'], ['天启','转运','损耗'], ['死亡','退路','拘押'], ['圣域','见证','作保'],
  ['圣光','救治','脱险'], ['守望','轮防','接防'], ['曙光','暴露来源','交叉证实'],
])('%s中后段保留原合同，近端给可选路径，普通与MVU都收到验收事实', (park, fork, check) => {
  arrive(park + '乐园');
  const t = structuredClone(ongoing);
  useMisc.setState({ tasks: [t, { ...task, id:'T_2', worldName: '别处', name: '外地支援' }] });
  const near = ongoingMissionBrief('继续');
  expect(near).toContain(fork);
  expect(near).toContain('不代选');
  expect(near).toContain('第2环，后面已登记的未开启必选环有0个');
  expect(near).toContain('同一轮完成多环须分别列明');
  expect(near).not.toContain('渡口旧账');
  for (const mvu of [true, false]) {
    const text = buildQuestInjection(mvu, '继续')[0].content;
    for (const word of [check, '堤图已交闸工', '开闸通航', '末班船通过', '17:30', '退还原定金', '路线已锁定']) expect(text).toContain(word);
    expect(text).not.toMatch(/渡口旧账|外地支援|失败=死亡|第一步，/);
  }
  expect(serializeTasks([t])).toContain('堤图已交闸工');
  expect(serializeTasks([t])).toContain('退还原定金');
  expect(t).toEqual(ongoing);
});

it('本环罚则覆盖主线，未约定不补罚，可选环不继承主罚，待续不重做', () => {
  arrive('天启乐园');
  const t = structuredClone(ongoing);
  useMisc.setState({ tasks:[t] });
  const text = () => [true, false].map(mvu => buildQuestInjection(mvu, '继续')[0].content).join('\n');
  t.rings![1].penalty = '返还船票';
  expect(text()).toContain('返还船票');
  expect(text()).not.toContain('退还原定金');
  t.rings![1].penalty = '';
  t.rings![1].optional = true;
  expect(text()).not.toContain('退还原定金');
  expect(ongoingMissionBrief('继续')).toBe('');
  t.rings![1].optional = false;
  t.penalty = '';
  expect(text()).toContain('未公示失败条款');
  useMisc.setState({ tasks:[{ ...t, rings: t.rings!.slice(0, 1), awaitingNextRing:true, locked:false }] });
  for (const mvu of [true,false]) {
    const p = buildQuestInjection(mvu, '继续')[0].content;
    expect(p).toContain('等待续环');
    expect(p).toContain('堤图已交闸工');
    expect(p).not.toContain('当前环目标 →');
  }
});

it('必选环已验收但尚未满足时限时，只核对原终局，不能让交班变成新的必选环', () => {
  arrive('曙光乐园');
  const t = structuredClone(ongoing);
  t.status = '进行中';
  t.rings![1].status = 'done';
  t.finale = '五名值夜人安全过夜';
  useMisc.setState({ tasks: [t] });
  const before = structuredClone(t);
  const hint = ongoingMissionBrief('我守到天亮');
  expect(hint).toContain('曙光乐园·终局核验');
  expect(hint).toContain(t.finale);
  expect(hint).toContain('不提前确认');
  expect(hint).toContain('不得另加签字、交班');
  expect(hint).not.toContain('渡口旧账');
  expect(t).toEqual(before);
  for (const patch of [{status:'已完成'}, {frozenAt:12}, {awaitingNextRing:true}, {finale:undefined},
    {rings: t.rings!.map(r => ({...r, status:'skipped' as const}))}]) {
    useMisc.setState({tasks:[{...t, ...patch}]});
    expect(ongoingMissionBrief('继续')).not.toContain('终局核验');
  }
});

it('近端不从历史、异园、跨世界和已结束任务猜测做法', () => {
  arrive('守望乐园');
  useMisc.setState({ tasks:[ongoing] });
  for (const input of ['【结算任务】','【进入世界：雾港】']) expect(ongoingMissionBrief(input)).toBe('');
  for (const worldName of ['圣光乐园','圣祈恩典殿','雾港','休闲世界·街市']) {
    useMisc.setState({worldName});
    expect(ongoingMissionBrief('继续')).toBe('');
  }
  for (const patch of [{worldName:undefined}, {frozenAt:66}, {status:'已完成'}, {prof:true}]) {
    useMisc.setState({worldName:card.name, tasks:[{...ongoing,...patch}]});
    expect(ongoingMissionBrief('继续')).toBe('');
  }
});

it.each([
  ['轮回乐园','切断','复验','暴露自己'], ['天启乐园','清点','损耗','运力'],
  ['死亡乐园','追踪','独有凭据','认错目标'], ['圣域乐园','核实誓约','见证者','得罪一方'],
  ['圣光乐园','护送','获救与失联','重伤者'], ['守望乐园','轮替','接替者','放弃外围'],
  ['曙光乐园','潜入','核实真伪','暴露线人'],
])('%s 在同一张卡给出不同首步、验收和风险，两种演化保留原三环和时限', (home, step, check, risk) => {
  arrive(home);
  const input = worldEntryText(card);
  const messages = worldSelectionMessages({ home, tier: '一', leisure: false, books: [], systemPrompt: '' }, [card.name], []);
  const near = newMissionBrief(input);
  expect(realmIdentity(home).affinity.test(missionApproach(home))).toBe(true);
  expect(newMissionBrief('先不接取主线，我检查一下手中的装备。')).toBe('');
  expect(input).toContain(card.mainMission);
  for (const text of [input, messages[1].content, near, buildQuestInjection(true, input)[0].content, missionGuide()]) {
    for (const word of [step, check, risk]) expect(text).toContain(word);
  }
  expect(near).toContain('不加必做条件');
  expect(near).toContain(realmIdentity(home).penalty);
  const cols = { '0': 'T_1', '1': '南堤通航', '2': card.mainMission, kind: '主线',
    endTime: '第1日 18:00', rings: goals.map(goal => ({goal})) };
  const count = applyMiscCommands('<upstore>\nset(' + JSON.stringify(cols) + ')\n</upstore>', { domain: 'tasks', narrative: story });
  expect(count).toBe(1);
  const standard = useMisc.getState().tasks[0];
  expect(newMissionBrief(input)).toBe('');
  expect(missionGuide()).not.toContain(risk);
  useMisc.setState({tasks:[]});
  const before = buildQuests('').data;
  const after = { ...structuredClone(before), 新增任务: [{ 名称: '南堤通航', 类型: '主线', 描述: card.mainMission,
    证据: story, 截止时间: '第1日 18:00', 分环: goals.map(目标 => ({目标})) }] };
  planQuests(before, after, story)();
  const mvu = useMisc.getState().tasks[0];
  for (const t of [standard, mvu]) {
    expect(t).toMatchObject({ name: '南堤通航', penalty: realmIdentity(home).penalty, endTime: '第1日 18:00' });
    expect(t.rings?.map(r => r.goal)).toEqual(goals);
    expect(t.rings?.map(r => r.status)).toEqual(['active', 'planned', 'planned']);
  }
});

it('本次主线已结案、继承、休闲与关闭任务注入均不重写路线', () => {
  arrive('死亡乐园');
  const action = missionApproach('死亡乐园');
  const input = worldEntryText(card);
  useMisc.setState({ archivedTasks: [{ ...task, worldName: card.name, settledAt: 70 }] });
  expect(newMissionBrief(input)).toBe('');
  expect(worldEntryText(card, undefined, true)).not.toContain(action);
  useMisc.setState({ archivedTasks: [{ ...task, worldName: card.name, settledAt: 50 }] });
  expect(newMissionBrief(input)).toContain(action);
  const id = useWorldRecord.getState().activateWorld({ name: card.name, turn: 65 });
  useWorldRecord.getState().updateRecord(id, { cardSnapshot: { worldType: '休闲世界' } });
  expect(newMissionBrief(input)).toBe('');
  expect(missionGuide()).not.toContain(action);
  expect(worldEntryText({ ...card, worldType: '休闲世界' })).not.toContain(action);
  const leisure = { ...task };
  newMissionPenalty(leisure, card.name);
  expect(leisure.penalty).toBe('');
  useWorldRecord.setState(records,true);
  useMisc.setState({ settings: { ...initial.settings, questInjectEnabled: false } });
  expect(newMissionBrief(input)).toBe('');
  expect(worldEntryText(card)).not.toContain(action);
});

it('已公示本环惩罚、已结束或豁免的任务不另行补罚', () => {
  arrive('圣光乐园');
  for (const t of [{ ...task, rings: [{idx:1, status:'active' as const, goal:'查验', penalty: '退还定金'}] },
    { ...task, status:'已失败' }, { ...task, frozenAt:20 }]) {
    newMissionPenalty(t, card.name);
    expect(t.penalty).toBe('');
  }
  usePlayer.getState().setProfile({ identity: '职工者' });
  expect(newMissionBrief(worldEntryText(card))).not.toContain('全属性永久下降');
});
it('旧档、职工者、自定义乐园及非必选环不补入强制主线的惩罚', () => {
  usePlayer.getState().setProfile({homeParadise:'轮回乐园',identity:'职工者'});
  const fresh = {...task};
  newMissionPenalty(fresh,'夜港');
  expect(fresh.penalty).toBe('');
  usePlayer.getState().setProfile({identity:'契约者'});
  for (const extra of [{kind:'支线' as const},{prof:true},{locked:true},{rings:[{idx:1,status:'active' as const,goal:'追击',optional:true}]}]) {
    const other = {...task,...extra};
    newMissionPenalty(other,'夜港');
    expect(other.penalty).toBe('');
  }
  for (const homeParadise of ['','自定义乐园']) {
    usePlayer.getState().setProfile({homeParadise});
    newMissionPenalty(fresh,'夜港');
    expect(fresh.penalty).toBe('');
  }
});
