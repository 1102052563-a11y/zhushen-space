import { describe, expect, it, vi } from 'vitest';
import { anchorHash } from './turnFingerprint';
import { isNarrativeDraft, narrativeCheckpoints, narrativeDraft, validateNarrative, type NarrativeClaim } from './narrativeCheckpoint';
import { sqlite } from '../platform/sqlite';

vi.mock('../platform/sqlite', () => ({ sqlite: vi.fn(async () => null) }));

type Row = { id: number; role: string; content: string; raw?: string; narrativeDraft?: string; inputImages?: string[] };
const input: Row = { id: 41, role: 'user', content: '向北', raw: '朝北走', inputImages: ['lunhui-img:v1:test'] };
const draft: Row = { id: 42, role: 'assistant', content: '草稿', narrativeDraft: 'my-draft' };
const anchor = { anchorId: 41, floorId: 42, turnCount: 17, presetName: '旅程', draftKey: 'my-draft' };
const claim: NarrativeClaim = {
  meta: { ...anchor, id: 'test', revision: 3, updatedAt: 1234 },
  snapshot: { ...anchor, schema: 1, anchorHash: anchorHash(input), userText: '向北＋已确认的检定',
    stream: true, prefilledOpenThink: false, messages: [{ role: 'system', content: '规则' }, { role: 'user', content: '向北' }] },
};

describe('普通正文中断后的同回合恢复', () => {
  it('旧检查点的输入指纹仍可用于重试，缺失锚点不生成指纹', () => {
    expect(anchorHash()).toBe('');
    expect(anchorHash(input)).toBe('8526d78c');
    const saved = { ...claim, snapshot: { ...claim.snapshot, anchorHash: '8526d78c' } };
    expect(validateNarrative(saved, [input, draft], 17, '旅程')).toBe(input);
  });
  it('接受收到首包前和流式中断两种状态，原有图片和预处理输入保留', () => {
    expect(validateNarrative(claim, [input], 17, '旅程')).toBe(input);
    expect(validateNarrative(claim, [input, draft], 17, '旅程 ')).toBe(input);
    expect(claim.snapshot.userText).toBe('向北＋已确认的检定');
    expect(input.inputImages).toEqual(['lunhui-img:v1:test']);
  });
  it('重试预览复用原草稿位置，多次重启不会额外追加楼层', () => {
    const initial = narrativeDraft<Row>([input], anchor, draft);
    const replacement = { ...draft, content: '新回复' };
    expect(narrativeDraft(initial, anchor, replacement)).toEqual([input, replacement]);
    expect(narrativeDraft(initial, anchor, { ...draft, narrativeDraft: 'different' })).toBe(initial);
    expect(isNarrativeDraft(undefined, anchor)).toBe(false);
  });
  it.each([
    ['修改后的输入', [{ ...input, content: '向南' }]],
    ['修改后的原文', [{ ...input, raw: '原文被改动' }]],
    ['已有定稿', [input, { ...draft, narrativeDraft: undefined }]],
    ['其他运行的草稿', [input, { ...draft, narrativeDraft: 'someone-else' }]],
    ['新回合', [input, draft, { ...input, id: 43 }]],
    ['空对话', []],
  ] as [string, Row[]][])('拒绝覆盖%s', (_, rows) => {
    expect(() => validateNarrative(claim, rows, 17, '旅程')).toThrow(/回合/);
    expect(narrativeDraft(rows.slice(1), anchor, draft)).toEqual(rows.slice(1));
  });
  it('拒绝回合计数、预设或票据不符的恢复', () => {
    expect(() => validateNarrative(claim, [input], 18, '旅程')).toThrow(/回合/);
    expect(() => validateNarrative(claim, [input], 17, '其他')).toThrow(/预设/);
    expect(() => validateNarrative({ ...claim, meta: { ...claim.meta, draftKey: 'other' } }, [input], 17, '旅程')).toThrow(/格式/);
    expect(() => validateNarrative({ ...claim, snapshot: { ...claim.snapshot, messages: [] } }, [input], 17, '旅程')).toThrow(/格式/);
  });
  it('只有 start 传入生成上下文，恢复和删除请求严格限制为当前票据', async () => {
    await narrativeCheckpoints.start(claim.snapshot);
    expect(sqlite).toHaveBeenLastCalledWith({ op: 'narrative', action: { kind: 'start', snapshot: claim.snapshot } });
    await narrativeCheckpoints.peek();
    expect(sqlite).toHaveBeenLastCalledWith({ op: 'narrative', action: { kind: 'peek' } });
    for (const kind of ['claim', 'finish', 'discard'] as const) {
      await narrativeCheckpoints[kind](claim.meta);
      expect(sqlite).toHaveBeenLastCalledWith({ op: 'narrative', action: { kind, id: 'test', revision: 3 } });
    }
  });
});
