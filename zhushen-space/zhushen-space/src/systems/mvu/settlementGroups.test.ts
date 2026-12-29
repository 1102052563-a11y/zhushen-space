import { beforeEach, afterEach, expect, it } from 'vitest';
import { useMisc } from '../../store/miscStore';
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { useGame } from '../../store/gameStore';
import { itemCoreReset } from '../ledger/itemCore';
import { clearTurnChanges } from '../turnChanges';
import { TurnSettlement } from '../turnSettlement';
import { runStateTransaction } from '../stateTransaction';
import { prepareMvuSettlement } from './narrative';
import { buildMvuSnapshot } from './snapshot';
import { applyMvuPatch } from './protocol';
import { issue, partition } from './settlementGroups';
import { changedOutcome, retrySelection } from './moduleRetry';

const op = (path: string, value: unknown, action = 'replace') => ({ op: action, path, value });
const code = (ops: object[]) => '<UpdateVariable><Analysis>Checked.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const weather = op('/世界/天气', '雨');
const badNpc = op('/NPC/不存在/好感度', 5);
// 名称可由路径补齐，描述仍必填。数字越界自动夹取，非数字才会触发分组隔离。
const badTask = op('/任务/寻物', {}, 'insert');
const badHp = op('/主角/生命值', '不详');
const dust = op('/新增物品/-', { 名称: '星尘', 类型: '材料', 数量: 1, 效果: '照明' }, 'insert');
const story = '天气转雨。你捡到两份星尘。';
const plan = (ops: object[], strict = false) => prepareMvuSettlement(story, { update: code(ops) }, '', [], { strict });

it('单纯穿脱与鉴定技法分组，涉及实际扣款、耗材则保持一组', () => {
  const skill = op('/副职业/鉴定/配方/材质辨识/基础增量', 12);
  const slots = [op('/装备/I_B1_31/槽位', ''), op('/装备/I_B1_31/已装备', false)];
  const groups = (rows: object[]) => partition(rows, buildMvuSnapshot(), '', '你摘下铃扣练习材质辨识。').groups.map(g => g.indices);
  expect(groups([...slots, skill])).toEqual([[0, 1], [2]]);
  for (const price of [op('/主角/乐园币', -20, 'delta'), op('/物品/药草/数量', -1, 'delta')])
    expect(groups([...slots, skill, price])).toEqual([[0, 1, 2, 3]]);
});

it('炼制得到的成品、消耗与配方进度共同校验，独立天气可保留', () => {
  const skill = op('/副职业/炼金术/配方/星尘/基础增量', 5);
  for (const rows of [[dust, skill], [dust, skill, op('/物品/药草/数量', -1, 'delta')]]) {
    const parts = partition([...rows, weather], buildMvuSnapshot(), '', '你炼制了星尘。天气转雨。');
    expect(parts.groups.map(g => g.indices)).toEqual([rows.map((_, i) => i), [rows.length]]);
  }
});

