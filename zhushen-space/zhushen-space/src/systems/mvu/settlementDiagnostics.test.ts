import { afterEach, expect, it, vi } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useSettings } from '../../store/settingsStore';
import { useTurnChanges } from '../../store/turnChangesStore';
import * as api from '../apiChat';
import type { ChatMessage } from '../chatMessage';
import { generationLog, needsGenerationAttention, receivedGeneration } from '../generationDiagnostics';
import * as save from '../saveManager';
import { parseNarrativeReply } from '../narrativeOutput';
import { createNarrativePublication } from '../narrativePublication';
import { createNarrativeState } from '../narrativeState';
import * as coordinator from '../turnCoordinator';
import { TurnManager } from '../turnManager';
import { repairMvuTurn } from './automaticRepair';
import { insertMvuPrompt, type MvuReroll, type MvuSource } from './narrative';
import { bindMvuRepairTrace, emptyReplyTrace, noteMvuRepairFailure, reportMvuSettlement, rerollReceipt } from './settlementDiagnostics';
import { recoverRejectedReroll } from './rerollRecovery';
import { issue } from './settlementGroups';
import { requestMvuUpdate, rerollMvuUpdate, splitMvuRequest } from './request';
import { buildMvuSnapshot } from './snapshot';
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
  useMvuRollFailure.setState(useMvuRollFailure.getInitialState(), true);
  useMisc.setState(misc, true);
  useTurnChanges.setState(useTurnChanges.getInitialState(), true);
  localStorage.clear();
  sessionStorage.clear();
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
  expect(event(traceId)?.mvuResult).toBe('部分应用');
  expect(event(traceId)?.problem).toContain(row.mvu!.issues![0].code);
  expect(notice).toHaveBeenCalledOnce();
});

it('只在独立更新实际提交后标记已应用，预检和联合正文不误标', () => {
  const code = update([weather]), id = trace(code);
  reportMvuSettlement({ update: code, traceId: id }, { plan: {}, commands: '' });
  expect(event(id)?.mvuResult).toBeUndefined();
  session().publish({ traceId: id, update: code });
  expect(event(id)).toMatchObject({ problem: '', mvuResult: '已应用' });
  const other = trace(story, '正文生成');
  reportMvuSettlement({ traceId: other }, { plan: {}, commands: '' }, false, { code });
  expect(event(other)?.mvuResult).toBeUndefined();
});

it.each(['提交', '业务失败', '写入失败', '备份失败', '恢复失败'])('普通重算 HTTP 200 按最终回放结果记录 · %s', async kind => {
  const code = update([weather]), traceId = trace(code), another = trace(code);
  const ep = { ...settings.api, modelId: '测试模型', baseUrl: 'https://example.invalid', apiKey: 'mock' };
  useSettings.setState({ mvuApi: ep, mvuUseSharedApi: false });
  vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: code, traceId });
  const floor = { code, pending: '上次失败', replayId: 'first' };
  const original = trace('上次失败');
  reportMvuSettlement({ traceId: original }, { plan: { pending: floor.pending }, commands: '' }, false, floor);
  const receive = vi.fn<(value: ReturnType<typeof rerollReceipt>) => void>();
  const result = await rerollMvuUpdate(buildMvuSnapshot(input), input, story, 2, new AbortController().signal,
    () => true, undefined, floor, undefined, receive);
  expect(result?.code).toBe(code);
  expect(JSON.stringify(result)).not.toMatch(/traceId|receipt/);
  expect(receive).toHaveBeenCalledOnce();
  expect(event(traceId)?.mvuResult).toBeUndefined();
  const reroll: MvuReroll = { code, content: story, checkpoint: 'autosnap_123_mvu_example' };
  const receipt = receive.mock.calls[0][0];
  if (kind === '备份失败') receipt.failed(Error('privateValue'));
  else {
    receipt.bind(reroll);
    const { publish, state } = session();
    if (kind === '提交') publish({ reroll });
    else {
      let error: unknown = Error('禁止写入，扣除「privateValue」缺少本轮实际消耗、归属或明确编号');
      if (kind === '写入失败') {
        vi.spyOn(state.eventBook(), 'apply').mockImplementationOnce(() => { throw new MvuValidationError('privateValue'); });
        try { publish({ reroll }); } catch (cause) { error = cause; }
      }
      vi.spyOn(save, 'loadSlot').mockImplementation(async (_, done) => {
        if (kind === '恢复失败') return false;
        done?.();
        return true;
      });
      const restore = recoverRejectedReroll(reroll, 2, 4, error, vi.fn());
      if (kind === '恢复失败') await expect(restore).rejects.toThrow('自动恢复未完成');
      else await restore;
    }
  }
  expect(event(traceId)).toMatchObject({ status: 200, reply: expect.stringContaining('山雾') });
  expect(event(another)?.mvuResult).toBeUndefined();
  expect(event(another)?.problem).toBe('');
  expect(JSON.stringify(event(traceId))).not.toContain('privateValue');
  expect(needsGenerationAttention(event(original)!)).toBe(kind !== '提交');
  if (kind === '提交') {
    expect(event(traceId)?.mvuResult).toBe('已重算');
    expect(event(original)?.mvuResult).toBe('重算已通过');
  } else {
    expect(event(traceId)?.stage).toBe(kind === '业务失败' ? '校验' : '写入');
    expect(event(traceId)?.problem).toContain(kind === '恢复失败' ? '自动恢复未完成' :
      kind === '备份失败' ? '备份' : '已恢复重算前存档');
    expect(event(traceId)?.mvuResult).toBeUndefined();
  }
});

