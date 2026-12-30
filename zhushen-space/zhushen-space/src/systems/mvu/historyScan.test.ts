import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../chatMessage';
import { loadArchive } from '../chatDb';
import { readMessageWindow, type WindowQuery } from '../messageWindow';
import { inspectMvuRecord, scanMvuHistory } from './historyScan';

const sql = vi.hoisted(() => vi.fn());
vi.mock('../../platform', () => ({ isDesktop: () => true }));
vi.mock('../../platform/sqlite', () => ({ sqlite: sql }));

const receipt = { changes: ['抵达驿站'], checks: [], gaps: [] };
const issue = { code: 'MVU-300', module: '物品', level: '跳过' as const, reason: '/背包/I_1 数量不符' };
const correction = { kind: 'AI 修复' as const, original: '不应展示的原始代码', accepted: true, reason: '路径已校正' };

describe('按当楼保存的诊断分类', () => {
  it('未应用、跳过和拦截按报错统计，即使同时有核对项和其他修复记录', () => {
    const partial = inspectMvuRecord({ code: '', issues: [issue], correction, receipt: { ...receipt, checks: ['待核对交付'] } });
    expect(partial.status).toBe('error');
    expect(partial.reasons.join()).toContain('MVU-300 · 物品 · 跳过 · /物品/I_1 数量不符');
    expect(partial.reasons).toContain('待核对交付');
    expect(partial.reasons.join()).not.toContain('原始代码');
    expect(inspectMvuRecord({ code: '', issues: [{ ...issue, level: '拦截' }] }).status).toBe('error');
    const pending = inspectMvuRecord({ code: '', pending: '本楼未写入', correction });
    expect(pending).toEqual({ status: 'error', reasons: ['未应用 · 本楼未写入'] });
  });

  it('保留、档案缺项和回执核对优先于已修复', () => {
    expect(inspectMvuRecord({ code: '', issues: [{ ...issue, level: '保留' }] }).status).toBe('check');
    const review = inspectMvuRecord({ code: '', receipt: { ...receipt, gaps: ['缺少等级'], repairs: ['恢复格式'] } });
    expect(review).toEqual({ status: 'check', reasons: ['档案缺项 · 缺少等级', '本地处理 · 恢复格式'] });
    expect(inspectMvuRecord({ code: '', receipt: { ...receipt, checks: ['正文未证实'] }, correction }).status).toBe('check');
  });

  it('只认已采纳的修正、已应用重算或回执明确记录的处理', () => {
    expect(inspectMvuRecord({ code: '', correction }).status).toBe('fixed');
    expect(inspectMvuRecord({ code: '', appliedCode: '修正', edited: true }).status).toBe('fixed');
    expect(inspectMvuRecord({ code: '', receipt: { ...receipt, repairs: ['修正耐久'] } }).status).toBe('fixed');
    expect(inspectMvuRecord({ code: '', retry: { original: '原始', response: '重算', indices: [1] } }).status).toBe('fixed');
    expect(inspectMvuRecord({ code: '', receipt, correction: { ...correction, accepted: false } }).status).toBe('recorded');
  });

  it('缺记录、旧楼代码、空回执及无效导入均不推断为正常或报错', () => {
    expect(inspectMvuRecord(undefined).status).toBe('missing');
    expect(inspectMvuRecord({ code: '任意代码' }).status).toBe('missing');
    expect(inspectMvuRecord({ code: '', receipt: { ...receipt, changes: [] } }).status).toBe('missing');
    expect(inspectMvuRecord(JSON.parse('{"issues":[null,{}],"receipt":{"checks":"x","changes":[123]}}')).status).toBe('missing');
    expect(inspectMvuRecord({ code: '', receipt }).status).toBe('recorded');
  });
});

const archive = async () => [{ role: 'user' }, { role: 'assistant' }];
const source: ChatMessage[] = [
  { id: 8, role: 'assistant', content: '楼一', mvu: { code: '', pending: '路径不存在' } },
  { id: 22, role: 'user', content: '玩家' },
  { id: 24, role: 'system', content: '系统' },
  { id: 80, role: 'assistant', content: '楼二' },
  { id: 100, role: 'assistant', content: '楼三', mvu: { code: '', receipt } },
  { id: 111, role: 'assistant', content: '草稿', narrativeDraft: 'draft' },
];

describe('全存档分页', () => {
  it('实际分页接口扫描 200 楼，只读取归档和三页消息，首楼报错不会被末页遮掉', async () => {
    const messages = Array.from({ length: 200 }, (_, i) => ({ ...source[i === 0 ? 0 : 4], id: 3 * i + 1 }));
    sql.mockImplementation(({ op, start, limit }) => {
      if (op === 'archive') return archive();
      if (op !== 'messageWindow') throw Error('不允许写库');
      return { version: 'v1', start, total: messages.length, rows: messages.slice(start, start + limit) };
    });
    const report = await scanMvuHistory(readMessageWindow, loadArchive, () => true, vi.fn());
    expect(report.rows.at(-1)).toMatchObject({ id: 1, status: 'error', ordinal: 1 });
    expect(report.counts.recorded).toBe(199);
    expect(sql.mock.calls.map(([r]) => [r.op, r.start, r.expected])).toEqual([
      ['archive', undefined, undefined], ['messageWindow', 0, undefined],
      ['messageWindow', 96, 'v1'], ['messageWindow', 192, 'v1'],
    ]);
  });

  it('从首楼读取未加载历史，锁住版本，区分回复序号和定位 ID，不写入源消息', async () => {
    const original = JSON.stringify(source);
    const read = vi.fn(async ({ start = 0 }: WindowQuery) => ({
      version: 'v1', start, total: source.length, rows: source.slice(start, start + 2),
    }));
    const progress = vi.fn();
    const result = await scanMvuHistory(read, archive, () => true, progress);
    expect(read.mock.calls.map(([r]) => [r.start, r.expected])).toEqual([[0, undefined], [2, 'v1'], [4, 'v1']]);
    expect(progress).toHaveBeenLastCalledWith(6, 6);
    expect(result.archived).toBe(1);
    expect(result.counts).toEqual({ error: 1, check: 0, fixed: 0, missing: 1, recorded: 1 });
    expect(result.rows.map(r => [r.id, r.ordinal])).toEqual([[100, 3], [80, 2], [8, 1]]);
    expect(JSON.stringify(source)).toBe(original);
  });

  it('中途存档变化、读取中断或空页断档时不显示不完整结果', async () => {
    const first = { version: 'v1', start: 0, total: 5, rows: source.slice(0, 2) };
    const changed = vi.fn().mockResolvedValueOnce(first).mockResolvedValue({ ...first, version: 'v2', start: 2 });
    await expect(scanMvuHistory(changed, archive, () => true, vi.fn())).rejects.toThrow('变化');
    await expect(scanMvuHistory(async () => ({ ...first, rows: [] }), archive, () => true, vi.fn())).rejects.toThrow('变化');
    await expect(scanMvuHistory(async () => first, archive, () => true, vi.fn(), 'old')).rejects.toThrow('变化');
    let active = true;
    await expect(scanMvuHistory(async () => first, archive, () => active, () => { active = false; })).rejects.toThrow('停止');
  });

  it('没有本局楼层时不把纯正文归档算作已过检', async () => {
    const result = await scanMvuHistory(async () => ({ start: 0, version: 'v1', rows: [], total: 0 }), archive, () => true, vi.fn());
    expect(result.rows).toEqual([]);
    expect(result.archived).toBe(1);
  });
});
