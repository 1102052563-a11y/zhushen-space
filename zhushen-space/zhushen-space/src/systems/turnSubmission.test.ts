import { expect, it, vi } from 'vitest';
import type { AutoDiceOut, DiceCardData } from './autoDice';
import { returnTurnDraft, submitTurn } from './turnSubmission';

function setup() {
  const dice = { block: ' 检定通过 ', cards: [] };
  return {
    text: '侦察', prompt: '侦察营地', history: [{ id: 2, role: 'assistant' as const, content: '营地外' }],
    images: ['image'], startedAt: 1234, connected: false, auto: false, skipOutline: false,
    current: vi.fn(() => true),
    roll: vi.fn(async (): Promise<AutoDiceOut | null> => dice),
    reviewDice: vi.fn(async (result: AutoDiceOut): Promise<AutoDiceOut | null> => result),
    checkpoint: vi.fn(async () => true),
    append: vi.fn((_cards: DiceCardData[]): number | undefined => 3),
    settings: vi.fn(() => ({ outline: true, planningReview: true, guidance: true })),
    review: vi.fn(async (): Promise<string | null> => '已编辑'),
    withdraw: vi.fn(),
    generate: vi.fn(async () => '正式回复'),
  };
}

it('检定进入提示词和细纲，正式正文沿用发送前历史、附件、锚点，只提交一次', async () => {
  const ctx = setup();
  const cards: DiceCardData[] = [{ actorName: '主角', action: '侦察', attrLabel: '感知', mode: 'd20', chosen: 15,
    modsTotal: 0, dc: 12, P: 45, level: '成功', success: true, multiplier: 1, usedAI: false }];
  ctx.reviewDice.mockResolvedValue({ block: ' 检定通过 ', cards });
  expect(await submitTurn(ctx)).toBe('正式回复');
  expect(ctx.roll).toHaveBeenCalledWith('侦察');
  expect(ctx.review).toHaveBeenCalledExactlyOnceWith('outline', '侦察营地\n检定通过', cards);
  expect(ctx.checkpoint).toHaveBeenCalledOnce();
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith(cards);
  expect(ctx.review).toHaveBeenCalledBefore(ctx.checkpoint);
  expect(ctx.checkpoint).toHaveBeenCalledBefore(ctx.append);
  expect(ctx.append).toHaveBeenCalledBefore(ctx.generate);
  expect(ctx.generate).toHaveBeenCalledExactlyOnceWith('侦察营地\n检定通过', ctx.history, {
    startedAt: 1234, anchorId: 3, images: ['image'], ordinary: false, outline: '已编辑',
  });
  expect(ctx.withdraw).not.toHaveBeenCalled();
});

it('跳过细纲后采用剧情指导，清空检定和审核文本不会取消', async () => {
  const ctx = setup();
  ctx.skipOutline = true;
  ctx.reviewDice.mockResolvedValue({ block: ' ', cards: [] });
  ctx.review.mockResolvedValue('');
  await submitTurn(ctx);
  expect(ctx.append).toHaveBeenCalledExactlyOnceWith([]);
  expect(ctx.review).toHaveBeenCalledWith('guidance', ctx.prompt, []);
  expect(ctx.generate).toHaveBeenCalledWith(ctx.prompt, ctx.history, expect.objectContaining({ guidance: '', ordinary: true }));
});

it.each(['dice', 'outline', 'plan', 'stop-roll', 'stop-plan'])('%s 取消后撤回一次，不再启动正文', async action => {
  const ctx = setup();
  if (action === 'dice') ctx.reviewDice.mockResolvedValue(null);
  if (action === 'plan' || action === 'outline') {
    ctx.skipOutline = action === 'plan';
    ctx.review.mockResolvedValue(null);
  }
  if (action === 'stop-roll') ctx.roll.mockImplementation(async () => {
    ctx.current.mockReturnValue(false);
    return { block: '过期', cards: [] };
  });
  if (action === 'stop-plan') ctx.review.mockImplementation(async () => {
    ctx.current.mockReturnValue(false);
    return '过期';
  });
  await submitTurn(ctx);
  expect(ctx.checkpoint).not.toHaveBeenCalled();
  expect(ctx.append).not.toHaveBeenCalled();
  expect(ctx.generate).not.toHaveBeenCalled();
  expect(ctx.withdraw).toHaveBeenCalledOnce();
  if (action === 'stop-roll') expect(ctx.reviewDice).not.toHaveBeenCalled();
});

it.each(['auto', 'connected'] as const)('%s 不弹细纲或规划审核，联机不重掷个人检定', async flag => {
  const ctx = setup();
  ctx[flag] = true;
  await submitTurn(ctx);
  expect(ctx.review).not.toHaveBeenCalled();
  expect(ctx.roll).toHaveBeenCalledTimes(flag === 'auto' ? 1 : 0);
  expect(ctx.checkpoint).toHaveBeenCalledTimes(flag === 'auto' ? 1 : 0);
  expect(ctx.append).toHaveBeenCalledOnce();
  expect(ctx.generate).toHaveBeenCalledOnce();
});

it('审核未决定时保留上轮回退点，取消后重发仅落一条新行动', async () => {
  const ctx = setup();
  let decide!: (value: string | null) => void;
  const review = new Promise<string | null>(resolve => { decide = resolve; });
  ctx.review.mockReturnValueOnce(review);
  const running = submitTurn(ctx);
  await vi.waitFor(() => expect(ctx.review).toHaveBeenCalledOnce());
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
