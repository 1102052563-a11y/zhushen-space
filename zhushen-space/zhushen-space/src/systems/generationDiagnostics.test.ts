import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { generationLog, generationProblem, generationScope, receivedGeneration, reportGenerationFailure, reportGenerationRepair, reportGenerationReview, validateGeneration } from './generationDiagnostics';

const api = { baseUrl: 'https://mock.test/v1', apiKey: 'test-long-credential', modelId: 'local', temperature: .5, maxTokens: 400, topP: 1 };
const messages = [{ role: 'user', content: '不可入日志的玩家输入' }];
const request = () => apiChatFallback([api], messages, { label: '补全测试', requireContent: true });
beforeEach(() => {
  const s = useSettings.getState();
  vi.spyOn(useSettings, 'getState').mockReturnValue({ ...s, apiThrottle: { maxConcurrent: 4, minGapMs: 0 } });
  generationLog.clear();
});
afterEach(() => { generationLog.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('本次运行的生成记录', () => {
  it('真实请求路径按功能附加专属项目，摘要能关联业务结果，失败重试也有独立记录', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({error:'unavailable'}, {status: 503}))
      .mockResolvedValueOnce(Response.json({ choices:[{message:{content:'[{"name":"一"},{"name":"二"}]'}}] }));
    vi.stubGlobal('fetch', fetch);
    const scope = generationScope();
    const response = scope.watch(await apiChatFallback([api,{...api, modelId: 'deepseek'}], messages,
      { promptTask:'chestOpen', requireContent:true }));
    scope.review(['预览共 2 件。']);
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [,req] of fetch.mock.calls) {
      const sent = JSON.parse(req.body).messages[0].content;
      expect(sent).toContain('宝箱');
      expect(sent.split('【生成前核对】')).toHaveLength(2);
    }
    const [success, failed] = generationLog.snapshot();
    expect(success.id).toBe(response.traceId);
    expect(success.review?.join(' ')).toMatch(/槽位.*2 项.*预览共 2 件/);
    expect(failed.review?.join(' ')).toMatch(/槽位.*未取得/);
    expect(failed.recovered).toBe(true);
    expect(JSON.stringify([success,failed])).not.toContain(messages[0].content);
    expect(messages).toHaveLength(1);
  });
  it('MVU 独立核对不改变采样或 JSON 协议，媒体摘要只记录脱敏结果', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ choices:[{message:{content:'{"ops":[]}'}}] }));
    vi.stubGlobal('fetch', fetch);
    await apiChatFallback([api],messages,{ reviewTask:'mvuUpdate', extra:{temperature:0.15, response_format:{type:'json_object'}} });
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(sent.messages[0].content).toContain('确证事实');
    expect(sent).toMatchObject({temperature:0.15,response_format:{type:'json_object'}});
    expect(generationLog.snapshot()[0].review?.join(' ')).toContain('0 项操作');
    receivedGeneration({label:'合成语音',mediaReview:['完成 1 段',api.apiKey], secrets:[api.apiKey]});
    expect(generationLog.snapshot()[0]).toMatchObject({media:true,review:['完成 1 段'],reply:''});
  });
  it('核对摘要按请求号追加，独立于修复和响应状态，保留同一请求后续的校验错误', () => {
    const id = receivedGeneration({ label: '世界与杂项演化', reply: '同一回复' });
    receivedGeneration({ label: '世界与杂项演化', reply: '同一回复' });
    const before = generationLog.snapshot();
    reportGenerationReview(id, [' 任务已更新 ', '任务已更新', '']);
    expect(generationLog.snapshot()).toEqual([before[0], { ...before[1], review: ['任务已更新'] }]);
    reportGenerationRepair(id, ['补全标签']);
    reportGenerationReview(id, ['任务已更新', '天气未变']);
    reportGenerationFailure({ traceId: id, error: '合并总结缺失', stage: '校验' });
    expect(generationLog.snapshot()[0]).toMatchObject({
      id, problem: '合并总结缺失', stage: '校验', reply: '同一回复',
      repairs: ['补全标签'], review: ['任务已更新', '天气未变'],
    });
  });
  it('核对摘要先脱敏再限长，对条数和总占用设限', () => {
    const id = receivedGeneration({ label: 'NPC 日记' });
    reportGenerationReview(id, [
      '日期已核对<think>不应显示</think>', '{"reasoning_content":"不可见"}',
      'Bearer mock-credential', 'https://mock.test?key=hidden-value', 'token=hidden-value', '字'.repeat(300),
      ...Array.from({ length: 40 }, (_, i) => '条目' + i),
    ]);
    const notes = generationLog.snapshot()[0].review!;
    expect(notes).toHaveLength(8);
    expect(notes.every(note => note.length <= 180)).toBe(true);
    expect(notes.join(' ')).toContain('日期已核对');
    expect(notes.join(' ')).not.toMatch(/不应显示|不可见|mock-credential|hidden-value/);
    generationLog.appliedMvu(id, '修复', false, undefined, { code: '字'.repeat(2000000), secrets: [] });
    expect(generationLog.snapshot()[0].mvuCode).toBeUndefined();
    expect(generationLog.snapshot()[0].review).toEqual(notes);
  });
  it('核对摘要仅通知有效更新，清空后迟到的核对信息不会重建记录', () => {
    const id = receivedGeneration({ label: 'NPC 日记' });
    const fn = vi.fn();
    const off = generationLog.subscribe(fn);
    try {
      reportGenerationReview(id, ['日记已写入']);
      reportGenerationReview(id, ['日记已写入']);
      reportGenerationReview(undefined, ['没有编号']);
      expect(fn).toHaveBeenCalledTimes(1);
      generationLog.clear();
      reportGenerationReview(id, ['迟到的核对信息']);
      expect(generationLog.snapshot()).toEqual([]);
      expect(fn).toHaveBeenCalledTimes(2);
    } finally { off(); }
  });
  it.each([
    [502, '{"choices":[{"message":"upstream reset"}]}', '上游服务'],
    [503, '<!doctype html><title>Service unavailable</title>', '服务端'],
    [504, 'Gateway timeout', '超时'], [403, 'Forbidden', '拒绝'],
    [401, 'Unauthorized', '身份验证'], [402, 'account', '余额'],
    [429, 'insufficient_quota', '额度不足'], [429, 'too many requests', '请求频率'],
    [404, 'not found', '未找到'], [400, 'context_length_exceeded', '长度限制'],
    [400, 'bad request', '生成记录'],
  ] as const)('错误 %i 的提示与细节分开，保留诊断信息 %s', (status, reply, expected) => {
    const error = new Error('HTTP ' + status + ' · ' + reply);
    reportGenerationFailure({ error, status, reply, stage: '接口' });
    const event = generationLog.snapshot()[0];
    const text = generationProblem(event.problem);
    expect(text).toContain('HTTP ' + status);
    expect(text).toContain(expected);
    expect(text).not.toContain(reply);
    expect(event.reply).toBe(reply);
  });
  it('保留本地操作与非接口类错误，隐藏可能夹带的认证信息', () => {
    const failure = '当前对话已变化，已停止自动恢复。';
    expect(generationProblem(failure)).toBe(failure);
    expect(generationProblem('本次失败 Bearer mock-credential')).not.toContain('mock-credential');
  });
  it('并发相同文本按请求号归属，校验或写入错误替换原记录，异常上传不重复计数', () => {
    const a = generationScope(), b = generationScope();
    const result = (label: string) => ({ content: '相同', api, traceId: receivedGeneration({ label, reply: '相同' }) });
    a.watch(result('主角'));
    b.watch(result('宠物'));
    const error = new Error('写入失败 ' + api.apiKey);
    a.fail(error);
    reportGenerationFailure({ error });
    expect(generationLog.snapshot()).toMatchObject([
      { label:'主角', stage: '写入', reply:'相同' }, { label:'宠物', problem:'' },
    ]);
    expect(generationLog.snapshot()[0].problem).not.toContain(api.apiKey);
    b.fail('缺少编号');
    expect(generationLog.snapshot()[0]).toMatchObject({label:'宠物', problem:'缺少编号'});
  });
  it('解析器保留原异常和服务器实际文本，不保存请求、推理字段与密钥', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [{ message: {
      reasoning_content: '隐藏过程', content: '<think>不可见</think>不是对象',
    }}] })));
    const response = await request();
    const cause = new Error('缺少 JSON');
    expect(() => validateGeneration(response, () => { throw cause; })).toThrow(cause);
    expect(generationLog.snapshot()).toMatchObject([{ status: 200, stage: '校验', reply: '不是对象', problem: cause.message }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/不可见|隐藏过程|玩家输入|test-long-credential/);
  });
  it('限流错误即使带推理字段也能看到返回的原因，成功回退后保留两次记录', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({
      reasoning_content: '私密推理', error: { message: '余额不足', debug: api.apiKey },
      authorization: 'Bearer xxx-secret', url: 'x?key=private-token',
    }, {status:429})).mockResolvedValueOnce(Response.json({ choices: [{message:{content:'已修复'}}] }));
    vi.stubGlobal('fetch', fetch);
    await apiChatFallback([api,{ ...api, modelId:'备用' }], messages, {requireContent:true});
    const events = generationLog.snapshot();
    expect(events).toMatchObject([{reply:'已修复',attempt:2},{status:429,attempt:1,recovered:true}]);
    expect(events[1].problem).toContain('余额不足');
    expect(events[1].reply).toContain('余额不足');
    expect(JSON.stringify(events)).not.toMatch(/私密推理|private-token|xxx-secret|test-long-credential/);
  });
  it.each(['text/event-stream','application/json'])('部分回复后发生上游失败，保留已收到的正文和错误事件 %s', async type => {
    const sse = 'data: {"choices":[{"delta":{"content":"部分内容"}}]}\n\ndata: {"error":{"code":429,"message":"稍后重试"}}\n\n';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(sse, { headers: {'Content-Type':type} })));
    await expect(request()).rejects.toThrow('稍后重试');
    expect(generationLog.snapshot()).toHaveLength(1);
    expect(generationLog.snapshot()[0].reply).toMatch(/部分内容[\s\S]*稍后重试/);
  });
  it('手动中止不算失败，无响应不伪造回包，超长回复保留首尾，媒体与推理脱敏', () => {
    reportGenerationFailure({ error: new DOMException('手动停止','AbortError') });
    expect(generationLog.snapshot()).toHaveLength(0);
    reportGenerationFailure({error:new TypeError('Failed to fetch'),stage:'接口'});
    expect(generationLog.snapshot()[0].reply).toBe('');
    reportGenerationFailure({error:'拒绝',reply:'开头<think>草稿</think>data:image/png;base64,'+'a'.repeat(1000)+'字'.repeat(68000)+'结尾'});
    expect(generationLog.snapshot()[0].shortened).toBe(true);
    const reply = generationLog.snapshot()[0].reply;
    expect(reply).toMatch(/^开头[\s\S]+结尾$/);
    expect(reply).not.toMatch(/草稿|base64|aaaa/);
  });
  it('桌面端区分首包前断连与接收中断，提示只核对受影响的一楼', () => {
    const error = '模型请求失败或响应中断';
    reportGenerationFailure({ error, label: '物品演化', stage: '接口' });
    const before = generationLog.snapshot()[0];
    expect(before.hint).toMatch(/未收到 HTTP 状态码.*重算变量.*再次请求/);
    expect(before.reply).toBe('');
    reportGenerationFailure({ error, label: 'MVU · 独立更新', status: 200, reply: '一部分', stage: '接口' });
    const partial = generationLog.snapshot()[0];
    expect(partial.hint).toMatch(/收到响应后.*MVU 结算/);
    expect(partial.reply).toBe('一部分');
    expect(partial.hint).not.toContain('未收到');
  });
  it('合并代码不截断中间操作，保留原回复且计入历史总容量', () => {
    const code = '前'.repeat(64000) + '关键修复' + '后'.repeat(36000);
    for (let i = 0; i < 24; i++) {
      const id = receivedGeneration({ reply: '原返回' });
      generationLog.appliedMvu(id, '修复', false, undefined, { code, secrets: [] });
    }
    const rows = generationLog.snapshot();
    expect(rows[0]).toMatchObject({ reply: '原返回', mvuCode: code, shortened: false });
    expect(rows.reduce((n, e) => n + e.reply.length + (e.mvuCode?.length ?? 0), 0)).toBeLessThanOrEqual(2000000);
  });

  it('高频成功记录不会挤掉最近的失败，清空后监听器可读到空列表', () => {
    for (let i=0;i<75;i++) reportGenerationFailure({error:'失败'+i});
    for (let i=0;i<90;i++) receivedGeneration({reply:'短文本'});
    expect(generationLog.snapshot().filter(e=>e.problem)).toHaveLength(60);
    expect(generationLog.snapshot()).toHaveLength(96);
    const fn = vi.fn();
    const off = generationLog.subscribe(fn);
    generationLog.clear(); off();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(generationLog.snapshot()).toEqual([]);
  });
});
