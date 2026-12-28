import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import type { AutoSaveSettings } from './turnAutoSave';
import type { TurnPoint } from './turnRecovery';
import { browserFailureStore, saveFingerprint } from './turnSaveFailure';
import { TurnManager } from './turnManager';
import { markStreamPreview } from './streamPreview';
import { placeNarrative } from './narrativeOutput';
import { createTurnSaves, publishedReply } from './turnSaves';

const success = { saved: true, snapshot: true, snapshotId: 'autosnap_123' };
const partial = { ...success, snapshot: false };
const snapshotIdPattern = expect.stringMatching(/^autosnap_\d+$/);

function memoryStore() {
  let value: string | null = null;
  return { read: () => value, write: vi.fn((next: string | null) => { value = next; }) };
}

function setup(failures = memoryStore()) {
  const options: AutoSaveSettings = {};
  const messages: ChatMessage[] = [
    { id: 5, role: 'user', content: '向北走' },
    { id: 6, role: 'assistant', content: '来到冰原' },
  ];
  const services = {
    messagesRef: { current: messages }, turnCountRef: { current: 3 }, settings: () => options, failures,
    waitForSettlement: vi.fn(async () => true), isSettling: vi.fn(() => false),
    readPrevious: vi.fn(async (_query: { expected: string; end: number; limit: number }) => ({ rows: [messages[0]] })),
    waitForReply: vi.fn(async (_id: number) => {}),
    flushChat: vi.fn(async () => {}), saveUndo: vi.fn(async (_rows: ChatMessage[]): Promise<TurnPoint | void> => {}),
    saveAuto: vi.fn(async (_rows: ChatMessage[], options: { snapshotId?: string; embedUndo: boolean }) =>
      ({ ...success, snapshotId: options.snapshotId ?? success.snapshotId })),
    checkUndo: vi.fn(async (_rows: ChatMessage[], _identify: (point: TurnPoint | null) => void) => true),
    setGenError: vi.fn(), setCanUndo: vi.fn(), setSavingPoint: vi.fn(), setFailedSaveTurn: vi.fn(),
  };
  return { ...services, options, messages, saves: createTurnSaves(services) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('回合存档与回退点', () => {
  it('手动验证不赋予自动恢复权限，刷新后同回合的另一分支不能替换回退点', async () => {
    const { checkUndo, saves } = setup();
    let id = 'branch-1';
    checkUndo.mockImplementation(async (_, identify) => {
      identify({ id, before: 2 });
      return true;
    });
    expect(await saves.refreshUndo()).toBe(true);
    expect(saves.manualPoint.current?.id).toBe(id);
    expect(saves.turnPoint.current).toBeUndefined();
    id = 'branch-2';
    expect(await saves.beforeUndo()).toBe(false);
    expect(saves.manualPoint.current?.id).toBe('branch-1');
    expect(await saves.beforeUndo()).toBe(false);
    id = 'branch-1';
    expect(await saves.beforeUndo()).toBe(true);
  });

  it('未编号旧档可以正常回退，但不能在确认中途被换成另一份带编号的档', async () => {
    const { checkUndo, saves } = setup();
    checkUndo.mockImplementation(async (_, identify) => { identify(null); return true; });
    expect(await saves.refreshUndo()).toBe(true);
    expect(await saves.beforeUndo()).toBe(true);
    checkUndo.mockImplementation(async (_, identify) => { identify({ id: 'new', before: 2 }); return true; });
    expect(await saves.beforeUndo()).toBe(false);
  });

  it('回退点暂时读取失败后仍可重试，其他窗口同号回合的回退点不能趁机接管', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { saves, checkUndo, setCanUndo } = setup();
    let id = 'local';
    checkUndo.mockImplementation(async (_, identify) => { identify({ id, before: 2 }); return true; });
    await saves.refreshUndo();
    checkUndo.mockRejectedValueOnce(Error('临时读取中断'));
    expect(await saves.beforeUndo()).toBe(false);
    expect(setCanUndo).toHaveBeenLastCalledWith(true);
    expect(saves.manualPoint.current?.id).toBe('local');
    id = 'foreign';
    expect(await saves.beforeUndo()).toBe(false);
    id = 'local';
    expect(await saves.beforeUndo()).toBe(true);
  });

  it('识别到过早的回退点时不提供回退按钮', async () => {
    const { checkUndo, saves, setCanUndo } = setup();
    checkUndo.mockImplementation(async (_, identify) => { identify({ id: 'old', before: 1 }); return true; });
    expect(await saves.refreshUndo()).toBe(false);
    expect(setCanUndo).toHaveBeenLastCalledWith(false);
  });

  it('等待上轮写入可以停止，落盘前重新检查取消状态并保留旧回退点', async () => {
    const ctx = setup();
    await ctx.saves.refreshUndo();
    let active = true;
    ctx.flushChat.mockImplementationOnce(async () => {
      expect(ctx.saves.isSavingPoint()).toBe(false);
      active = false;
    });
    expect(await ctx.saves.beforeTurn(() => active)).toBe(false);
    expect(ctx.saveUndo).not.toHaveBeenCalled();
    expect(ctx.setSavingPoint).not.toHaveBeenCalled();
    expect(ctx.saves.undoTurn.current).toBe(3);
  });

  it.each([true, false])('只在写回退点时同步锁定停止入口，成功=%s 后释放锁', async success => {
    const ctx = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const observed: boolean[] = [];
    ctx.setSavingPoint.mockImplementation(() => observed.push(ctx.saves.isSavingPoint()));
    ctx.saveUndo.mockImplementationOnce(async () => {
      expect(ctx.saves.isSavingPoint()).toBe(true);
      expect(await ctx.saves.beforeTurn()).toBe(false);
      if (!success) throw Error('测试写入失败');
    });
    expect(await ctx.saves.beforeTurn()).toBe(success);
    expect(ctx.saveUndo).toHaveBeenCalledOnce();
    expect(ctx.setSavingPoint.mock.calls).toEqual([[true], [false]]);
    expect(observed).toEqual([true, false]);
    expect(ctx.saves.isSavingPoint()).toBe(false);
    expect(await ctx.saves.beforeTurn()).toBe(true);
  });

  it('只有本次发送新建且回合号相符的回退点能用于整轮自动恢复', async () => {
    const ctx = setup();
    const point = { before: 3, id: 'new' };
    ctx.saveUndo.mockResolvedValueOnce(point);
    expect(await ctx.saves.beforeTurn()).toBe(true);
    expect(ctx.saves.turnPoint.current).toBe(point);
    expect(await ctx.saves.refreshUndo()).toBe(true);
    expect(ctx.saves.turnPoint.current).toBeUndefined();
    ctx.saveUndo.mockResolvedValueOnce({ before: 2, id: 'old' });
    expect(await ctx.saves.beforeTurn()).toBe(true);
    expect(ctx.saves.turnPoint.current).toBeUndefined();
    ctx.saveUndo.mockResolvedValueOnce(point);
    await ctx.saves.beforeTurn();
    ctx.saves.reset();
    expect(ctx.saves.turnPoint.current).toBeUndefined();
  });

  it('重算变量时只接续本轮回退点，其他编号不能沿用', () => {
    const { saves } = setup();
    const point = { before: 3, id: 'replay' };
    saves.resumeReplay(point);
    expect(saves.turnPoint.current).toBe(point);
    expect(saves.undoTurn.current).toBe(4);
    saves.resumeReplay({ ...point, before: 1 });
    expect(saves.turnPoint.current).toBeUndefined();
  });

  it('结算未完、提交了旧消息或等待超时，均不能提前存档或覆盖回退点', async () => {
    const ctx = setup();
    ctx.saves.arm(3, 6);
    await ctx.saves.flushReady(4);
    ctx.isSettling.mockReturnValue(true);
    await ctx.saves.flushReady(6);
    expect(await ctx.saves.beforeTurn()).toBe(false);
    ctx.isSettling.mockReturnValue(false);
    ctx.waitForSettlement.mockResolvedValue(false);
    expect(await ctx.saves.beforeUndo()).toBe(false);
    expect(ctx.checkUndo).not.toHaveBeenCalled();
    expect(ctx.flushChat).not.toHaveBeenCalled();
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(ctx.saveUndo).not.toHaveBeenCalled();
  });

  it('连续发送等待同一笔自动存档，读取新分页，保存旧回退点之后才捕获下一轮的回退点', async () => {
    const ctx = setup();
    expect(await ctx.saves.refreshUndo(ctx.messages)).toBe(true);
    const nextPage = [{ id: 4, role: 'assistant' as const, content: '前往雪山' }, ...ctx.messages];
    ctx.flushChat.mockImplementationOnce(async () => { ctx.messagesRef.current = nextPage; });
    ctx.saves.arm(3, 6);
    const effect = ctx.saves.flushReady(6);
    const send = ctx.saves.beforeTurn();
    expect(await Promise.all([effect, send])).toEqual([true, true]);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(1);
    expect(ctx.saveAuto).toHaveBeenCalledWith(nextPage, { embedUndo: true, snapshotId: snapshotIdPattern });
    expect(ctx.saveUndo).toHaveBeenCalledWith(nextPage);
    expect(ctx.saveAuto.mock.invocationCallOrder[0]).toBeLessThan(ctx.saveUndo.mock.invocationCallOrder[0]);
    expect(ctx.saves.undoTurn.current).toBe(4);
    expect(ctx.failures.write).toHaveBeenCalledTimes(2);
    expect(ctx.failures.read()).toBeNull();
  });

  it('来宾晚于或早于正文提交都能存档，过期通知不能覆盖当前回合', async () => {
    const ctx = setup();
    await ctx.saves.armGuest(2, 4);
    await ctx.saves.armGuest(3, 6);
    expect(ctx.saveAuto).toHaveBeenCalledWith(ctx.messages, { embedUndo: false, snapshotId: snapshotIdPattern });
    ctx.turnCountRef.current++;
    await ctx.saves.armGuest(4, 8);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(1);
    ctx.messagesRef.current = [{ id: 8, role: 'assistant', content: '一片冰湖' }];
    await ctx.saves.flushReady(8);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(2);
  });

  it('重算复用刚恢复的回退点，清空之后即使回合号相同也不能带入', async () => {
    const ctx = setup();
    ctx.saves.resumeReplay();
    ctx.turnCountRef.current++;
    ctx.saves.arm(4, 6);
    expect(await ctx.saves.beforeChange()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenLastCalledWith(ctx.messages, { embedUndo: true, snapshotId: snapshotIdPattern });
    ctx.saves.reset();
    expect(ctx.setCanUndo).toHaveBeenLastCalledWith(false);
    ctx.saves.arm(4, 6);
    expect(await ctx.saves.beforeChange()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenLastCalledWith(ctx.messages, { embedUndo: false, snapshotId: snapshotIdPattern });
  });

  it('关闭自动存档时取消未写任务，仍须完成对话写入，空局不能回退', async () => {
    const ctx = setup();
    ctx.saves.arm(3, 6);
    ctx.options.autoSaveEnabled = false;
    ctx.messagesRef.current = [];
    expect(await ctx.saves.beforeTurn()).toBe(true);
    expect(ctx.flushChat).toHaveBeenCalled();
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(ctx.saveUndo).not.toHaveBeenCalled();
    expect(ctx.setCanUndo).toHaveBeenLastCalledWith(false);
    expect(ctx.failures.read()).toBeNull();
  });

  it('已退出或清空的启动校验不能迟到启用回退，实际回退前再次校验', async () => {
    const ctx = setup();
    expect(await ctx.saves.refreshUndo(ctx.messages, () => true)).toBe(false);
    const late = ctx.saves.refreshUndo(ctx.messages);
    ctx.saves.reset();
    expect(await late).toBe(false);
    expect(ctx.setCanUndo).not.toHaveBeenCalledWith(true);
    expect(await ctx.saves.refreshUndo(ctx.messages)).toBe(true);
    ctx.checkUndo.mockResolvedValue(false);
    expect(await ctx.saves.beforeUndo()).toBe(false);
    expect(ctx.setCanUndo).toHaveBeenLastCalledWith(false);
    expect(ctx.saves.undoTurn.current).toBeUndefined();
    expect(ctx.setGenError).toHaveBeenCalledWith(expect.stringContaining('上一回合'));
  });

  it('对话或回退点落盘失败时拒绝开始下一回合', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = setup();
    ctx.flushChat.mockRejectedValueOnce(new Error('写入失败'));
    expect(await ctx.saves.beforeTurn()).toBe(false);
    expect(ctx.saveUndo).not.toHaveBeenCalled();
    ctx.saveUndo.mockRejectedValueOnce(new Error('空间不足'));
    expect(await ctx.saves.beforeTurn()).toBe(false);
    expect(ctx.setGenError).toHaveBeenCalledTimes(2);
    expect(ctx.setCanUndo).not.toHaveBeenCalledWith(true);
  });

  it('保存回退点期间收到新楼层时不能沿用旧末页继续发送', async () => {
    const ctx = setup();
    ctx.saveUndo.mockImplementationOnce(async () => {
      ctx.messagesRef.current = [...ctx.messages, { id: 7, role: 'user', content: '另一条指令' }];
    });
    expect(await ctx.saves.beforeTurn()).toBe(false);
    expect(ctx.saves.undoTurn.current).toBeUndefined();
    expect(ctx.setCanUndo).toHaveBeenLastCalledWith(false);
    expect(ctx.setGenError).toHaveBeenCalledWith(expect.stringContaining('对话发生变化'));
  });
});

describe('自动档写入中刷新', () => {
  it('MVU 先结算后发表时，首次空占位不能消耗自动存档任务，成稿与回执一起保存', async () => {
    const ctx = setup();
    const [user, reply] = ctx.messages;
    const mvu = { code: '[]', separate: true, receipt: { changes: ['黑水先令 -2'], checks: [], gaps: [], repairs: [] } };
    ctx.messagesRef.current = [user, { ...reply, content: '' }];
    ctx.saves.arm(3, reply.id, reply.content);
    const flush = () => ctx.saves.flushReady(publishedReply(ctx.messagesRef.current)?.id);
    await flush();
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(ctx.failures.read()).not.toBeNull();
    ctx.messagesRef.current = placeNarrative(ctx.messagesRef.current, { id: reply.id, ownsPreview: () => true },
      { content: reply.content, evolution: reply.content, raw: undefined, think: undefined }, mvu);
    await flush();
    expect(ctx.saveAuto).toHaveBeenCalledOnce();
    expect(ctx.saveAuto.mock.calls[0][0].at(-1)).toMatchObject({ content: reply.content, mvu });
    expect(ctx.failures.read()).toBeNull();
  });

  it('显示正则隐藏正文但仍有原文的楼层可以保存', () => {
    const [user, reply] = setup().messages;
    expect(publishedReply([user, { ...reply, content: '', raw: reply.content }])?.raw).toBe(reply.content);
  });

  it.each(['尚未追加', '同号空占位', '同号流式预览'])('排队的手动存档遇到正文%s时等正式末楼，再让自动档和手动档共用成稿', async stage => {
    const ctx = setup();
    const [user, reply] = ctx.messages;
    ctx.messagesRef.current = stage === '尚未追加' ? [user]
      : stage === '同号空占位' ? [user, { ...reply, content: '' }]
      : markStreamPreview(ctx.messages, [user, { ...reply, content: '来到' }]);
    let release!: () => void;
    ctx.waitForReply.mockImplementationOnce(() => new Promise<void>(done => { release = done; }));
    ctx.saves.arm(3, reply.id, reply.content);
    const initial = ctx.failures.read();
    const manual = ctx.saves.beforeManual();
    await Promise.resolve();
    await Promise.resolve();
    expect(ctx.waitForReply).toHaveBeenCalledExactlyOnceWith(reply.id);
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(ctx.failures.read()).toBe(initial);
    ctx.messagesRef.current = ctx.messages;
    release();
    expect(await manual).toBe(true);
    expect(ctx.saveAuto).toHaveBeenCalledExactlyOnceWith(ctx.messages, { embedUndo: false, snapshotId: snapshotIdPattern });
    expect(ctx.failures.read()).toBeNull();
  });

  it('末楼提交超时只等待一次，不能用流式预览覆盖已登记的正文指纹', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = setup();
    const [user, reply] = ctx.messages;
    ctx.messagesRef.current = markStreamPreview(ctx.messages, [user, { ...reply, content: '来到' }]);
    ctx.waitForReply.mockRejectedValue(Error('发布未完成'));
    ctx.saves.arm(3, reply.id, reply.content);
    const initial = ctx.failures.read();
    expect(await ctx.saves.beforeChange()).toBe(false);
    expect(ctx.waitForReply).toHaveBeenCalledOnce();
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(ctx.failures.read()).toBe(initial);
    expect(await ctx.saves.beforeManual()).toBe(false);
    ctx.messagesRef.current = ctx.messages;
    expect(await ctx.saves.retry()).toBe(true);
    expect(ctx.waitForReply).toHaveBeenCalledOnce();
  });

  it.each(['未挂载', '流式预览'])('结算完成而正文%s时就登记最终指纹，重载后不能静默开始下一轮', async stage => {
    const ctx = setup();
    const manager = new TurnManager();
    const [user, final] = ctx.messages;
    ctx.messagesRef.current = stage === '未挂载' ? [user] : [user, { ...final, content: '来到' }];
    manager.beginTurn(3, user.id);
    await manager.settle([], () => ctx.saves.arm(3, final.id, final.content));
    expect(manager.snapshot().unfinished).toBeUndefined();
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    const reserved = JSON.parse(ctx.failures.read()!).snapshotId;
    expect(reserved).toEqual(snapshotIdPattern);
    ctx.saves.arm(3, 8, '重复回调不能覆盖');
    expect(ctx.failures.write).toHaveBeenCalledTimes(1);

    const reload = setup(ctx.failures);
    reload.saves.restoreFailure(reload.messages);
    expect(reload.setFailedSaveTurn).toHaveBeenCalledWith(3);
    expect(await reload.saves.beforeTurn()).toBe(false);
    expect(reload.saveUndo).not.toHaveBeenCalled();
    expect(reload.saveAuto).not.toHaveBeenCalled();
    expect(await reload.saves.retry()).toBe(true);
    expect(reload.saveAuto).toHaveBeenCalledWith(reload.messages, { embedUndo: false, snapshotId: reserved });
    expect(ctx.failures.read()).toBeNull();
  });

  it.each(['固定档', '滚动档'])('只提交了%s时刷新，原编号可重试且不会增加同回合快照', async first => {
    const ctx = setup();
    const slots = new Set<string>();
    let release!: () => void;
    const interrupted = new Promise<void>(resolve => { release = resolve; });
    ctx.saveAuto.mockImplementationOnce(async (_rows, { snapshotId }) => {
      slots.add(first === '固定档' ? 'autosave' : snapshotId!);
      await interrupted;
      return { ...success, snapshotId: snapshotId! };
    });
    ctx.saves.arm(3, 6);
    const original = ctx.saves.flushReady(6);
    await Promise.resolve();
    expect(slots.size).toBe(1);
    const reserved = JSON.parse(ctx.failures.read()!).snapshotId;
    const reload = setup(ctx.failures);
    reload.options.autoSaveEnabled = false;
    reload.saves.restoreFailure(reload.messages);
    expect(await reload.saves.beforeTurn()).toBe(false);
    reload.saveAuto.mockImplementationOnce(async (_rows, { snapshotId }) => {
      slots.add('autosave').add(snapshotId!);
      return { ...success, snapshotId: snapshotId! };
    });
    expect(await reload.saves.retry()).toBe(true);
    expect(slots).toEqual(new Set(['autosave', reserved]));
    expect(reload.failures.read()).toBeNull();
    reload.failures.write('另一个页面刚登记的任务');
    release();
    expect(await original).toBe(true);
    expect(ctx.failures.read()).toBe('另一个页面刚登记的任务');
  });

  it('未到间隔、关闭自动存档、过期通知均不写标记。主动跳过后不再提示', async () => {
    const ctx = setup();
    ctx.options.autoSaveEvery = 2;
    ctx.saves.arm(3, 6);
    ctx.saves.arm(2, 4);
    ctx.options.autoSaveEnabled = false;
    ctx.options.autoSaveEvery = 1;
    ctx.saves.arm(3, 6);
    expect(ctx.failures.write).not.toHaveBeenCalled();
    ctx.options.autoSaveEnabled = true;
    ctx.saves.arm(3, 6);
    const reload = setup(ctx.failures);
    reload.saves.restoreFailure(reload.messages);
    reload.saves.discard();
    expect(ctx.failures.read()).toBeNull();
    expect(await reload.saves.beforeChange()).toBe(true);
    expect(reload.saveAuto).not.toHaveBeenCalled();
  });

  it('旧失败记录没有快照编号，手动重试前补齐，二次刷新仍复用同一编号', async () => {
    const ctx = setup();
    ctx.failures.write(JSON.stringify(saveFingerprint(3, ctx.messages[1])));
    ctx.saves.restoreFailure(ctx.messages);
    ctx.saveAuto.mockImplementationOnce(async (_rows, { snapshotId }) => {
      const retry = setup(ctx.failures);
      retry.saves.restoreFailure(retry.messages);
      expect(snapshotId).toEqual(snapshotIdPattern);
      await retry.saves.retry();
      expect(retry.saveAuto).toHaveBeenCalledWith(retry.messages, { embedUndo: false, snapshotId });
      return { ...success, snapshotId: snapshotId! };
    });
    expect(await ctx.saves.retry()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(1);
    expect(ctx.failures.read()).toBeNull();
  });
});

async function failedSave() {
  const ctx = setup();
  ctx.saveAuto.mockResolvedValue(partial);
  ctx.saves.arm(3, 6);
  expect(await ctx.saves.beforeChange()).toBe(false);
  expect(ctx.saveAuto).toHaveBeenCalledTimes(2);
  expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(3);
  return ctx;
}

describe('自动存档失败恢复', () => {
  it('桌面大楼层独占末页时只补读相邻行动，重试再次失败也不丢行动指纹', async () => {
    const { failures } = await failedSave();
    const initial = failures.read();
    const ctx = setup(failures);
    const tail = [ctx.messages[1]];
    ctx.messagesRef.current = tail;
    expect(await ctx.saves.restoreFailure(tail, { start: 750, version: 'v3' })).toBe(true);
    expect(ctx.readPrevious).toHaveBeenCalledExactlyOnceWith({ expected: 'v3', end: 750, limit: 1 });
    expect(await ctx.saves.beforeUndo()).toBe(false);
    ctx.saveAuto.mockResolvedValueOnce(partial).mockResolvedValueOnce(partial);
    expect(await ctx.saves.retry()).toBe(false);
    expect(failures.read()).toBe(initial);
    expect(await ctx.saves.beforeManual()).toBe(true);
    expect(await ctx.saves.retry()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenLastCalledWith(tail, { embedUndo: false, snapshotId: success.snapshotId });
    expect(failures.read()).toBeNull();
  });

  it('补读的上一楼属于另一行动时，不在同号同文正文上执行旧重试', async () => {
    const { failures } = await failedSave();
    const ctx = setup(failures);
    ctx.messages[0].raw = '改为向南';
    ctx.messagesRef.current = [ctx.messages[1]];
    expect(await ctx.saves.restoreFailure(ctx.messagesRef.current, { start: 750, version: 'v3' })).toBe(false);
    expect(ctx.readPrevious).toHaveBeenCalledOnce();
    expect(ctx.setFailedSaveTurn).not.toHaveBeenCalled();
    expect(await ctx.saves.beforeChange()).toBe(true);
    expect(ctx.saveAuto).not.toHaveBeenCalled();
  });

  it('补读失败保留原重试标记，过期的读取不覆盖其他窗口新标记', async () => {
    const { failures } = await failedSave();
    const initial = failures.read();
    const ctx = setup(failures);
    ctx.messagesRef.current = [ctx.messages[1]];
    const recover = async () => ctx.saves.restoreFailure(ctx.messagesRef.current, { start: 5, version: 'v3' });
    ctx.readPrevious.mockRejectedValueOnce(Error('版本失效'));
    await expect(recover()).rejects.toThrow('版本失效');
    expect(failures.read()).toBe(initial);
    const late = recover();
    failures.write('另一个页面的任务');
    expect(await late).toBe(false);
    expect(failures.read()).toBe('另一个页面的任务');
    expect(ctx.setFailedSaveTurn).not.toHaveBeenCalled();
  });

  it('没有失败标记、旧标记缺少行动指纹或当前页已包含行动时都不额外读页', async () => {
    const ctx = setup();
    const page = { start: 5, version: 'v3' };
    ctx.messagesRef.current = [ctx.messages[1]];
    expect(await ctx.saves.restoreFailure(ctx.messagesRef.current, page)).toBe(false);
    ctx.failures.write(JSON.stringify(saveFingerprint(3, ctx.messages[1])));
    expect(await ctx.saves.restoreFailure(ctx.messagesRef.current, page)).toBe(true);
    ctx.saves.discard();
    ctx.messagesRef.current = ctx.messages;
    ctx.failures.write(JSON.stringify(saveFingerprint(3, ctx.messages[1], 'autosnap_123', ctx.messages[0])));
    expect(await ctx.saves.restoreFailure(ctx.messagesRef.current, page)).toBe(true);
    expect(ctx.readPrevious).not.toHaveBeenCalled();
  });
  it('手动存档等在途写入完成，允许另存救援，保留失败提示和重试记录', async () => {
    const ctx = setup();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    ctx.saveAuto.mockImplementation(async (_rows, { snapshotId }) => {
      await pending;
      return { ...partial, snapshotId: snapshotId! };
    });
    ctx.saves.arm(3, 6);
    const effect = ctx.saves.flushReady(6);
    const manual = ctx.saves.beforeManual();
    await Promise.resolve();
    expect(ctx.flushChat).toHaveBeenCalledTimes(1);
    release();
    expect(await Promise.all([effect, manual])).toEqual([false, true]);
    expect(ctx.failures.write).toHaveBeenCalledTimes(1);
    expect(ctx.failures.read()).not.toBeNull();
    expect(await ctx.saves.beforeManual()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(2);
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(3);
    expect(await ctx.saves.beforeChange()).toBe(false);
  });

  it('自动档失败后手动救援仍要通过结算和对话写入屏障', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = await failedSave();
    ctx.waitForSettlement.mockResolvedValueOnce(false);
    expect(await ctx.saves.beforeManual()).toBe(false);
    ctx.flushChat.mockRejectedValueOnce(new Error('写入失败'));
    expect(await ctx.saves.beforeManual()).toBe(false);
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(3);
    expect(ctx.failures.read()).not.toBeNull();
  });

  it('来宾收到新回合后不等待已经过期的末楼，仍允许手动另存当前进度', async () => {
    const ctx = await failedSave();
    ctx.turnCountRef.current++;
    ctx.messagesRef.current = [...ctx.messages, { id: 7, role: 'assistant', content: '新回合' }];
    expect(await ctx.saves.beforeManual()).toBe(true);
    expect(ctx.waitForReply).not.toHaveBeenCalled();
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(3);
    expect(await ctx.saves.beforeUndo()).toBe(false);
  });

  it('部分写入失败后，下一步、读档、回退、重复通知和关闭自动存档都不能跳过失败', async () => {
    const ctx = await failedSave();
    ctx.options.autoSaveEnabled = false;
    await ctx.saves.armGuest(3, 6);
    await ctx.saves.flushReady(6);
    expect(await ctx.saves.beforeTurn()).toBe(false);
    expect(await ctx.saves.beforeChange()).toBe(false);
    expect(await ctx.saves.beforeUndo()).toBe(false);
    expect(ctx.saveAuto).toHaveBeenCalledTimes(2);
    expect(ctx.checkUndo).not.toHaveBeenCalled();
    expect(ctx.saveUndo).not.toHaveBeenCalled();
    ctx.saves.discard();
    expect(ctx.failures.read()).toBeNull();
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(undefined);
    expect(await ctx.saves.beforeUndo()).toBe(true);
  });

  it('仅持久化回合、消息编号、短指纹和已有快照编号，刷新后等待主动重试，成功即清除', async () => {
    const { failures } = await failedSave();
    expect(JSON.parse(failures.read()!)).toEqual({
      turn: 3, messageId: 6, fingerprint: expect.stringMatching(/^[0-9a-f]{8}$/),
      action: expect.stringMatching(/^[0-9a-f]{8}$/), snapshotId: success.snapshotId,
    });
    const ctx = setup(failures);
    ctx.options.autoSaveEnabled = false;
    ctx.saves.restoreFailure(ctx.messages);
    expect(ctx.setFailedSaveTurn).toHaveBeenCalledWith(3);
    expect(await ctx.saves.beforeUndo()).toBe(false);
    expect(ctx.saveAuto).not.toHaveBeenCalled();
    expect(await ctx.saves.retry()).toBe(true);
    expect(ctx.saveAuto).toHaveBeenCalledWith(ctx.messages, { embedUndo: false, snapshotId: success.snapshotId });
    expect(failures.read()).toBeNull();
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(undefined);
  });

  it('手动重试时不得被跳过，后来的回退操作会等待重试完成', async () => {
    const ctx = await failedSave();
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    ctx.saveAuto.mockImplementation(async () => { await pending; return success; });
    const retry = ctx.saves.retry();
    await Promise.resolve();
    ctx.saves.discard();
    const undo = ctx.saves.beforeUndo();
    expect(ctx.failures.read()).not.toBeNull();
    expect(ctx.checkUndo).not.toHaveBeenCalled();
    release();
    expect(await Promise.all([retry, undo])).toEqual([true, true]);
    expect(ctx.failures.read()).toBeNull();
  });

  it('清空进度会移除恢复的失败记录，重试仍失败则保留', async () => {
    const { failures } = await failedSave();
    const ctx = setup(failures);
    ctx.saves.restoreFailure(ctx.messages);
    ctx.saveAuto.mockResolvedValue(partial);
    expect(await ctx.saves.retry()).toBe(false);
    expect(failures.read()).not.toBeNull();
    ctx.saves.reset();
    expect(failures.read()).toBeNull();
    expect(ctx.setFailedSaveTurn).toHaveBeenLastCalledWith(undefined);
  });

  it.each(['空局', '正文变化', '行动变化', 'ID变化', '未完成的草稿', '回合变化', '损坏的记录'])('%s 时不把失败记录带进旧档', async change => {
    const { failures } = await failedSave();
    const ctx = setup(failures);
    if (change === '空局') ctx.messages.length = 0;
    if (change === '正文变化') ctx.messages[1].content = '走到海边';
    if (change === '行动变化') ctx.messages[0].raw = '向南走';
    if (change === 'ID变化') ctx.messages[1].id = 8;
    if (change === '未完成的草稿') ctx.messages[1].narrativeDraft = 'run';
    if (change === '回合变化') ctx.turnCountRef.current++;
    if (change === '损坏的记录') failures.write('{');
    ctx.saves.restoreFailure(ctx.messages);
    expect(ctx.setFailedSaveTurn).not.toHaveBeenCalled();
    expect(failures.read()).toBeNull();
    expect(await ctx.saves.beforeChange()).toBe(true);
    expect(ctx.saveAuto).not.toHaveBeenCalled();
  });

  it('浏览器配额不足时，失败记录可由同一标签页恢复和清除', () => {
    const session = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: () => null, setItem: () => { throw new Error('已满'); }, removeItem: vi.fn(),
    });
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    });
    browserFailureStore.write('metadata');
    expect(browserFailureStore.read()).toBe('metadata');
    browserFailureStore.write(null);
    expect(browserFailureStore.read()).toBeNull();
  });
});
