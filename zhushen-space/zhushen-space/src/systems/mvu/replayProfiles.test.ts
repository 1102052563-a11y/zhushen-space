import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { useNpcChat } from '../../store/npcChatStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import * as api from '../apiChat';
import { compressWithMark, decompressMaybe } from '../compressedStorage';
import { planAiRepair } from './aiRepairPlan';
import { captureContext } from './context';
import { keepContacts } from './keepContacts';
import { captureReplayProfiles, noteGeneratedStory, replayConflict } from './replayProfiles';
import { rerollMvuUpdate } from './request';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';
import { snapshotConflict } from './snapshotGuard';

const ep = { ...useSettings.getState().api, modelId: 'mock', baseUrl: 'mock', apiKey: 'mock' };
const reset = [useNpc, useNpcChat, useLocks, useMisc, useMvuRollFailure, useSettings, useVariableMode].map(store => {
  const original = store.getState();
  return () => store.setState(original as never, true);
});
const full = '仅在本机显示的成长经历';
const person = () => useNpc.getState().npcs.C2;
function write(mark = true) {
  const old = person();
  useNpc.getState().upsertNpc('C2', { lifeStory: full });
  if (mark) noteGeneratedStory(old);
}
const input = '离开旅馆', story = '你走出旅馆。向导留在旅馆熟睡，已不在现场。';
const snap = () => buildMvuSnapshot(input);
const dm = { threads: {}, order: [], lastIncomingTurn: 0 };
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useSettings.setState({ mvuApi: ep, mvuUseSharedApi: false, mvuGuardMode: 'relaxed', variableJson: false });
  useMisc.setState({ turnCount: 5, worldName: '山城' });
  useNpc.getState().upsertNpc('C2', { name: '向导', worldName: '山城', onScene: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  reset.forEach(f => f());
});

it.each(['重算', 'AI 修复'])('%s 允许同一人后台首填小传，回退时带回原文且不泄露给模型', async mode => {
  const original = person();
  const live = snap(), before = { ...live, context: captureContext(live.data) };
  const profiles = captureReplayProfiles();
  const code = JSON.stringify([{ op: 'replace', path: '/NPC/C2/在场', value: false }]);
  const floor = { code, separate: true, issues: [issue(400, '更新未通过', '跳过', [0])] };
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    write();
    return { api: ep, content: code };
  });
  const signal = new AbortController().signal;
  const result = mode === '重算' ? await rerollMvuUpdate(before, input, story, 4, signal, () => true,
    undefined, floor, undefined, undefined, profiles) :
    await planAiRepair(4, floor).run(before, input, story, signal, () => true, profiles);
  expect(result?.code).toContain('/NPC/C2/在场');
  expect(snapshotConflict(live, snap())).toBe('/NPC/C2/_已有小传、/NPC/C2/_锁定');
  expect(JSON.stringify([send.mock.calls, result, profiles])).not.toContain(full);
  const changes = { 'drpg-npc': compressWithMark(JSON.stringify({ state: { npcs: { C2: original } } })) };
  keepContacts(changes, useNpc.getState().npcs, dm, profiles);
  expect(JSON.parse(decompressMaybe(changes['drpg-npc'])!).state.npcs.C2.lifeStory).toBe(full);
});

it.each([
  ['手填', () => write(false), '/NPC/C2/_已有小传'],
  ['契约者编号', () => useNpc.getState().upsertNpc('C2', { contractorId: '99' }), '/NPC/C2/契约者编号'],
  ['真实上锁', () => { write(); useLocks.getState().lock(lkNpcField('C2', 'lifeStory')); }, '锁定'],
  ['状态', () => { write(); useNpc.getState().upsertNpc('C2', { status: '受伤' }); }, '/NPC/C2/状态'],
  ['私聊', () => { write(); useNpcChat.getState().appendTurn('C2', { role: 'player', text: '私聊原文' }); }, '私聊记录'],
] as const)('仍保护%s', (_, change, hint) => {
  const live = snap(), profiles = captureReplayProfiles();
  change();
  const conflict = replayConflict(live, snap(), profiles);
  expect(conflict).toContain(hint);
  expect(conflict).not.toMatch(/成长经历|私聊原文|向导/);
});

it('相同内容仅刷新时间戳时不会触发快照拦截', () => {
  const live = snap(), profiles = captureReplayProfiles();
  useNpc.getState().upsertNpc('C2', { onScene: true });
  useNpcChat.setState({ chats: { ...useNpcChat.getState().chats } });
  expect(replayConflict(live, snap(), profiles)).toBe('');
});

it('已有小传被手改时即使派生标记不变也会保护原文', () => {
  write(false);
  const live = snap(), profiles = captureReplayProfiles();
  useNpc.getState().upsertNpc('C2', { lifeStory: '人工编辑的私密内容' });
  const reason = replayConflict(live, snap(), profiles);
  expect(reason).toContain('/NPC/C2/小传');
  expect(reason).not.toContain('私密内容');
});

it('准备备份时才完成异步写入，不能用过期的比较结果覆盖小传', () => {
  const live = snap(), profiles = captureReplayProfiles();
  expect(replayConflict(live, snap(), profiles)).toBe('');
  write();
  expect(() => keepContacts({}, useNpc.getState().npcs, dm, profiles)).toThrow('/NPC/C2/小传');
});

it('不能把小传移交给同编号新人、覆盖旧档或吞掉备份期间的新编辑', () => {
  const live = snap(), profiles = captureReplayProfiles();
  write();
  expect(replayConflict(live, snap(), profiles)).toBe('');
  const transfer = (p: object) => keepContacts({ 'drpg-npc': JSON.stringify({ state: { npcs: { C2: p } } }) },
    useNpc.getState().npcs, dm, profiles);
  expect(() => transfer({ name: '他人', worldName: '山城' })).toThrow('身份或小传');
  expect(() => transfer(person())).toThrow('身份或小传');
  useNpc.getState().upsertNpc('C2', { lifeStory: '玩家改写' });
  expect(() => transfer({ name: '向导', worldName: '山城' })).toThrow('再次变化');
});
