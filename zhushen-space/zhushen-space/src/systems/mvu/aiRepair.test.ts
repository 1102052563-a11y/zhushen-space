import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import * as api from '../apiChat';
import { EmptyCompletionError } from '../completionStatus';
import { generationLog } from '../generationDiagnostics';
import { requestAiRepair } from './aiRepair';
import { planAiRepair } from './aiRepairPlan';
import { PRIVATE_ARCHIVE_FIELDS } from '../privateArchive';
import { retrySelection } from './moduleRetry';
import type { AiRepairInput } from './aiRepairInput';
import { captureContext } from './context';
import { readMvuEnvelope } from './envelope';
import { repairDiagnosis } from './repairDiagnosis';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const defaults = useSettings.getState();
const ep = { ...defaults.api, modelId: 'mock', baseUrl: 'https://mock.invalid', apiKey: 'test-secret' };
const input = '出门 {{user}}', story = '你看见大雾。';
const original = '<UpdateVariable><Analysis>Fog</Analysis><JSONPatch>[{"op":"replace","path":"/世界/天气","value":123}]</JSONPatch></UpdateVariable>';
const fixed = original.replace('123', '"大雾"');
const failure = issue(510, '天气必须是字符串。', '跳过', [0]);
const repair: AiRepairInput = { code: original, reason: '第1条 /世界/天气 核对失败', issues: [failure] };
const signal = new AbortController().signal;

it('分组纠错只让接口输出选中项，部分原样回显与省略项按原路径归位，正确收支只执行一次', async () => {
  const start = { op: 'replace', path: '/世界/地点', value: '山顶' };
  const other = { op: 'delta', path: '/主角/乐园币', value: 17 };
  const weather = { op: 'replace', path: '/世界/天气', value: '大雾' };
  const end = { op: 'replace', path: '/主角/状态', value: '健康' };
  const rows = [start, other, { ...weather, value: false }, end];
  const floor = { code: JSON.stringify(rows), separate: true, issues: [issue(510, '天气错误', '跳过', [0, 2, 3])] };
  const content = JSON.stringify([other, weather]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: ep });
  const result = await planAiRepair(7, floor).run(before(), input, story, signal, () => true);
  expect(call.mock.calls[0][1].at(-1)?.content).toContain('只输出“原楼指定路径和顺序”中的 3 条操作');
  expect(readMvuEnvelope(result!.code, 'strict').patch).toEqual([start, other, weather, end]);
  expect(result?.selection?.response).toBe(content);
  const retry = retrySelection(floor, 0);
  for (const invalid of [[weather, other], [other, other], [{ ...other, value: 71 }, weather], [weather, weather]]) {
    const part = retry.repairPart(JSON.stringify(invalid), true);
    expect(() => retry.combine(part, before().data, { aiRepair: true, relaxed: true })).toThrow('超出所选范围');
  }
  const ambiguous = retrySelection({ ...floor, code: JSON.stringify([...rows, weather]) }, 0);
  expect(ambiguous.repairPart(content, true)).toBe(content);
  expect(retry.repairPart(content, false)).toBe(content);
});

it('只从同一新建操作保留整份漏抄的原档，不移植到另一身份，不覆盖已提交字段', async () => {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  const archive = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, k === '处女' ? '是' : '向导的' + k]));
  const person = { 姓名: '林溪', 身份: '向导', 年龄: '26', 形态: '人形', 性别: '女', 类别: '土著' };
  const add = (extra: object) => ({ op: 'insert', path: '/NPC/林溪', value: { ...person, ...extra } });
  const rows = [add({ 私密档案: archive, _未知: 7 })];
  const floor = { code: JSON.stringify(rows), separate: true, issues: [issue(540, '入场错误', '跳过', [0])] };
  const send = vi.spyOn(api, 'apiChatFallback');
  for (const extra of [{}, { 身份: '船员' }, { 私密档案: { 喜好: '读书' } }]) {
    const content = JSON.stringify([add(extra)]);
    send.mockResolvedValueOnce({ content, api: ep });
    const result = await planAiRepair(7, floor).run(before(), input, story, signal, () => true);
    expect(readMvuEnvelope(result!.code, 'strict').patch).toEqual([add(Object.keys(extra).length ? extra : { 私密档案: archive })]);
    expect(result?.selection?.response).toBe(content);
    expect(JSON.parse(floor.code)).toEqual(rows);
  }
});
function before() {
  const { data, rules } = buildMvuSnapshot(input);
  const snapshot = { ...data, 本楼标记: '行动前的原始值', _离场原卡编号: ['隐藏的索引'] };
  return { data: snapshot, rules, worldBookText: '山顶的世界设定', context: captureContext(snapshot, '隐藏的筛选上下文'),
    pendingEnemies: { 私有: '只用于本地对账' } };
}
beforeEach(() => {
  useSettings.setState({ mvuApi: ep, mvuUseSharedApi: false, variableAutoRepair: false, variableJson: false,
    mvuBreak: { strategy: 'other', presetId: '不存在的重算预设', randomHeader: true } });
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(defaults, true);
  useMvuRollFailure.setState({ failure: undefined });
  generationLog.clear();
});

