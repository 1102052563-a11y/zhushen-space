import { expect, it } from 'vitest';
import { load } from 'js-yaml';
import { formatMvuVariable, parseMvuReply, patchLabel, publicMvuData } from './protocol';

const data = {
  任务: { T_1: { 名称: '查明真相', 进度: '', _锁定: false } }, 新增任务: [],
  势力: { F1: { 名称: '卫队', 对主角态度: 0, 新增大事: [] } }, 新增势力: [],
  _势力归档: { F2: '旧军' },
};
const reply = (...ops: object[]) =>
  '<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const insert = (path: string, value: object = {}) => ({ op: 'insert', path, value });
const replace = (path: string, value: unknown = '') => ({ op: 'replace', path, value });
const parse = (...ops: object[]) => parseMvuReply(reply(...ops), data);

it('变量表和宏只输出任务、势力字典，保留原快照的内部数组', () => {
  for (const snapshot of [data, { ...data, 在场NPC: {}, 新增NPC: [], 返场NPC: [] }]) {
    const view = publicMvuData(snapshot);
    expect(view.任务).toEqual(data.任务);
    expect(view.势力).toEqual({ F1: { 名称: '卫队', 对主角态度: 0, 大事: [] } });
    expect(snapshot.势力.F1.新增大事).toEqual([]);
    expect(view).not.toHaveProperty('新增任务');
    expect(view).not.toHaveProperty('新增势力');
    expect(load(formatMvuVariable(snapshot, 'stat_data'))).toEqual(view);
    expect(formatMvuVariable(snapshot, 'stat_data.新增任务')).toBe('');
    expect(formatMvuVariable(snapshot, 'stat_data.任务.T_1.名称')).toBe('查明真相');
    expect(snapshot.新增任务).toEqual([]);
    expect(snapshot.新增势力).toEqual([]);
  }
});

it('新旧追加路径共用建档流程，按名称插入时可以从路径补齐名称', () => {
  const result = parse(
    insert('/任务/回收~1破片~0甲', { 描述: '回收破片' }), insert('/任务/-', { 名称: '守塔' }),
    insert('/新增任务/-', { 名称: '埋伏' }), { op: 'add', path: '/stat_data/势力/白塔会', value: {} },
    insert('/势力/-', { 名称: '旅团' }), insert('/新增势力/-', { 名称: '工坊' }),
  );
  expect(result).toEqual({
    ...data, 新增任务: [{ 名称: '回收/破片~甲', 描述: '回收破片' }, { 名称: '守塔' }, { 名称: '埋伏' }],
    新增势力: [{ 名称: '白塔会' }, { 名称: '旅团' }, { 名称: '工坊' }],
  });
});

it('只按原编号或本轮唯一的精确名称更新，支持追加已有档案的子项', () => {
  const result = parse(replace('/任务/查明真相/进度', '找到信件'), { op: 'delta', path: '/势力/F1/对主角态度', value: 3 },
    insert('/stat_data/势力/卫队/新增大事/-', { 描述: '巡城' }));
  expect(result).toMatchObject({ 任务: { T_1: { 进度: '找到信件' } }, 势力: { F1: { 对主角态度: 3, 新增大事: [{ 描述: '巡城' }] } } });
  const ambiguous = { ...data, 任务: { ...data.任务, T_2: data.任务.T_1 } };
  expect(() => parseMvuReply(reply(replace('/任务/查明真相/进度')), ambiguous)).toThrow('不唯一');
  expect(() => parseMvuReply(reply(replace('/任务/T_2/进度')), ambiguous)).not.toThrow();
});

it('拒绝整表或整档覆盖、伪造编号、跨组移动、名称冲突和未开放字段', () => {
  for (const op of [
    replace('/任务', {}), replace('/势力/F1', {}), { op: 'remove', path: '/任务/查明真相' },
    { op: 'move', from: '/任务/T_1/进度', to: '/势力/F1/目标' },
    insert('/任务/T_999', { 名称: '自拟' }), insert('/势力/F999', { 名称: '自拟' }),
    insert('/任务/甲', { 名称: '乙' }), insert('/势力/-'), replace('/任务/查明/进度'),
    replace('/势力/旧军/目标'), replace('/任务/查明真相/_锁定'), insert('/势力/constructor'),
    insert('/新增势力/白塔会'), insert('/任务/甲', { _私有: 1 }), insert('/任务/甲~3'),
  ]) expect(() => parse(op)).toThrow('第1条');
  expect(() => parse(insert('/任务/甲'), insert('/新增任务/-', { 名称: '甲' }))).toThrow('第2条');
  expect(patchLabel(2, insert('/新增势力/-'))).toBe('JSONPatch 第3条 /势力/-');
  expect(() => parse({ ...insert('/任务/甲'), 类型: '支线' })).toThrow('/任务/-');
});
