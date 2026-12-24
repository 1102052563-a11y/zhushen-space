import { afterEach, expect, it, vi } from 'vitest';
import * as lifecycle from '../platform/storageLifecycle';
import * as pictures from '../platform/storyImages';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { anchorHash } from './turnFingerprint';
import { apiDebugLog } from './apiDebugLog';
import type { ChatMessage } from './chatMessage';
import { discardCheckpoint, resumeCheckpoint, retryInterruptedOpening, type Recovery } from './interruptedTurn';
import { narrativeCheckpoints, type NarrativeClaim } from './narrativeCheckpoint';
import { TurnManager } from './turnManager';
import { insertMvuPrompt } from './mvu/narrative';

const defaults = useSettings.getState();
const offline = useMp.getState();
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(defaults, true);
  useMp.setState(offline, true);
  localStorage.clear();
});

function setup() {
  const turns = new TurnManager();
  turns.beginTurn(5, 9);
  const player: ChatMessage = { id: 9, role: 'user', content: '前进', inputImages: ['图片'] };
  const draft: ChatMessage = { id: 10, role: 'assistant', content: '草稿', narrativeDraft: 'ours' };
  let rows = [player, draft];
  const anchor = { anchorId: 9, floorId: 10, draftKey: 'ours', presetName: '', turnCount: 5 };
  const meta = { ...anchor, id: 'retry', revision: 2, updatedAt: 1 };
  const claim: NarrativeClaim = {
    meta, snapshot: { ...anchor, schema: 1, anchorHash: anchorHash(player), stream: true, prefilledOpenThink: false,
      messages: [{ role: 'system', content: '规则' }, { role: 'user', content: '前进' }], userText: '前进与检定' },
  };
  const ctx = {
    turns, rows: () => rows, turn: () => 5, ready: () => true, owns: vi.fn<Recovery['owns']>(() => true),
    paged: () => false,
    ensureFull: vi.fn(async () => true), ensureBuiltins: vi.fn(async () => {}),
    resolveActivePreset: () => undefined,
    setNarrative: vi.fn(), setMessages: (fn: (prev: ChatMessage[]) => ChatMessage[]) => { rows = fn(rows); },
    setError: vi.fn(), start: vi.fn(), request: vi.fn<Recovery['request']>(async () => {}),
  } satisfies Recovery;
  useSettings.setState({ textUseSharedApi: true, api: { ...defaults.api, baseUrl: 'test', apiKey: 'test' },
    historyLimit: 3 });
  vi.spyOn(apiDebugLog, 'push').mockReturnValue(12);
  vi.spyOn(apiDebugLog, 'finish').mockImplementation(() => {});
  vi.spyOn(lifecycle, 'flushDesktopWrites').mockResolvedValue(undefined);
  vi.spyOn(narrativeCheckpoints, 'claim').mockResolvedValue(claim);
  return { ctx, turns, claim, meta, player, draft };
}

it.each([false, true])('重试 MVU 依据原分工和当前接口，不泄露接口到检查点 separate=%s', async separate => {
  const { ctx, meta, claim } = setup();
  const endpoint = { ...defaults.api, baseUrl: 'variable', apiKey: 'secret-mvu' };
  useSettings.setState({ mvuApi: endpoint, mvuUseSharedApi: false, mvuSeparate: !separate });
  if (!separate) useSettings.setState({ api: { ...defaults.api, apiKey: '' } });
  claim.snapshot.messages = insertMvuPrompt(claim.snapshot.messages, claim.snapshot.userText, separate);
  await resumeCheckpoint(ctx, meta);
  const req = ctx.request.mock.calls[0][0];
  expect(req.apiChain[0].baseUrl).toBe(separate ? 'test' : 'variable');
  expect(req.mvuUpdate?.apiChain[0]).toEqual(separate ? endpoint : undefined);
  expect(JSON.stringify(claim.snapshot)).not.toContain('secret-mvu');
  expect(JSON.stringify(req.outMessages).includes('JSONPatch')).toBe(!separate);
});

it('旧检查点沿用已组装的消息，只通过游戏接口重试', async () => {
  const { ctx, meta, claim, player } = setup();
  delete player.inputImages;
  Object.assign(claim.meta, { viaTavern: true });
  Object.assign(claim.snapshot, { viaTavern: true, stream: false, anchorHash: anchorHash(player) });
  await resumeCheckpoint(ctx, meta);
  expect(ctx.request).toHaveBeenCalledOnce();
  const request = ctx.request.mock.calls[0][0];
  expect(request.outMessages).toEqual(claim.snapshot.messages);
  expect(request.apiChain[0]).toMatchObject({ baseUrl: 'test', apiKey: 'test' });
  expect(request.useStream).toBe(false);
});

