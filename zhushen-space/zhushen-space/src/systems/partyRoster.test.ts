import { afterEach, beforeEach, expect, it } from 'vitest';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useLocks, lkNpcField } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { useTeam } from '../store/adventureTeamStore';
import { useItems } from '../store/itemStore';
import { worldEntryText } from './worldEntry';
import type { WorldOption } from '../components/WorldSelector';
import { bindPreparedParty, correctScene, eligibleHere, partyCandidate, registerPartyMember } from './partyRoster';
import { reconcileScene, sceneReview } from './sceneReview';

const restore = [useNpc, useLocks, useMisc, useTeam, useItems].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const home = '轮回乐园', field = '云苔荒原';
const npc = () => useNpc.getState();
const ally = () => npc().npcs.C1;
beforeEach(() => {
  useMisc.setState({ worldName: home, turnCount: 36 });
  useNpc.setState({ npcs: {} });
  useTeam.setState({ dispatchActive: undefined });
  useLocks.getState().clearLocks();
  npc().upsertNpc('C1', { name: '陆小满', npcTag: '契约者', onScene: true, hp: 120, favor: 35, isFriend: true });
});
afterEach(() => restore.forEach(reset => reset()));

it('在乐园登记原同伴，只跟随下一趟。登记不改财物，不重复创建人物，结算后保留好友', () => {
  const bag = useItems.getState();
  expect(registerPartyMember('C1', home, '陆小满')).toBe(true);
  expect(registerPartyMember('C1', home, '陆小满')).toBe(false);
  expect(useItems.getState()).toBe(bag);
  expect(Object.keys(npc().npcs)).toEqual(['C1']);
  expect(ally()).toMatchObject({ partyMember: true, partyNextWorld: true, hp: 120, favor: 35 });
  expect(worldEntryText({ name: field } as WorldOption)).toContain('陆小满（C1）');
  bindPreparedParty(field);
  expect(ally()).toMatchObject({ partyWorld: field, partyNextWorld: false });
  expect(npc().disbandPartyForWorld(field)).toEqual([]);
  bindPreparedParty('第三世界');
  expect(ally().partyWorld).toBe(field);
  expect(npc().disbandPartyForWorld(home)).toEqual(['C1']);
  expect(ally()).toMatchObject({ partyMember: false, isFriend: true, favor: 35, onScene: false });
});

it('只在本世界登记的队友不能跨界，取消同行不再写入入场消息', () => {
  registerPartyMember('C1', home, '陆小满');
  npc().leaveParty('C1');
  expect(worldEntryText({ name: field } as WorldOption)).not.toContain('陆小满');
  useMisc.setState({ worldName: field });
  expect(registerPartyMember('C1', home, '陆小满')).toBe(false);
  expect(registerPartyMember('C1', field, '错误姓名')).toBe(false);
  expect(registerPartyMember('C1', field, '陆小满')).toBe(true);
  expect(ally().partyNextWorld).toBe(false);
  expect(npc().disbandPartyForWorld(home)).toContain('C1');
});

it.each<Partial<NpcRecord>>([
  { isDead: true }, { frozenAt: 0 }, { archived: true }, { status: '已死亡' }, { onScene: false },
  { npcTag: '竞技对手' }, { npcTag: '原住民', worldName: field }, { isCanonLocked: true }, { inCombat: true },
])('不可为不适合入队的档案登记 %o', change => {
  npc().upsertNpc('C1', change);
  expect(registerPartyMember('C1', home, '陆小满')).toBe(false);
});

