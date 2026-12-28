import { afterEach, expect, it, vi } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { useTurnChanges } from '../../store/turnChangesStore';
import * as api from '../apiChat';
import type { ChatMessage } from '../chatMessage';
import { generationLog, receivedGeneration } from '../generationDiagnostics';
import { parseNarrativeReply } from '../narrativeOutput';
import { createNarrativePublication } from '../narrativePublication';
import { createNarrativeState } from '../narrativeState';
import * as coordinator from '../turnCoordinator';
import { TurnManager } from '../turnManager';
import { repairMvuTurn } from './automaticRepair';
import { insertMvuPrompt, type MvuSource } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';
import { MvuValidationError } from './validation';

const settings = useSettings.getState(), misc = useMisc.getState();
const story = '山路起雾了。', input = '出发';
const weather = { op: 'replace', path: '/世界/天气', value: '山雾' };
const update = (ops: unknown[]) => '<UpdateVariable><Analysis>Fog</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const trace = (reply: string, label = 'MVU · 独立更新') => receivedGeneration({
  label, reply, status: 200, model: '测试模型', finish: 'stop', ms: 133, attempt: 1,
});
const event = (id: number) => generationLog.snapshot().find(row => row.id === id);

function session() {
  const state = createNarrativeState();
  state.turnCountRef.current = 1;
  state.lastUserInputRef.current = input;
  const turns = new TurnManager();
  turns.beginTurn(1, 1);
  const rows: ChatMessage[] = [{ id: 1, role: 'user', content: input }];
  const messagesRef = { current: rows };
  const arm = vi.fn(), notice = vi.fn();
  vi.spyOn(coordinator, 'coordinateTurn').mockImplementation(async ctx => ctx.complete(ctx.book.turn, ctx.assistantMsgId!));
  const { publishNarrative } = createNarrativePublication({
    state, turns, messagesRef, combatSettledRef: { current: null }, facilityGrantedRef: { current: [] },
    saves: { arm, waitForReply: vi.fn(), turnPoint: { current: undefined }, undoTurn: { current: 1 } },
    narrativeFilter: () => text => text, itemPhaseWillRunThisTurn: () => false, runners: vi.fn(),
    setMessages: update => { messagesRef.current = update(messagesRef.current); },
    setPhaseFail: vi.fn(), setCanonSettleNotice: vi.fn(), setItemRecoverNotice: vi.fn(),
    setGenError: notice, setTerritoryPhaseLog: vi.fn(), stopAutoAdvance: vi.fn(),
  });
  function publish(source: MvuSource, text = story) {
    publishNarrative(parseNarrativeReply(text, source), undefined, { id: 2 }, undefined, []);
    return messagesRef.current.at(-1)!;
  }
  return { state, publish, arm, notice };
}

afterEach(() => {
  vi.restoreAllMocks();
  generationLog.clear();
  useSettings.setState(settings, true);
  useMisc.setState(misc, true);
  useTurnChanges.setState(useTurnChanges.getInitialState(), true);
  localStorage.clear();
});

it('独立更新的正式结算待核对只标记本次变量请求，保留响应且不泄露错误原文', () => {
  const { publish, arm, notice } = session();
  const storyId = trace(story, '正文生成'), traceId = trace('原返回'), other = trace('另一个回复');
  const before = event(traceId)!;
  const off = generationLog.subscribe(() => { throw Error('诊断面板异常'); });
  try {
    expect(publish({ update: '原返回', traceId, pending: '变更中 privateValue' }).mvu?.pending).toBeTruthy();
  } finally { off(); }
  expect(arm).toHaveBeenCalledOnce();
  expect(notice).toHaveBeenCalledOnce();
  expect(generationLog.snapshot()).toHaveLength(3);
  expect(event(storyId)?.problem).toBe('');
  expect(event(other)?.problem).toBe('');
  expect(event(traceId)).toMatchObject({
    id: traceId, stage: '校验', problem: expect.stringContaining('MVU 未更新'), status: 200,
    model: before.model, reply: before.reply, ms: 133, attempt: 1, finish: 'stop', label: before.label,
  });
  expect(JSON.stringify(event(traceId))).not.toContain('privateValue');
});

it('随正文操作分组跳过时沿用正文请求，有效组仍生效，提示只出现一次', () => {
  const { publish, notice } = session();
  const text = story + update([weather, { op: 'delta', path: '/NPC/无人/好感度', value: 5 }]);
  const traceId = trace(text, '正文生成');
  const row = publish({ traceId }, text);
  expect(useMisc.getState().weather).toBe('山雾');
  expect(row.mvu?.pending).toBeUndefined();
  expect(row.mvu?.issues).toHaveLength(1);
  expect(generationLog.snapshot()).toHaveLength(1);
  expect(event(traceId)?.problem).toContain('1 项待核对');
  expect(event(traceId)?.problem).toContain(row.mvu!.issues![0].code);
  expect(notice).toHaveBeenCalledOnce();
});

it.each(['无编号', '记录已清空', '重算'])('%s时不生成记录或归咎其他请求', kind => {
  const { publish } = session();
  const traceId = trace('原记录');
  if (kind === '记录已清空') generationLog.clear();
  const before = generationLog.snapshot();
  publish({ update: '无效补丁', traceId: kind === '无编号' ? undefined : traceId,
    reroll: kind === '重算' ? { content: story, code: update([weather]) } : undefined });
  expect(generationLog.snapshot()).toEqual(before);
});

it.each(['提交', '撤回', '无效纠错'])('自动纠错后按正式结果更新两次真实调用 · %s', async kind => {
  useSettings.setState({ variableAutoRepair: true });
  const { publish, state, arm } = session();
  const ep = { ...settings.api, modelId: '测试模型', baseUrl: 'https://example.invalid', apiKey: 'mock' };
  const request = splitMvuRequest(insertMvuPrompt([
    { role: 'system', content: '规则' }, { role: 'user', content: input },
  ], input, true), input, [ep]).mvuUpdate!;
  const invalid = '未提交更新块', corrected = kind === '无效纠错' ? '无效' : update([weather]);
  const traceId = trace(invalid), fixedId = trace(corrected, 'MVU · 格式纠错');
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: invalid, traceId })
    .mockResolvedValueOnce({ api: ep, content: corrected, traceId: fixedId });
  const signal = new AbortController().signal;
  const source = await requestMvuUpdate(request, story, signal);
  const result = await repairMvuTurn(story, source, input, [], ep, signal, () => true, vi.fn());
  expect(call).toHaveBeenCalledTimes(2);
  expect(event(traceId)?.problem).toBeTruthy();
  expect(event(traceId)?.recovered).toBeFalsy();
  if (kind === '撤回') {
    vi.spyOn(state.eventBook(), 'apply').mockImplementationOnce(() => { throw new MvuValidationError('写入冲突'); });
  }
  const row = publish(result.source, result.text);
  expect(arm).toHaveBeenCalledOnce();
  expect(generationLog.snapshot()).toHaveLength(2);
  expect(!!event(traceId)?.recovered).toBe(kind === '提交');
  expect(!!event(fixedId)?.problem).toBe(kind !== '提交');
  if (kind === '撤回') expect(event(fixedId)?.stage).toBe('写入');
  expect(!!row.mvu?.pending).toBe(kind !== '提交');
});
