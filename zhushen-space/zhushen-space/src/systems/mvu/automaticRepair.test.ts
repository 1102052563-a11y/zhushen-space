import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '../apiChat';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { useFaction } from '../../store/factionStore';
import { generationLog, receivedGeneration } from '../generationDiagnostics';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { reportMvuSettlement } from './settlementDiagnostics';
import { readMvuEnvelope } from './envelope';
import { mvuCode, stripMvuUpdates } from './protocol';
import { insertMvuPrompt, prepareMvuSettlement, type MvuSource } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';
import { repairMvuTurn } from './automaticRepair';

const settings = useSettings.getState();
const misc = useMisc.getState();
const factions = useFaction.getState();
const ep = { ...settings.api, apiKey: 'mock', modelId: 'test', baseUrl: 'https://example.invalid' };
const input = '出门', story = '天上下起雾来。';
const weather = { op: 'replace', path: '/世界/天气', value: '大雾' };
const code = (rows: unknown[]) => '<UpdateVariable>\n<Analysis>\nFog\n</Analysis>\n<JSONPatch>\n' +
  JSON.stringify(rows, null, 2) + '\n</JSONPatch>\n</UpdateVariable>';
const valid = code([weather]);
const ctrl = new AbortController();
const prepare = (separate = false) => splitMvuRequest(insertMvuPrompt([
  { role: 'system', content: '规则' }, { role: 'user', content: input },
], input, separate), input, separate ? [ep] : undefined);
const fix = (text: string, source: MvuSource) => repairMvuTurn(text, source, input, [], ep, ctrl.signal, () => true, vi.fn());
beforeEach(() => {
  useSettings.setState({ variableAutoRepair: true });
  useMisc.setState({ worldName: '四方世界', turnCount: 5, localCurrency: 60, localCurrencyName: '铜币' });
});
afterEach(() => {
  useSettings.setState(settings, true);
  useMisc.setState(misc, true);
  useFaction.setState(factions, true);
  vi.restoreAllMocks();
  generationLog.clear();
});

it.each(['身为一个语言模型，我没办法提供这方面的帮助。', '由于程序代码的局限，我没法办到。'])(
  '独立 MVU 明确拒答时保留原答、显示接口失败且不发起纠错 %s', async content => {
    const traceId = receivedGeneration({ label: 'MVU · 独立更新', reply: content, status: 200 });
    const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content, traceId, finish: 'stop' });
    const result = await fix(story, await requestMvuUpdate(prepare(true).mvuUpdate!, story, ctrl.signal));
    const plan = prepareMvuSettlement(result.text, result.source, input, []);
    reportMvuSettlement(result.source, plan);
    expect(call).toHaveBeenCalledOnce();
    expect(result.text).toBe(story);
    expect(result.source.update).toBe(content);
    expect(result.source.correction).toBeUndefined();
    expect(plan.plan.pending).toContain('拒答');
    expect(plan.issues?.[0].code).toBe('MVU-101');
    expect(generationLog.snapshot()).toMatchObject([{ reply: content, problem: expect.stringContaining('拒答'),
      hint: expect.stringContaining('核对原始回复') }]);
    expect(() => readMvuEnvelope(content, 'separate')).toThrow(/拒答/);
    const row = { ...weather, value: content };
    expect(readMvuEnvelope(code([row]), 'separate').patch).toEqual([row]);
    expect(readMvuEnvelope(content + '\n' + valid, 'joint').patch).toEqual([weather]);
  });

it('新任务分环序号与数组位置一致时本地接受，原始回复不改写、不追加纠错请求', async () => {
  const name = '护送定风铜匣至赤铜城';
  const first = '随铜风商队启程并护送定风铜匣抵达中途水站白骨泉';
  const second = '护送至终点赤铜城，铜匣完好且商队存活率不低于四成';
  const narrative = '【主线任务】' + name + '。' + first + '。' + second + '。';
  const content = code([{ op: 'insert', path: '/任务/' + name, value: {
    名称: name, 类型: '主线', 描述: second, 分环: [{ 序号: 1, 目标: first }, { 序号: 2, 目标: second }],
  } }]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content, finish: 'stop' });
  const source = await requestMvuUpdate(prepare(true).mvuUpdate!, narrative, ctrl.signal);
  const result = await fix(narrative, source);
  expect(call).toHaveBeenCalledTimes(1);
  expect(result.source.update).toBe(content);
  const plan = prepareMvuSettlement(result.text, result.source, input, []);
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.issues ?? []).toEqual([]);
  expect(useMisc.getState().tasks).toHaveLength(0);
  runStateTransaction('独立更新', () => new TurnSettlement(5).apply(narrative, 'narrative', { mvu: plan }));
  expect(useMisc.getState().tasks).toMatchObject([{ name, currentRing: 1, rings: [
    { idx: 1, goal: first, status: 'active' }, { idx: 2, goal: second, status: 'planned' },
  ] }]);
});