it('手动 AI 修复只请求一次，使用同次原代码、完整报错、行动前公开视图和专属预设', async () => {
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: fixed, api: ep, traceId: 17 });
  const other = { ...issue(210, '体力值越界', '拦截', [1, 3]), internal: '不发送的诊断字段' };
  const source = '<think>思考草稿</think>' + story + '<state>内部标记</state>' + original.replace('Fog', '另一份旧补丁');
  const result = await requestAiRepair(before(), input, source, { ...repair, issues: [failure, other] }, signal);
  expect(result).toEqual({ code: fixed, traceId: 17 });
  expect(send).toHaveBeenCalledOnce();
  const [chain, messages, options] = send.mock.calls[0];
  expect(chain).toEqual([ep]);
  expect(options).toMatchObject({ singleAttempt: true, preExpanded: true, rawLang: true, foreground: true,
    signal, label: 'MVU · AI 修复', extra: { temperature: 0.05 } });
  const all = messages.map(m => m.content).join('\n');
  expect(all).toContain('【MVU · AI 修复】');
  expect(all).toContain('行动前的原始值');
  expect(all).toContain('山顶的世界设定');
  expect(all).toContain('保留正确操作');
  expect(all).toContain('换装、换包、脱下、收起不等于消耗');
  expect(all).toContain('最后一件或整堆已用尽');
  expect(all).toContain('绝不补回 1 件');
  expect(all).not.toContain('禁止改成 remove');
  expect(all).not.toMatch(/隐藏的|只用于本地对账|不发送的诊断字段|思考草稿|内部标记|另一份旧补丁|test-secret|mock.invalid|重算预设/);
  const [facts, correction] = messages.filter(m => m.role === 'user').map(m => m.content);
  expect(JSON.parse(facts)).toMatchObject({ 玩家行动: input, 本轮正文: story, 本次报错明细: [
    { 错误码: 'MVU-510', 原因: failure.reason, 操作序号: [1] },
    { 模块: '生命与能量', 原因: other.reason, 操作序号: [2, 4] },
  ] });
  expect(JSON.parse(facts).本地诊断[0]).toMatchObject({
    原楼序号: 1, 行动前类型: 'string', 返回值类型: 'number', 核对: expect.stringContaining('类型不一致'),
  });
  expect(JSON.parse(correction.split('\n')[1])).toEqual({ 校验错误: repair.reason, 上次返回: original });
  expect(correction).toContain('整份 MVU 代码');
  expect(correction).toContain('非空操作数组');
});

