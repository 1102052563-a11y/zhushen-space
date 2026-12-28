import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { isModelServiceError, serviceErrorReason } from './completionStatus';
import { completeEvolutionCommands } from './evolutionRequest';
import { generationLog, generationScope } from './generationDiagnostics';
import { repairMvuTurn } from './mvu/automaticRepair';
import { readMvuEnvelope } from './mvu/envelope';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { isVariableRefusal } from './mvu/refusal';
import { requestMvuUpdate, splitMvuRequest } from './mvu/request';
import { reportMvuSettlement } from './mvu/settlementDiagnostics';
import { parseNarrativeReply } from './narrativeOutput';
import { requestEvolutionCommands } from './requestEvolutionCommands';

const failure = 'I encountered an error doing what you asked. Could you try again?';
const settings = useSettings.getState();
const endpoint = { ...settings.api, apiKey: 'mock', modelId: 'gemini-4c', baseUrl: 'https://example.invalid' };
const input = '出门', story = '车夫向你点头。', signal = new AbortController().signal;
const current = () => true;
const prepare = () => splitMvuRequest(insertMvuPrompt([
  { role: 'system', content: '规则' }, { role: 'user', content: input },
], input, true), input, [endpoint]).mvuUpdate!;
function reply(content: string, finish = 'stop') {
  return Response.json({ choices: [{ message: { content }, finish_reason: finish }] });
}
beforeEach(() => {
  useSettings.setState({ mvuGuardMode: 'relaxed', variableAutoRepair: true, variableRepairEndpoint: '',
    apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => { throw Error('意外的后续请求'); }));
});
afterEach(() => {
  generationLog.clear();
  useSettings.setState(settings, true);
  vi.unstubAllGlobals();
});

const alternate = 'I seem to be encountering an error. Can I try something else for you?';

it.each([failure, alternate, alternate + '\n\n', failure.toUpperCase(), failure.toLowerCase().replace('. ', '.\r\n  ')])(
  '整句服务错误和拒答分开处理，常规和 MVU 正文均不进入结算 %s', async content => {
    expect(isModelServiceError(content)).toBe(true);
    expect(isVariableRefusal(content)).toBe(false);
    expect(() => parseNarrativeReply(content)).toThrow(serviceErrorReason.story);
    expect(() => parseNarrativeReply(content, {})).toThrow(serviceErrorReason.story);
    await expect(requestMvuUpdate(prepare(), content, signal)).rejects.toThrow(serviceErrorReason.story);
    expect(fetch).not.toHaveBeenCalled();
  });

it('不扫描叙述、角色台词、普通报错、指令值或相似的半句话', () => {
  for (const text of ['“' + alternate + '”', alternate + ' 门开了。', '“' + failure + '”', '托比说 ' + failure, failure + ' He turned away.', 'Could you try again?',
    'I encountered an error doing what you asked.', 'I encountered an error fixing your engine. Could you try again?']) {
    expect(isModelServiceError(text)).toBe(false);
    expect(parseNarrativeReply(text, {}).text).toBe(text);
  }
  const op = { op: 'replace', path: '/主角/状态', value: failure };
  expect(readMvuEnvelope(JSON.stringify([op]), 'separate').patch).toEqual([op]);
  const change = '<state>character.B1.location = "' + failure + '"</state>';
  expect(completeEvolutionCommands(change, '主角')).toContain(failure);
});

it.each(['stop', 'length'])('独立 MVU HTTP 200 %s 是服务错误，保留回包，不续写或纠错', async finish => {
  vi.mocked(fetch).mockResolvedValueOnce(reply(failure, finish));
  const source = await requestMvuUpdate(prepare(), story, signal);
  const result = await repairMvuTurn(story, source, input, [], endpoint, signal, current, vi.fn());
  const plan = prepareMvuSettlement(result.text, result.source, input);
  reportMvuSettlement(source, plan);
  expect(fetch).toHaveBeenCalledOnce();
  expect(result.text).toBe(story);
  expect(result.source).toMatchObject({ update: failure, pending: serviceErrorReason.mvu });
  expect(result.source.correction).toBeUndefined();
  expect(plan.issues).toMatchObject([{ code: 'MVU-101' }]);
  expect(plan.apply).toBeUndefined();
  expect(generationLog.snapshot()).toMatchObject([{ reply: failure, status: 200, stage: '响应', problem: serviceErrorReason.mvu,
    hint: expect.stringContaining('只重算失败') }]);
  expect(prepareMvuSettlement(story, { update: failure }).issues?.[0].code).toBe('MVU-101');
});

it.each([['主角', 'stop'], ['物品', 'length']] as const)('%s HTTP 200 %s 保留原始错误而不请求格式修复', async (task, finish) => {
  vi.mocked(fetch).mockResolvedValueOnce(reply(failure, finish));
  const scope = generationScope();
  const call = requestEvolutionCommands(task, [endpoint], '规则', story, { current }, scope)
    .catch(error => { scope.fail(error); throw error; });
  await expect(call).rejects.toThrow(serviceErrorReason.variable);
  expect(fetch).toHaveBeenCalledOnce();
  expect(generationLog.snapshot()).toMatchObject([{ reply: failure, status: 200, stage: '响应', problem: serviceErrorReason.variable }]);
});

it('原生直通仍将原回复交给原生路径', async () => {
  useSettings.setState({ mvuGuardMode: 'native' });
  vi.mocked(fetch).mockResolvedValueOnce(reply(failure));
  expect(parseNarrativeReply(failure, {}).text).toBe(failure);
  const source = await requestMvuUpdate(prepare(), story, signal);
  expect(source.update).toBe(failure);
  expect(source.pending).toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
});