it('普通分组重算成功不消除剩余问题，整楼重算新问题归当前请求，清空记录后不复活', () => {
  const code = update([weather]), floor = { code, replayId: 'old' };
  const issues = [issue(300, '待核对', '跳过', [1])];
  const original = trace(code);
  reportMvuSettlement({ traceId: original }, { plan: {}, commands: '', issues }, false, floor);
  const reroll: MvuReroll = { code, content: story, selection: { indices: [0], remaining: issues,
    original: code, response: code, target: issue(510, '天气错误', '跳过', [0]) } };
  const empty = trace('空回复'), first = trace(code);
  const source = { traceId: first };
  reportMvuSettlement({ traceId: empty }, { plan: { pending: '空回复' }, commands: '' });
  emptyReplyTrace.set(source, empty);
  rerollReceipt(source, floor).bind(reroll);
  reportMvuSettlement({ reroll: structuredClone(reroll) }, { plan: {}, commands: '', issues });
  expect(event(first)?.mvuResult).toBeUndefined();
  expect(event(empty)?.recovered).toBeFalsy();
  const next = { code, replayId: 'new' };
  reportMvuSettlement({ reroll }, { plan: {}, commands: '', issues }, false, next);
  expect(event(first)?.mvuResult).toBe('已重算所选项');
  expect(event(empty)?.recovered).toBe(true);
  expect(needsGenerationAttention(event(original)!)).toBe(true);
  const full = { code, content: story }, second = trace(code);
  const receipt = rerollReceipt({ traceId: second }, next);
  receipt.bind(full);
  reportMvuSettlement({ reroll: full }, { plan: {}, commands: '', issues }, false, { code });
  expect(event(second)?.mvuResult).toBe('部分应用');
  expect(needsGenerationAttention(event(second)!)).toBe(true);
  generationLog.clear();
  receipt.failed(Error('过期的错误'));
  expect(generationLog.snapshot()).toHaveLength(0);
});

function repairAttempt() {
  const code = update([weather]);
  const reroll: MvuReroll = { code, content: story, checkpoint: 'autosnap_123_mvu_example',
    repair: { original: '前一份代码', reason: '校验未通过' } };
  const id = trace(code, 'MVU · AI 修复');
  return { id, reroll };
}

it('AI 修复 HTTP 200 后回退，原记录给出安全的业务原因并保留同次响应', async () => {
  const { id, reroll } = repairAttempt();
  bindMvuRepairTrace(reroll, id, { code: '原操作' });
  const other = trace('其他楼', 'MVU · AI 修复');
  const load = vi.spyOn(save, 'loadSlot').mockImplementation(async (_, done) => { done?.(); return true; });
  await recoverRejectedReroll(reroll, 2, 4, Error('扣除「privateValue」缺少本轮实际消耗、归属或明确编号，请核对。'), vi.fn());
  expect(load).toHaveBeenCalledOnce();
  expect(event(id)).toMatchObject({ status: 200, stage: '校验', label: 'MVU · AI 修复',
    problem: expect.stringContaining('实际消耗'), reply: expect.stringContaining('山雾') });
  expect(JSON.stringify(event(id))).not.toContain('privateValue');
  expect(event(id)?.mvuCode).toBeUndefined();
  expect(event(other)?.problem).toBe('');
  expect(generationLog.snapshot()).toHaveLength(2);
});

