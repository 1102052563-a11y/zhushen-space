import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { AgentFiles, AgentTimeline } from './AgentTimeline';
import { AGENT_DEFAULTS } from '../systems/agent/agentTypes';

const fixture = vi.hoisted(() => ({
  desktop: true,
  running: true,
  run: { id: 'test', rounds: 2, commits: 1, toolCalls: 3, events: [{ type: 'pause' }], status: 'cancelled' },
}));
vi.mock('../platform', () => ({ isDesktop: () => fixture.desktop }));
vi.mock('../store/settingsStore', () => ({
  useSettings: (select: (state: unknown) => unknown) => select({ agentNarrative: { enabled: true } }),
}));
vi.mock('../store/agentRunStore', () => ({
  useAgentRun: (select: (state: unknown) => unknown) => select({
    runs: [fixture.run], active: fixture.running ? fixture.run : null, persistFiles: {},
  }),
}));

it('并行委派默认关闭，暂停入口只在桌面运行中出现', () => {
  expect(AGENT_DEFAULTS.parallelDelegates).toBe(false);
  const render = () => renderToStaticMarkup(createElement(AgentTimeline));
  expect(render()).toContain('暂停并保留进度');
  expect(render()).toContain('重新请求');
  fixture.desktop = false;
  expect(render()).not.toContain('暂停并保留进度');
  fixture.desktop = true;
  fixture.running = false;
  expect(render()).not.toContain('暂停并保留进度');
  expect(render()).toContain('已暂停');
  expect(render()).not.toContain('已取消');
});

it('工作区默认打开正文，按纯文本只读呈现，不执行文件内 HTML', () => {
  const files = { '草稿.md': '其他内容', 'output/main.md': '第一行\n<script>未知</script>' };
  const html = renderToStaticMarkup(createElement(AgentFiles, { files, memory: false }));
  expect(html).toContain('选择主工作区文件');
  expect(html).toContain('草稿.md');
  expect(html).toContain('第一行\n&lt;script&gt;未知&lt;/script&gt;');
  expect(html).not.toMatch(/<script|<textarea|contenteditable|其他内容/i);
});

it('分支记忆与临时工作区分别显示，空记忆有独立提示', () => {
  const render = (files: Record<string, string>) => renderToStaticMarkup(createElement(AgentFiles, { files, memory: true }));
  expect(render({})).toContain('本分支暂无跨回合记忆');
  expect(render({ 'persist/剧情.txt': '旧城见面' })).toContain('旧城见面');
  expect(render({ 'persist/剧情.txt': '' })).toContain('空文件');
});
