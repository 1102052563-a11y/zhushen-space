import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import { EmptyCompletionError } from '../completionStatus';
import { generationLog } from '../generationDiagnostics';
import { requestAiRepair } from './aiRepair';
import type { AiRepairInput } from './aiRepairInput';
import { captureContext } from './context';
import { readMvuEnvelope } from './envelope';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const defaults = useSettings.getState();
const ep = { ...defaults.api, modelId: 'mock', baseUrl: 'https://mock.invalid', apiKey: 'test-secret' };
const input = '出门 {{user}}', story = '你看见大雾。';
const original = '<UpdateVariable><Analysis>Fog</Analysis><JSONPatch>[{"op":"replace","path":"/世界/天气","value":123}]</JSONPatch></UpdateVariable>';
const fixed = original.replace('123', '"大雾"');
const failure = issue(510, '天气必须是字符串。', '跳过', [0]);
const repair: AiRepairInput = { code: original, reason: '第1条 /世界/天气 核对失败', issues: [failure] };
const signal = new AbortController().signal;
function before() {
  const { data, rules } = buildMvuSnapshot(input);
  const snapshot = { ...data, 本楼标记: '行动前的原始值', _离场原卡编号: ['隐藏的索引'] };
  return { data: snapshot, rules, worldBookText: '山顶的世界设定', context: captureContext(snapshot, '隐藏的筛选上下文'),
    pendingEnemies: { 私有: '只用于本地对账' } };
}
beforeEach(() => {
  useSettings.setState({ mvuApi: ep, mvuUseSharedApi: false, variableAutoRepair: false, variableJson: false,
    mvuBreak: { strategy: 'other', presetId: '不存在的重算预设', randomHeader: true } });
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(defaults, true);
  generationLog.clear();
});

it('手动 AI 修复只请求一次，使用同次原代码、完整报错、行动前公开视图和专属预设', async () => {
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: fixed, api: ep, traceId: 17 });
  const other = { ...issue(210, '体力值越界', '拦截', [1, 3]), internal: '不发送的诊断字段' };
  const source = '<think>思考草稿</think>' + story + '<state>内部标记</state>' + original.replace('Fog', '另一份旧补丁');
  const result = await requestAiRepair(before(), input, source, { ...repair, issues: [failure, other] }, signal);
  expect(result).toEqual({ code: fixed, traceId: 17 });
  expect(send).toHaveBeenCalledOnce();
  const [chain, messages, options] = send.mock.calls[0];
  expect(chain).toEqual([ep]);
  expect(options).toMatchObject({ singleAttempt: true, preExpanded: true, rawLang: true, foreground: true,
    signal, label: 'MVU · AI 修复', extra: { temperature: 0.05 } });
  const all = messages.map(m => m.content).join('\n');
  expect(all).toContain('【MVU · AI 修复】');
  expect(all).toContain('行动前的原始值');
  expect(all).toContain('山顶的世界设定');
  expect(all).toContain('保留正确操作');
  expect(all).toContain('换装、换包、脱下、收起不等于消耗');
  expect(all).toContain('禁止改成 remove');
  expect(all).not.toMatch(/隐藏的|只用于本地对账|不发送的诊断字段|思考草稿|内部标记|另一份旧补丁|test-secret|mock.invalid|重算预设/);
  const [facts, correction] = messages.filter(m => m.role === 'user').map(m => m.content);
  expect(JSON.parse(facts)).toMatchObject({ 玩家行动: input, 本轮正文: story, 本次报错明细: [
    { 错误码: 'MVU-510', 原因: failure.reason, 操作序号: [1] },
    { 模块: '生命与能量', 原因: other.reason, 操作序号: [2, 4] },
  ] });
  expect(JSON.parse(correction.split('\n')[1])).toEqual({ 校验错误: repair.reason, 上次返回: original });
  expect(correction).toContain('整份 MVU 代码');
  expect(correction).toContain('非空操作数组');
});

it.each([false, true])('只修复指定的操作，支持独立 JSON 格式和正文共享路由，小组回复 %s', async groupOnly => {
  const shared = { ...ep, baseUrl: 'https://shared.invalid' };
  useSettings.setState({ variableJson: true, mvuUseSharedApi: true, textUseSharedApi: true, api: shared });
  const cloud = { op: 'replace', path: '/世界/天气', value: '大雾' };
  const gate = { op: 'replace', path: '/世界/地点', value: '城门' };
  const content = JSON.stringify({ 更新: [cloud, gate] });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: shared });
  const bad = [{ ...cloud, value: 123 }, { ...gate, value: 456 }];
  const code = JSON.stringify({ 更新: groupOnly ? bad : [gate, cloud, gate, bad[0], cloud, bad[1]] });
  const issues = [issue(510, '原楼报错', '跳过', [3, 5])];
  const result = await requestAiRepair(before(), input, story, { code, reason: '同次报错', issues, indices: [3, 5], groupOnly }, signal);
  const [chain, messages, options] = send.mock.calls[0];
  expect(chain).toEqual([shared]);
  const last = messages.at(-1)!.content;
  expect(messages.some(m => m.content.includes('原楼报错'))).toBe(!groupOnly);
  expect(JSON.parse(last.split('\n')[1])).toEqual({ 校验错误: '同次报错', 上次返回: code });
  expect(last).toContain(groupOnly ? '仅含失败小组的回复' : '上次返回是整楼代码');
  expect(last).toContain('4、6');
  expect(last).toContain('只返回这 2 条操作');
  expect(last).toContain('保留原顺序、路径和对象身份');
  expect(last).toContain('{"更新":[]}');
  expect(options?.extra).toMatchObject({ response_format: { type: 'json_object' } });
  expect(readMvuEnvelope(result.code, 'separate').patch).toEqual(JSON.parse(content).更新);
});

it('没有成对的代码和报错、有效正文、有效接口或已取消时不发送', async () => {
  const send = vi.spyOn(api, 'apiChatFallback');
  const base = before();
  for (const bad of [{ code: '' }, { reason: '  ' }, { code: '抱歉，我无法回应这个请求。' }])
    await expect(requestAiRepair(base, input, story, { ...repair, ...bad }, signal)).rejects.toThrow('缺少可修复');
  await expect(requestAiRepair(base, input, original, repair, signal)).rejects.toThrow('有效正文');
  await expect(requestAiRepair(base, input, story, repair, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  useSettings.setState({ mvuApi: { ...ep, apiKey: '' } });
  await expect(requestAiRepair(base, input, story, repair, signal)).rejects.toThrow('MVU API');
  expect(send).not.toHaveBeenCalled();
});

it.each(['空答', '截断', '拒答', '停止', '服务异常'])('禁止自动补取，停止或异常不泄漏服务端内容 · %s', async kind => {
  useSettings.setState({ variableAutoRepair: true });
  const ctrl = new AbortController();
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    if (kind === '空答') throw new EmptyCompletionError('stop', false);
    if (kind === '服务异常') throw Error('HTTP 500 ' + ep.apiKey);
    if (kind === '停止') ctrl.abort();
    return { content: kind === '拒答' ? '抱歉，我无法回应这个请求。' : fixed, api: ep, finish: kind === '截断' ? 'length' : 'stop' };
  });
  const result = requestAiRepair(before(), input, story, repair, ctrl.signal);
  await expect(result).rejects.toThrow(/AI 修复/);
  await expect(result).rejects.not.toThrow(ep.apiKey);
  expect(send).toHaveBeenCalledOnce();
});