it.each([false, true])('只修复指定的操作，支持独立 JSON 格式和正文共享路由，小组回复 %s', async groupOnly => {
  const shared = { ...ep, baseUrl: 'https://shared.invalid' };
  useSettings.setState({ variableJson: true, mvuUseSharedApi: true, textUseSharedApi: true, api: shared });
  const cloud = { op: 'replace', path: '/世界/天气', value: '大雾' };
  const gate = { op: 'replace', path: '/世界/地点', value: '城门' };
  const content = JSON.stringify({ 更新: [cloud, gate] });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: shared });
  const bad = [{ ...cloud, value: 123 }, { ...gate, value: 456 }];
  const code = JSON.stringify({ 更新: groupOnly ? bad : [gate, cloud, gate, bad[0], cloud, bad[1]] });
  const issues = [issue(510, '原楼报错', '跳过', [3, 5])];
  const result = await requestAiRepair(before(), input, story, { code, reason: '同次报错', issues, indices: [3, 5], groupOnly }, signal);
  const [chain, messages, options] = send.mock.calls[0];
  expect(chain).toEqual([shared]);
  const last = messages.at(-1)!.content;
  const check = JSON.parse(messages.find(m => m.role === 'user')!.content).本地诊断;
  expect(check.map((d: { 原楼序号: number }) => d.原楼序号)).toEqual([4, 6]);
  expect(check.every((d: { 返回值类型: string }) => d.返回值类型 === 'number')).toBe(true);
  expect(messages.some(m => m.content.includes('原楼报错'))).toBe(!groupOnly);
  expect(JSON.parse(last.split('\n')[1])).toEqual({ 校验错误: '同次报错', 上次返回: code });
  expect(last).toContain(groupOnly ? '仅含失败小组的回复' : '上次返回是整楼代码');
  expect(last).toContain('4、6');
  expect(last).toContain(groupOnly ? '与其他正确操作合并输出' : '原先正确的操作和修正后的操作须一起输出');
  expect(last).not.toContain('只返回这 2 条操作');
  expect(last).toContain('保留原顺序、路径和对象身份');
  expect(last).toContain('{"更新":[]}');
  expect(options?.extra).toMatchObject({ response_format: { type: 'json_object' } });
  expect(readMvuEnvelope(result.code, 'separate').patch).toEqual(JSON.parse(content).更新);
});

it.each(['整楼', '局部', '篡改', '调序', '重复'])('只替换出错位置，完整输出保留前中后正确操作 · %s', async mode => {
  const start = { op: 'replace', path: '/世界/地点', value: '山顶' };
  const mid = { op: 'delta', path: '/主角/乐园币', value: 17 };
  const end = { op: 'replace', path: '/主角/状态', value: '健康' };
  const weather = { op: 'replace', path: '/世界/天气', value: '大雾' };
  const hp = { op: 'delta', path: '/主角/生命值', value: -1 };
  const rows = [start, { ...weather, value: false }, mid, { ...hp, value: '负一点' }, end];
  const floor = { code: JSON.stringify(rows), separate: true, issues: [
    issue(210, '扣减无效', '跳过', [3]), issue(510, '天气格式错误', '跳过', [1]),
  ] };
  const reply = [{ value: '山顶', path: start.path, op: 'replace' }, weather, mid, hp, end];
  if (mode === '篡改') reply[2] = { ...mid, value: 777 };
  if (mode === '调序') [reply[0], reply[4]] = [reply[4], reply[0]];
  if (mode === '重复') reply.push(mid);
  const content = JSON.stringify({ 更新: mode === '局部' ? [weather, hp] : reply });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: ep });
  const candidate = planAiRepair(7, floor).run(before(), input, story, signal, () => true);
  if (mode === '局部' || mode === '整楼') {
    const result = await candidate;
    expect(readMvuEnvelope(result!.code, 'strict').patch).toEqual([start, weather, mid, hp, end]);
    expect(result?.selection).toMatchObject({ indices: [1, 3], original: floor.code, response: content });
  } else await expect(candidate).rejects.toThrow('超出所选范围');
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(floor.code)).toEqual(rows);
});

