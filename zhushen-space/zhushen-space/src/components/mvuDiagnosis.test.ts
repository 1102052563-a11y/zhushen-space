import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ChatMessage } from '../systems/chatMessage';
import MvuDiagnosisPanel from './MvuDiagnosisPanel';
import { diagnosisSummary, operationDiff, relatedLine, storyLines } from './mvuDiagnosis';

const code = (value: number | string, unchanged: string) => JSON.stringify([
  { op: 'replace', path: '/世界/天气', value }, { op: 'replace', path: '/世界/地点', value: unchanged },
]);
const stored = { changes: ['天气 · 大雨'], repairs: ['第 3 条 · 已恢复变量格式'], checks: [], gaps: [] };
type Report = NonNullable<ChatMessage['mvu']>;

function render(result: Report, story = '') {
  return renderToStaticMarkup(createElement(MvuDiagnosisPanel, {
    info: diagnosisSummary(result, result.issues?.length ?? 0), result,
    story: storyLines(story), latest: true, refused: false, failed: false, grouped: false,
  }));
}

it('自动修复只比较变动的指令，预检后写入失败不能显示成功', () => {
  const result = { code: code('大雨', '山顶'), receipt: stored,
    correction: { accepted: true, kind: '纠错' as const, original: code(7, '山顶'), reason: '类型错误' } };
  expect(operationDiff(result)).toEqual([{ ordinal: 1, before: '设为 · /世界/天气　7', after: '设为 · /世界/天气　"大雨"' }]);
  const html = render(result);
  expect(html).toContain('已自动修复');
  expect(html).toContain('修复前后的指令');
  expect(html).not.toContain('山顶');
  const rejected = render({ ...result, pending: '提交时对应字段已锁定' });
  expect(rejected).toContain('需要处理');
  expect(rejected).not.toMatch(/修复前后的指令|已自动修复|大雨/);
});

it('跳过的指令和长度不一致的重算不按序号作错误对比', () => {
  const result: Report = { code: code('大雨', '山顶'), retry: { original: code(3, '山顶'), response: '', indices: [0] },
    issues: [{ reason: '未完成', module: '世界', code: 'MVU-510', level: '跳过', indices: [0] }] };
  expect(operationDiff(result)).toEqual([]);
  expect(operationDiff({ code: '[{}]', retry: result.retry })).toEqual([]);
});

it('长指令定位到实际修改的内容', () => {
  const start = '多云，间歇性降雨。'.repeat(32);
  const result = { code: code(start + '微风', '湖岸'), appliedCode: code(start + '大风', '湖岸') };
  expect(operationDiff(result)[0].before).toContain('微风');
  expect(operationDiff(result)[0].after).toContain('大风');
});

it('提示和档案空缺独立计数，相关正文不包括未选行动、隐藏状态或代码', () => {
  const note = '背包核对 · 正文提到交出「铜风火印木腰牌（副杂拾号）」，结算后仍有 1 件，请核对去向与数量';
  const story = '你解下铜风火印木腰牌。<choices>交出铜风火印木腰牌</choices><state>铜风火印木腰牌已交还</state>';
  expect(relatedLine(note, storyLines(story))).toBe('你解下铜风火印木腰牌。');
  const receipt = { ...stored, checks: [note, '另有 5 项'], gaps: ['主角 · 外观'] };
  expect(diagnosisSummary({ code: '[]', receipt }, 0)).toMatchObject({ issues: 0, review: 6, gaps: 1, local: 1 });
  const html = render({ code: '[]', receipt }, story);
  expect(html).toContain('你解下铜风火印木腰牌。');
  expect(html).toContain('结算后仍有 1 件');
  expect(html).not.toContain('已交还');
});

it('旧档无回执和损坏的记录不合成指令或正文依据', () => {
  const report = { code: '[]', receipt: { checks: null, gaps: ['不可见'], repairs: [1] } } as unknown as Report;
  expect(diagnosisSummary(report, 1)).toMatchObject({ issues: 1, review: 0, gaps: 1, local: 0 });
  expect(relatedLine('物品需核对', storyLines('新的行动'))).toBeUndefined();
  expect(render({ code: '[]' })).toContain('无结算报告');
  expect(render({ code: {} } as unknown as Report)).toContain('待核对');
  expect(render({ code: '[]', receipt: { ...stored, repairs: [] } })).toContain('正常');
});