it('普通正文连续重试只领取一次票，沿用原楼、检定和图片', async () => {
  const { ctx, turns, meta } = setup();
  const retry = resumeCheckpoint(ctx, { ...meta, revision: 1 });
  await expect(resumeCheckpoint(ctx, meta)).rejects.toThrow('等待');
  await retry;
  expect(ctx.start).toHaveBeenCalledExactlyOnceWith('前进与检定', 10);
  expect(ctx.setNarrative).toHaveBeenCalledExactlyOnceWith(meta);
  expect(ctx.request).toHaveBeenCalledOnce();
  expect(ctx.request.mock.calls[0][0].outMessages.at(-1)?.content).toContainEqual({ type: 'image_url', image_url: { url: '图片' } });
  expect(turns.snapshot().unfinished).toEqual({ turn: 5, inputId: 9, phase: 'generation' });
  expect(turns.busy).toBe(false);
});

it('附件读取期间修改玩家输入，重新核对后拦住旧请求，保留更新的检查点', async () => {
  const { ctx, meta, player } = setup();
  vi.spyOn(pictures, 'materializeStoryImages').mockImplementation(async rows => {
    player.content = '返回';
    return rows;
  });
  await expect(resumeCheckpoint(ctx, meta)).rejects.toThrow('输入');
  expect(ctx.request).not.toHaveBeenCalled();
  expect(ctx.setNarrative).toHaveBeenCalledExactlyOnceWith(meta);
});

it('准备中停止不发请求', async () => {
  const { ctx, turns, meta } = setup();
  ctx.ensureBuiltins.mockImplementation(async () => turns.stopAll());
  await expect(resumeCheckpoint(ctx, meta)).rejects.toThrow('停止');
  expect(narrativeCheckpoints.claim).not.toHaveBeenCalled();
});

it('领取普通正文期间换回合，迟到的修订号不得覆盖新检查点', async () => {
  const { ctx, turns, meta, claim } = setup();
  vi.mocked(narrativeCheckpoints.claim).mockImplementation(async () => {
    turns.beginTurn(6, 11);
    return claim;
  });
  await expect(resumeCheckpoint(ctx, { ...meta, revision: 1 })).rejects.toThrow('变化');
  expect(ctx.setNarrative).not.toHaveBeenCalled();
  expect(ctx.request).not.toHaveBeenCalled();
  expect(turns.snapshot().unfinished?.turn).toBe(6);
});

it('仅停止时保留已领取的普通正文票据，便于之后放弃或继续', async () => {
  const { ctx, turns, meta, claim } = setup();
  vi.mocked(narrativeCheckpoints.claim).mockImplementation(async () => {
    turns.stopAll();
    return claim;
  });
  await expect(resumeCheckpoint(ctx, { ...meta, revision: 1 })).rejects.toThrow('停止');
  expect(ctx.setNarrative).toHaveBeenCalledExactlyOnceWith(meta);
  expect(ctx.request).not.toHaveBeenCalled();
});

it('同一回合的检查点已替换，旧领取结果和旧弹窗按钮均失效', async () => {
  const { ctx, meta, claim } = setup();
  vi.mocked(narrativeCheckpoints.claim).mockImplementation(async () => {
    ctx.owns.mockReturnValue(false);
    return claim;
  });
  const stale = { ...meta, revision: 1 };
  await expect(resumeCheckpoint(ctx, stale)).rejects.toThrow('变化');
  expect(ctx.setNarrative).not.toHaveBeenCalled();
  expect(ctx.request).not.toHaveBeenCalled();
  const discard = vi.spyOn(narrativeCheckpoints, 'discard').mockResolvedValue(undefined);
  await discardCheckpoint(ctx, stale);
  expect(discard).not.toHaveBeenCalled();
});

it('放弃正文期间旧回合失效，不移除新回合草稿或清空提示', async () => {
  const { ctx, meta, turns, draft } = setup();
  vi.spyOn(narrativeCheckpoints, 'discard').mockImplementation(async () => {
    turns.beginTurn(5, 9); // 同号的另一局
  });
  await discardCheckpoint(ctx, meta);
  expect(ctx.rows().at(-1)).toBe(draft);
  expect(ctx.setNarrative).not.toHaveBeenCalled();
  expect(ctx.setError).not.toHaveBeenCalled();
  expect(turns.snapshot().unfinished).toBeDefined();
});

