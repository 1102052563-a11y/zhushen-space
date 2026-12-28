import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAdvisor } from '../store/advisorStore';
import { useMisc } from '../store/miscStore';
import { usePromptOverride } from '../store/promptOverrideStore';
import { useSettings, type ApiEndpoint } from '../store/settingsStore';
import { acceptAdvisorCard, advisorContext, advisorHistory, advisorRoute, askAdvisor, recentStory } from './advisor';
import { apiChatFallback } from './apiChat';
import { cancelBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { emptyStory } from './storyMemory/types';

vi.mock('./apiChat', async original => ({ ...await original<typeof import('./apiChat')>(), apiChatFallback: vi.fn() }));

const endpoint = (id: string): ApiEndpoint => ({
  id, name: id, modelId: id, enabled: true, apiKey: 'mock', baseUrl: 'https://example.invalid',
  temperature: 0.5, topP: 1, maxTokens: 1500,
});
const model = endpoint('顾问');
const ask = vi.mocked(apiChatFallback);
const raw = '可以先问船夫。<proposal kind="thread">{"title":"河底的影子"}</proposal>';
const scene: ChatMessage[] = [
  { role: 'system', id: 0, content: '隐藏指令' },
  { role: 'user', id: 1, content: '上船', inputImages: ['图像'] },
  { role: 'assistant', id: 2, content: '船夫注视水面。', raw: '原始回复', think: '草稿', mvu: { code: '变量更新' } },
  { role: 'assistant', id: 3, content: '未发布', narrativeDraft: '临时' },
];
const original = useSettings.getState();
const misc = useMisc.getState();
beforeEach(() => {
  useSettings.setState({ apiLibrary: [model, endpoint('杂项'), endpoint('正文')], apiRoutes: { advisor: [model.id] } });
  useMisc.setState({ worldName: '水城', turnCount: 8, storyMemory: emptyStory(), tasks: [], storyThreads: [] });
  useAdvisor.getState().clear();
  ask.mockReset();
});
afterEach(() => {
  useSettings.setState(original);
  useMisc.setState(misc);
  usePromptOverride.getState().clearAll();
  useAdvisor.getState().clear();
});

it('接口依次采用独立路由、杂项路由和对应单接口，共用但没有单接口时可沿用正文路由', () => {
  useMisc.setState({ miscUseSharedApi: false, miscApi: endpoint('单独') });
  expect(advisorRoute().chain[0].modelId).toBe('顾问');
  useSettings.setState({ apiRoutes: { advisor: ['已删除'], misc: ['杂项', '正文'] } });
  expect(advisorRoute().chain.map(a => a.modelId)).toEqual(['杂项', '正文']);
  useSettings.setState({ apiRoutes: { text: ['正文'] } });
  expect(advisorRoute().chain[0].modelId).toBe('单独');
  useMisc.setState({ miscUseSharedApi: true });
  useSettings.setState({ textUseSharedApi: true, api: { ...model, apiKey: '' } });
  expect(advisorRoute().chain[0].modelId).toBe('正文');
});

it('只读已发表的可见楼层，大段文字截取结尾，关闭附带正文可排除最近行动', () => {
  expect(recentStory(scene)).toBe('【行动】上船\n【正文】船夫注视水面。');
  const long = recentStory(Array.from({ length: 5 }, (_, id) =>
    ({ role: 'assistant', id, content: '长文'.repeat(5000) + '最后一句' })));
  expect(long.length).toBeLessThanOrEqual(3500);
  expect(long.endsWith('最后一句')).toBe(true);
  expect(advisorContext(scene, false).text).not.toContain('船夫');
});

it('参考本世界的手动伏笔与总结线索，屏蔽异世界及已回收条目', () => {
  useMisc.setState({ storyThreads: [
    { id: '11', title: '海星', world: '水城', state: '埋下' },
    { id: '12', title: '旧线索', world: '水城', state: '已回收' },
    { id: '13', title: '别处', world: '山城', state: '埋下' },
  ], storyMemory: { ...emptyStory(), threads: [
    { id: 'F1', text: '不明灯火', source: 'S1', status: 'uncertain' },
    { id: 'F2', text: '旧灯', source: 'S1', status: 'done' },
  ] } });
  const ctx = advisorContext(scene, true);
  expect(ctx.threads).toBe(2);
  expect(ctx.text).toMatch(/海星[\s\S]*不明灯火/);
  expect(ctx.text).not.toMatch(/旧线索|别处|旧灯/);
});

it('追问只带同世界最近 6 轮，完整提案不回传，孤立旧消息不会错配', () => {
  const session = useAdvisor.getState();
  for (let i = 0; i < 8; i++) session.commitExchange('提问' + i, raw, '水城', i);
  session.commitExchange('不应再见', '别处', '山城', 2);
  session.push('user', '孤立', '水城');
  const history = advisorHistory(useAdvisor.getState().msgs, '水城');
  expect(history).toHaveLength(12);
  expect(history[0].content).toBe('提问2');
  expect(JSON.stringify(history)).not.toMatch(/河底|proposal|不应再见|别处|孤立/);
});

it('提问只写参谋记录，过滤推理，流式输出不提前暴露卡片，重复确认只生效一次', async () => {
  const preview = vi.fn();
  usePromptOverride.getState().setOverride('ADVISOR_SYSTEM_RULE', '自定义顾问规则');
  useAdvisor.getState().setDraft('再看看');
  ask.mockImplementationOnce(async (_chain, messages, opts) => {
    expect(messages[0].content).toContain('自定义顾问规则');
    expect(messages.at(-1)).toEqual({ role: 'user', content: '再看看' });
    opts?.onDelta?.('<think>未完成');
    opts?.onDelta?.('<think>不要展示</think>' + raw.slice(0, -12));
    expect(useAdvisor.getState().msgs).toHaveLength(0);
    return { api: model, content: '<think>推理</think>' + raw };
  });
  expect(await askAdvisor('再看看', scene, true, new AbortController().signal, preview)).toBe(true);
  expect(preview.mock.calls).toEqual([[''], ['可以先问船夫。']]);
  const { msgs, draft } = useAdvisor.getState();
  expect(msgs[1]).toMatchObject({ role: 'assistant', content: raw, turn: 8, world: '水城' });
  expect(draft).toBe('');
  expect(useMisc.getState().storyThreads).toHaveLength(0);
  expect(acceptAdvisorCard(msgs[1], 0).ok).toBe(true);
  expect(acceptAdvisorCard(msgs[1], 0).ok).toBe(false);
  expect(useAdvisor.getState().msgs[1].applied).toEqual([0]);
  expect(useMisc.getState().turnCount).toBe(8);
  expect(useMisc.getState().storyThreads).toHaveLength(1);
});

it.each(['停止', '切档', '清空', '换世界', '下一回合'])('%s后迟到的回复不得写入', async cause => {
  const ctrl = new AbortController();
  const preview = vi.fn();
  ask.mockImplementationOnce(async (_c, _m, opts) => {
    if (cause === '停止') ctrl.abort();
    if (cause === '切档') cancelBackground();
    if (cause === '清空') useAdvisor.getState().clear();
    if (cause === '换世界') useMisc.setState({ worldName: '新城' });
    if (cause === '下一回合') useMisc.setState({ turnCount: 9 });
    opts?.onDelta?.(raw);
    return { api: model, content: raw };
  });
  await expect(askAdvisor('打听', scene, true, ctrl.signal, preview)).resolves.toBe(false);
  expect(preview).not.toHaveBeenCalled();
  expect(useAdvisor.getState().msgs).toEqual([]);
});

it('失败保留问题草稿，重试不产生重复记录，旧卡不能在新世界应用', async () => {
  useAdvisor.getState().setDraft('打听');
  ask.mockRejectedValueOnce(Error('请求失败')).mockResolvedValueOnce({ api: model, content: raw });
  const send = () => askAdvisor('打听', scene, false, new AbortController().signal, vi.fn());
  await expect(send()).rejects.toThrow('请求失败');
  expect(useAdvisor.getState()).toMatchObject({ draft: '打听', msgs: [] });
  await send();
  expect(useAdvisor.getState().msgs).toHaveLength(2);
  useMisc.setState({ worldName: '山城' });
  expect(acceptAdvisorCard(useAdvisor.getState().msgs[1], 0).ok).toBe(false);
  expect(useMisc.getState().storyThreads).toHaveLength(0);
});