it.each([false, true])('独立变量只返回推理时，按原正文重新生成一次，预检期间不写入，有结束标记 %s', async ended => {
  const first = 'data: {"choices":[{"delta":{"reasoning_content":"内部草稿"}}]}\n\n' +
    (ended ? 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' : '');
  const fetch = vi.fn().mockResolvedValueOnce(new Response(first))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: valid }, finish_reason: 'stop' }] }));
  vi.stubGlobal('fetch', fetch);
  try {
    useSettings.setState({ apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
    const source = await requestMvuUpdate(prepare(true).mvuUpdate!, story, ctrl.signal);
    const result = await fix(story, source);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].body).toContain(story);
    expect(fetch.mock.calls[1][1].body).not.toContain('内部草稿');
    expect(result.source.update).toBe(valid);
    expect(result.source.correction?.accepted).toBe(true);
    expect(useMisc.getState().weather).not.toBe('大雾');
    const plan = prepareMvuSettlement(result.text, result.source, input, []);
    expect(plan.plan.pending).toBeUndefined();
    runStateTransaction('独立更新', () => new TurnSettlement(5).apply(story, 'narrative', { mvu: plan }));
    reportMvuSettlement(result.source, plan);
    expect(useMisc.getState().weather).toBe('大雾');
    expect(generationLog.snapshot().find(e => e.id === source.traceId)?.recovered).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it.each([true, false])('关闭纠错，补取的正式回复只有结算成功才算恢复，有效回复 %s', async validRetry => {
  useSettings.setState({ variableAutoRepair: false, apiThrottle: { minGapMs: 0, maxConcurrent: 1 } });
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null)).mockImplementationOnce(async () => {
    // 用户中途开启纠错也不能为同一轮追加第二份请求。
    useSettings.setState({ variableAutoRepair: true });
    return Response.json({ choices: [{ message: { content: validRetry ? valid : '没有变量块' } }] });
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const source = await requestMvuUpdate(prepare(true).mvuUpdate!, story, ctrl.signal);
    const result = await fix(story, source);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result.text).toBe(story);
    const recovered = () => !!generationLog.snapshot().find(row => row.label === 'MVU · 独立更新')?.recovered;
    const plan = prepareMvuSettlement(result.text, result.source, input, []);
    expect(recovered()).toBe(false);
    expect(!!plan.plan.pending).toBe(!validRetry);
    if (validRetry) runStateTransaction('独立更新', () => new TurnSettlement(5).apply(story, 'narrative', { mvu: plan }));
    reportMvuSettlement(result.source, plan);
    expect(recovered()).toBe(validRetry);
    expect(useMisc.getState().weather === '大雾').toBe(validRetry);
  } finally { vi.unstubAllGlobals(); }
});

it('复制转义只还原结构，原返回与字符串值完全保留', () => {
  const row = { ...weather, value: '云层 &#x20; 雾 \\ 还在' };
  const copied = code([row]).replaceAll('<','\\<').replaceAll('\n','\\\n').replace(/^  /gm,'&#x20; ');
  const joint = story + '\n' + copied;
  expect(readMvuEnvelope(joint, 'joint').patch).toEqual([row]);
  expect(readMvuEnvelope(copied, 'separate').note).toContain('转义');
  expect(mvuCode(joint)).toBe(copied);
  expect(stripMvuUpdates(story + copied)).toBe(story);
  expect(readMvuEnvelope(story + copied, 'joint').patch).toEqual([row]);
  expect(stripMvuUpdates(joint)).toBe(story);
  expect(() => readMvuEnvelope(copied, 'strict')).toThrow();
  for (const raw of [copied + copied, copied + '尾文', copied.replace(']', ''), '示例：\n' + copied]) {
    expect(() => readMvuEnvelope(raw, 'joint')).toThrow();
  }
});

