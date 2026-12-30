import { expect, it } from 'vitest';
import { captureTurnValues } from '../turnChanges';
import type { MiscTask } from '../../store/miscStore';
import type { InventoryItem } from '../../store/itemStore';
import { mvuReceipt } from './receipt';
import { rerollFeedback } from './rerollFeedback';
import { issue } from './settlementGroups';

const task: MiscTask = {
  id: 'T_42', name: '封口疑云', status: '进行中', desc: '', startTime: '', endTime: '', reward: '', penalty: '',
  progress: '需要核实货单。', addedAt: 1, kind: '支线',
};
const item: InventoryItem = {
  id: 'I_B1_09', name: '旧苇席', quantity: 1, category: '凡物', gradeDesc: '白色', effect: '', equipped: false, tags: [], addedAt: 1,
};
const data = { 背包: { [item.id]: { 名称: item.name, 数量: 1 } }, 在场NPC: { C1: { 姓名: '赵掌柜' } } };
function start() {
  return { ...captureTurnValues(), tasks: [task], items: [item] };
}
const checks = (story: string, patch: Partial<MiscTask> = {}) => {
  const before = start();
  return mvuReceipt(before, { ...before, tasks: [{ ...task, ...patch }] }, data, story)?.checks ?? [];
};

it('正文明确交还后，按结算后最终库存核对，没有移除不代为扣账', () => {
  const before = start();
  const story = '你将旧苇席交还给赵掌柜，赵掌柜伸手接过。';
  expect(checks(story).join('')).toContain('背包核对 · ');
  expect(item.quantity).toBe(1);
  const badge = { ...item, name: '铜风火印木腰牌（叁车·副杂拾号）' };
  const startBadge = { ...before, items: [badge] };
  const view = { ...data, 背包: { [badge.id]: { 名称: badge.name, 数量: 1 } } };
  const prose = '你把铜风火印木腰牌解了下来。\n你将牌子交还给赵掌柜，他接过了腰牌。';
  expect(mvuReceipt(startBadge, startBadge, view, prose)?.checks.join('')).toContain('背包核对');
  expect(mvuReceipt(before, { ...before, items: [] }, data, story)?.checks).toEqual([]);
  for (const prose of ['你准备将旧苇席交还给赵掌柜。', '赵掌柜把旧苇席交还给你。', '你将旧苇席交还给赵掌柜，但他拒收了。',
    '你拿着旧苇席。<choices>你将旧苇席交还给赵掌柜，赵掌柜接过。</choices>']) expect(checks(prose)).toEqual([]);
});

it('任务拒绝与完成对照最终状态，排除假设、分环、另一项任务和改变决定', () => {
  expect(checks('你拒绝了支线任务《封口疑云》。').join('')).toContain('明确拒绝');
  expect(checks('任务《封口疑云》已完成。').join('')).toContain('任务完成');
  expect(checks('【任务完成：封口疑云】').join('')).toContain('任务完成');
  expect(checks('你拒绝了任务《封口疑云续篇》。')).toEqual([]);
  expect(checks('任务《封口疑云》尚未完成。', { status: '已完成' }).join('')).toContain('尚未完成');
  for (const prose of ['你未能完成任务《封口疑云》。', '任务《封口疑云》第一环已完成。', '任务《封口疑云》尚未完成。',
    '如果任务《封口疑云》已完成，便可领取奖励。', '任务《封口疑云》已完成？', '你拒绝了支线任务《寻找车匠》。',
    '你拒绝了支线任务《封口疑云》，但你最终接下了任务《封口疑云》。']) expect(checks(prose)).toEqual([]);
  const before = start();
  const archived = { ...before, tasks: [], archivedTasks: [{ ...task, settledAt: 1, status: '已完成' }] };
  expect(mvuReceipt(before, archived, data, '任务《封口疑云》已完成。')?.checks).toEqual([]);
});

it('车匠推断不可升格为证实，进度中的否定、旧结论与其他证人不混用', () => {
  const story = '西棚车匠说：“我只当是磕开了桶口重新烫蜡，也没多嘴问。”';
  const progress = '西棚车匠证实午间两名杂役借热刮刀在马槽后整弄封口。';
  expect(checks(story, { progress }).join('')).toContain('区分亲见和推测');
  expect(checks('车匠顿住话头，指向炉子旁那只空桶：\n\n“伙计借了刮刀，在马槽后躲了很久。我只当是重新烫蜡，也没多嘴问。”',
    { progress }).join('')).toContain('区分亲见和推测');
  expect(checks(story, { progress: '印记尚未确认，但' + progress }).join('')).toContain('区分亲见和推测');
  for (const prefix of ['西棚车匠未证实', '西棚车匠尚未证实', '西棚车匠无法证实', '账房先生证实'])
    expect(checks(story, { progress: prefix + '两人动过封口。' })).toEqual([]);
  expect(checks('西棚车匠说：“我起初只当是意外，但后来亲眼看见他们动了封口。”', { progress })).toEqual([]);
  expect(checks('铜匣失窃尚未证实。', { progress: '已证实铜匣失窃。' }).join('')).toContain('仍标为未证实');
  expect(checks('起初铜匣失窃尚未证实，但随后证实铜匣失窃。', { progress: '已证实铜匣失窃。' })).toEqual([]);
  const before = { ...start(), tasks: [{ ...task, progress }] };
  expect(mvuReceipt(before, before, data, story)?.checks ?? []).toEqual([]);
});

it('整楼重算只传核对类别，不带旧档自由文本且不改变局部重算范围', () => {
  const floor = { receipt: { checks: ['任务核对 · 私有内容', '背包核对 · 私有内容'], gaps: [], changes: [] } };
  const hint = rerollFeedback(10, floor).feedback!;
  expect(hint).toContain('任务核对');
  expect(hint).toContain('背包核对');
  expect(hint).not.toContain('私有内容');
  expect(rerollFeedback(10, floor, undefined, undefined, issue(300, '物品已装备', '跳过', [1])).feedback).not.toContain('【任务核对】');
});