it('同场分道有明确落点，不需要先组队，回放不重复登记',()=>{
  useMisc.setState({ worldName:field,turnCount:41 });
  npc().upsertNpc('C1',{onScene:false});
  npc().upsertNpc('C12',{name:'韩烛',npcTag:'原住民',worldName:field,onScene:true});
  const text='“先借给你们。”韩烛没跟出来，抱着哑铃站在门槛内。陆小满落到底，两人挤在一处窄沿上。陆小满贴着苔台边站住，盾立在朝北的一侧。\n> 韩烛验收了支线\n';
  const run=()=>reconcileScene(text,field,41,'江渡',npc().npcs,'回到小满身边，和他配合下到浅沟底。');
  expect(run()).toHaveLength(2);
  expect(ally()).toMatchObject({onScene:true,lastSeenTurn:41});
  expect(ally().partyMember).toBeFalsy();
  expect(npc().npcs.C12.onScene).toBe(false);
  expect(run()).toEqual([]);
});
it.each(['“陆小满跟了上来。”','如果陆小满跟了上来，就告诉我。','听说陆小满跟了上来。','陆小满在电话里说她跟了上来。','陆小满跟了上来。陆小满随后独自离开了。','陆小满说她打算走到你面前。','陆小满落到底，两人挤在一处窄沿上。','<dnd-check>陆小满跟了上来。</dnd-check>'])('忽略转述和不确定位置 %s',story=>{
  npc().upsertNpc('C1',{onScene:false});
  expect(reconcileScene(story,home,36,'江渡',npc().npcs)).toEqual([]);
  expect(ally().onScene).toBe(false);
});
it('名单过期、同名、字段锁定或者原更新已经改变状态时保留当前状态',()=>{
  const before=npc().npcs;
  npc().upsertNpc('C1',{onScene:false});
  const line='陆小满跟了上来。';
  expect(reconcileScene(line,home,36,'江渡',before)).toEqual([]);
  expect(reconcileScene(line,home,35,'江渡',npc().npcs)).toEqual([]);
  useLocks.getState().lock(lkNpcField('C1','onScene'));
  expect(reconcileScene(line,home,36,'江渡',npc().npcs)).toEqual([]);
  useLocks.getState().clearLocks();
  // 未归档的同名人会自动合并，旧档里的同名归档人物需要保留。
  useNpc.setState({npcs:{...npc().npcs,C5:{...ally(),id:'C5',archived:true}}});
  expect(reconcileScene(line,home,36,'江渡',npc().npcs)).toEqual([]);
  expect(ally().onScene).toBe(false);
});

it('战前核对按当前正文的最后动作提示分道，只在确认后变更同一人的在场状态', () => {
  useMisc.setState({ worldName: field, turnCount: 41 });
  npc().upsertNpc('C1', { onScene: false, partyMember: true });
  npc().upsertNpc('C12', { name: '韩烛', npcTag: '原住民', worldName: field, onScene: true });
  const text = '韩烛取下长绳。韩烛没跟出来，抱着哑铃站在门槛内。陆小满落到底，两人挤在一处窄沿上。陆小满贴着苔台边站住，盾立在朝北的一侧。';
  const rows = sceneReview(Object.values(npc().npcs), text, field, 41);
  expect(rows.filter(r => r.check).map(r => r.n.id).sort()).toEqual(['C1', 'C12']);
  expect(rows.find(r => r.n.id === 'C1')?.excerpt).toContain('苔台边');
  expect(ally().onScene).toBe(false);
  expect(correctScene('C1', '陆小满', true, field, 41)).toBe(true);
  expect(correctScene('C12', '韩烛', false, field, 41)).toBe(true);
  expect(ally()).toMatchObject({ onScene: true, partyMember: true, hp: 120, lastSeenTurn: 41 });
  expect(npc().npcs.C12.onScene).toBe(false);
  expect(sceneReview(Object.values(npc().npcs), text, field, 41).some(r => r.check)).toBe(false);
});

it('不取引语、远程、回忆、隐藏段落为现场证据，过期界面、锁定、派遣、跨世界不可召回', () => {
  npc().upsertNpc('C1', { onScene: false });
  const story = '“陆小满已经到了。”他回忆起陆小满。陆小满在频道里喊。<think>陆小满来了</think><世界结算>陆小满</世界结算>';
  expect(sceneReview([ally()], story, home, 36).some(r => r.check)).toBe(false);
  expect(correctScene('C1', '陆小满', true, home, 35)).toBe(false);
  expect(correctScene('C1', '其他人', true, home, 36)).toBe(false);
  expect(correctScene('C1', '陆小满', true, field, 36)).toBe(false);
  useLocks.getState().lock(lkNpcField('C1', 'onScene'));
  expect(correctScene('C1', '陆小满', true, home, 36)).toBe(false);
  expect(eligibleHere(ally(), home, ['C1'])).toBe(false);
  expect(partyCandidate({ ...ally(), onScene: true }, home, ['C1'])).toBe(false);
  expect(eligibleHere({ ...ally(), npcTag: '土著', worldName: field }, home)).toBe(false);
  expect(ally().onScene).toBe(false);
});
