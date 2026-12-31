import { expect, it, vi } from 'vitest';
import type { StartupIntent } from './resumeFlag';
import { startupCounters, startupRecovery, executeStartupRecovery } from './startupRecovery';

const none: StartupIntent = { started: true, regen: null, revar: null, returned: null, blocked: false };
const images = ['data:image/png;base64,AQ=='];
const action = { input: '查验车票', images };
const returned = JSON.stringify({ turn: 4, ...action });
const regen = '\0turn-regen:1\n' + returned;
const revar = JSON.stringify({ turn: 4, input: '模型收到的文本', narrative: '列车驶离站台。',
  user: { content: '显示文本', raw: action.input, inputImages: images } });

function entryIntent(mode: 'regen' | 'revar', checkpoint?: string): StartupIntent {
  const input = '【进入世界：渡口】\n类型：原生世界';
  const entry = { id: 7, card: { name: '渡口', worldType: '原生世界' } };
  const payload = { turn: 4, input, entry };
  return mode === 'regen'
    ? { ...none, regen: '\0turn-regen:1\n' + JSON.stringify(payload) }
    : { ...none, revar: JSON.stringify({ ...payload, user: { content: input }, narrative: '船抵达了渡口。',
      ...(checkpoint && { mvu: { reroll: { code: '[]', content: '船抵达了渡口。', checkpoint } } }) }) };
}

function actions() {
  return {
    active: vi.fn(() => true), enter: vi.fn(), offer: vi.fn(), restore: vi.fn(() => false),
    error: vi.fn(), send: vi.fn(async (_: unknown, _submitted: () => void) => {}),
    recalculate: vi.fn(async () => {}),
  };
}

it('启动计数兼容旧存档、乱序楼号、分页和换世界后保留的累计回合', () => {
  const rows = [{ id: 7, role: 'user' as const, content: '原文' },
    { id: NaN, role: 'assistant' as const, content: '正文' }, { id: 2, role: 'user' as const, content: '新行动' }];
  for (const invalid of [NaN, Infinity, -1, 2.5, '99', null])
    expect(startupCounters(rows, invalid)).toEqual({ lastId: 7, turn: 2 });
  expect(startupCounters(rows, 7, 100)).toEqual({ lastId: 7, turn: 100 });
  expect(startupCounters(rows, 110, 100)).toEqual({ lastId: 7, turn: 110 });
  expect(startupCounters([], undefined)).toEqual({ lastId: 0, turn: 0 });
});

it('只执行与当前回合匹配且无冲突的动作', () => {
  expect(startupRecovery(none, 3, true)).toEqual({ kind: 'none' });
  expect(startupRecovery({ ...none, regen }, 3, true)).toEqual({ kind: 'regen', action });
  expect(startupRecovery({ ...none, revar }, 3, true)).toMatchObject({ kind: 'revar', data: { input: '模型收到的文本' } });
  for (const intent of [{ regen, revar }, { revar: '坏数据' }, { regen: ' ' }, { returned: '旧', regen },
    { regen, confirm: () => false }, { revar, confirm: () => false }])
    expect(startupRecovery({ ...none, ...intent }, 3, true).kind).toBe('error');
  for (const intent of [{ returned }, { regen }, { revar }])
    expect(startupRecovery({ ...none, ...intent }, 2, true).kind).toBe('error');
});

it.each([{ regen }, { revar }])('中断或领取失败只提供原始输入和附件，不能自动重放 %#', async payload => {
  const ctx = actions();
  for (const blocked of [true, false]) {
    const recovery = startupRecovery({ ...none, ...payload, blocked }, 3, blocked);
    expect(recovery).toEqual({ kind: 'draft', action: { turn: 4, ...action } });
    await executeStartupRecovery(ctx, recovery, 3);
  }
  expect(ctx.offer).toHaveBeenCalledTimes(2);
  expect(ctx.restore).not.toHaveBeenCalled();
  expect(ctx.send).not.toHaveBeenCalled();
  expect(ctx.recalculate).not.toHaveBeenCalled();
});

it('自动撤销优先，不用撤销前的行动覆盖玩家的新草稿', async () => {
  const ctx = actions();
  const recovery = startupRecovery({ ...none, returned, regen, revar }, 3, true);
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledWith({ turn: 4, ...action });
  expect(ctx.send).not.toHaveBeenCalled();
  ctx.restore.mockReturnValue(true);
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledTimes(1);
});

