import { afterEach, expect, it, vi } from 'vitest';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import type { ChatMessage } from './chatMessage';
import * as db from './chatDb';
import { historyText } from './settlementHistory';
import type { SettlementReceipt } from './settlementAccounting';
import { lastAssistantText, PromptHistoryCache } from './promptHistory';
import { recentNarrative } from './recentNarrative';
import { scanRecentInput } from './narrativeSources';
import { prepareStoryTurn, storySource, summarizeNow } from './storyMemory/actions';
import { requestStory } from './storyMemory/api';
import { defaultStoryConfig, emptyStory } from './storyMemory/types';
import { textHash } from './turnFingerprint';

vi.mock('./storyMemory/api', () => ({ requestStory: vi.fn() }));
const originalGame = useMisc.getState(), originalSettings = useSettings.getState();
const receipt: SettlementReceipt = {
  world: '渡口', source: 30, actual: ['世界之源 30% → 0%', '乐园币 +15,200（现有 17946）', '入包　渡口宝箱 ×1'],
  notes: ['清单写 0%。'],
  plan: {
    worldName: '渡口', grade: 'A+', baseGrade: 'A', gradeReasons: [], effectiveCount: 1, mainStages: 1, mainStagesTotal: 1,
    currency: '乐园币', amount: 12000, worldSource: 30, mainDone: 1, sideDone: 0, hiddenDone: 0, failed: 0,
    worldTier: '一阶', playerTier: '一阶', complete: true, forced: false, tasks: [], promises: [],
    scores: { main: 100, source: 30, side: null, special: null }, score: 80, base: 10000, multiplier: 1.2,
    encounterAmount: 3200, attrPoints: 0, realAttrPoints: 0, skillPoints: 0, goldSkillPoints: 0,
    potential: 0, levels: 0, brandLevels: 0, chest: '渡口宝箱', crystal: null, medal: false,
  },
};
const content = '回到房间。\n<世界结算>综合评价 B 级，世界之源 0%，获得 4000 乐园币</世界结算>';
const row = { id: 142, role: 'assistant', content, settlementReceipt: receipt } as const;
const current = () => true;
const request = vi.mocked(requestStory);
const reply = { content: JSON.stringify({ title: '归来', text: '抵达乐园', characters: [], items: [], threads: [] }) };
function check(text: string) {
  for (const part of ['回到房间', '综合评级 A+', '离场世界之源 30%', '乐园币 +15200', '渡口宝箱', '不重复结算'])
    expect(text).toContain(part);
  expect(text).not.toMatch(/B 级|世界之源 0%|4000|17946|12000|<世界结算>/);
}

afterEach(() => {
  request.mockReset();
  vi.restoreAllMocks();
  useMisc.setState(originalGame, true);
  useSettings.setState(originalSettings, true);
});

it('提示词、检索、近期正文使用同楼实收，切换回执时缓存失效，原文不变', () => {
  const rows = [{ ...row, raw: '原稿 ' + content }];
  const saved = structuredClone(rows);
  const cache = new PromptHistoryCache();
  const options = { global: [], locked: false, depthSensitive: false, dynamic: false };
  const render = (messages: ChatMessage[]) => cache.open(messages, options, text => text).tail(1)[0].content;
  check(render(rows));
  expect(render(rows)).toContain('原稿');
  check(lastAssistantText(rows));
  check(scanRecentInput(rows, 1, '查看背包').lastAssistant);
  check(recentNarrative(rows, '下一轮', 2, 144));
  expect(render([{ ...row, settlementReceipt: undefined }])).toBe(content);
  expect(rows).toEqual(saved);
});

it('用户引用、无回执和不完整旧收据沿用历史文本', () => {
  expect(historyText({ ...row, role: 'user' })).toBe(content);
  for (const settlementReceipt of [undefined, { ...receipt, plan: undefined }, { ...receipt, actual: [] }])
    expect(historyText({ ...row, settlementReceipt })).toBe(content);
  expect(historyText(row, '原文已编辑')).toBe('原文已编辑');
});

it('当楼、读档后的待总结、手动重写均按实收归档，原文哈希与查看原文不变', async () => {
  useMisc.setState({ storyMemory: emptyStory(), worldName: '轮回乐园' });
  useSettings.setState({ storyConfig: { ...defaultStoryConfig, smallEvery: 1 }, nmUseSharedApi: true, apiRoutes: {} });
  vi.spyOn(db, 'loadForDisplay').mockResolvedValue([row]);
  const job = prepareStoryTurn(71, row.id, '回归', row.content, undefined, { rows: [], settled: row })!;
  check(job.shared!.user);
  await job.settle(current, { localOnly: true });
  expect(useMisc.getState().storyMemory.pending[0].text).toBe(content);
  const next = prepareStoryTurn(72, 144, '休息', '坐下', undefined, { rows: [row] })!;
  check(next.shared!.user);
  request.mockResolvedValue(reply);
  await summarizeNow();
  check(request.mock.calls[0][2]);
  expect(useMisc.getState().storyMemory.small[0].rowHashes).toEqual([textHash(content)]);
  expect(await storySource('S0001')).toContain(content);
  await summarizeNow('S0001');
  check(request.mock.calls[1][2]);
  expect(await storySource('S0001')).toContain(content);
});

it('回执保留未定量的原始物品约定，不把技能初领等级当成当前状态', () => {
  const notes = ['未定量的任务约定，按剧情核对：T_14 短弩及配方','未定量的任务约定，按剧情核对：T_15 技能初领 Lv.1'];
  const projected=historyText({...row,settlementReceipt:{...receipt,notes}});
  expect(projected).toContain('T_14 短弩及配方');
  expect(projected).not.toContain('技能初领');
});
