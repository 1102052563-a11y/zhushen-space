import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFact } from '../store/factStore';
import { useFanfic } from '../store/fanficStore';
import { useSettings } from '../store/settingsStore';
import { useTheater } from '../store/theaterStore';
import * as api from './apiChat';
import { cancelBackground, pauseBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { parseChoicesOutput } from './choicesOutput';
import { createChoicesPhase, latestChoicesRow } from './choicesPhase';
import * as wiki from './lunhuiChars';

const initial = [useSettings, useFact, useFanfic, useTheater].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const disabled = { fanficMode: false, factCheck: false, miniTheater: false };
const enabled = { fanficMode: true, factCheck: true, miniTheater: true };
const config = { ...useSettings.getState().api, apiKey: 'test', modelId: 'test', baseUrl: 'https://example.invalid' };
const reply = (content: string) => ({ content, api: config });
const fanfic = (detail = '旧设定') => '<details><summary>同人搜索内容</summary>角色所属作品：雨城\n角色名/别名：林青 / 小青、阿青\n关键设定：' + detail + '</details>';
const fact = (detail = '沿海有雨') => '<details open><summary>事实查证</summary>本轮可查证元素：海岸\n需锁定的时代/事实锚点：' + detail + '；无；—</details>';
const play = '<details><summary>茶会</summary>A. 番外台词</details>';
const generation = (detail = '旧设定') => reply(fanfic(detail) + fact(detail) + '<xiaojuchang>' + play + '</xiaojuchang>');
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function setup(defer = false) {
  const ui = { busy: vi.fn(), failed: vi.fn(), notice: vi.fn() };
  let rows: ChatMessage[] = [{ role: 'assistant', id: 2, content: '海岸', theaterHtml: '旧番外' }];
  let apply: (previous: ChatMessage[]) => ChatMessage[] = prev => prev;
  const updateFloor = vi.fn((_id: number, change: typeof apply) => {
    if (defer) apply = change;
    else rows = change(rows);
  });
  const action = createChoicesPhase({ rows: () => rows, updateFloor }, ui);
  return { ...action, rows: () => rows, ui, updateFloor, commit() { rows = apply(rows); action.sync(); } };
}
beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ ...enabled, api: config, textUseSharedApi: true });
  vi.spyOn(wiki, 'loadLunhuiCharacters').mockResolvedValue([{ name: '林青', world: '雨城', content: '沏茶' }]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue(generation());
});
afterEach(() => {
  cancelBackground();
  vi.useRealTimers();
  vi.restoreAllMocks();
  initial.forEach(restore => restore());
});

it('无外层剧场标签时独立识别同人和事实，不吞掉折叠块或将其当作番外', () => {
  const raw = fanfic() + fact();
  const result = parseChoicesOutput(raw, enabled);
  expect(result.patch).toMatchObject({ factNote: expect.stringContaining('海岸') });
  expect(result.patch.theaterHtml).toBeUndefined();
  expect(result.missing).toEqual(['小剧场']);
  expect(result.anchors).toEqual(['沿海有雨']);
  expect(result.entries).toEqual([{ name: '林青', work: '雨城', background: '', keySettings: '旧设定', aliases: '小青、阿青' }]);
  expect(parseChoicesOutput(raw + play, enabled).patch.theaterHtml).toBe(play);
  expect(parseChoicesOutput(raw + play, disabled)).toEqual({ patch: {}, entries: [], anchors: [], missing: [] });
});

it('只认正式且闭合的区块，番外里的同人和锚点都不能进入主线', () => {
  const body = '<xiaojuchang>' + fanfic() + fact() + '</xiaojuchang><xiaojuchang>' + play + '</xiaojuchang>';
  const result = parseChoicesOutput(body + '<xiaojuchang>' + fanfic('未闭合'), enabled);
  expect(result.patch).toEqual({ theaterHtml: fanfic() + fact() + '\n' + play });
  expect(result.missing).toEqual([]);
  expect(result.entries).toEqual([]);
  expect(result.anchors).toEqual([]);
});

