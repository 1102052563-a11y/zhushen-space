import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { CODEX_GLOBAL_RULE, CODEX_MODULES } from '../worldCodexModules';
import { apiChatFallback } from './apiChat';
import { withCodexSearch } from './codexSearch';
import { codexPrompt, generateCodexTask, type CodexTask } from './worldCodex';

const task: CodexTask = {
  id: 'book', key: 'key_plot_points', ipName: '星港', edition: '动画版',
  anchor: '初入港口', context: '参考资料', question: '潮汐篇',
};
const api = { baseUrl: 'https://model.test/v1', apiKey: 'fake', modelId: 'local', temperature: 0.5, maxTokens: 400, topP: 1 };
const gemini = { ...api, protocol: 'gemini' as const, modelId: 'gemini-test' };
const send = vi.fn();
const body = (i = 0) => JSON.parse(send.mock.calls[i][1].body);
const sse = (...events: unknown[]) => new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n',
  { headers: { 'content-type': 'text/event-stream' } });
const json = (content: string, finish_reason = 'stop') => Response.json({ choices: [{ message: { content }, finish_reason }] });

beforeEach(() => {
  vi.stubGlobal('fetch', send.mockReset());
  vi.spyOn(useSettings, 'getState').mockReturnValue({
    ...useSettings.getState(), api, apiRoutes: {}, textUseSharedApi: true,
    apiThrottle: { maxConcurrent: 3, minGapMs: 0 }, promptProfile: 'off',
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('世界百科的作品范围', () => {
  it('七栏保留原有键及作品版本，隔离局内查询和参考；明确限定连载、改编和结局', () => {
    expect(CODEX_MODULES.map(m => m.key)).toEqual(['world_summary', 'key_plot_points', 'hidden_arc', 'unique_assets',
      'canon_characters_bio', 'factions', 'power_system']);
    expect(CODEX_GLOBAL_RULE).toContain('禁止补写未来结局');
    expect(CODEX_GLOBAL_RULE).toContain('不同分支');
    expect(CODEX_GLOBAL_RULE).toContain('未联网核实');
    for (const m of CODEX_MODULES) {
      const query = codexPrompt({ ...task, key: m.key }).messages[1].content;
      expect(query).toContain('星港');
      expect(query).toContain('动画版');
      expect(query).not.toMatch(/初入港口|参考资料|潮汐篇/);
    }
    expect(codexPrompt(task).messages[1].content).toContain('### 篇章名');
  });

  it('速览只定位时间，篇章和问答携带指定参考，无题目或作品时不发请求', async () => {
    const brief = codexPrompt({ ...task, key: 'brief' }).messages[1].content;
    expect(brief).toContain('初入港口');
    expect(brief).not.toMatch(/参考资料|潮汐篇/);
    for (const key of ['chapter', 'question']) {
      const prompt = codexPrompt({ ...task, key }).messages[1].content;
      expect(prompt).toContain('初入港口');
      expect(prompt).toContain('参考资料');
      expect(prompt).toContain('潮汐篇');
      await expect(generateCodexTask({ ...task, key, question: '   ' })).rejects.toThrow('先填写');
    }
    await expect(generateCodexTask({ ...task, ipName: ' ' })).rejects.toThrow('作品名');
    await expect(generateCodexTask({ ...task, key: 'missing' })).rejects.toThrow('未知');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('世界百科请求与引文', () => {
  it('主动允许的 Gemini 原生请求添加联网工具，流式读取最后一帧单独给出的来源', async () => {
    vi.mocked(useSettings.getState).mockReturnValue({ ...useSettings.getState(), api: gemini });
    const result = () => sse(
      { candidates: [{ content: { parts: [{ text: '早期篇章' }] } }] },
      { candidates: [{ finishReason: 'STOP', groundingMetadata: { groundingChunks: [
        { web: { uri: 'https://example.org/1' } }, { web: { uri: 'https://example.org/1' } },
        { web: { uri: 'javascript:bad()' } }, { web: { uri: 'https://name:pass@example.org/path' } },
        { web: { uri: 'https://example.org/?api_key=hidden' } },
      ] } }] });
    send.mockResolvedValueOnce(result()).mockResolvedValueOnce(result());
    const progress = vi.fn();
    await expect(generateCodexTask({ ...task, web: true }, undefined, progress))
      .resolves.toEqual({ content: '早期篇章', sources: ['https://example.org/1'], search:'google' });
    expect(progress).toHaveBeenCalledWith(4);
    expect(body().tools).toEqual([{ google_search: {} }]);
    await generateCodexTask(task);
    expect(body(1)).not.toHaveProperty('tools');
  });

  it('正文里自称联网或输出网址都不算检索凭据，问题中的宏不读取玩家信息', async () => {
    send.mockResolvedValueOnce(json('已联网 https://invented.test/'))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: {
        content: '片段', annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.org/2' } }],
      } }] }));
    const result = await generateCodexTask({ ...task, web: true, key: 'question', question: '{{user}}' });
    expect(result.sources).toEqual([]);
    expect(body().messages[1].content).toContain('{{user}}');
    expect(body()).not.toHaveProperty('tools');
    expect(body().web_search_options).toEqual({});
    expect(result.search).toBe('openai');
    expect((await generateCodexTask(task)).sources).toEqual(['https://example.org/2']);
    expect(body(1)).not.toHaveProperty('web_search_options');
  });

  it('同站 /v1 Gemini 中转使用原生搜索，普通请求保留原配置，只记录有效的结构化来源',async()=>{
    const relay = {...api,modelId:'[model][aistudio]gemini-4-hydrogen',baseUrl:'https://relay.test/v1/'};
    vi.mocked(useSettings.getState).mockReturnValue({...useSettings.getState(),api:relay});
    const uri='https://vertexaisearch.cloud.google.com/grounding-api-redirect/example';
    send.mockResolvedValueOnce(sse(
      {candidates:[{content:{parts:[{text:'查得漫画卷一。'}]}}]},
      {candidates:[{finishReason:'STOP',groundingMetadata:{
        groundingChunks:[{web:{uri:'javascript:bad'}},{web:{title:'example.net',uri}},{web:{uri}}],
        groundingSupports:[{segment:{text:'查得漫画卷一。'},groundingChunkIndices:[0,1,2,99]}],
      }}]})).mockResolvedValueOnce(json('离线'));
    const result = await generateCodexTask({...task,web:true});
    expect(send.mock.calls[0][0]).toMatch(/^https:\/\/relay\.test\/v1beta\/models\/.*:streamGenerateContent\?alt=sse$/);
    expect(send.mock.calls[0][1].headers['x-goog-api-key']).toBe('fake');
    expect(body().tools).toEqual([{google_search:{}}]);
    expect(body().systemInstruction.parts[0].text).toContain('实际使用可用的搜索工具');
    expect(result).toEqual({content:'查得漫画卷一。',sources:[uri],sourceNotes:[{url:uri,title:'example.net',segments:['查得漫画卷一。']}],search:'google'});
    await generateCodexTask(task);
    expect(send.mock.calls[1][0]).toBe('https://relay.test/v1/chat/completions');
    expect(body(1).model).toBe(relay.modelId);
    expect(body(1)).not.toHaveProperty('tools');
    expect(body(1)).not.toHaveProperty('web_search_options');
    expect(relay).not.toHaveProperty('protocol');
  });

  it.each(['https://relay.test/path/v1','https://relay.test/api/gw/v1','https://relay.test/v1#',
    'https://relay.test/v1?version=3','http://relay.test/v1','https://user@relay.test/v1'])(
    '保留自定义端点 %s',baseUrl=>{
      const raw={...api,modelId:'gemini-4-hydrogen',baseUrl};
      expect(withCodexSearch(raw)).toBe(raw);
    });
  it('不把模型路径、其他协议和非 Gemini 型号改成原生搜索',()=>{
    for(const raw of [api,gemini,{...api,modelId:'gemini-test/path'},{...api,modelId:'gemini-test',protocol:'anthropic' as const}])
      expect(withCodexSearch(raw)).toBe(raw);
  });
  it('回退接口独立适配，不把失败响应的引文计入下一次成功请求',async()=>{
    const relay={...api,modelId:'gemini-test',enabled:true,id:'relay',name:'中转'};
    vi.mocked(useSettings.getState).mockReturnValue({...useSettings.getState(),
      apiRoutes:{codex:['relay','backup']},apiLibrary:[relay,{...relay,modelId:'other',id:'backup'}]});
    send.mockResolvedValueOnce(Response.json({error:'failed',citations:['https://wrong.test/']}))
      .mockResolvedValueOnce(Response.json({choices:[{message:{content:'新内容',annotations:[
        {type:'url_citation',url_citation:{url:'https://example.org/',title:'新标题'}}]}}]}));
    const result=await generateCodexTask({...task, web:true});
    expect(body().tools).toBeDefined();
    expect(body(1).tools).toBeUndefined();
    expect(body(1).web_search_options).toEqual({});
    expect(result.search).toBe('openai');
    expect(result.sourceNotes).toEqual([{url:'https://example.org/',title:'新标题'}]);
  });

  it('换接口不携带失败接口的引文，不开启的其他功能没有额外返回字段', async () => {
    const messages = [{ role: 'user', content: '查询' }];
    const reply = () => Response.json({ citations: ['https://example.org/3'], choices: [{ message: { content: '片段' } }] });
    send.mockResolvedValueOnce(Response.json({ error: 'failure', citations: ['https://wrong.test/'] }))
      .mockResolvedValueOnce(reply()).mockResolvedValueOnce(reply());
    const answer = await apiChatFallback([api, { ...api, modelId: 'backup' }], messages, { collectSources: true });
    expect(answer.sourceUrls).toEqual(['https://example.org/3']);
    expect(await apiChatFallback([api], messages)).not.toHaveProperty('sourceUrls');
  });

  it.each([
    ['半段资料', 'length'], ['只列举了一半', 'max_tokens'], ['不完整', 'content_filter'],
    ['工具尚未执行', 'tool_calls'], ['<think>草稿</think>', 'stop'],
    ['I encountered an error doing what you asked. Could you try again?', 'stop'],
  ])('不保存未完成或失败的内容 %s (%s)', async (content, finish) => {
    send.mockResolvedValueOnce(json(content, finish));
    await expect(generateCodexTask(task)).rejects.toThrow();
  });
});
