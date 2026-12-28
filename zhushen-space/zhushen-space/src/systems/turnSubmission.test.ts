import { expect, it, vi } from 'vitest';
import type { AutoDiceOut, DiceCardData } from './autoDice';
import { returnTurnDraft, submitTurn } from './turnSubmission';

function setup() {
  const dice = { block: ' 检定通过 ', cards: [] };
  return {
    text: '侦察', prompt: '侦察营地', history: [{ id: 2, role: 'assistant' as const, content: '营地外' }],
    images: ['image'], startedAt: 1234, connected: false,
    current: vi.fn(() => true),
    roll: vi.fn(async (): Promise<AutoDiceOut | null> => dice),
    reviewDice: vi.fn(async (result: AutoDiceOut): Promise<AutoDiceOut | null> => result),
    checkpoint: vi.fn(async () => true),
    append: vi.fn((_cards: DiceCardData[], _block: string): number | undefined => 3),
    withdraw: vi.fn(),
    generate: vi.fn(async () => '正式回复'),
  };
}

it('检定进入提示词，正式正文沿用发送前历史、附件、锚点，只提交一次', async () => {
  const ctx = setup();
  const cards: DiceCardData[] = [{ actorName: '主角', action: '侦察', attrLabel: '感知', mode: 'd20', chosen: 15,
    modsTotal: 0, dc: 12, P: 45, level: '成功', success: true, multiplier: 1, usedAI: false }];
  ctx.reviewDice.mockResolvedValue({ block: ' 检定通过 ', cards });
  expect(await submitTurn(ctx)).toBe('正式回复');
  expect(ctx.roll).toHaveBeenCalledWith('侦察');
  expect(ctx.checkpoint).toHaveBeenCalledOnce();
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith(cards, '检定通过');
  expect(ctx.reviewDice).toHaveBeenCalledBefore(ctx.checkpoint);
  expect(ctx.checkpoint).toHaveBeenCalledBefore(ctx.append);
  expect(ctx.append).toHaveBeenCalledBefore(ctx.generate);
  expect(ctx.generate).toHaveBeenCalledExactlyOnceWith('侦察营地\n检定通过', ctx.history, {
    startedAt: 1234, anchorId: 3, images: ['image'], ordinary: true, recallInput: ctx.prompt,
  });
  expect(ctx.withdraw).not.toHaveBeenCalled();
});

it('清空检定后按原输入发送', async () => {
  const ctx = setup();
  ctx.reviewDice.mockResolvedValue({ block: ' ', cards: [] });
  await submitTurn(ctx);
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith([], '');
  expect(ctx.generate).toHaveBeenCalledWith(ctx.prompt, ctx.history, expect.objectContaining({ ordinary: true }));
});

it.each(['原行动', '原行动\n<检定结果>失败</检定结果>'])('重新生成跳过重掷和审核且只注入一次 %s', async prompt => {
  const decision: AutoDiceOut = { block: '<检定结果>失败</检定结果>', cards: [
    { actorName: '主角', action: '原行动', attrLabel: '敏捷', mode: 'd20', chosen: 3,
      modsTotal: 1, dc: 13, P: 45, level: '失败', success: false, multiplier: 0, usedAI: false },
  ] };
  const ctx = { ...setup(), prompt, decision };
  await submitTurn(ctx);
  expect(ctx.roll).not.toHaveBeenCalled();
  expect(ctx.reviewDice).not.toHaveBeenCalled();
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith(decision.cards, decision.block);
  expect(ctx.generate).toHaveBeenCalledWith('原行动\n' + decision.block, ctx.history, expect.objectContaining({ recallInput: '原行动' }));
});

it('免检裁决的“约定”不触发记忆检索，行动里真实的约定保留给索引', async () => {
  const block = '<检定结果>直接成功，保留约定的支出或条件</检定结果>';
  for (const prompt of ['按原价购票', '履行约定，交还指北针']) {
    const ctx = { ...setup(), prompt, decision: { cards: [], block } };
    await submitTurn(ctx);
    expect(ctx.generate).toHaveBeenCalledWith(prompt + '\n' + block, ctx.history, expect.objectContaining({ recallInput: prompt }));
  }
});

it('重新生成免检行动不触发新检定', async () => {
  const ctx = { ...setup(), decision: { block: '', cards: [] } };
  await submitTurn(ctx);
  expect(ctx.roll).not.toHaveBeenCalled();
  expect(ctx.reviewDice).not.toHaveBeenCalled();
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith([], '');
  expect(ctx.generate).toHaveBeenCalledWith(ctx.prompt, ctx.history, expect.anything());
});

