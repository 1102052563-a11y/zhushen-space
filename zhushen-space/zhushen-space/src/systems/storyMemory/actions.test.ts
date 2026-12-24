import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { cancelBackground } from '../backgroundTasks';
import * as chat from '../chatDb';
import { closeStoryWorld, editStory, prepareStoryTurn, storySource, summarizeNow } from './actions';
import { generationLog, receivedGeneration } from '../generationDiagnostics';
import { requestStory } from './api';
import { defaultStoryConfig, emptyStory } from './types';

vi.mock('./api', () => ({ requestStory: vi.fn() }));
const request = vi.mocked(requestStory);
const originalSettings = useSettings.getState();
const originalGame = useMisc.getState();
const state = () => useMisc.getState().storyMemory;
const configure = useSettings.getState().setStoryConfig;
const begin = (n: number) => prepareStoryTurn(n, n * 2, '行动' + n, '结果' + n)!;
const current = () => true;
const reply = (text: string) => ({ content: JSON.stringify({ title: '标题', text, characters: [], items: [], threads: [] }) });

beforeEach(() => {
  useMisc.setState({ storyMemory: emptyStory(), worldName: '海港' });
  useSettings.setState({ storyConfig: { ...defaultStoryConfig }, nmUseSharedApi: true, apiRoutes: {} });
  vi.spyOn(chat, 'loadForDisplay').mockResolvedValue([]);
});
afterEach(() => {
  cancelBackground();
  request.mockReset();
  generationLog.clear();
  vi.restoreAllMocks();
  useSettings.setState(originalSettings, true);
  useMisc.setState(originalGame, true);
});

