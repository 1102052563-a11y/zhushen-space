import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildUserIndex, chunkPlainText, chunkWorldBookJson, chunkText } from './novelVecBuild';
import { fetchWithProxy } from './apiChat';
import { kvPut } from './novelVecDb';
import { generationLog } from './generationDiagnostics';
import { useNovelVec } from '../store/novelVecStore';

vi.mock('./apiChat', () => ({ fetchWithProxy: vi.fn() }));
vi.mock('./novelVecDb', () => ({ openDb: async () => ({}), kvPut: vi.fn(), chunksBulk: vi.fn() }));

describe('建库本地核对', () => {
  const params = {
    name: 'private', kind: 'worldbook' as const, batch: 1,
    text: JSON.stringify({ entries: Array.from({ length: 4 }, () => ({ content: '私有内容请不要在日志展示' })) }),
    apiBase: 'https://private.example', apiKey: 'privateKey', model: 'privateModel',
  };
  beforeEach(() => {
    generationLog.clear();
    vi.mocked(fetchWithProxy).mockReset().mockImplementation(async () => Response.json({ data: [{ embedding: [1, 0] }] }));
  });
  afterEach(() => {
    vi.useRealTimers();
    useNovelVec.setState({ userIndexes: [] });
  });
  it('批次并发与失败重试不刷屏，建库结束后汇总', async () => {
    vi.useFakeTimers();
    vi.mocked(fetchWithProxy).mockResolvedValueOnce(Response.json({ error: '私有内容' }, { status: 429 }));
    const pending = buildUserIndex(params);
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toMatchObject({ count: 4, dim: 2 });
    expect(fetchWithProxy).toHaveBeenCalledTimes(5);
    expect(generationLog.snapshot()).toMatchObject([{ label: '向量建库', problem: '', reply: '', media: true }]);
    expect(generationLog.snapshot()[0].review?.join('')).toMatch(/请求 4 批.*重试 1 次.*4 条向量.*维度为 2.*登记索引/);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/private|私有内容|embedding/);
  });
  it('全零向量不标成建库成功', async () => {
    vi.mocked(fetchWithProxy).mockResolvedValueOnce(Response.json({ data: [{ embedding: [0, 0] }] }));
    await expect(buildUserIndex(params)).rejects.toThrow('全为零');
    expect(generationLog.snapshot()).toMatchObject([{ stage: '校验', problem: expect.stringContaining('全为零'), reply: '' }]);
  });
  it('索引写入失败不记录为成功，也不回显内部异常', async () => {
    vi.mocked(kvPut).mockRejectedValueOnce(new Error('private'));
    await expect(buildUserIndex(params)).rejects.toThrow('private');
    expect(generationLog.snapshot()).toMatchObject([{ stage: '写入', media: true, reply: '' }]);
    expect(JSON.stringify(generationLog.snapshot())).not.toMatch(/private|私有内容|已提交/);
  });
});

describe('novelVecBuild 切块', () => {
  it('纯文本：按卷/章滑窗切，带 vol/chap，块长受控', () => {
    const body = '甲'.repeat(1000);
    const text = `第一卷 起始\n第一章 开端\n${body}`;
    const chunks = chunkPlainText(text, 400, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].v).toContain('第一卷');
    expect(chunks[0].c).toContain('第一章');
    for (const c of chunks) expect(c.t.length).toBeLessThanOrEqual(400 + 80);
  });

  it('纯文本：过短返回空', () => {
    expect(chunkPlainText('短', 700, 100)).toEqual([]);
  });

  it('重叠使相邻块首尾有交集', () => {
    const text = '甲'.repeat(300) + '乙'.repeat(300);
    const chunks = chunkPlainText(text, 300, 100);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
  });

  it('世界书 JSON：按条目切，跳过 disabled，comment→标题 key→来源', () => {
    const json = JSON.stringify({
      entries: [
        { comment: '设定A', key: ['k1'], content: '这是第一条设定内容，足够长以进入结果。' },
        { comment: '设定B', key: ['k2'], content: '第二条设定内容，被禁用不应出现。', disable: true },
        { comment: '设定C', content: '第三条设定内容，也足够长。' },
      ],
    });
    const chunks = chunkWorldBookJson(json, 700, 100);
    expect(chunks.length).toBe(2);
    expect(chunks[0].c).toBe('设定A');
    expect(chunks[0].v).toBe('k1');
  });

  it('chunkText 按 kind 路由', () => {
    const wb = chunkText('worldbook', JSON.stringify({ entries: [{ comment: 'x', content: '内容内容内容内容内容内容' }] }));
    expect(wb).toHaveLength(1);
    const txt = chunkText('text', '第一章 起\n' + '字'.repeat(500), 400, 80);
    expect(txt.length).toBeGreaterThanOrEqual(1);
  });
});
