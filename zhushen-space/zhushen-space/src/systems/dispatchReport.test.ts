import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTeam, type DispatchRecord } from '../store/adventureTeamStore';
import { apiChatFallback } from './apiChat';
import { cancelBackground, pauseBackground } from './backgroundTasks';
import { fallbackReport, generateDispatchReport } from './dispatchReport';

vi.mock('./apiChat', async original => ({
  ...await original<typeof import('./apiChat')>(),
  apiChatFallback: vi.fn(),
}));

const initial = useTeam.getState();
const api = { ...initial.dispatchApi, baseUrl: 'https://example.invalid', apiKey: 'mock' };
const request = vi.mocked(apiChatFallback);
const live = () => useTeam.getState().dispatchHistory[0];

function record(patch: Partial<DispatchRecord> = {}): DispatchRecord {
  return {
    id: 'd1', memberIds: ['C1'], memberNames: ['守卫'], startTurn: 10, endTurn: 14,
    offer: { id: 'o1', title: '护送商队', world: '山城', tier: 2, turns: 4, slots: 1, minPower: 2, danger: 0.3 },
    ledger: {
      rating: 'A', success: true, score: 80, teamExp: 6, activity: 18,
      currency: { kind: '乐园币', amount: 700 }, rewardGranted: '雪晶', sealedAt: 14, casualties: [],
      members: [{ id: 'C1', name: '守卫', fatigueAdd: 10, hpLoss: 1, note: '护送成功' }],
    },
    reportState: 'none', ...patch,
  };
}

// 模拟请求忽略取消信号，允许旧请求在重试已经发起后才回包。
function delayedReport() {
  let finish!: (text: string) => void;
  let fail!: (error: Error) => void;
  request.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = text => resolve({ content: text, api });
    fail = reject;
  }));
  const pending = generateDispatchReport('d1');
  return { pending, finish, fail };
}

beforeEach(() => {
  request.mockReset();
  useTeam.setState({ dispatchHistory: [record()], dispatchUseSharedApi: false, dispatchApi: api });
});
afterEach(() => {
  cancelBackground();
  useTeam.setState(initial, true);
  vi.restoreAllMocks();
});

it.each(['成功', '失败'])('停止后可立即重试，旧请求迟到的%s回包不结束新请求或覆盖战报', async outcome => {
  const ledger = live().ledger;
  const old = delayedReport();
  expect(live().reportState).toBe('loading');
  await generateDispatchReport('d1');
  expect(request).toHaveBeenCalledOnce();
  cancelBackground();
  expect(request.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(live().reportState).toBe('none');

  const fresh = delayedReport();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][2]?.signal?.aborted).toBe(false);
  if (outcome === '成功') old.finish('过时的战报');
  else old.fail(new Error('旧请求超时'));
  await old.pending;
  expect(live().reportState).toBe('loading');
  expect(live().report).toBeUndefined();
  useTeam.getState().markDispatchRead('d1');
  fresh.finish('<think>思路</think>新战报');
  await fresh.pending;
  expect(live()).toMatchObject({ reportState: 'ok', report: '新战报', read: true, reportErr: '' });
  expect(live().ledger).toBe(ledger);
});

it.each(['ok', 'fail'] as const)('停止重写时保留原有 %s 战报和提示，暂停期间不得重启', async reportState => {
  const prior = record({ reportState, report: '已有战报', reportErr: reportState === 'fail' ? '上一次超时' : '' });
  useTeam.setState({ dispatchHistory: [prior] });
  const old = delayedReport();
  const resume = pauseBackground();
  try {
    expect(live()).toEqual(prior);
    await generateDispatchReport('d1');
    expect(request).toHaveBeenCalledOnce();
  } finally { resume(); }
  old.fail(new Error('取消后返回的异常'));
  await old.pending;
  expect(live()).toEqual(prior);
});

it.each(['旧请求成功', '旧请求失败', '取消清理'])('同编号的派遣已更换账本，%s不能改动新记录', async action => {
  const old = delayedReport();
  const replacement = record({ reportState: 'loading', report: '另一存档的战报' });
  useTeam.setState({ dispatchHistory: [replacement] });
  if (action === '取消清理') cancelBackground();
  if (action === '旧请求失败') old.fail(new Error('旧请求报错'));
  else old.finish('另一存档不应收到');
  await old.pending;
  expect(live()).toBe(replacement);
});

it.each(['接口超时', '返回为空'])('当前请求%s时按封存账本生成兜底正文，重试后清除错误', async reason => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const before = live();
  if (reason === '接口超时') request.mockRejectedValueOnce(new Error(reason));
  else request.mockResolvedValueOnce({ content: '<think>没有正文</think>', api });
  await generateDispatchReport('d1');
  expect(live()).toMatchObject({ reportState: 'fail', reportErr: reason, report: fallbackReport(before) });
  expect(live().report).toContain('700 乐园币');
  expect(live().report).toContain('雪晶');
  expect(live().ledger).toBe(before.ledger);
  request.mockResolvedValueOnce({ content: '重试生成成功', api });
  await generateDispatchReport('d1');
  expect(live()).toMatchObject({ reportState: 'ok', report: '重试生成成功', reportErr: '' });
});

it('读档时仅重置遗留的 loading，有旧正文的恢复成功状态，无正文的可重新生成', async () => {
  const records = [
    record({ reportState: 'loading' }),
    record({ id: 'd2', reportState: 'loading', report: '已有战报' }),
    record({ id: 'd3', reportState: 'fail', report: '失败兜底', reportErr: '原错误' }),
    record({ id: 'd4', reportState: 'ok', report: '完成战报' }),
  ];
  const { name, storage, version } = useTeam.persist.getOptions();
  if (!name || !storage) throw new Error('测试环境缺少派遣存储适配器');
  await storage.setItem(name, { state: { ...useTeam.getState(), dispatchHistory: records }, version });
  await useTeam.persist.rehydrate();
  expect(useTeam.getState().dispatchHistory).toEqual([
    { ...records[0], reportState: 'none' }, { ...records[1], reportState: 'ok' }, records[2], records[3],
  ]);
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce({ content: '读档后重试', api });
  await generateDispatchReport('d1');
  expect(live()).toMatchObject({ reportState: 'ok', report: '读档后重试' });
});

it('写入 loading 时同步收到停止通知，不遗留忙碌状态或发起迟到的请求', async () => {
  const unsubscribe = useTeam.subscribe(state => {
    if (state.dispatchHistory[0]?.reportState === 'loading') cancelBackground();
  });
  try {
    await generateDispatchReport('d1');
    expect(live().reportState).toBe('none');
    expect(request).not.toHaveBeenCalled();
  } finally { unsubscribe(); }
});