it('三项一请求一楼层提交，用实际展示文本校验楼层，等待确认后仅同步一次资料', async () => {
  const job = setup(true);
  const upsert = vi.spyOn(useFanfic.getState(), 'upsert');
  await job.runChoicesPhase('海岸原文', 2, '海岸');
  expect(api.apiChatFallback).toHaveBeenCalledOnce();
  const [, messages, opts] = vi.mocked(api.apiChatFallback).mock.calls[0];
  expect(opts).toMatchObject({ requireContent: true, signal: expect.any(AbortSignal), timeoutMs: 180000 });
  expect(messages[0].content).toContain('沏茶');
  expect(messages[1].content).toContain('海岸原文');
  expect(job.updateFloor).toHaveBeenCalledOnce();
  expect(upsert).not.toHaveBeenCalled();
  job.rows()[0].think = '并发写入';
  job.commit();
  job.sync();
  expect(upsert).toHaveBeenCalledOnce();
  expect(useFact.getState().facts).toEqual(['旧设定']);
  expect(job.rows()[0]).toMatchObject({ theaterHtml: play, think: '并发写入' });
});

it('重复提交只发一次，手动方向和越南语生效，仅请求事实查证', async () => {
  const job = setup();
  useSettings.setState({ ...disabled, factCheck: true, language: 'vi', evolveOutputLang: true });
  await Promise.all([job.rerunChoices('沿岸寻找'), job.rerunChoices('另一个方向')]);
  expect(wiki.loadLunhuiCharacters).not.toHaveBeenCalled();
  expect(api.apiChatFallback).toHaveBeenCalledOnce();
  const [, messages] = vi.mocked(api.apiChatFallback).mock.calls[0];
  for (const word of ['沿岸寻找', '事实查证', 'Tiếng Việt']) expect(messages[0].content).toContain(word);
  expect(job.rows()[0].theaterHtml).toBe('旧番外');
  expect(job.rows()[0].fanficNote).toBeUndefined();
});

it('单独生成小剧场时只发送番外所需的资料', async () => {
  const job = setup();
  useSettings.setState({ ...disabled, miniTheater: true });
  await job.rerunChoices('');
  const [, messages] = vi.mocked(api.apiChatFallback).mock.calls[0];
  expect(messages[0].content).toContain('沏茶');
  expect(messages[1].content).not.toContain('海岸');
  expect(job.rows()[0].theaterHtml).toBe(play);
  expect(job.rows()[0].fanficNote).toBeUndefined();
  expect(job.rows()[0].factNote).toBeUndefined();
});

it('只开启同人增强时，仅更新同人资料并保留已有番外', async () => {
  const job = setup();
  useSettings.setState({ ...disabled, fanficMode: true });
  await job.rerunChoices('');
  job.sync();
  expect(wiki.loadLunhuiCharacters).not.toHaveBeenCalled();
  expect(job.rows()[0].fanficNote).toContain('林青');
  expect(job.rows()[0].factNote).toBeUndefined();
  expect(job.rows()[0].theaterHtml).toBe('旧番外');
  expect(useFact.getState().facts).toEqual([]);
});

it('共享资料写入异常不打断渲染，失败提示超时后保留重算标记', async () => {
  const job = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(useFact.getState(), 'add').mockImplementationOnce(() => { throw Error('写入失败'); });
  await job.rerunChoices('');
  expect(() => job.sync()).not.toThrow();
  expect(job.rows()[0].theaterHtml).toBe(play);
  expect(job.ui.notice).toHaveBeenLastCalledWith(expect.stringContaining('未完整保存'));
  vi.advanceTimersByTime(8000);
  expect(job.ui.notice).toHaveBeenLastCalledWith('');
  expect(job.ui.failed).toHaveBeenLastCalledWith(true);
  await job.rerunChoices('');
  job.sync();
  expect(useFact.getState().facts).toEqual(['旧设定']);
  expect(job.ui.failed).toHaveBeenLastCalledWith(false);
});

it('没有开启功能、正文、有效目标或当前许可时均不发起调用', async () => {
  const job = setup();
  const resume = pauseBackground();
  try { await job.rerunChoices(''); } finally { resume(); }
  await job.runChoicesPhase('海岸', undefined);
  await job.runChoicesPhase('   ', 2);
  job.rows().push({ role: 'assistant', id: 4, content: '编写中', narrativeDraft: 'a' });
  expect(latestChoicesRow(job.rows())).toBeUndefined();
  await job.rerunChoices('');
  useSettings.setState(disabled);
  await job.runChoicesPhase('海岸', 2);
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  expect(job.ui.busy).not.toHaveBeenCalled();
});