it('仅核对可见变量，物品别名沿用原数量，不附带文本和未授权的内部数据', () => {
  const view = { 背包: { I_B1_01: { 名称: '内部物品名', 数量: 3, _数值: { 隐藏: 997 } } } };
  const path = '/物品/I_B1_01/';
  const code = JSON.stringify([
    { op: 'delta', path: '/stat_data/背包/I_B1_01/数量', value: '-1' },
    { op: 'replace', path: path + '名称', value: '模型返回文本' },
    { op: 'replace', path: path + '_数值/隐藏', value: 3 },
    { op: 'replace', path: '/物品/I_B1_02/数量', value: 1 },
  ]);
  const rows = repairDiagnosis(view, code)!;
  expect(rows[0]).toMatchObject({ 原楼序号: 1, 行动前数值: 3, 返回值类型: 'string', 核对: expect.stringContaining('变化量') });
  expect(rows[1]).toMatchObject({ 行动前类型: 'string', 返回值类型: 'string' });
  expect(rows[2].核对).toContain('只读');
  expect(rows[3].核对).toContain('未列此路径');
  expect(JSON.stringify(rows)).not.toMatch(/内部物品名|模型返回文本|隐藏|997/);
  expect(repairDiagnosis(view, code, [6], [path + '名称'], true)?.[0]).toMatchObject({
    原楼序号: 7, 核对: expect.stringContaining('路径不一致'),
  });
  expect(repairDiagnosis(view, code.slice(0, -2))).toBeUndefined();
  const remove = JSON.stringify([{ op: 'remove', path: '/物品/I_B1_01' }]);
  expect(repairDiagnosis(view, remove)?.[0].核对).toContain('保留原路径与编号');
});

it.each(['改值', '追加', '键重排'])('整楼拦截有明确错误序号时，原位保护未报错操作 · %s', async mode => {
  const unchanged = { op: 'replace', path: '/世界/地点', value: '山顶' };
  const weather = { op: 'replace', path: '/世界/天气', value: '大雾' };
  const floor = { code: JSON.stringify([{ ...weather, value: 123 }, unchanged]), separate: true,
    pending: 'JSONPatch 第1条天气必须是字符串。', issues: [failure] };
  const location = { path: unchanged.path, value: mode === '改值' ? '山脚' : '山顶', op: unchanged.op };
  const response = JSON.stringify([weather, location, ...(mode === '追加' ? [unchanged] : [])]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: response });
  const candidate = planAiRepair(14, floor).run(before(), input, story, signal, () => true);
  if (mode === '键重排') expect((await candidate)?.code).toBe(response);
  else await expect(candidate).rejects.toThrow(mode === '改值' ? '改动未报错的原第 2 条' : '改变原操作数量');
});

it.each([1, 50])('原操作清零且正文确认用尽，修复不能保底留 1 件，原有 %i 件', async quantity => {
  const path = '/物品/I_B1_06';
  const remove = { op: 'remove', path };
  const value = (n: number) => ({ op: 'replace', path: path + '/数量', value: n });
  const response = JSON.stringify([value(1)]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: response });
  const snapshot = before();
  const base = { ...snapshot, data: { ...snapshot.data, 背包: { I_B1_06: { 名称: '无纺布口罩', 数量: quantity } } } };
  const floor = { code: JSON.stringify([value(0)]), separate: true, issues: [issue(300, '核对数量', '跳过', [0])] };
  for (const story of ['你把无纺布口罩消耗光了。', '你没把无纺布口罩消耗光。', '你把无纺布口罩消耗光了吗？', '队友用光了无纺布口罩。']) {
    const candidate = await planAiRepair(14, floor).run(base, input, story, signal, () => true);
    expect(candidate?.selection?.response).toBe(response);
    expect(readMvuEnvelope(candidate!.code, 'separate').patch).toEqual([story.endsWith('消耗光了。') ? remove : value(1)]);
  }
});

