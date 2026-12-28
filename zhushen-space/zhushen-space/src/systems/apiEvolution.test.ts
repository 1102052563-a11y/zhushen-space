import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { abortAllApiCalls, apiChatFallback, currentApiSignal } from './apiChat';
import { useApiDebugLog } from './apiDebugLog';
import { generationLog } from './generationDiagnostics';
import { npcChatCompletion } from './npcEvolutionHelpers';
import { retryNpcEvolution } from './evolutionSafety';
import { runAliasGuard } from './aliasGuard';
import { reconcileNewFactions } from './factionNameGuard';
import { useFaction, type FactionRecord } from '../store/factionStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { applyTimedStatusCommands } from './statusCommands';

const api = { baseUrl: 'https://model.test/v1', apiKey: 'fake', modelId: 'local', temperature: 0.5, maxTokens: 400, topP: 1 };
const messages = [{ role: 'user', content: '更新' }];
const hidden = '<state>hp.B1 = 1</state>';
const valid = '<state>hp.B1 = 25</state>';
const json = (content: string) => Response.json({ choices: [{ message: { reasoning_content: hidden, content } }] });
const stream = () => new Response('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: hidden } }] }) + '\ndata: [DONE]\n');

beforeEach(() => {
  const settings = useSettings.getState();
  vi.spyOn(useSettings, 'getState').mockReturnValue({ ...settings, apiThrottle: { maxConcurrent: 1, minGapMs: 0 } });
});
afterEach(() => {
  abortAllApiCalls();
  useApiDebugLog.getState().clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('演化接口只接受正式输出', () => {
  it('NPC 新人物请求的两份日志保留阶段名，未选正文预设时仍使用变量温度', async () => {
    vi.mocked(useSettings.getState).mockReturnValue({
      ...useSettings.getState(), api, apiRoutes: {}, textUseSharedApi: true, textPresets: [], variableTemperature: 0.35,
    });
    const send = vi.fn().mockResolvedValue(json('<upstore></upstore>'));
    vi.stubGlobal('fetch', send);
    const label = 'NPC 新人物演化';
    await npcChatCompletion('技能品级与等级系统（轮回乐园·一阶）', '巡逻队员马洛到场。', 'npc', undefined, undefined, label);
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ temperature: 0.35, max_tokens: api.maxTokens });
    expect(useApiDebugLog.getState().calls[0].label).toBe(label);
    expect(generationLog.snapshot()[0].label).toBe(label);
  });

  it.each([() => json(''), stream, () => json('<think>' + hidden + '</think>'), () => json('<thinking>' + hidden)])(
    '只有推理时切到备用接口，草稿不会进入正式回复或日志', async first => {
      const fetch = vi.fn().mockResolvedValueOnce(first()).mockResolvedValueOnce(json('<think>' + hidden + '</think>' + valid));
      vi.stubGlobal('fetch', fetch);
      const result = await apiChatFallback([api, { ...api, modelId: 'backup' }], messages, { requireContent: true });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({ content: valid, api: { modelId: 'backup' } });
      expect(useApiDebugLog.getState().calls[0].response).toBe(valid);
    });
  it.each([429, 400])('剧情索引遇到 HTTP %i 时不轮换、不重试，交给本地匹配', async status => {
    const send = vi.fn().mockImplementation(() => Response.json({error:'reasoning_effort'}, {status}));
    vi.stubGlobal('fetch', send);
    const primary = {...api,apiKey:'first,second',reasoningEffort:'low' as const};
    await expect(apiChatFallback([primary, api], messages, {
      singleAttempt:true, foreground:true, requireContent:true,
    })).rejects.toThrow('HTTP ' + status);
    expect(send).toHaveBeenCalledOnce();
  });

  it('严格调用全部失败时不执行推理，普通调用保留原先兼容行为', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(stream));
    await expect(apiChatFallback([api], messages, { requireContent: true })).rejects.toThrow('推理');
    expect(useApiDebugLog.getState().calls[0].response).not.toContain(hidden);
    await expect(apiChatFallback([api], messages)).resolves.toMatchObject({ content: hidden });
  });
  it('停止全部后控制器重建，旧 NPC 调度仍保持取消状态', async () => {
    const signal = currentApiSignal();
    const request = vi.fn(async () => { abortAllApiCalls(); throw new Error('HTTP 503'); });
    await expect(retryNpcEvolution(request, 2, () => !signal.aborted)).rejects.toMatchObject({ name: 'AbortError' });
    expect(request).toHaveBeenCalledOnce();
    expect(currentApiSignal().aborted).toBe(false);
  });
  it('势力别名回包时已换回合，不得再补档或删除势力', async () => {
    let live = true;
    const fetch = vi.fn(async () => { live = false; return json('{"canonical":"旧盟","confidence":"high"}'); });
    vi.stubGlobal('fetch', fetch);
    const upsertFaction = vi.fn(), removeFaction = vi.fn();
    vi.spyOn(useFaction, 'getState').mockReturnValue({
      ...useFaction.getState(), upsertFaction, removeFaction, factions: {
        F1: { id: 'F1', name: '旧盟' } as FactionRecord,
        F2: { id: 'F2', name: '新盟', scale: '中型' } as FactionRecord,
      },
    });
    expect(await reconcileNewFactions([api], new Set(['F1']), ['旧盟'], '', () => live)).toBe(0);
    expect(fetch).toHaveBeenCalledOnce();
    expect(upsertFaction).not.toHaveBeenCalled();
    expect(removeFaction).not.toHaveBeenCalled();
  });
  it('宠物演化只增删允许范围内的角色状态', () => {
    const addNpcStatus = vi.fn(), removeNpcStatus = vi.fn();
    vi.spyOn(useNpc, 'getState').mockReturnValue({
      ...useNpc.getState(), addNpcStatus, removeNpcStatus, npcs: {
        C1: { id: 'C1' } as NpcRecord, C2: { id: 'C2' } as NpcRecord,
      },
    });
    const reply = ['C1', 'C2'].map(id => `addStatus("${id}",{"name":"护盾"}) deStatus("${id}","眩晕")`).join('\n');
    applyTimedStatusCommands(reply, 7, id => id === 'C2');
    expect(addNpcStatus).toHaveBeenCalledOnce();
    expect(addNpcStatus).toHaveBeenCalledWith('C2', expect.objectContaining({ name: '护盾', startTurn: 7 }));
    expect(removeNpcStatus).toHaveBeenCalledOnce();
    expect(removeNpcStatus).toHaveBeenCalledWith('C2', '眩晕');
  });
  it.each(['{"canonical":"已有","confidence":"high"}', '回复截断'])('跨回合的别名结果既不落库，也不再校验重试或裁决下一人', async text => {
    let live = true;
    const fetch = vi.fn(async () => { live = false; return json(text); });
    const onAlias = vi.fn();
    const finalize = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await runAliasGuard({
      chain: [api], kind: 'NPC', existingNames: ['已有'], fresh: ['新名字', '下一位'],
      describe: n => n, onAlias, finalize, isCurrent: () => live,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(onAlias).not.toHaveBeenCalled();
    expect(finalize).not.toHaveBeenCalled();
  });
});
