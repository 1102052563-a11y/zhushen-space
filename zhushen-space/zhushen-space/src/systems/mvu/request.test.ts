import { afterEach, expect, it, vi } from 'vitest';
import { useSettings, type WorldBookEntry } from '../../store/settingsStore';
import * as api from '../apiChat';
import { loadNarrativeSources } from '../narrativeSources';
import { insertMvuPrompt, mvuWorldHeader } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';

vi.mock('../novelVec', () => ({ retrieveNovel: vi.fn(async () => []) }));
const settings = useSettings.getState();
const ep = { ...settings.api, modelId: 'local-test' };
const input = '登山 {{user}}';
const signal = new AbortController().signal;

afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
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

it('已保存的正文只有模型拒答时不为补录或重算额外请求变量', async () => {
  const send = vi.spyOn(api, 'apiChatFallback');
  await expect(requestMvuUpdate({ prompt: '协议', input, apiChain: [ep] },
    '抱歉，我无法回应这个请求或按此设定生成内容。', signal)).rejects.toThrow('重新生成正文');
  expect(send).not.toHaveBeenCalled();
});