it('新旧回合可并行，旧请求后到只补自身正文，不覆盖较新设定和失败标记', async () => {
  const job = setup();
  const late = deferred<ReturnType<typeof reply>>();
  vi.mocked(api.apiChatFallback).mockReturnValueOnce(late.promise).mockResolvedValueOnce(reply(fanfic('新设定') + fact('新锚点')));
  const old = job.runChoicesPhase('海岸', 2);
  job.rows().push({ role: 'assistant', id: 4, content: '离岸' });
  await job.runChoicesPhase('离岸', 4);
  job.sync();
  expect(job.ui.busy).toHaveBeenLastCalledWith(true);
  expect(job.ui.failed).toHaveBeenLastCalledWith(true);
  late.resolve(generation());
  await old;
  job.sync();
  expect(job.rows()[0].theaterHtml).toBe(play);
  expect(job.rows()[1].fanficNote).toContain('新设定');
  expect(useFanfic.getState().entries['林青'].keySettings).toBe('新设定');
  expect(useFact.getState().facts).toEqual(['新锚点']);
  expect(job.ui.busy).toHaveBeenLastCalledWith(false);
  expect(job.ui.failed).toHaveBeenLastCalledWith(true);
});

it('请求中途修改正文或提交时切换进度，楼层和资料均不得写入', async () => {
  const job = setup(true);
  const task = job.rerunChoices('');
  job.rows()[0].content = '换成山路';
  await task;
  expect(job.updateFloor).not.toHaveBeenCalled();
  await job.rerunChoices('');
  cancelBackground();
  job.commit();
  expect(job.rows()[0].theaterHtml).toBe('旧番外');
  expect(useFact.getState().facts).toEqual([]);
  expect(useFanfic.getState().entries).toEqual({});
});

it('读档后同一楼号可重试，忽略取消的旧请求不能写入也不能提前解锁', async () => {
  const job = setup();
  const first = deferred<ReturnType<typeof reply>>();
  const second = deferred<ReturnType<typeof reply>>();
  vi.mocked(api.apiChatFallback).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const old = job.rerunChoices('');
  await vi.waitFor(() => expect(api.apiChatFallback).toHaveBeenCalledOnce());
  cancelBackground();
  job.resetChoicesPhase();
  const fresh = job.rerunChoices('');
  first.resolve(generation());
  await old;
  expect(job.updateFloor).not.toHaveBeenCalled();
  expect(job.ui.busy).toHaveBeenLastCalledWith(true);
  second.resolve(generation('读档后'));
  await fresh;
  job.sync();
  expect(job.updateFloor).toHaveBeenCalledOnce();
  expect(useFact.getState().facts).toEqual(['读档后']);
  expect(job.ui.busy).toHaveBeenLastCalledWith(false);
});

it('取材期间即上锁，取消后档案迟到不再发请求', async () => {
  const job = setup();
  const load = deferred<wiki.LunhuiChar[]>();
  vi.mocked(wiki.loadLunhuiCharacters).mockReturnValueOnce(load.promise);
  const pending = job.rerunChoices('');
  expect(job.ui.busy).toHaveBeenLastCalledWith(true);
  cancelBackground();
  job.resetChoicesPhase();
  load.resolve([]);
  await pending;
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  expect(job.ui.busy).toHaveBeenLastCalledWith(false);
});

it('仅同人或事实时合法省略不报错', async () => {
  const job = setup();
  useSettings.setState({ ...disabled, factCheck: true });
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply('<skip/>'));
  await job.rerunChoices('');
  const [, messages] = vi.mocked(api.apiChatFallback).mock.calls[0];
  expect(messages[0].content).toContain('<skip/>');
  expect(messages[1].content).toContain('海岸');
  expect(job.ui.failed).toHaveBeenLastCalledWith(false);
  expect(job.ui.notice).toHaveBeenLastCalledWith(expect.stringContaining('没有需要补充'));
});

it('接口缺失、准备失败与仅返回推理都保留旧结果并可重算，重试成功清除失败', async () => {
  const job = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  useSettings.setState({ api: { ...config, apiKey: '' } });
  await job.rerunChoices('');
  expect(job.ui.failed).toHaveBeenLastCalledWith(true);
  expect(api.apiChatFallback).not.toHaveBeenCalled();
  useSettings.setState({ api: config });
  vi.mocked(wiki.loadLunhuiCharacters).mockRejectedValueOnce(Error('读档案失败'));
  await job.rerunChoices('');
  expect(job.ui.busy).toHaveBeenLastCalledWith(false);
  vi.mocked(api.apiChatFallback).mockResolvedValueOnce(reply('<analysis>' + play + '</analysis>'));
  await job.rerunChoices('');
  expect(job.ui.failed).toHaveBeenLastCalledWith(true);
  expect(job.rows()[0].theaterHtml).toBe('旧番外');
  await job.rerunChoices('');
  expect(job.ui.failed).toHaveBeenLastCalledWith(false);
  expect(job.rows()[0].theaterHtml).toBe(play);
});
