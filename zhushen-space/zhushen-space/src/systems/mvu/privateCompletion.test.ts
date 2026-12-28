import { beforeEach, expect, it, vi } from 'vitest';
import type { ApiConfig } from '../../store/settingsStore';
import { apiChatFallback } from '../apiChat';
import { PRIVATE_ARCHIVE_FIELDS, missingArchiveFields } from '../privateArchive';
import { completePrivateArchives } from './privateCompletion';
import { readMvuEnvelope } from './envelope';

vi.mock('../apiChat', () => ({ apiChatFallback: vi.fn() }));
const chat = vi.mocked(apiChatFallback);
const api = {} as ApiConfig;
const signal = new AbortController().signal;
const row = { 姓名: '林溪', 年龄: 26, 性别: '女', 身份: '向导', 在场: true };
const all = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, k === '处女' ? '否' : 0]));
const added = (patch: Record<string, unknown> = {}, path = '/NPC/林溪') => ({ op: 'insert', path, value: { ...row, ...patch } });
const wrap = (ops: unknown[]) => '<UpdateVariable><Analysis>建立档案</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function reply(data: unknown) {
  chat.mockResolvedValueOnce({ content: JSON.stringify(data) } as Awaited<ReturnType<typeof apiChatFallback>>);
}
beforeEach(() => chat.mockReset());

it.each([false, true])('初次建档按人合并补一次，仅写缺项，独立接口 %s', async separate => {
  const main = { op: 'replace', path: '/主角/等级', value: 2 };
  const story = separate ? '' : '林溪在岸边等我。\n';
  const input = story + wrap([added({ 私密档案: { 关系定位: '老友', 情欲值: 0 } }), main,
    added({ 姓名: '江岚', 在场: false }, '/人物档案库/char_072')]);
  reply({ 1: { ...all, 关系定位: '覆盖', 情欲值: 12, 未知键: '无效', 姓名: '篡改' }, 2: all });
  const code = await completePrivateArchives(input, separate, api, signal);
  expect(chat).toHaveBeenCalledTimes(1);
  expect(chat.mock.calls[0][0]).toEqual([api]);
  expect(code.startsWith(story + '<UpdateVariable><Analysis>建立档案')).toBe(true);
  const ops = readMvuEnvelope(code, separate ? 'separate' : 'joint').patch;
  expect(ops).toEqual([added({ 私密档案: { ...all, 关系定位: '老友' } }), main,
    added({ 姓名: '江岚', 在场: false, 私密档案: all }, '/人物档案库/char_072')]);
});

it('已齐全、非女性、宠物、年龄不明、不满 18、锁定及离场不触发补录', async () => {
  for (const value of [{ 私密档案: all }, { 性别: '男' }, { 年龄: 17 }, { 类别: '宠物' }, { 年龄: '未知' }, { 形态: '非人形' }]) {
    const code = JSON.stringify([added(value)]);
    expect(await completePrivateArchives(code, true, api, signal, { 在场NPC: {
      C1: { ...row, _锁定: ['私密档案'], 私密档案: {} }, C2: { ...row, 在场: false, 私密档案: {} },
    } })).toBe(code);
  }
  expect(chat).not.toHaveBeenCalled();
});

it('在场旧档按缺口补录，不能覆盖本轮结果，别名等同正名', async () => {
  const old = { ...all, 关系定位: '待补录', 亲密次数: '待补录', 喜好: '待补录' };
  const sent = { 在场NPC: { C1: { ...row, 私密档案: old } } };
  const original = { op: 'replace', path: '/NPC/C1/私密档案', value: { 关系定位: '同伴' } };
  reply({ 1: { 关系定位: '覆盖', 交合次数: 0, 喜好: '读书', 依恋类型: '无关', 性别: '男' } });
  const code = await completePrivateArchives(JSON.stringify([original]), true, api, signal, sent);
  const ops = JSON.parse(code);
  expect(ops).toEqual([original, { ...original, value: { 亲密次数: 0, 喜好: '读书' } }]);
  expect(missingArchiveFields(old)).toHaveLength(3);
  expect(chat).toHaveBeenCalledTimes(1);
});

it('接口失败、截断或无合法字段时原样保留原操作，不会再发第二次请求', async () => {
  const code = JSON.stringify({ 更新: [added()] });
  chat.mockRejectedValueOnce(Error('offline'));
  chat.mockResolvedValueOnce({ content: JSON.stringify({ 1: all }), finish: 'length' } as Awaited<ReturnType<typeof apiChatFallback>>);
  reply({ 1: { 羁绊: '错误项', 情欲值: 300, 初吻: '<script>', 经验人数: -1 } });
  for (let i = 0; i < 3; i++) expect(await completePrivateArchives(code, true, api, signal)).toBe(code);
  expect(chat).toHaveBeenCalledTimes(3);
});

it('原生多块生成，后续字段也在补录前计入，保留所有正文与原操作顺序', async () => {
  const second = { op: 'replace', path: '/NPC/林溪/私密档案', value: { 关系定位: '同伴' } };
  const text = '港口。' + wrap([added()]) + '返航。' + wrap([second]);
  reply({ 1: { ...all, 关系定位: '覆盖' } });
  const code = await completePrivateArchives(text, false, api, signal, undefined, undefined, true);
  const fields = { ...all };
  delete fields.关系定位;
  expect(code).toBe('港口。' + wrap([added({ 私密档案: fields })]) + '返航。' + wrap([second]));
  expect(chat).toHaveBeenCalledTimes(1);
});
