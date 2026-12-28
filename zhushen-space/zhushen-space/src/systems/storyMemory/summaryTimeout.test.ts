import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import { requestStory } from './api';
import { readStoryConfig } from './migration';
import { summaryPrompt } from './prompts';

vi.mock('../apiChat', () => ({ apiChatFallback: vi.fn(async () => ({ content: 'ok' })) }));
const store = useSettings.getState();
afterEach(() => {
  useSettings.setState(store, true);
  vi.clearAllMocks();
});

describe('跨楼剧情总结的等待时间', () => {
  it('长篇素材完整保留，独立总结在原文之后再次指定归档格式，合并模式仍只追加独立标签', () => {
    const cfg = readStoryConfig({});
    const text = '查过旧账，工钱尚未领取。'.repeat(2700);
    const plan = { kind: 'small' as const, id: 'S0002', world: '白雾峡湾', from: 5, to: 5, threads: [],
      rows: [{ world: '白雾峡湾', turn: 5, rowId: 10, input: '查账', text }] };
    const request = summaryPrompt(plan, cfg);
    expect(request.user).toContain(text);
    expect(request.user.slice(request.user.lastIndexOf(text) + text.length)).toContain('只返回一个 JSON 对象');
    const shared = summaryPrompt(plan, cfg, true);
    expect(shared.user).not.toContain('【归档要求】');
    expect(shared.system).toContain('<storySummary>');
  });
  it('保留旧档自定义时限，单独配置时校验范围', () => {
    expect(readStoryConfig({ requestTimeout: 45 }).summaryFirstByteTimeout).toBe(45);
    expect(readStoryConfig({ requestTimeout: 90 }).summaryFirstByteTimeout).toBe(300);
    expect(readStoryConfig({ requestTimeout: 45, summaryFirstByteTimeout: 700 }).summaryFirstByteTimeout).toBe(300);
    expect(readStoryConfig({ summaryFirstByteTimeout: 0 }).summaryFirstByteTimeout).toBe(15);
  });

  it.each(['summary', 'large', 'index'] as const)('独立设置首包时限且每批只发起一次调用 %s', async task => {
    useSettings.setState({
      storyConfig: readStoryConfig({ requestTimeout: 90, summaryFirstByteTimeout: 270 }),
      apiRoutes: {}, nmUseSharedApi: false, variableJson: true,
      nmApi: { ...store.nmApi, baseUrl: 'https://mock.test/v1', apiKey: 'test-value', modelId: 'sample' },
    });
    await requestStory(task, '规则', '全文');
    expect(apiChatFallback).toHaveBeenCalledTimes(1);
    const [, messages, options] = vi.mocked(apiChatFallback).mock.calls[0];
    expect(messages.at(-1)?.content).toBe('全文');
    expect(options?.timeoutMs).toBe(90000);
    expect(!!options?.extraForApi).toBe(task !== 'index');
    expect(options?.firstByteTimeoutMs).toBe(task === 'index' ? undefined : 270000);
  });
});