it.each([false, true])('生成记录保留原回包，主输出按实际结算顺序合并，另有失败组 %s', partial => {
  const coins = { op: 'delta', path: '/主角/乐园币', value: 17 };
  const hp = { op: 'delta', path: '/主角/生命值', value: -1 };
  const secret = 'mock-private-credential';
  useSettings.setState({ textApi: { ...settings.textApi, apiKey: secret } });
  const tail = { op: 'replace', path: '/世界/地点', value: '山脚' + secret };
  const raw = update([hp]), id = trace(raw, 'MVU · AI 修复');
  const code = update([coins, hp, ...(partial ? [{ ...weather, value: '待重算' }] : []), tail]);
  const issues = partial ? [issue(510, '天气', '跳过', [2])] : [];
  const reroll: MvuReroll = { content: story, code, repair: { original: '旧代码', reason: '生命值' } };
  bindMvuRepairTrace(reroll, id, { code: '旧代码' });
  expect(event(id)?.mvuCode).toBeUndefined();
  reportMvuSettlement({ reroll }, { plan: {}, commands: '', issues }, false, { code, issues });
  const record = event(id)!;
  expect(record.mvuResult).toBe(partial ? '已修复所选项' : '已修复');
  expect(record.reply).toContain(JSON.stringify([hp]));
  expect(record.reply).not.toContain('乐园币');
  expect(record.mvuCode).not.toMatch(/Fog|待重算|mock-private/);
  expect(JSON.parse(record.mvuCode!.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)![1]))
    .toEqual([coins, hp, { ...tail, value: '山脚〔已隐藏〕' }]);
});

it('AI 修复发布成功后只解除同一原始楼层提示，仍有其他待核对项时单独标记所选项', () => {
  const before = { code: '原操作' }, partial = { code: '合并操作' };
  const original = trace(before.code);
  const issues = [issue(300, '测试', '跳过', [0])];
  reportMvuSettlement({ traceId: original }, { plan: {}, commands: '', issues }, false, before);
  const first = repairAttempt();
  bindMvuRepairTrace(first.reroll, first.id, before);
  reportMvuSettlement({ reroll: first.reroll }, { plan: {}, commands: '', issues }, false, partial);
  expect(event(first.id)).toMatchObject({ mvuResult: '已修复所选项', problem: '' });
  expect(needsGenerationAttention(event(original)!)).toBe(true);
  const wrong = repairAttempt();
  bindMvuRepairTrace(wrong.reroll, wrong.id, { ...partial });
  reportMvuSettlement({ reroll: wrong.reroll }, { plan: {}, commands: '' });
  expect(needsGenerationAttention(event(original)!)).toBe(true);
  const last = repairAttempt();
  bindMvuRepairTrace(last.reroll, last.id, partial);
  const { publish } = session();
  publish({ reroll: last.reroll });
  expect(event(last.id)).toMatchObject({ status: 200, problem: '', mvuResult: '已修复' });
  expect(event(original)).toMatchObject({ mvuResult: '已由 AI 修复', recovered: true });
  expect(needsGenerationAttention(event(original)!)).toBe(false);
});

it('AI 预检越界只保留错误类别，重放副本或清空记录后不能复活日志', () => {
  const { id, reroll } = repairAttempt();
  bindMvuRepairTrace(reroll, id, { code: '原操作' });
  const other = trace('其他楼');
  reportMvuSettlement({ reroll: structuredClone(reroll) }, { plan: {}, commands: '' });
  expect(event(id)?.mvuResult).toBeUndefined();
  noteMvuRepairFailure(id, Error('操作数量、顺序、路径或对象超出所选范围，privateValue'));
  expect(event(id)?.problem).toContain('修复范围');
  expect(event(id)?.problem).not.toContain('privateValue');
  expect(event(other)?.problem).toBe('');
  generationLog.clear();
  reportMvuSettlement({ reroll }, { plan: {}, commands: '' });
  noteMvuRepairFailure(id, '无效');
  expect(generationLog.snapshot()).toHaveLength(0);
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
  if (kind === '提交') expect(event(fixedId)?.mvuCode).toContain('山雾');
  else expect(event(fixedId)?.mvuCode).toBeUndefined();
  if (kind === '撤回') expect(event(fixedId)?.stage).toBe('写入');
  expect(!!row.mvu?.pending).toBe(kind !== '提交');
});
