import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PovDraftPayload, PovFinalPayload, PovOutlinePayload } from './mpProtocol';
import { createPovRounds, type PovRuntime } from './mpPovRounds';

function pending<T>() {
  let finish!: (value: T) => void;
  const promise = new Promise<T>(resolve => { finish = resolve; });
  return { promise, finish };
}

const inputs = {
  A: { name: '旧名', text: ' 去码头 ', at: 1 },
  B: { name: '旁观', text: '   ', at: 2 },
};

function setup(role: 'host' | 'player' = 'host') {
  const room: ReturnType<PovRuntime['state']> = {
    role, status: 'connected', mySeatId: role === 'host' ? null : 'A',
    room: { roomId: 'r', name: '房间', hostId: 'h', hostName: '房主', maxSeats: 4, status: 'open' },
    turn: { turnId: 7, phase: 'collecting', inputs: {} },
    seats: [{ seatId: 'A', name: '旧名', playerId: 'a' }],
    cards: [{ seatId: 'A', name: '旧名', snapshot: { name: '来宾' } }],
  };
  let id = 0;
  const io = {
    state: () => room,
    hostName: () => '房主',
    append: vi.fn(() => ++id),
    busy: vi.fn(), replace: vi.fn(), remove: vi.fn(), relay: vi.fn(),
    derive: vi.fn<PovRuntime['derive']>().mockResolvedValue({ HOST: '上山', A: '去码头' }),
    narrate: vi.fn<PovRuntime['narrate']>().mockResolvedValue('本人初稿'),
    render: vi.fn<PovRuntime['render']>().mockResolvedValue('代写初稿'),
    align: vi.fn<PovRuntime['align']>(async drafts => drafts),
    commit: vi.fn(), evolve: vi.fn(),
  } satisfies PovRuntime;
  const runtime = createPovRounds(io);
  const publish = vi.fn(async (_finals: PovFinalPayload[]) => true);
  const rounds = { ...runtime, publish,
    runPovTurn: (text: string, actions?: typeof inputs) => runtime.runPovTurn(text, actions, publish) };
  const draft = (extra: Partial<PovDraftPayload> = {}, seatId = 'A') => rounds.onRelay({
    event: 'pov_draft', from: { role: 'player', seatId }, payload: { seatId: 'A', draft: '本人来稿', ...extra },
  });
  const outline = (extra: Partial<PovOutlinePayload> = {}, sender = 'host') => rounds.onRelay({
    event: 'pov_outline', from: { role: sender }, payload: { toSeatId: 'A', outline: '去码头', ...extra },
  });
  const final = (extra: Partial<PovFinalPayload> = {}) => rounds.onRelay({
    event: 'pov_final', from: { role: 'host' }, payload: { toSeatId: 'A', text: '合并稿', evoText: '本人故事', ...extra },
  });
  return { room, io, rounds, draft, outline, final };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('分头行动 · 房主', () => {
  it('独立见闻只投递本人正文，公用世界仍由房主汇总结算', async () => {
    const { io, room, rounds, draft } = setup();
    room.room!.privatePov = true;
    io.relay.mockImplementation(event => { if (event === 'pov_outline') draft(); });
    await rounds.runPovTurn('看山', inputs);
    expect(io.replace).toHaveBeenCalledWith(1, '本人初稿');
    expect(rounds.publish.mock.calls[0][0]).toEqual([
      expect.objectContaining({ toSeatId: 'A', text: '本人来稿', evoText: '本人来稿' }),
    ]);
    expect(io.commit).toHaveBeenCalledWith('【房主】\n本人初稿\n\n【来宾】\n本人来稿', 1, 7, true);
  });
  it('按发送时的输入和角色卡分配支线，合并正文只结算一次，旧来宾可不带轮次号', async () => {
    vi.useFakeTimers();
    const { io, rounds, draft } = setup();
    // 模拟发出大纲时同步收到初稿，收集器必须已经就绪。
    io.relay.mockImplementation(event => { if (event === 'pov_outline') draft(); });
    const turn = rounds.runPovTurn('看山', inputs);
    await rounds.runPovTurn('重复发送', inputs);
    await turn;
    expect(io.derive).toHaveBeenCalledWith([
      { id: 'HOST', name: '房主', text: '看山' }, { id: 'A', name: '来宾', text: '去码头' },
    ], expect.any(AbortSignal));
    const { roundId } = io.relay.mock.calls[0][1];
    expect(roundId).toBeTruthy();
    expect(io.relay.mock.calls).toEqual([
      ['pov_outline', { roundId, toSeatId: 'A', outline: '去码头' }],
    ]);
    expect(rounds.publish).toHaveBeenCalledExactlyOnceWith([
      { roundId, toSeatId: 'A', text: '本人来稿\n\n──────────\n【其他队友·本回合分头见闻】\n\n◆ 房主\n本人初稿', evoText: '本人来稿' },
    ]);
    expect(io.replace).toHaveBeenCalledWith(1, expect.stringContaining('◆ 来宾\n本人来稿'));
    expect(io.commit).toHaveBeenCalledExactlyOnceWith('【房主】\n本人初稿\n\n【来宾】\n本人来稿', 1, 7, true);
    expect(io.busy).toHaveBeenLastCalledWith('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('错误轮次、非本人上报、重复无接口、正在代写时超时和迟到初稿均不覆盖首份结果', async () => {
    vi.useFakeTimers();
    const { io, rounds, draft } = setup();
    const delayed = pending<string>();
    io.render.mockReturnValue(delayed.promise);
    const turn = rounds.runPovTurn('看山', inputs);
    await vi.advanceTimersByTimeAsync(0);
    draft({ roundId: '上一轮' }); draft({}, 'B'); draft({ seatId: 'B' }, 'B');
    const { roundId } = io.relay.mock.calls[0][1];
    draft({ noKey: true, roundId }); draft({ noKey: true, roundId });
    expect(io.render).toHaveBeenCalledExactlyOnceWith('去码头', expect.objectContaining({ id: 'A' }), ['房主'], expect.any(AbortSignal));
    await vi.advanceTimersByTimeAsync(120000);
    draft({ draft: '迟到', roundId });
    expect(io.render).toHaveBeenCalledTimes(1);
    delayed.finish(''); await turn;
    expect(io.commit).toHaveBeenCalledWith('【房主】\n本人初稿\n\n【来宾】\n去码头', 1, 7, true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('等待 120 秒再由房主代写，超时后迟到初稿无效', async () => {
    vi.useFakeTimers();
    const { io, rounds, draft } = setup();
    const turn = rounds.runPovTurn('看山', inputs);
    await vi.advanceTimersByTimeAsync(119999);
    expect(io.render).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await turn; draft();
    expect(io.render).toHaveBeenCalledTimes(1);
    expect(io.commit).toHaveBeenCalledExactlyOnceWith('【房主】\n本人初稿\n\n【来宾】\n代写初稿', 1, 7, true);
  });

  it('断线时移除占位并取消等待，重连后旧任务不能结算', async () => {
    vi.useFakeTimers();
    const { io, room, rounds, draft } = setup();
    const turn = rounds.runPovTurn('看山', inputs);
    await vi.advanceTimersByTimeAsync(0);
    room.status = 'connecting'; rounds.sync();
    room.status = 'connected'; rounds.sync(); draft();
    await turn;
    expect(io.remove).toHaveBeenCalledWith(1);
    expect(io.busy).toHaveBeenLastCalledWith('');
    expect(io.align).not.toHaveBeenCalled();
    expect(io.commit).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('对齐期间切房后丢弃旧结果', async () => {
    vi.useFakeTimers();
    const { io, room, rounds, draft } = setup();
    const delayed = pending<Record<string, string>>();
    io.align.mockReturnValue(delayed.promise);
    const turn = rounds.runPovTurn('看山', inputs);
    await vi.advanceTimersByTimeAsync(0); draft(); await vi.advanceTimersByTimeAsync(0);
    expect(io.align).toHaveBeenCalledTimes(1);
    room.room!.roomId = 'another'; rounds.sync();
    // 即使对齐接口还没响应，原房间的发送也应已经解锁。
    await turn;
    delayed.finish({ HOST: '迟到' }); await Promise.resolve();
    expect(io.relay).toHaveBeenCalledTimes(1);
    expect(io.commit).not.toHaveBeenCalled();
  });

  it('大纲全空时不派发，不计回合，不遗留忙碌状态', async () => {
    const { io, rounds } = setup();
    io.derive.mockResolvedValue({});
    await rounds.runPovTurn('看山', inputs);
    expect(io.replace).toHaveBeenCalledWith(1, expect.stringContaining('主控编排失败'));
    expect(io.busy).toHaveBeenLastCalledWith('');
    expect(io.relay).not.toHaveBeenCalled();
    expect(io.commit).not.toHaveBeenCalled();
  });

  it('上轮同一席位的草稿不能抢占新轮次，活跃收集器只接收首份匹配的初稿', async () => {
    vi.useFakeTimers();
    const { io, room, rounds, draft } = setup();
    const first = rounds.runPovTurn('首轮', inputs);
    await vi.advanceTimersByTimeAsync(0);
    const stale = io.relay.mock.calls[0][1].roundId;
    draft({ roundId: stale }); await first;
    room.turn!.turnId++;
    const second = rounds.runPovTurn('第二轮', inputs);
    await vi.advanceTimersByTimeAsync(0);
    const fresh = io.relay.mock.calls[1][1].roundId;
    expect(fresh).not.toBe(stale);
    draft({ roundId: stale, draft: '旧稿' });
    draft({ roundId: fresh, draft: '新稿' });
    draft({ roundId: fresh, draft: '重复' });
    await second;
    expect(io.commit).toHaveBeenLastCalledWith('【房主】\n本人初稿\n\n【来宾】\n新稿', 2, 8, true);
    expect(io.commit).toHaveBeenCalledTimes(2);
  });
});

describe('分头行动 · 来宾', () => {
  it('回放仅供补看，不重复演化，未收到大纲也能收取房间确认的本人终稿', () => {
    const { rounds, io } = setup('player');
    const payload = { toSeatId: 'A', text: '补回的正文', evoText: '个人演化' };
    rounds.deliver({ ...payload, toSeatId: 'B' }, true);
    rounds.deliver(payload, true);
    expect(io.append).toHaveBeenCalledTimes(1);
    expect(io.evolve).not.toHaveBeenCalled();
    rounds.deliver(payload, false);
    expect(io.evolve).toHaveBeenCalledExactlyOnceWith('个人演化', 2);
  });
  it('不接受前一轮的大纲，旧客户端只发终稿时仍只结算一次', () => {
    const { io, outline, final } = setup('player');
    outline({ roundId: 'pov:6:22:1' });
    expect(io.append).not.toHaveBeenCalled();
    final(); final();
    expect(io.append).toHaveBeenCalledTimes(1);
    expect(io.evolve).toHaveBeenCalledExactlyOnceWith('本人故事', 1);
  });
  it('只收房主发给本人的大纲，沿用旧版协议，即使生成失败也立即请求代写', async () => {
    const { io, rounds, outline, final } = setup('player');
    await rounds.runPovTurn('不允许');
    outline({ toSeatId: 'B' }); outline({}, 'player'); final({ toSeatId: 'B' });
    expect(io.append).not.toHaveBeenCalled();
    io.narrate.mockResolvedValue(undefined);
    outline(); await Promise.resolve();
    expect(io.relay).toHaveBeenCalledExactlyOnceWith('pov_draft', { seatId: 'A', draft: '', noKey: true });
    final(); final();
    expect(io.replace).toHaveBeenCalledExactlyOnceWith(1, '合并稿');
    expect(io.evolve).toHaveBeenCalledExactlyOnceWith('本人故事', 1);
  });

  it('原样回传轮次号，忽略旧最终稿，房主已代写时不再回传迟到的本人正文', async () => {
    const { io, room, rounds, outline, final } = setup('player');
    outline({ roundId: 'a' }); await Promise.resolve();
    expect(io.relay).toHaveBeenCalledExactlyOnceWith('pov_draft', { seatId: 'A', draft: '本人初稿', roundId: 'a' });
    final({ roundId: 'a' });
    room.turn!.turnId++; rounds.sync();
    const delayed = pending<string>(); io.narrate.mockReturnValue(delayed.promise);
    outline({ roundId: 'b' }); outline({ roundId: 'b' });
    final({ roundId: 'a' }); final({ roundId: 'b' }); final({ roundId: 'b' });
    delayed.finish('迟到'); await Promise.resolve();
    expect(io.append).toHaveBeenCalledTimes(2);
    expect(io.evolve).toHaveBeenCalledTimes(2);
    expect(io.relay).toHaveBeenCalledTimes(1);
  });

  it('房间解散后不向下一房间转发旧草稿', async () => {
    const { io, room, rounds, outline, final } = setup('player');
    const delayed = pending<string>(); io.narrate.mockReturnValue(delayed.promise);
    outline({ roundId: 'a' });
    room.status = 'closed'; rounds.sync(); room.status = 'connected';
    delayed.finish('迟到'); await Promise.resolve(); final({ roundId: 'a' });
    expect(io.remove).toHaveBeenCalledWith(1);
    expect(io.relay).not.toHaveBeenCalled();
    expect(io.evolve).not.toHaveBeenCalled();
  });
});
