import { describe, expect, it } from 'vitest';
import { comicInsert, editFloor, isLastInput } from './chatFloors';
import type { ChatMessage } from './chatMessage';

const rows: ChatMessage[] = [
  { id: 1, role: 'user', content: '出发' },
  { id: 5, role: 'user', content: '登船', raw: '<行动>登船</行动>', inputImages: ['航线'] },
  { id: 8, role: 'assistant', content: '入港', factNote: '码头位置', raw: '<正文>入港</正文>' },
  { id: 9, role: 'system', content: '已结算' },
];
const page = { url: '码头', prompt: '白帆' };
const detail = { msgId: 8, source: '入港', pages: [page] };

describe('编辑楼层', () => {
  it('修改原行动清除旧卡和重放快照，未改动文字时保留', () => {
    const user = { ...rows[1], dice: [], diceBlock: '<检定结果>成功</检定结果>' };
    const changed = editFloor([user], 5, '离船')[0];
    expect(changed).not.toHaveProperty('dice');
    expect(changed).not.toHaveProperty('diceBlock');
    expect(editFloor([user], 5, '登船')[0].diceBlock).toBe(user.diceBlock);
  });
  it('修改剧情撤下旧检定选项，保留事实查证和 MVU 修正记录', () => {
    const assistant = { ...rows[2], dndChoices: ['主角 | 巧手 | DC 13 | 普通 | 撬开舱门'],
      mvu: { code: '原代码', appliedCode: '新代码', edited: true, issues: [] } };
    const changed = editFloor([assistant], 8, '已进舱')[0];
    expect(changed).not.toHaveProperty('dndChoices');
    expect(changed).toMatchObject({ factNote: '码头位置', mvu: assistant.mvu });
    expect(editFloor([assistant], 8, '入港')[0].dndChoices).toEqual(assistant.dndChoices);
  });

  it('按实际顺序识别最后一次玩家行动，忽略系统楼和缺失的楼号', () => {
    expect(isLastInput(rows, 5)).toBe(true);
    for (const id of [1, 2, 8, 9]) expect(isLastInput(rows, id)).toBe(false);
    expect(isLastInput([], 5)).toBe(false);
  });

  it('保留附件，显示文本未改变也要移除旧 raw', () => {
    const next = editFloor(rows, 5, '登船');
    expect(next[1]).toEqual({ id: 5, role: 'user', content: '登船', inputImages: ['航线'] });
    expect(rows[1].raw).toBeTruthy();
    expect(next[0]).toBe(rows[0]);
    expect(editFloor(next, 5, '登船')).toBe(next);
  });

  it('窗口外编辑不复制末页，也不替换其他楼层', () => {
    expect(editFloor(rows, 2, '不在末页')).toBe(rows);
  });

  it('保留编辑期间写回的漫画与事实查证', () => {
    const insert = comicInsert(detail)!;
    const next = editFloor(insert.change(rows), 8, '靠岸');
    expect(next[2]).toMatchObject({ content: '靠岸', images: [page], factNote: '码头位置' });
    expect(next[2]).not.toHaveProperty('raw');
    expect(rows[2].images).toBeUndefined();
  });

  it('迟到的漫画不能写进同编号的新正文、玩家行动或已删除楼层', () => {
    const insert = comicInsert(detail)!;
    const updated = editFloor(rows, 8, '新剧情');
    expect(insert.change(updated)).toBe(updated);
    expect(comicInsert({ ...detail, msgId: 5, source: '登船' })!.change(rows)).toBe(rows);
    expect(comicInsert({ ...detail, msgId: 7 })!.change(rows)).toBe(rows);
  });

  it('兼容旧事件，复制有效输入并让重复计算得到同一时间戳', () => {
    const source = { ...page };
    const insert = comicInsert({ msgId: 8, pages: [source] })!;
    source.url = '其他图片';
    expect(insert.change(rows)[2].images).toMatchObject([page]);
    expect(insert.change(rows)).toEqual(insert.change(rows));
  });

  it.each([null, [], {}, { ...detail, msgId: NaN }, { ...detail, pages: [] }, { ...detail, pages: [page, null] },
    { ...detail, pages: [{ ...page, url: '' }] }, { ...detail, pages: [{ ...page, prompt: 1 }] },
  ])('丢弃不完整的漫画事件 %j', event => {
    expect(comicInsert(event)).toBeUndefined();
  });
});