it.each(['dice', 'stop-roll', 'stop-review'])('%s 取消后撤回一次，不再启动正文', async action => {
  const ctx = setup();
  if (action === 'dice') ctx.reviewDice.mockResolvedValue(null);
  if (action === 'stop-roll') ctx.roll.mockImplementation(async () => {
    ctx.current.mockReturnValue(false);
    return { block: '过期', cards: [] };
  });
  if (action === 'stop-review') ctx.reviewDice.mockImplementation(async () => {
    ctx.current.mockReturnValue(false);
    return { block: '过期', cards: [] };
  });
  await submitTurn(ctx);
  expect(ctx.checkpoint).not.toHaveBeenCalled();
  expect(ctx.append).not.toHaveBeenCalled();
  expect(ctx.generate).not.toHaveBeenCalled();
  expect(ctx.withdraw).toHaveBeenCalledOnce();
  if (action === 'stop-roll') expect(ctx.reviewDice).not.toHaveBeenCalled();
});

it('联机不重掷个人检定，也不重复保存回退点', async () => {
  const ctx = setup();
  ctx.connected = true;
  await submitTurn(ctx);
  expect(ctx.roll).not.toHaveBeenCalled();
  expect(ctx.checkpoint).not.toHaveBeenCalled();
  expect(ctx.append).toHaveBeenCalledOnce();
  expect(ctx.generate).toHaveBeenCalledOnce();
});

it('审核未决定时保留上轮回退点，取消后重发仅落一条新行动', async () => {
  const ctx = setup();
  let decide!: (value: AutoDiceOut | null) => void;
  const review = new Promise<AutoDiceOut | null>(resolve => { decide = resolve; });
  ctx.reviewDice.mockReturnValueOnce(review);
  const running = submitTurn(ctx);
  await vi.waitFor(() => expect(ctx.reviewDice).toHaveBeenCalledOnce());
  expect(ctx.checkpoint).not.toHaveBeenCalled();
  expect(ctx.append).not.toHaveBeenCalled();
  decide(null);
  await running;
  expect(ctx.withdraw).toHaveBeenCalledOnce();
  expect(ctx.checkpoint).not.toHaveBeenCalled();
  await submitTurn(ctx);
  expect(ctx.checkpoint).toHaveBeenCalledOnce();
  expect(ctx.append).toHaveBeenCalledOnce();
  expect(ctx.generate).toHaveBeenCalledOnce();
});

it.each(['失败', '停止', '异常'])('通过审核但回退点写入%s，返还草稿且不提交用户楼', async mode => {
  const ctx = setup();
  ctx.checkpoint.mockImplementation(async () => {
    if (mode === '停止') ctx.current.mockReturnValue(false);
    if (mode === '异常') throw Error('落盘失败');
    return mode !== '失败';
  });
  if (mode === '异常') await expect(submitTurn(ctx)).rejects.toThrow('落盘失败');
  else await submitTurn(ctx);
  expect(ctx.withdraw).toHaveBeenCalledOnce();
  expect(ctx.append).not.toHaveBeenCalled();
  expect(ctx.generate).not.toHaveBeenCalled();
});

it('正文已提交后暂停，不能撤回已用于恢复的用户楼', async () => {
  const ctx = setup();
  ctx.generate.mockRejectedValueOnce(Error('暂停'));
  await expect(submitTurn(ctx)).rejects.toThrow('暂停');
  expect(ctx.append).toHaveBeenCalledOnce();
  expect(ctx.withdraw).not.toHaveBeenCalled();
});

it('返还行动时保留新草稿，相同内容不重复', () => {
  expect(returnTurnDraft('新行动', '侦察')).toBe('新行动\n侦察');
  expect(returnTurnDraft('侦察 ', '侦察')).toBe('侦察 ');
  expect(returnTurnDraft('侦察后返回', '侦察')).toBe('侦察后返回');
  expect(returnTurnDraft('', '侦察')).toBe('侦察');
});

it('同一行动已放回新草稿末尾，不因重复取消再次追加', () => {
  const restored = returnTurnDraft('独立草稿', '侦察\n撤离');
  expect(returnTurnDraft(restored, '侦察\n撤离')).toBe(restored);
  expect(returnTurnDraft('回城侦察', '侦察')).toBe('回城侦察\n侦察');
});
