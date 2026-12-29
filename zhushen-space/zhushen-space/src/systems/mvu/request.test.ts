import { afterEach, expect, it, vi } from 'vitest';
import { useSettings, type WorldBookEntry } from '../../store/settingsStore';
import * as api from '../apiChat';
import { loadNarrativeSources } from '../narrativeSources';
import { insertMvuPrompt, mvuWorldHeader } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';
import { failureIssue } from './settlementGroups';

vi.mock('../novelVec', () => ({ retrieveNovel: vi.fn(async () => []) }));
const settings = useSettings.getState();
const ep = { ...settings.api, modelId: 'local-test' };
const input = '登山 {{user}}';
const signal = new AbortController().signal;

afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
});

it('整轮重算沿用独立接口的 JSON 选项，仍保留完整正文', async () => {
  useSettings.setState({ variableJson: true });
  const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, true);
  const request = splitMvuRequest(prompt, input, [ep]).mvuUpdate!;
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: '{"更新":[]}' });
  await requestMvuUpdate({ ...request, reroll: true }, '穿过山谷。', signal);
  const [, messages, opts] = call.mock.calls[0];
  expect(opts?.extraForApi?.(ep)).toMatchObject({ response_format: { type: 'json_object' } });
  expect(messages.some(row => row.content.includes('穿过山谷。'))).toBe(true);
});

it.each([true, false])('JSON 模式只在重算时附上一次报错提示，保留末尾格式要求 · %s', async reroll => {
  useSettings.setState({ variableJson: true });
  const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, true);
  const request = splitMvuRequest(prompt, input, [ep]).mvuUpdate!;
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: '{"更新":[]}' });
  const feedback = '上次操作填错了只读字段';
  await requestMvuUpdate({ ...request, reroll, feedback }, '穿过山谷。', signal);
  expect(call).toHaveBeenCalledOnce();
  const [, rows, opts] = call.mock.calls[0];
  expect(opts?.extraForApi?.(ep)).toMatchObject({ response_format: { type: 'json_object' } });
  expect(rows.map(m => m.content).join('').split(feedback)).toHaveLength(reroll ? 2 : 1);
  expect(rows.at(-1)?.content).not.toContain(feedback);
});

it.each([true, false])('检查点恢复后按原命中条目分配世界书，独立生成=%s', async separate => {
  const entry: WorldBookEntry = { uid: 1, key: [], keysecondary: [], enabled: true, order: 1, position: 0,
    comment: '[MVU-plot]登山', content: '@山道剧情', constant: true, selective: false };
  const sources = await loadNarrativeSources(input, [], 10, [{
    id: 'mountain', name: '登山', enabled: true, createdAt: 1, entries: [
      entry, { ...entry, uid: 2, comment: '[mvu_update]', content: '@变量规则 {{lastUserMessage}} {{format_message_variable::stat_data}}' },
      { ...entry, uid: 3, comment: '环境', content: '@山顶积雪' },
      { ...entry, uid: 4, comment: '[initvar]', content: '@旧初始值' },
    ],
  }], signal, { separate });
  const messages = insertMvuPrompt([{ role: 'system', content: sources.worldInfoText },
    { role: 'user', content: input }], input, separate, sources.mvuWorld);
  const restored = splitMvuRequest(JSON.parse(JSON.stringify(messages)), input, separate ? [ep] : undefined);
  const text = restored.story.map(m => m.content).join('\n');
  expect(text).toContain('@山道剧情');
  expect(text).toContain('@山顶积雪');
  expect(text).not.toContain('@旧初始值');
  expect(text).not.toContain(mvuWorldHeader);
  expect(text.includes('@变量规则')).toBe(!separate);
  expect(restored.mvuWorld).toContain('@山顶积雪');
  expect(restored.mvuWorld).toContain('@变量规则 登山 {{user}} （见本轮变量表）');
  expect(restored.mvuWorld).not.toContain('@山道剧情');
  expect(restored.mvuWorld).not.toContain('@旧初始值');
  if (separate) expect(restored.mvuUpdate?.world).toBe(restored.mvuWorld);
  else expect(restored.mvuUpdate).toBeUndefined();
});

it('关闭方案后保留变量资料和更新协议，不附加内置提示词', async () => {
  settings.setMvuBreak({ strategy: 'off' });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '结果', api: ep });
  const result = await requestMvuUpdate({ prompt: '协议', input, world: '规则', apiChain: [ep] }, '到达', signal);
  expect(result.update).toBe('结果');
  expect(send.mock.calls[0][1].map(m => m.content)).toEqual(['规则', '协议', JSON.stringify({ 玩家行动: input, 本轮正文: '到达' })]);
  expect(send.mock.calls[0][2]?.preparedForApi).toBeUndefined();
});

it('正文生成后若所选预设缺失，保留剧情，提示重新选择且不请求模型', async () => {
  settings.setMvuBreak({ strategy: 'other', presetId: 'missing' });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '结果', api: ep });
  const result = await requestMvuUpdate({ prompt: '协议', input, world: '规则', apiChain: [ep] }, '到达', signal);
  expect(result).toMatchObject({ world: '规则', update: '', pending: expect.stringContaining('预设') });
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ['等待模型首包超时（300 秒）', '等待首包超时'],
  ['模型返回中断，已连续 120 秒未收到数据', '接收数据中断超时'],
  ['模型请求达到总时限', '达到请求总时限'],
  ['模型返回中断，已连续 120 秒无有效增量', '接收数据中断超时'],
  ['模型请求达到总时限（仅收到推理，未收到正式内容）', '仅收到推理，没有正式更新'],
])('变量接口 %s 单列接口原因，不当作格式错误，也不回显异常或追加请求', async (reason, expectText) => {
  const send = vi.spyOn(api, 'apiChatFallback').mockRejectedValue(new DOMException(reason + ' 禁止回显', 'TimeoutError'));
  const result = await requestMvuUpdate({ prompt: '协议', input, apiChain: [ep] }, '到达', signal);
  expect(result.pending).toContain(expectText);
  expect(result.pending).not.toContain('禁止回显');
  expect(result.update).toBe('');
  expect(failureIssue(result.pending!)).toMatchObject({ code: 'MVU-101', module: '变量接口' });
  expect(failureIssue('标签错位').code).toBe('MVU-100');
  expect(send).toHaveBeenCalledOnce();
});

it('已保存的正文只有模型拒答时不为补录或重算额外请求变量', async () => {
  const send = vi.spyOn(api, 'apiChatFallback');
  await expect(requestMvuUpdate({ prompt: '协议', input, apiChain: [ep] },
    '抱歉，我无法回应这个请求或按此设定生成内容。', signal)).rejects.toThrow('重新生成正文');
  expect(send).not.toHaveBeenCalled();
});