it('没有成对的代码和报错、有效正文、有效接口或已取消时不发送', async () => {
  const send = vi.spyOn(api, 'apiChatFallback');
  const base = before();
  for (const bad of [{ code: '' }, { reason: '  ' }, { code: '抱歉，我无法回应这个请求。' }])
    await expect(requestAiRepair(base, input, story, { ...repair, ...bad }, signal)).rejects.toThrow('缺少可修复');
  await expect(requestAiRepair(base, input, original, repair, signal)).rejects.toThrow('有效正文');
  await expect(requestAiRepair(base, input, story, repair, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  useSettings.setState({ mvuApi: { ...ep, apiKey: '' } });
  await expect(requestAiRepair(base, input, story, repair, signal)).rejects.toThrow('MVU API');
  expect(send).not.toHaveBeenCalled();
});

it('再次点击 AI 修复带回同组预检失败及操作摘要，保留原代码和原报错作为校验基准', async () => {
  const other = { op: 'replace', path: '/世界/地点', value: '城门' };
  const floor = { code: JSON.stringify([{ ...other, value: 1 }, { ...other, path: '/世界/天气', value: 123 }]),
    separate: true, issues: [failure, issue(510, '天气缺描述', '跳过', [1])] };
  const base = before();
  const bad = { ...other, path: '/NPC/私密路径/姓名', value: '私密候选' };
  const send = vi.spyOn(api, 'apiChatFallback')
    .mockResolvedValueOnce({ api: ep, content: JSON.stringify([bad]) })
    .mockResolvedValueOnce({ api: ep, content: '模型无效文本' })
    .mockResolvedValueOnce({ api: ep, content: JSON.stringify([other]) });
  const run = (index: number) => planAiRepair(3, floor, index).run(base, input, story, signal, () => true);
  await expect(run(0)).rejects.toThrow('超出所选范围');
  await expect(run(1)).rejects.toThrow();
  const result = await run(0);
  expect(send).toHaveBeenCalledTimes(3);
  const facts = send.mock.calls.map(([, messages]) => JSON.parse(messages.find(m => m.role === 'user')!.content));
  expect(facts[0].上次修复预检失败).toBeUndefined();
  expect(facts[1].上次修复预检失败).toBeUndefined();
  expect(facts[2].上次修复预检失败).toMatchObject({
    失败原因: expect.stringContaining('所选组'), 候选操作数: 1, 摘要: ['replace 路径不符 string'],
  });
  expect(facts[2].原楼指定路径和顺序).toEqual([{ 组内位置: 1, 原楼序号: 1, 路径: other.path }]);
  expect(JSON.stringify(send.mock.calls[2][1])).not.toMatch(/私密候选|私密路径|模型无效文本/);
  expect(result?.repair).toEqual({ original: floor.code, reason: failure.reason });
  expect(result?.selection?.remaining).toEqual([floor.issues[1]]);
  expect(useMvuRollFailure.getState().failure).toBeUndefined();
});

it.each(['换楼', '变量', '诊断', '原代码', '请求过期', '上次已通过'])('AI 修复预检信息不串用 · %s', async change => {
  const base = before();
  let floor = { code: original, separate: true, issues: [failure] };
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: '上次的未闭合代码' })
    .mockResolvedValue({ api: ep, content: fixed });
  const run = (valid = true) => planAiRepair(3, floor).run(base, input, story, signal, () => valid);
  await expect(run(change !== '请求过期')).rejects.toThrow();
  if (change === '换楼') floor = { ...floor };
  if (change === '变量') base.data.本楼标记 = '已变化';
  if (change === '诊断') useMvuRollFailure.setState({ failure: { id: 3, reason: '重算失败', group: '0', code: original } });
  if (change === '原代码') floor.code = original.replace('123', '789');
  if (change === '上次已通过') {
    await run();
    expect(JSON.stringify(send.mock.calls[1][1])).toContain('无法解析完整的更新块');
  }
  await run();
  expect(JSON.stringify(send.mock.calls.at(-1)![1])).not.toContain('上次修复预检失败');
});

it.each(['空答', '截断', '拒答', '停止', '服务异常'])('禁止自动补取，停止或异常不泄漏服务端内容 · %s', async kind => {
  useSettings.setState({ variableAutoRepair: true });
  const ctrl = new AbortController();
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    if (kind === '空答') throw new EmptyCompletionError('stop', false);
    if (kind === '服务异常') throw Error('HTTP 500 ' + ep.apiKey);
    if (kind === '停止') ctrl.abort();
    return { content: kind === '拒答' ? '抱歉，我无法回应这个请求。' : fixed, api: ep, finish: kind === '截断' ? 'length' : 'stop' };
  });
  const result = requestAiRepair(before(), input, story, repair, ctrl.signal);
  await expect(result).rejects.toThrow(/AI 修复/);
  await expect(result).rejects.not.toThrow(ep.apiKey);
  expect(send).toHaveBeenCalledOnce();
});