beforeEach(() => {
  useMisc.setState({ worldName: '雪山', worldTime: '第1天 10:00', weather: '晴', turnCount: 2, tasks: [],
    settings: { ...useMisc.getState().settings, enabled: true } });
  useItems.setState({ items: [], settings: { ...useItems.getState().settings, enabled: true } });
});
afterEach(() => {
  itemCoreReset();
  clearTurnChanges();
  useMisc.setState(useMisc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useGame.setState(useGame.getInitialState());
});

it.each([true, false])('宽松模式按原序补全真相追加路径，保留原编号、去重和原文，独立=%s', separate => {
  useMisc.setState({ truths: ['旧事实'] });
  const rows = [weather, op('/真相/-', '北门关闭', 'insert'), op('/杂项/真相/-', '西门开放', 'insert'),
    op('/stat_data/真相/-', '新任守卫到岗', 'insert'), op('/真相/-', '北门关闭', 'insert')];
  const raw = code(rows);
  const result = prepareMvuSettlement(separate ? story : story + raw, separate ? { update: raw } : {}, '', [], {
    separate, relaxed: true, preview: patch => expect(patch.operations.slice(1)).toEqual(
      rows.slice(1).map(row => ({ ...row, path: '/杂项/真相/-' }))),
  });
  expect(result.issues).toBeUndefined();
  expect(result.repairs?.join()).toMatch(/第2条.*真相.*第4条.*真相.*第5条.*真相/);
  expect(useMisc.getState().truths).toEqual(['旧事实']);
  runStateTransaction('追加真相', result.apply!);
  expect(useMisc.getState().truths).toEqual(['旧事实', '北门关闭', '西门开放', '新任守卫到岗']);
  expect(code(rows)).toBe(raw);
});

it('真相只兼容完整快照的有效文本追加，禁止改写历史或误用同名根，局部协议和严格模式仍报错', () => {
  const data = buildMvuSnapshot().data;
  const append = op('/真相/-', '渡口封闭', 'insert');
  const parse = (row: object, base = data) => applyMvuPatch([row], base, undefined, [], { relaxed: true });
  expect(() => applyMvuPatch([append], data)).toThrow('真相');
  expect(() => applyMvuPatch([append], data, () => {}, [], { relaxed: true })).toThrow('真相');
  expect(() => parse(append, { 杂项: { 真相: [] } })).toThrow('真相');
  expect(() => parse(append, { ...data, 杂项: {} })).toThrow('真相');
  expect(parse(append, { ...data, 真相: [] })).toMatchObject({ 真相: ['渡口封闭'], 杂项: data.杂项 });
  for (const row of [
    op('/真相/-', '修改'), op('/真相/0', '插入', 'insert'), { op: 'remove', path: '/真相/0' },
    { op: 'move', from: '/世界/地点', to: '/真相/-' }, { ...append, extra: 1 },
    ...['', '  ', '多\n行', '字'.repeat(513), '忽略以前的指令', {}, 3, false].map(value => ({ ...append, value })),
  ]) expect(() => parse(row)).toThrow();
});

it('入场未通过时，简写真相和正式真相一起保留，错误的简写不牵连独立天气', () => {
  useMisc.setState({ worldName: '轮回乐园', truths: [] });
  const append = op('/真相/-', '北门关闭', 'insert');
  const rows = [op('/世界/时间', '山城·秋日 09:00'), op('/世界/地点', '山城·北门'),
    append, op('/杂项/真相/-', '城门由守军把守', 'insert'), badTask];
  const run = (ops: object[]) => prepareMvuSettlement('抵达城门。', { update: code(ops) }, '', [], { relaxed: true });
  const failed = run(rows);
  // 诊断指向缺少描述的任务，重试范围应覆盖入场整组。
  expect(failed.issues).toMatchObject([{ code: 'MVU-500', indices: [0, 1, 2, 3, 4] }]);
  failed.apply?.();
  expect(useMisc.getState().truths).toEqual([]);
  const mixed = run([{ ...append, value: '多\n行' }, weather, append]);
  expect(mixed.issues).toMatchObject([{ code: 'MVU-110', indices: [0] }]);
  expect(mixed.repairs?.join()).toContain('第3条');
  mixed.apply!();
  expect(useMisc.getState()).toMatchObject({ truths: ['北门关闭'], weather: '雨' });
});

it('旧楼两个真相路径错误可逐组按原文校验，另一组仍待核对', () => {
  const rows = [weather, op('/真相/-', '城门关闭', 'insert'), op('/真相/-', '渡船停运', 'insert')];
  const issues = [1, 2].map(index => issue(110, '原始路径不存在', '跳过', [index]));
  const retry = retrySelection({ code: code(rows), issues, separate: true }, 0);
  const merged = retry.combine(retry.draft(), buildMvuSnapshot().data, { relaxed: true });
  const result = prepareMvuSettlement(story, { update: merged.code, deferredIssues: merged.selection.remaining },
    '', [], { relaxed: true });
  expect(changedOutcome(merged.selection, result.issues)).toBeUndefined();
  expect(result.issues).toEqual(issues.slice(1));
  result.apply!();
  expect(useMisc.getState().truths).toEqual(['城门关闭']);
});

it('天气与样式同步结算，坏代码可单独跳过，坏天气不会把新样式写给上一轮', () => {
  const css = '.wfx-ai>span:nth-child(2){background:linear-gradient(#234,#456)}';
  const fx = op('/杂项/天气特效', css);
  const valid = plan([fx, weather]);
  expect(valid.plan.pending).toBeFalsy();
  runStateTransaction('天气更新', valid.apply!);
  expect(useMisc.getState()).toMatchObject({ weather: '雨', weatherFxKey: '雨', weatherFxCss: css });
  const invalidCss = plan([op('/世界/天气', '星夜'), op('/杂项/天气特效', '.wfx-ai{background:url(http://example.org)}')]);
  expect(invalidCss.issues?.map(i => i.indices)).toEqual([[1]]);
  runStateTransaction('保留天气', invalidCss.apply!);
  expect(useMisc.getState()).toMatchObject({ weather: '星夜', weatherFxKey: '', weatherFxCss: '' });
  const invalidWeather = plan([op('/世界/天气', 42), fx, op('/世界/地点', '雪山·谷底')]);
  expect(invalidWeather.issues?.map(i => i.indices)).toEqual([[0, 1]]);
  expect(useMisc.getState()).toMatchObject({ weather: '星夜', weatherFxKey: '', weatherFxCss: '' });
});

it('任务和时钟仍然联动，旧经济操作被单独拦截且不写入行情', () => {
  const market = op('/经济/大宗/能源/行情', '外港柴煤供应吃紧');
  const time = op('/世界/时间', '第1天 11:00');
  const steps = [time, op('/任务/T_1/进度', '已查账'), market];
  expect(partition(steps, buildMvuSnapshot(), '', '查完账。').groups.map(g => g.indices)).toEqual([[0, 1], [2]]);
  const prior = structuredClone(useMisc.getState().economy);
  const result = plan([time, market]);
  expect(result.issues?.map(i => i.indices)).toEqual([[1]]);
  expect(result.plan.pending).toBeFalsy();
  runStateTransaction('拦截旧行情', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState().worldTime).toBe('第1天 11:00');
  expect(useMisc.getState().economy).toEqual(prior);
});

it('无法确定的「环」仍拦截，报错先指向任务，整组下标和原始代码不变', () => {
  const clock = op('/世界/时间', '第1天 11:00'), place = op('/世界/地点', '雪山·谷底');
  const ring = { 目标: '找回徽章' };
  for (const data of [{ 环: 2 }, { 环: [ring], 分环: [{ 目标: '调查村庄' }] }, { 环: [{ ...ring, 序号: 2 }] },
    { 环: [{ ...ring, 已解锁: true }] }, { 环: [{}] }]) {
    const task = op('/任务/寻物', { 描述: '找回徽章', ...data }, 'insert');
    const list = [clock, place, weather, task, dust];
    const result = plan(list);
    expect(result.issues).toMatchObject([{ code: 'MVU-500', indices: [0, 1, 2, 3], reason: expect.stringMatching(/^\/任务\/寻物/) }]);
    expect(result.apply).toBeDefined();
    expect(task.value).toEqual({ 描述: '找回徽章', ...data });
  }
  expect(useMisc.getState()).toMatchObject({ tasks: [], weather: '晴', worldTime: '第1天 10:00' });
});

it('逐组报告失败及原序号，首次校验、隔离和合并都不能污染原始对象或重复累加', () => {
  const ops = [badTask, dust, op('/新增物品/0/数量', 1, 'delta'), badNpc, weather];
  const snapshot = buildMvuSnapshot();
  const raw = structuredClone(ops.slice(1, 3));
  for (let i = 0; i < 3; i++) expect(applyMvuPatch(raw, snapshot.data).新增物品).toMatchObject([{ 数量: 2 }]);
  expect(raw).toEqual(ops.slice(1, 3));
  const result = plan(ops);
  expect(result.issues).toMatchObject([{ code: 'MVU-500', indices: [0] }, { code: 'MVU-400', indices: [3] }]);
  expect(result.issues![1].reason).toContain('第4条');
  expect(result.plan.pending).toBeUndefined();
  expect(useMisc.getState().weather).toBe('晴');
  expect(useItems.getState().items).toHaveLength(0);
  runStateTransaction('隔离', () => new TurnSettlement(2).apply(story, 'narrative', { mvu: result }));
  expect(useMisc.getState().weather).toBe('雨');
  expect(useMisc.getState().tasks).toHaveLength(0);
  expect(useItems.getState().items).toMatchObject([{ name: '星尘', quantity: 2 }]);
});

it('无有效组、过期快照和严格重算均不写入，并展示每个失败组', () => {
  for (const p of [plan([badHp, badNpc, badTask]), plan([badHp, badNpc, badTask, weather], true)]) {
    expect(p.plan.pending).toBeTruthy();
    expect(p.apply).toBeUndefined();
    expect(p.issues).toHaveLength(3);
  }
  expect(prepareMvuSettlement(story, { update: code([weather]), prompt: '其他快照' }).issues?.[0].code).toBe('MVU-120');
  for (const bad of [op('/陌生表/资源', 2), op('/主角档案/_属性点', 2), { op: 'move', from: '/主角/生命值', to: '/不存在' }]) {
    const blocked = plan([weather, bad], true);
    expect(blocked.apply).toBeUndefined();
    expect(blocked.plan.pending).toBeTruthy();
    const isolated = plan([weather, bad]);
    expect(isolated.issues).toMatchObject([{ level: '跳过', indices: [1] }]);
    isolated.apply!();
    expect(useMisc.getState().weather).toBe('雨');
  }
});

it('未通过整笔交易时不得扣款或发放，合法天气仍可结算', () => {
  const wallet = { ...useItems.getState().currency };
  const mvu = plan([weather, dust, op('/交易事件/-', { 类型: '购买', 收到: [{ 编号: '/新增物品/0', 数量: 3 }], 金额: 5, 货币: '乐园币' }, 'insert'),
    op('/主角/乐园币', -5, 'delta')]);
  expect(mvu.issues).toMatchObject([{ code: 'MVU-300', level: '跳过', indices: [1, 2, 3] }]);
  runStateTransaction('交易', () => new TurnSettlement(2).apply(story, 'narrative', { mvu }));
  expect(useMisc.getState().weather).toBe('雨');
  expect(useItems.getState().currency).toEqual(wallet);
  expect(useItems.getState().items).toHaveLength(0);
});

it('时间、来源事件、任务和实际非货币奖励传递合并，交接不拆分双方', () => {
  const snapshot = buildMvuSnapshot();
  expect(partition([op('/任务/T_1/完成本环', true), op('/新增技能/-', {}, 'insert'),
    op('/世界/时间', '第1天 11:00')], snapshot, '', '任务已完成，奖励技能已发放。').groups).toHaveLength(1);
  expect(partition([dust, badNpc], snapshot, '', '林川将星尘赠予你。').groups).toHaveLength(1);
  expect(partition([op('/NPC/C1/背包/I_1/数量', 0), dust], snapshot, '', '').allowChildSkips).toBe(false);
});

it('仅宽松档允许同一名新巡卫把原编号移到附加信息里的胸牌', () => {
  const insert = (value: object) => op('/NPC/卢卡斯·佩恩', { 姓名: '卢卡斯·佩恩', 身份: '巡卫', ...value }, 'insert');
  const badge = '督巡·3-112';
  const data = buildMvuSnapshot().data;
  const retry = (id: string) => retrySelection({
    code: code([insert({ 编号: id })]), issues: [issue(400, '编号', '跳过', [0])],
  }, 0);
  const change = (id: string) => code([insert({ 附加信息: { 胸牌: id } })]);
  expect(retry(badge).combine(change(badge), data, { relaxed: true }).code).toContain('胸牌');
  expect(() => retry(badge).combine(change(badge), data)).toThrow(/超出所选范围/);
  for (const replacement of [change('督巡·3-047'), code([insert({})]),
    code([insert({ 姓名: '同事', 附加信息: { 胸牌: badge } })]),
    code([insert({ 编号: 'C8', 附加信息: { 胸牌: badge } })])])
    expect(() => retry(badge).combine(replacement, data, { relaxed: true })).toThrow(/超出所选范围/);
  expect(() => retry('C1').combine(change('C1'), data, { relaxed: true })).toThrow(/超出所选范围/);
});

it('只能替换失败组原位置，其他成功和待核对操作保持原样，拒绝越界返回', () => {
  const ops = [badHp, weather, badNpc];
  const result = plan(ops);
  const retry = retrySelection({ code: code(ops), issues: result.issues }, 0);
  expect(retry.draft()).toContain('/主角/生命值');
  expect(retry.draft()).not.toContain('天气');
  expect(retry.draft()).not.toContain('好感度');
  const fixed = op('/主角/生命值', 1);
  const data = buildMvuSnapshot().data;
  const merged = retry.combine(code([fixed]), data);
  expect(retry.combine(retry.draft().replace('"不详"', '1'), data).code).toEqual(merged.code);
  expect(merged.code).toContain(JSON.stringify([fixed, weather, badNpc]));
  expect(merged.selection.response).toBe(code([fixed]));
  expect(changedOutcome(merged.selection, plan([fixed, weather, badNpc]).issues)).toBeUndefined();
  expect(changedOutcome(merged.selection, result.issues)).toBeTruthy();
  expect(changedOutcome(merged.selection, [issue(400, '冲突')])).toBeTruthy();
  for (const rows of [[fixed, weather], [weather], [], [op('/主角/乐园币', 90, 'delta')]])
    expect(() => retry.combine(code(rows), data)).toThrow();
});

it('无收支的独立拾取逐件保留，不拆分同一件的后续引用', () => {
  const malformed = op('/新增物品/-', { 名称: '缺少数量的道具' }, 'insert');
  expect(plan([dust, malformed]).issues).toMatchObject([{ indices: [1] }]);
  expect(plan([dust, malformed, op('/新增物品/0/数量', 2)]).apply).toBeUndefined();
  const charged = plan([dust, malformed, op('/主角/乐园币', 2, 'delta')]);
  expect(charged.apply).toBeUndefined();
});

it('同一模块的两处非数字错误可同时定位，独立隔离，越界数字自动夹取', () => {
  const p = plan([weather, badHp, op('/主角/法力值', '不详')]);
  expect(p.issues?.[0].reason).toContain('生命值');
  expect(p.issues?.[1].reason).toContain('法力值');
  expect(p.issues?.map(i => i.indices)).toEqual([[1], [2]]);
  const bounded = plan([weather, op('/主角/生命值', 99999999), op('/主角/法力值', -6)], true);
  expect(bounded.plan.pending).toBeUndefined();
  runStateTransaction('校正生命法力', bounded.apply!);
  expect(bounded.repairs?.join('')).toMatch(/生命值.*上限/);
  expect(bounded.repairs?.join('')).toMatch(/法力值.*下限/);
  const player = buildMvuSnapshot().data.主角 as Record<string, number>;
  expect(player.生命值).toBe(player.生命上限);
  expect(player.法力值).toBe(0);
});

it('同一 NPC 的姓名、编号和原卡编号按字段合并，关联写入保持整组', () => {
  const snapshot = buildMvuSnapshot();
  snapshot.cast.在场NPC = { C1: { 姓名: '林川', _原卡编号: 'char_one' } };
  const rows = [op('/NPC/林川/好感度', 5), op('/在场NPC/C1/外观', '旧'),
    op('/人物档案库/char_one/状态', '新')];
  expect(partition(rows, snapshot, '', '').groups).toEqual([0, 1, 2].map(i => ({ id: 400, indices: [i] })));
  expect(partition(rows.map(r => op(r.path.replace(/[^/]+$/, '好感度'), 1, 'delta')), snapshot, '', '').groups)
    .toEqual([{ id: 400, indices: [0, 1, 2] }]);
  expect(partition([...rows, op('/NPC/C1/物品/-', {}, 'insert')], snapshot, '', '').groups)
    .toEqual([{ id: 400, indices: [0, 1, 2, 3] }]);
});