it('恢复请求跨回合失败时只结束日志，不覆盖当前错误提示', async () => {
  const { ctx, meta } = setup();
  const fail = async () => {
    ctx.turn = () => 6;
    throw Error('旧请求断线');
  };
  ctx.request.mockImplementation(fail);
  await resumeCheckpoint(ctx, meta);
  expect(apiDebugLog.finish).toHaveBeenCalledOnce();
  expect(ctx.setError).not.toHaveBeenCalled();
});

it('楼层相同也不能用旧回合号覆盖当前计数', async () => {
  const { ctx, meta, claim, turns } = setup();
  claim.snapshot.turnCount = 4;
  await expect(resumeCheckpoint(ctx, meta)).rejects.toThrow('变化');
  expect(ctx.setNarrative).toHaveBeenCalledExactlyOnceWith(meta);
  expect(ctx.start).not.toHaveBeenCalled();
  expect(turns.snapshot().unfinished?.turn).toBe(5);
});

it('普通正文提交检查点失败且仍有本轮票据，未发表时可以重试', async () => {
  const { ctx, turns, meta } = setup();
  turns.beginCommit();
  await resumeCheckpoint(ctx, meta);
  expect(ctx.request).toHaveBeenCalledOnce();
  expect(turns.snapshot().unfinished?.phase).toBe('generation');
});

it('联机时拦住单机恢复', async () => {
  const { ctx, meta } = setup();
  useMp.setState({ status: 'connected' });
  await expect(resumeCheckpoint(ctx, meta)).rejects.toThrow('联机');
  expect(narrativeCheckpoints.claim).not.toHaveBeenCalled();
});

it('分页对话恢复正文前先核对完整进度，不能加载时不领取检查点', async () => {
  const { ctx, meta, turns } = setup();
  ctx.ensureFull.mockResolvedValueOnce(false);
  await resumeCheckpoint({ ...ctx, paged: () => true }, meta);
  expect(ctx.ensureFull).toHaveBeenCalledOnce();
  expect(narrativeCheckpoints.claim).not.toHaveBeenCalled();
  expect(ctx.request).not.toHaveBeenCalled();
  expect(turns.busy).toBe(false);
});

it('检查点删除失败不丢草稿，成功后只移除当前草稿', async () => {
  const { ctx, turns, meta, player, draft } = setup();
  vi.spyOn(narrativeCheckpoints, 'discard').mockRejectedValueOnce(Error('写入失败')).mockResolvedValue(undefined);
  await expect(discardCheckpoint(ctx, meta)).rejects.toThrow('写入失败');
  expect(ctx.rows()).toEqual([player, draft]);
  expect(ctx.setNarrative).not.toHaveBeenCalled();
  expect(turns.snapshot().unfinished).toBeDefined();
  await discardCheckpoint(ctx, meta);
  expect(ctx.rows()).toEqual([player]);
  expect(turns.snapshot().unfinished).toBeUndefined();
});

it.each([2, 9])('放弃旧检查点不影响另一份草稿和提示，旧锚点为 %i', async anchorId => {
  const { ctx, turns, meta, player, draft } = setup();
  vi.spyOn(narrativeCheckpoints, 'discard').mockResolvedValue(undefined);
  await discardCheckpoint(ctx, { ...meta, draftKey: 'old', anchorId });
  expect(ctx.rows()).toEqual([player, draft]);
  expect(turns.snapshot().unfinished?.turn).toBe(5);
  expect(ctx.setError).not.toHaveBeenCalled();
});

it('重试开局必须仍处于原始开局的生成阶段', async () => {
  const { ctx, turns, player } = setup();
  const opening = { ...ctx, turn: () => 1, beforeChange: vi.fn(async () => true), retry: vi.fn(async () => {}) };
  turns.beginTurn(1, player.id);
  await retryInterruptedOpening(opening);
  expect(opening.retry).toHaveBeenCalledExactlyOnceWith(player);
  opening.beforeChange.mockImplementation(async () => { turns.beginCommit(); return true; });
  await retryInterruptedOpening(opening);
  expect(opening.retry).toHaveBeenCalledOnce();
});
