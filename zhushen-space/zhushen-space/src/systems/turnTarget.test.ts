import { expect, it, vi } from 'vitest';
import type { ChatMessage } from './chatMessage';
import { captureTurnTarget, confirmTurn } from './turnTarget';

function setup() {
  const live = { active: true, rows: [
    { id: 3, role: 'user', content: '前进', raw: '原始行动', inputImages: ['图一'] },
    { id: 4, role: 'assistant', content: '城门开了。' },
  ] as ChatMessage[] };
  const current = captureTurnTarget(() => live.rows, () => live.active);
  const changed = vi.fn(), run = vi.fn();
  const confirmation = confirmTurn({ title: '回退', desc: '撤销当轮', run }, 6, current, changed);
  return { live, changed, run, confirmation };
}

it('连续点击同一确认只受理一次，包括同时发生的同步回调', () => {
  const { run, confirmation } = setup();
  run.mockImplementationOnce(() => confirmation.run());
  confirmation.run();
  confirmation.run();
  expect(run).toHaveBeenCalledOnce();
});

it('补齐分页和本楼的小剧场不会取消合法请求', () => {
  const { live, confirmation, run } = setup();
  live.rows = [{ id: 1, role: 'assistant', content: '上一轮' }, ...structuredClone(live.rows)];
  live.rows[2].theaterHtml = '<p>番外</p>';
  confirmation.run();
  expect(run).toHaveBeenCalledOnce();
});

it.each(['行动', '原文', '附件', '回复', '追加', '切档'])('确认后发生%s变化时不操作新进度', kind => {
  const { live, run, changed, confirmation } = setup();
  live.rows = structuredClone(live.rows);
  if (kind === '行动') live.rows[0].content = '后退';
  if (kind === '原文') live.rows[0].raw = '修改的原文';
  if (kind === '附件') live.rows[0].inputImages = ['图二'];
  if (kind === '回复') live.rows[1].content = '已改写';
  if (kind === '追加') live.rows.push({ id: 5, role: 'user', content: '追击' });
  if (kind === '切档') live.active = false;
  confirmation.run();
  live.active = true;
  confirmation.run();
  expect(changed).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
});
