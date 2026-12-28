import { afterEach, expect, it } from 'vitest';
import { ADVISOR_CAP, ADVISOR_KEY, useAdvisor } from '../store/advisorStore';
import { compressWithMark, flushPersistWrites, isCompressed } from './compressedStorage';

afterEach(() => {
  useAdvisor.getState().clear();
  useAdvisor.persist.clearStorage();
});

it.each([false, true])('参谋旧档可继续追问，保留应用序号，不猜测世界和回合，压缩 %s', async compressed => {
  const old = { id: 7, role: 'assistant', content: '旧建议', ts: 999, applied: [0, 2] };
  const raw = JSON.stringify({ state: { msgs: [old] }, version: 0 });
  localStorage.setItem(ADVISOR_KEY, compressed ? compressWithMark(raw) : raw);
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState().msgs).toEqual([old]);
  expect(useAdvisor.getState().draft).toBe('');
  const id = useAdvisor.getState().push('user', '还有别的路线吗？', '水城', 0);
  expect(id).toBeGreaterThan(old.id);
  flushPersistWrites();
  expect(isCompressed(localStorage.getItem(ADVISOR_KEY))).toBe(true);
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState().msgs).toMatchObject([old, { id, world: '水城', turn: 0 }]);
});

it('忽略损坏的消息、重复编号和非法序号，存档字段不会覆盖操作方法', async () => {
  const msg = { id: 4, role: 'assistant', content: '保留', ts: 123 };
  const msgs = [null, { ...msg, role: 'system' }, { ...msg, applied: [1, -1, 1, 0.5, '2'] }, { ...msg, content: '重复' }];
  localStorage.setItem(ADVISOR_KEY, JSON.stringify({ state: { msgs, push: false, draft: {} }, version: 0 }));
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState().msgs).toEqual([{ ...msg, applied: [1] }]);
  expect(useAdvisor.getState().draft).toBe('');
  expect(useAdvisor.getState().push).toBeTypeOf('function');
});

it('一次提交完整问答和空草稿，已满时按对淘汰，重载后仍可识别对应提案', async () => {
  const { setDraft, commitExchange, markApplied } = useAdvisor.getState();
  for (let turn = 0; turn < ADVISOR_CAP / 2; turn++) commitExchange('问' + turn, '答' + turn, '山城', turn);
  setDraft('换路吗');
  useAdvisor.getState().setWithStory(false);
  const changes: string[] = [];
  const unsub = useAdvisor.subscribe(s => changes.push(s.draft));
  commitExchange('换路吗', '走东门', '水城', 26);
  unsub();
  expect(changes).toEqual(['']);
  const { msgs } = useAdvisor.getState();
  expect(msgs[0].content).toBe('问1');
  expect(new Set(msgs.map(m => m.id)).size).toBe(ADVISOR_CAP);
  markApplied(msgs.at(-1)!.id, 0);
  flushPersistWrites();
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState().msgs.slice(-2)).toMatchObject([
    { role: 'user', content: '换路吗', world: '水城', turn: 26 },
    { role: 'assistant', content: '走东门', world: '水城', turn: 26, applied: [0] },
  ]);
  expect(useAdvisor.getState().withStory).toBe(false);
  expect(useAdvisor.getState().draft).toBe('');
});

it('仅保留最近 40 条消息，单独编辑草稿不使当前请求过时，重复标记不改动会话', () => {
  const { push, setDraft, markApplied, clear } = useAdvisor.getState();
  for (let i = 0; i < ADVISOR_CAP; i++) push('user', String(i), '山城');
  const id = push('assistant', '回复', '山城');
  const pending = useAdvisor.getState().msgs;
  expect(pending).toHaveLength(ADVISOR_CAP);
  expect(pending[0].content).toBe('1');
  setDraft('追问');
  markApplied(id, -1);
  markApplied(pending[0].id, 0);
  expect(useAdvisor.getState().msgs).toBe(pending);
  markApplied(id, 0);
  const marked = useAdvisor.getState().msgs;
  expect(marked).not.toBe(pending);
  markApplied(id, 0);
  expect(useAdvisor.getState().msgs).toBe(marked);
  expect(marked.at(-1)?.applied).toEqual([0]);
  clear();
  expect(useAdvisor.getState()).toMatchObject({ msgs: [], draft: '' });
  expect(push('assistant', '新回复', '山城')).not.toBe(id);
});
