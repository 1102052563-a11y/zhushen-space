import { beforeEach, expect, it, vi } from 'vitest';
import { myTextChain, povAlign, povDeriveBranches, povJson, povRender } from './mpPovGeneration';

const { chat, settings, profiles } = vi.hoisted(() => ({
  chat: vi.fn(),
  profiles: vi.fn(),
  settings: { textUseSharedApi: false, api: { baseUrl: 'shared', apiKey: 'mock' }, textApi: { baseUrl: 'text', apiKey: 'mock' }, narrativePov: 'off' },
}));
vi.mock('../store/settingsStore', () => ({
  useSettings: { getState: () => settings },
  resolveApiChain: (_type: string, config: unknown) => [config],
}));
vi.mock('./apiChat', () => ({ apiChatFallback: chat }));
vi.mock('./mpSnapshot', () => ({ buildPartyProfiles: profiles }));
vi.mock('./stateParser', () => ({ lenientJsonParse: JSON.parse }));
vi.mock('../promptRules', () => ({
  buildPovBranchRule: () => '分支',
  buildPovRenderRule: (name: string, others: string[], pov: string, profile: string) => [name, others.join('、'), pov, profile].join(' '),
  buildPovAlignRule: (name: string) => name,
}));

const signal = new AbortController().signal;
const roster = [{ id: 'HOST', name: '甲', text: '左' }, { id: 'A', name: '乙', text: '右' }];
beforeEach(() => {
  chat.mockReset();
  profiles.mockReset();
  settings.textUseSharedApi = false;
  settings.narrativePov = 'off';
  settings.textApi.apiKey = 'mock';
});

it('正文接口跟随共享设置，未配置时不发送请求', async () => {
  settings.textUseSharedApi = true;
  expect(myTextChain()).toEqual([settings.api]);
  settings.textUseSharedApi = false;
  settings.textApi.apiKey = '';
  const drafts = { HOST: '初稿' };
  expect(await povAlign(drafts, roster, signal)).toBe(drafts);
  expect(await povDeriveBranches(roster, [], signal)).toEqual({});
  expect(await povRender('提纲', '甲', [], '', signal)).toBe('');
  expect(chat).not.toHaveBeenCalled();
});

it('保留最近两条有效剧情、队伍档案和原提示词，宽松提取大纲及隐藏条件 JSON', async () => {
  profiles.mockReturnValue('双人小队');
  chat.mockResolvedValue({ content: '前缀 {"outlines":{"HOST":"上山","A":null}} 后缀' });
  const result = await povDeriveBranches(roster, [
    { role: 'assistant', content: '太早' }, { role: 'assistant', content: '早' }, { role: 'user', content: '行动' },
    { role: 'assistant', content: '晚' }, { role: 'assistant', content: '🎬 主控编排中' },
  ], signal);
  expect(result).toEqual({ HOST: '上山', A: '' });
  expect(chat).toHaveBeenCalledWith([settings.textApi], [
    { role: 'system', content: '分支' },
    { role: 'user', content: '【队伍档案】\n双人小队\n\n【最近剧情】\n早\n晚\n\n据上面的队伍档案与剧情，为每位玩家规划本回合分头支线，只输出 JSON 对象。' },
  ], { promptTask: 'mpBranches', foreground: true, timeoutMs: 120000, signal });
  expect(povJson('说明 {"conditions":[1]}').conditions).toEqual([1]);
  expect(povJson('{坏数据}')).toEqual({});
});

it('独立见闻只把公开线索送入全局规划，校对每人时隔离其他人的初稿和大纲', async () => {
  chat.mockResolvedValue({ content: '{"outlines":{"HOST":"山路","A":"密道"}}' });
  const outlines = await povDeriveBranches(roster, [], signal, [{ name: '甲', text: '蓝结' }]);
  expect(chat.mock.calls[0][1][1].content).toContain('蓝结');
  chat.mockResolvedValue({ content: '' });
  await povAlign({ HOST: '山中有鸟', A: '洞里有灯' }, roster, signal, outlines);
  const one = chat.mock.calls[1][1][1].content, two = chat.mock.calls[2][1][1].content;
  expect(one).toContain('山路');
  expect(one).not.toMatch(/密道|洞里有灯/);
  expect(two).toContain('密道');
  expect(two).not.toMatch(/山路|山中有鸟/);
});

it('代写使用来宾档案和当前人称，去除正文首尾空白', async () => {
  chat.mockResolvedValue({ content: '  正文 ' });
  for (const [selection, label] of [['off', '第二人称（你）'], ['first', '第一人称（我）'], ['third', '第三人称']]) {
    settings.narrativePov = selection;
    expect(await povRender('出发', '乙', ['甲'], '来宾档案', signal)).toBe('正文');
    expect(chat.mock.lastCall?.[1]).toEqual([
      { role: 'system', content: '乙 甲 ' + label + ' 来宾档案' },
      { role: 'user', content: '【你本回合的行动大纲】\n出发' },
    ]);
  }
});

it('对齐逐人纯文本输出，过短保留初稿，单人不调用接口', async () => {
  const drafts = { HOST: '甲的初稿啊', A: '乙的初稿啊' };
  expect(await povAlign(drafts, roster.slice(0, 1), signal)).toBe(drafts);
  expect(chat).not.toHaveBeenCalled();
  chat.mockResolvedValueOnce({ content: '极短' }).mockResolvedValueOnce({ content: '乙的定稿' });
  expect(await povAlign(drafts, roster, signal)).toEqual({ HOST: '甲的初稿啊', A: '乙的定稿' });
  expect(chat.mock.calls[0][1][1].content).toContain('【乙 本回合的正文（仅供参照事实，勿改勿输出）】\n乙的初稿啊');
});