it('独立变量可接收结构化更新，随正文和严格补档不从正文抽取对象', () => {
  const batch = JSON.stringify({ 更新: [weather] });
  expect(readMvuEnvelope(batch, 'separate').patch).toEqual([weather]);
  for (const raw of [batch + '说明', '{"更新":[],"更新":[]}', '{"更新":[],"未知":1}', '{"更新":[']) {
    expect(() => readMvuEnvelope(raw, 'separate')).toThrow();
  }
  expect(() => readMvuEnvelope(batch, 'joint')).toThrow();
  expect(() => readMvuEnvelope(batch, 'strict')).toThrow();
});

it('独立变量正文后按原接口调用，修复保留原始返回与全部正文，不提前写入', async () => {
  useSettings.setState({ variableJson: true });
  const raw = '{"更新":[{"op":"replace","path":"/世界/天气","value":"大雾"';
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: raw, finish: 'length' })
    .mockResolvedValueOnce({ api: ep, content: JSON.stringify({ 续写: '}]}' }) });
  const source = await requestMvuUpdate(prepare(true).mvuUpdate!, story, ctrl.signal);
  const result = await fix(story, source);
  expect(call).toHaveBeenCalledTimes(2);
  expect(call.mock.calls[0][2]?.extraForApi?.(ep)).toMatchObject({ temperature: 0.2, response_format: { type: 'json_object' } });
  const prompt = call.mock.calls[0][1].map(m => m.content).join('\n');
  expect(prompt).toContain('{"更新":[');
  expect(prompt).not.toMatch(/只返回一个完整的 UpdateVariable|<UpdateVariable>|<JSONPatch>/);
  expect(call.mock.calls[1][2]).toMatchObject({ singleAttempt: true, foreground: true });
  expect(result.source.correction).toMatchObject({ original: raw, accepted: true, kind: '续写' });
  expect(result.text).toBe(story);
  expect(prepareMvuSettlement(story, result.source, input).plan.pending).toBeUndefined();
  expect(useMisc.getState().weather).not.toBe('大雾');
});

it('联合楼只有正文时从原正文补一次变量，预检期间不重复生成、写入', async () => {
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: valid });
  const result = await fix(story, prepare().mvuOriginal!);
  expect(call).toHaveBeenCalledOnce();
  expect(call.mock.calls[0][2]).toMatchObject({ label: 'MVU · 空回复重试', singleAttempt: true });
  expect(stripMvuUpdates(result.text)).toBe(story);
  expect(mvuCode(result.text)).toBe(valid);
  expect(useMisc.getState().weather).not.toBe('大雾');
});

it('随正文的截断从原字符续接，正文保持不变', async () => {
  const start = valid.slice(0, valid.indexOf('大雾') + 1);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: JSON.stringify({ 续写: valid.slice(start.length) }) });
  const result = await fix(story + start, { ...prepare().mvuOriginal!, finish: 'length', pending: '达到上限' });
  expect(result.source.correction).toMatchObject({ kind: '续写', accepted: true });
  expect(stripMvuUpdates(result.text)).toBe(story);
  expect(mvuCode(result.text)).toBe(valid);
  expect(call).toHaveBeenCalledOnce();
});

it('原生宽松下金额明确的旧购买只记账一次，预检不请求补交割', async () => {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  const raw = story + code([weather, { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 4, 货币: '当地货币' } }]);
  const apiCall = vi.spyOn(api, 'apiChatFallback');
  const result = await fix(raw, prepare().mvuOriginal!);
  expect(apiCall).not.toHaveBeenCalled();
  expect(result.text).toBe(raw);
  expect(result.source.correction).toBeUndefined();
  expect(useMisc.getState().localCurrency).toBe(60);
  const mvu = prepareMvuSettlement(result.text, result.source, input, [], { relaxed: true });
  expect(mvu.issues).toBeUndefined();
  runStateTransaction('金额确认', () => new TurnSettlement(5).apply(story, 'narrative', { mvu }));
  expect(useMisc.getState()).toMatchObject({ localCurrency: 56, weather: '大雾' });
});