describe('剧情记忆和回合结算', () => {
  it('本地重放只登记原文，到期总结留给下次正常结算', async () => {
    configure({ smallEvery: 2 });
    await begin(1).settle(current);
    await begin(2).settle(current, { localOnly: true });
    expect(request).not.toHaveBeenCalled();
    expect(state().pending.map(t => t.turn)).toEqual([1, 2]);
    expect(state().turn).toBe(2);
    request.mockResolvedValueOnce(reply('前两轮'));
    await begin(3).settle(current);
    expect(request).toHaveBeenCalledOnce();
    expect(state().small[0]).toMatchObject({ from: 1, to: 2, text: '前两轮' });
    expect(state().pending.map(t => t.turn)).toEqual([3]);
  });

  it('100 个已结算回合复用 20 次杂项结果，只额外请求一次大总结', async () => {
    request.mockResolvedValueOnce(reply('大总结'));
    let shared = 0;
    for (let i = 1; i <= 100; i++) {
      const job = begin(i);
      expect(state().turn).toBe(i - 1);
      if (job.shared) {
        shared++;
        expect(i % 5).toBe(0);
        expect(job.shared.user).toContain('"text":"结果' + (i - 4) + '"');
        expect(job.shared.user).toContain('"text":"结果' + i + '"');
        job.shared.sent = true;
        job.shared.reply = '<state>time = 1</state><storySummary>' + reply('小结' + i).content + '</storySummary>';
      }
      await job.settle(current);
      expect(begin(i)).toBeUndefined();
    }
    expect(shared).toBe(20);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][2]).toContain('小结5');
    expect(request.mock.calls[0][2]).toContain('小结100');
    expect(state().small).toHaveLength(20);
    expect(state().large[0]).toMatchObject({ id: 'L0001', text: '大总结', from: 1, to: 100 });
    expect(state().pending).toHaveLength(0);
  });

  it('杂项未运行可独立请求，杂项已发送却缺总结时等待手动补生成', async () => {
    configure({ smallEvery: 1 });
    request.mockResolvedValueOnce(reply('独立处理'));
    await begin(1).settle(current);
    expect(request).toHaveBeenCalledTimes(1);
    const job = begin(2);
    job.shared!.sent = true;
    job.shared!.reply = '<state>weather = 雪</state>';
    job.shared!.traceId = receivedGeneration({ reply: job.shared!.reply, model: '杂项模型' });
    await job.settle(current);
    expect(state().pending.map(t => t.turn)).toEqual([2]);
    expect(state().error).toContain('S0002');
    expect(generationLog.snapshot()).toMatchObject([{ id: job.shared!.traceId, model: '杂项模型', reply: job.shared!.reply,
      label: '剧情小总结 S0002', problem: '未找到唯一、完整的剧情总结块' }]);
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(reply('补生成'));
    await summarizeNow();
    expect(request).toHaveBeenCalledTimes(2);
    expect(state().small[1]).toMatchObject({ id:'S0002', text:'补生成' });
    expect(state().error).toBeUndefined();
  });

  it('大总结缺字段时只关联该请求，保留已写入的小总结', async () => {
    configure({ smallEvery: 1, largeEvery: 2 });
    const content = '{"title":"缺正文"}';
    const traceId = receivedGeneration({ reply: content });
    receivedGeneration({ reply: '另一条并发回复' });
    request.mockResolvedValueOnce(reply('甲')).mockResolvedValueOnce(reply('乙')).mockResolvedValueOnce({ content, traceId });
    await begin(1).settle(current);
    await begin(2).settle(current);
    expect(state().small).toHaveLength(2);
    expect(generationLog.snapshot().filter(e => e.problem)).toMatchObject([{ id: traceId, reply: content,
      label: '剧情大总结 L0001', problem: '剧情总结缺少标题或内容' }]);
  });

  it('大总结失败不回滚小结，补生成沿用完整批次', async () => {
    configure({ smallEvery: 1, largeEvery: 2 });
    request.mockResolvedValueOnce(reply('甲')).mockResolvedValueOnce(reply('乙'))
      .mockRejectedValueOnce(Error('超时')).mockResolvedValueOnce(reply('汇总'));
    await begin(1).settle(current);
    await begin(2).settle(current);
    expect(state().small).toHaveLength(2);
    expect(state().large).toHaveLength(0);
    expect(state().error).toContain('L0001');
    await summarizeNow();
    expect(request).toHaveBeenCalledTimes(4);
    expect(state().large[0].children).toEqual(['S0001','S0002']);
    expect(state().error).toBeUndefined();
  });

  it('指定独立模型、路由或记忆接口后，素材不再发给杂项模型', async () => {
    configure({ smallEvery: 1, summaryModel:'专用模型' });
    expect(begin(1).shared).toBeUndefined();
    configure({ summaryModel: '' });
    useSettings.setState({ nmUseSharedApi: false });
    expect(begin(1).shared).toBeUndefined();
    useSettings.setState({ nmUseSharedApi: true, apiRoutes: { nm:['独立端点'] } });
    const job = begin(1);
    expect(job.shared).toBeUndefined();
    request.mockResolvedValueOnce(reply('专用'));
    await job.settle(current);
    expect(request).toHaveBeenCalledTimes(1);
    expect(state().small[0].text).toBe('专用');
  });

  it('停止或读档后，已发请求即使晚到也不能写回另一局', async () => {
    configure({ smallEvery: 1 });
    const before = state();
    await begin(1).settle(() => false);
    expect(state()).toBe(before);
    expect(request).not.toHaveBeenCalled();
    request.mockImplementationOnce(async () => {
      cancelBackground();
      useMisc.getState().setStoryMemory({ ...emptyStory(), turn: 80 });
      return reply('过期');
    });
    await begin(1).settle(current);
    expect(state()).toEqual({ ...emptyStory(), turn: 80 });
    expect(request.mock.calls[0][3]?.aborted).toBe(true);
  });

  it('世界切换前收束剩余回合，关闭自动总结后仍可手动操作', async () => {
    request.mockResolvedValueOnce(reply('告别海港')).mockResolvedValueOnce(reply('新世界'));
    await begin(1).settle(current);
    await closeStoryWorld();
    expect(state().small[0]).toMatchObject({ world:'海港', from:1, to:1 });
    configure({ autoSummary: false });
    useMisc.setState({ worldName:'雪原' });
    await begin(2).settle(current);
    await closeStoryWorld();
    expect(request).toHaveBeenCalledTimes(1);
    await summarizeNow();
    expect(state().small[1]).toMatchObject({ world:'雪原', from:2, to:2 });
  });

  it('请求期间编辑档案保留玩家改动和最新待总结回合', async () => {
    configure({ smallEvery: 1 });
    request.mockResolvedValueOnce(reply('旧版')).mockImplementationOnce(async () => {
      editStory('S0001', { title:'修正', text:'玩家保留的内容' });
      return reply('旧请求');
    });
    await begin(1).settle(current);
    await begin(2).settle(current);
    expect(state().small[0].text).toBe('玩家保留的内容');
    expect(state().turn).toBe(2);
    expect(state().pending.map(t => t.turn)).toEqual([2]);
  });

  it('普通失败不在紧接的每个回合消耗额度，关闭自动仍保留原始积压和手动窗口', async () => {
    configure({smallEvery:3});
    request.mockRejectedValueOnce(new Error('超时'));
    for(let turn=1;turn<=5;turn++) await begin(turn).settle(current);
    expect(request).toHaveBeenCalledTimes(1);
    expect(state().pending.map(t=>t.turn)).toEqual([1,2,3,4,5]);
    configure({autoSummary:false});
    for(let turn=6;turn<=10;turn++) await begin(turn).settle(current);
    expect(state().pending.map(t=>t.turn)).toEqual([1,2,3,4,5,8,9,10]);
    request.mockResolvedValueOnce(reply('补生成'));
    await summarizeNow();
    expect(state().small[0]).toMatchObject({from:1,to:3});
    expect(state().pending.map(t=>t.turn)).toEqual([4,5,8,9,10]);
  });

  it('新世界复用旧楼号时不能串用另一段原文', async () => {
    configure({smallEvery:1});
    request.mockResolvedValueOnce(reply('旧世界'));
    await begin(1).settle(current);
    vi.mocked(chat.loadForDisplay).mockResolvedValue([{id:2,role:'assistant',content:'另一世界的正文'}]);
    expect(await storySource('S0001')).toContain('原文已变更');
    await summarizeNow('S0001');
    expect(request).toHaveBeenCalledTimes(1);
    expect(state().small[0].text).toBe('旧世界');
  });

  it('按原楼号读取和重写小结，缺失原文不会借用别的回合', async () => {
    configure({ smallEvery: 1 });
    request.mockResolvedValueOnce(reply('原总结')).mockResolvedValueOnce(reply('重新生成'));
    await begin(1).settle(current);
    await summarizeNow('S0001');
    expect(request).toHaveBeenCalledTimes(1);
    expect(state().small[0].text).toBe('原总结');
    vi.mocked(chat.loadForDisplay).mockResolvedValue([
      { id:1, role:'user', content:'行动1' }, { id:2, role:'assistant', content:'结果1' },
      { id:4, role:'assistant', content:'另一回合' },
    ]);
    const source = await storySource('S0001');
    expect(source).toContain('行动1');
    expect(source).toContain('结果1');
    expect(source).not.toContain('另一回合');
    await summarizeNow('S0001');
    expect(state().small).toHaveLength(1);
    expect(state().small[0]).toMatchObject({ id:'S0001', text:'重新生成' });
  });
});