it.each(['regen', 'revar'] as const)('入场 %s 被阻止时提示回到世界卡，不能把入场指令作为草稿', async mode => {
  const ctx = actions();
  for (const blocked of [true, false]) {
    const recovery = startupRecovery({ ...entryIntent(mode), blocked }, 3, blocked);
    expect(recovery.kind).toBe('error');
    await executeStartupRecovery(ctx, recovery, 3);
  }
  expect(ctx.error).toHaveBeenCalledWith(expect.stringContaining('从世界卡重新进入'));
  expect(ctx.offer).not.toHaveBeenCalled();
  expect(ctx.restore).not.toHaveBeenCalled();
  expect(ctx.send).not.toHaveBeenCalled();
  expect(ctx.recalculate).not.toHaveBeenCalled();
});

it.each(['regen', 'revar'] as const)('入场 %s 未启动或执行失败都不归还纯文本，已启动时不建议重复入场', async mode => {
  const ctx = actions();
  const recovery = startupRecovery(entryIntent(mode), 3, true);
  expect(recovery.kind).toBe(mode);
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.error).toHaveBeenLastCalledWith(expect.stringContaining('从世界卡重新进入'));
  for (const began of [false, true]) {
    const fail = async (_: unknown, start: () => void) => {
      if (began) start();
      throw Error('回合校验失败');
    };
    await executeStartupRecovery({ ...ctx, send: fail, recalculate: fail }, recovery, 3);
    expect(ctx.error).toHaveBeenLastCalledWith(expect.stringContaining('回合校验失败'));
    expect(ctx.error.mock.calls.at(-1)?.[0].includes('从世界卡重新进入')).toBe(!began);
  }
  expect(ctx.error).toHaveBeenCalledTimes(3);
  expect(ctx.offer).not.toHaveBeenCalled();
  expect(ctx.restore).not.toHaveBeenCalled();
});

it('入场 MVU 重 Roll 已恢复备份时保留原有说明', async () => {
  const ctx = actions();
  const recovery = startupRecovery(entryIntent('revar', 'autosnap_1_mvu_backup'), 3, true);
  ctx.recalculate.mockImplementationOnce(async () => { ctx.error('已恢复重算前的结果。'); });
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.error).toHaveBeenCalledExactlyOnceWith('已恢复重算前的结果。');
  expect(ctx.offer).not.toHaveBeenCalled();
});

it('只归还尚未提交的行动，避免回合开始后再回填一次', async () => {
  const ctx = actions();
  const recovery = startupRecovery({ ...none, regen }, 3, true);
  ctx.send.mockRejectedValueOnce(Error('写入失败'));
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledWith({ turn: 4, ...action });
  ctx.send.mockImplementationOnce(async (_, done) => { done(); throw Error('生成失败'); });
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledTimes(1);
});

it('重算实际启动前失败可取回输入和附件，开始结算后不再提供第二次提交入口', async () => {
  const ctx = actions();
  const recovery = startupRecovery({ ...none, revar }, 3, true);
  ctx.recalculate.mockRejectedValueOnce(Error('预设未加载'));
  await executeStartupRecovery(ctx, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledWith({ turn: 4, ...action });
  await executeStartupRecovery({
    ...ctx, async recalculate(_, started) { started(); throw Error('结算失败'); },
  }, recovery, 3);
  expect(ctx.offer).toHaveBeenCalledTimes(1);
  expect(ctx.error).toHaveBeenCalledTimes(2);
});

it('页面关闭后不显示迟到的错误或取回入口，也不执行排队的变量重算', async () => {
  const ctx = actions();
  ctx.send.mockImplementationOnce(async () => { ctx.active.mockReturnValue(false); throw Error('已退出'); });
  await executeStartupRecovery(ctx, startupRecovery({ ...none, regen }, 3, true), 3);
  await executeStartupRecovery(ctx, startupRecovery({ ...none, revar }, 3, true), 3);
  expect(ctx.error).not.toHaveBeenCalled();
  expect(ctx.offer).not.toHaveBeenCalled();
  expect(ctx.recalculate).not.toHaveBeenCalled();
});