it('仅修复缺少交割的购买组，成功组天气不受影响，余额在预检期间不变', async () => {
  useSettings.setState({ mvuGuardMode: 'lenient' });
  const purchase = { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 4, 货币: '当地货币' } };
  const payment = { ...purchase, value: { ...purchase.value, 类型: '服务支出', 用途: '住宿' } };
  const bad = code([weather, purchase]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([payment]) });
  const result = await fix(story + '已付4铜币住宿费。' + bad, prepare().mvuOriginal!);
  expect(result.source.correction).toMatchObject({ accepted: true, original: bad });
  expect(readMvuEnvelope(result.text, 'joint').patch).toEqual([weather, payment]);
  expect(useMisc.getState().localCurrency).toBe(60);
  expect(call).toHaveBeenCalledOnce();
});

it('交易只有付款时原样保留待核组，不能调用自动纠错替玩家改账', async () => {
  const bad = '你支付20铜币，买下两株雪莲。' + code([weather, { op: 'delta', path: '/世界/当地货币', value: -20 }]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: valid });
  const result = await fix(bad, prepare().mvuOriginal!);
  expect(call).not.toHaveBeenCalled();
  expect(result.text).toBe(bad);
  expect(prepareMvuSettlement(result.text, result.source, input).issues).toMatchObject([
    { reason: expect.stringContaining('交易核对失败'), indices: [1] },
  ]);
});

it.each(['已花4铜币买下干饼。', '尚未支付4铜币住宿费。', '可以支付4铜币住宿费吗？', '已付14铜币住宿费。',
  '已付4乐园币住宿费。', '已付4铜币车费。'])('自动纠错不能无凭据把购买改为住宿费：%s', async line => {
  const purchase = { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 4, 货币: '当地货币' } };
  const payment = { ...purchase, value: { ...purchase.value, 类型: '服务支出', 用途: '住宿' } };
  const bad = line + code([weather, purchase]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([payment]) });
  const result = await fix(bad, prepare().mvuOriginal!);
  expect(result.text).toBe(bad);
  expect(result.source.correction?.accepted).not.toBe(true);
  expect(useMisc.getState().localCurrency).toBe(60);
});

it.each([['雪莲', 1, false], ['灵芝', 2, false], ['雪莲', 2, true]] as const)(
  '自动纠错补交易引用时不能改写新商品的名称和数量：%s %i', async (名称, 数量, accepted) => {
    useSettings.setState({ mvuGuardMode: 'lenient' });
    const goods = { op: 'insert', path: '/物品/-', value: { 名称: '雪莲', 类型: '材料', 数量: 2, 品级: '白色', 效果: '制药' } };
    const purchase = { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 4, 货币: '当地货币' } };
    const bad = '你支付4铜币买下雪莲。' + code([weather, goods, purchase]);
    vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([
      { ...goods, value: { ...goods.value, 名称, 数量 } },
      { ...purchase, value: { ...purchase.value, 收到: [{ 编号: '/物品/0', 数量 }] } },
    ]) });
    const result = await fix(bad, prepare().mvuOriginal!);
    expect(result.source.correction?.accepted).toBe(accepted);
    if (!accepted) expect(result.text).toBe(bad);
    expect(useMisc.getState().localCurrency).toBe(60);
  });

it.each([true, false])('联合楼纠错只允许独立补请求实际收到的势力，正文点名=%s', async visible => {
  useFaction.getState().upsertFaction('F1', { name: '琉璃卫队', worldName: '四方世界', inCurrentWorld: true, goal: '守城' });
  const text = visible ? '琉璃卫队前来守桥。' : '推开门。';
  const op = { op: 'replace', path: '/势力/F1/目标', value: '守桥' };
  const raw = text + code([op]);
  const source = prepare().mvuOriginal!;
  expect(prepareMvuSettlement(raw, source, input).plan.pending).toContain('未列在本轮变量表中');
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([op]) });
  const result = await fix(raw, source);
  expect(call).toHaveBeenCalledOnce();
  expect(call.mock.calls[0][1].some(m => m.content.includes('名称: 琉璃卫队'))).toBe(visible);
  expect(result.source.correction?.accepted).toBe(visible);
  const plan = prepareMvuSettlement(result.text, result.source, input);
  expect(useFaction.getState().factions.F1.goal).toBe('守城');
  if (visible) {
    expect(plan.before?.context?.storyIndices).toEqual([0]);
    plan.apply!();
    expect(useFaction.getState().factions.F1.goal).toBe('守桥');
  } else expect(plan.plan.pending).toContain('未列在本轮变量表中');
});

it('宽松自动纠错只重算天气，合并预检沿用原设置，保留档案的原始 insert', async () => {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  const profile = { op: 'insert', path: '/主角档案/体型', value: '人形' };
  const raw = story + code([profile, { ...weather, value: 7 }]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: valid });
  const result = await fix(raw, prepare().mvuOriginal!);
  expect(call).toHaveBeenCalledOnce();
  expect(result.source.correction?.accepted).toBe(true);
  expect(readMvuEnvelope(result.text, 'joint').patch).toEqual([profile, weather]);
  const facts = call.mock.calls[0][1].find(m => m.role === 'user')!.content.split('\n')[0];
  expect(JSON.parse(facts).本地诊断).toEqual([expect.objectContaining({
    原楼序号: 2, 行动前类型: 'string', 返回值类型: 'number', 核对: expect.stringContaining('类型不一致'),
  })]);
  const plan = prepareMvuSettlement(result.text, result.source, input, [], { relaxed: true, strict: true });
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.repairs?.join()).toContain('体型');
});

it('联合楼自动重试天气不能顺带放行未选中的势力操作，重放沿用原序号', async () => {
  useFaction.getState().upsertFaction('F1', { name: '琉璃卫队', worldName: '四方世界', inCurrentWorld: true, goal: '守城' });
  const raw = '大雾中，琉璃卫队前来守桥。' + code([
    { ...weather, value: 7 }, { op: 'replace', path: '/势力/F1/目标', value: '守桥' },
  ]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: valid });
  const result = await fix(raw, prepare().mvuOriginal!);
  expect(result.source.correction?.accepted).toBe(true);
  const plan = prepareMvuSettlement(result.text, result.source, input);
  expect(plan.issues).toMatchObject([{ code: 'MVU-520', indices: [1] }]);
  const replay = prepareMvuSettlement(result.text, {
    replayRecent: '', storyIndices: plan.before?.context?.storyIndices,
  }, input);
  expect(replay.issues).toEqual(plan.issues);
  replay.apply!();
  expect(useFaction.getState().factions.F1.goal).toBe('守城');
  expect(useMisc.getState().weather).toBe('大雾');
});

it('纠错接口不能借修复天气改动其他组，失败仍保留原文', async () => {
  const bad = code([{ ...weather, value: { bad: true } }]);
  const call = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([{ ...weather, path: '/世界/地点' }]) });
  const result = await fix(story + bad, prepare().mvuOriginal!);
  expect(result.text).toBe(story + bad);
  expect(result.source.correction?.accepted).toBe(false);
  expect(result.source.correction?.reason).toContain('超出原组');
  expect(call).toHaveBeenCalledOnce();
});

it.each([['服务支出', 24], ['非实物收入', 4]])('自动纠错不可改价或调换收支方向 %s %i', async (类型, 金额) => {
  useSettings.setState({ mvuGuardMode: 'lenient' });
  const purchase = { op: 'insert', path: '/交易事件/-', value: { 类型: '购买', 金额: 4, 货币: '当地货币' } };
  const bad = code([weather, purchase]);
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: ep, content: code([
    { ...purchase, value: { ...purchase.value, 类型, 金额, 用途: '住宿' } },
  ]) });
  const result = await fix(story + '已付4铜币住宿费。' + bad, prepare().mvuOriginal!);
  expect(result.source.correction?.accepted).toBe(false);
  expect(result.source.correction?.reason).toContain('款项、商品或库存变化');
  expect(result.text).toBe(story + '已付4铜币住宿费。' + bad);
});

it('可用更新、重复块、快照冲突不自动追加请求', async () => {
  const call = vi.spyOn(api, 'apiChatFallback');
  const source = prepare().mvuOriginal!;
  await fix(story + valid, source);
  await fix(story + valid + valid, source);
  await fix(story + valid + valid, { ...source, finish: 'length', pending: '达到上限' });
  useMisc.setState({ localCurrency: 44 });
  await fix(story + valid.slice(0, -31), source);
  expect(call).not.toHaveBeenCalled();
});
