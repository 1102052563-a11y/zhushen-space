import { beforeEach, afterEach, it, expect } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { buildMvuSnapshot } from './snapshot';
import { previewLocalRepair } from './localRepair';

const original = [useCharacters, useMisc, useVariableMode, useNpc, useItems, usePlayer].map(store => {
  const old = store.getState();
  return () => store.setState(old as never, true);
});
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ turnCount: 1, worldName: '轮回乐园', mvuRepaired: undefined });
  useItems.setState({ panelEvents: [] });
});
afterEach(() => original.forEach(f => f()));

const request = (extra: object[] = []) => {
  const ops = [{ op: 'replace', path: '/杂项/_世界阶位', value: '一阶' },
    { op: 'replace', path: '/杂项/契约者人数', value: '2' }, ...extra];
  const code = '<UpdateVariable><Analysis>Two contractors.</Analysis><JSONPatch>' + JSON.stringify(ops)
    + '</JSONPatch></UpdateVariable>';
  const row: ChatMessage = { id: 3, role: 'assistant', content: '两名契约者来到接引厅。',
    mvu: { code, pending: 'MVU 变量更新失败：JSONPatch 必须是合法的操作数组', separate: true } };
  return { turn: 1, row, input: '' };
};

it('独立变量断开后可手工补录本楼更新，必须先核对快照并确认，只能写一次', () => {
  const { row, turn, input } = request();
  const code = row.mvu!.code;
  row.mvu = { code: '', pending: '独立 MVU 接口未返回有效内容', separate: true,
    issues: [{ code: 'MVU-101', level: '拦截', module: '变量接口', reason: '接口中断' }] };
  const anchor = buildMvuSnapshot();
  const args = { row, turn, input, anchor, code };
  const prior = { ...anchor, rules: anchor.rules + '\n旧版提示词' };
  expect(() => previewLocalRepair({ ...args, anchor: prior })).toThrow(/快照/);
  expect(previewLocalRepair({ ...args, relaxed: true, anchor: prior }).sameBaseline).toBe(true);
  expect(() => previewLocalRepair({ ...args, relaxed: true, anchor: { ...prior, data: { ...prior.data, 世界: {} } } })).toThrow(/快照/);
  expect(() => previewLocalRepair({ ...args, code: '' })).toThrow();
  expect(() => previewLocalRepair({ ...args, anchor: undefined })).toThrow(/快照/);
  expect(() => previewLocalRepair({ ...args, row: { ...row, mvu: { ...row.mvu!, separate: false } } })).toThrow();
  expect(() => previewLocalRepair({ ...args, row: { ...row, mvu: { ...row.mvu!, issues: [] } } })).toThrow();
  const plan = previewLocalRepair(args);
  expect(useMisc.getState().contractors.count).toBe(0);
  expect(plan.commit(row).record).toMatchObject({ code: '', appliedCode: code, edited: true, pending: undefined });
  expect(useMisc.getState().contractors.count).toBe(2);
  expect(() => plan.commit(row)).toThrow();
});

it('旧开局无锚点可以预览，确认后只写一次，原始代码保留，刷新后不能重放', () => {
  const attempt = request(), action = previewLocalRepair(attempt);
  expect(action.sameBaseline).toBe(false);
  expect(action.preview.fixes).toHaveLength(2);
  expect(action.preview.updates).toHaveLength(1);
  expect(action.preview.updates[0]).toContain('第2条');
  expect(useMisc.getState().contractors.count).toBe(0);
  const { record, book } = action.commit(attempt.row);
  expect(book.narrativeCommitted).toBe(true);
  expect(useMisc.getState().contractors.count).toBe(2);
  expect(record.code).toBe(attempt.row.mvu?.code);
  expect(record.receipt?.repairs).toEqual(action.preview.fixes);
  expect(record.pending).toBeUndefined();
  expect(() => action.commit(attempt.row)).toThrow(/核对/);
  expect(() => previewLocalRepair(attempt)).toThrow(/重复写入/);
});

const timer = { op: 'insert', path: '/新增限时状态/-', value: {
  名称: '临时通行倒计时', 时长: '2小时35分钟', 类型: '时限', 倾向: 'neutral', 属性加成: {},
} };
it.each(['', '轮回乐园·专属房间'])('旧楼层重启后可恢复中性计时，保留世界和原始操作序号（%s）', worldName => {
  useMisc.setState({ worldName, worldTime: '', paradiseTime: '' });
  usePlayer.getState().setProfile({ homeParadise: '轮回乐园', bioStrength: 'T4' });
  const time = '轮回乐园·适应期 00:25';
  const ops = [
    { op: 'replace', path: '/主角档案/生物强度', value: 'T0' },
    { op: 'replace', path: '/世界/名称', value: '轮回乐园' },
    { op: 'replace', path: '/世界/时间', value: time },
    { op: 'replace', path: '/杂项/轮回历', value: time }, timer,
  ];
  const a = request();
  a.row.mvu!.pending = '世界.名称为只读字段';
  a.row.mvu!.code = a.row.mvu!.code!.replace(/<JSONPatch>.*<\/JSONPatch>/, '<JSONPatch>' + JSON.stringify(ops) + '</JSONPatch>');
  const action = previewLocalRepair(a);
  expect(action.sameBaseline).toBe(false);
  expect(action.preview.fixes).toEqual([expect.stringMatching(/第1条.*生物强度/), expect.stringMatching(/第2条.*世界名称/)]);
  expect(action.preview.updates[2]).toContain('第5条 insert /限时状态/-');
  expect(useMisc.getState().worldTime).toBe('');
  const { record } = action.commit(a.row);
  expect(record.code).toBe(a.row.mvu!.code);
  expect(record.pending).toBeUndefined();
  expect(useMisc.getState()).toMatchObject({ worldName, worldTime: time, paradiseTime: time });
  expect(usePlayer.getState().profile).toMatchObject({ bioStrength: 'T4',
    statusEffects: [{ name: timer.value.名称, startGameMin: 25, expireAtMin: 180 }] });
  expect(() => previewLocalRepair(a)).toThrow(/重复写入/);
});

it('无快照禁止附带属性、非中性或非计时状态，不能切换任务世界', () => {
  for (const patch of [{ 倾向: 'buff' }, { 倾向: 'debuff' }, { 类型: '护盾' }, { 属性加成: { 力量: 4 } }]) {
    const a = request([{ ...timer, value: { ...timer.value, ...patch } }]);
    expect(() => previewLocalRepair(a)).toThrow(/第3条超出档案修复范围/);
  }
  useMisc.setState({ worldName: '试炼世界' });
  const a = request([{ op: 'replace', path: '/世界/名称', value: '轮回乐园' }]);
  expect(() => previewLocalRepair(a)).toThrow(/只读/);
  expect(useMisc.getState().worldName).toBe('试炼世界');
  expect(useMisc.getState().contractors.count).toBe(0);
});

it('无快照时禁止重算经济，匹配行动前状态时按原事务结算一次', () => {
  const attempt = request([{ op: 'delta', path: '/主角/乐园币', value: 20 }]);
  const coin = useItems.getState().currency.乐园币;
  expect(() => previewLocalRepair(attempt)).toThrow(/超出档案修复范围/);
  const action = previewLocalRepair({ ...attempt, anchor: buildMvuSnapshot() });
  expect(action.sameBaseline).toBe(true);
  action.commit(attempt.row);
  expect(useItems.getState().currency.乐园币).toBe(coin + 20);
});

it('换模式、预览后改动、楼层修改、回合推进都不写入', () => {
  const a = request();
  const action = previewLocalRepair(a);
  useVariableMode.setState({ mode: 'standard' });
  expect(() => action.commit(a.row)).toThrow();
  useVariableMode.setState({ mode: 'mvu' });
  expect(() => action.commit({ ...a.row, content: '已编辑' })).toThrow();
  useMisc.setState({ weather: '暴雪' });
  expect(() => action.commit(a.row)).toThrow(/变量发生变化/);
  useMisc.setState({ turnCount: 2 });
  expect(() => previewLocalRepair(a)).toThrow();
  expect(useMisc.getState().contractors.count).toBe(0);
});

it('预览后就地编辑原楼代码也不能套用已确认的旧预览', () => {
  const a = request();
  const action = previewLocalRepair(a);
  a.row.mvu!.code = a.row.mvu!.code!.replace('"2"', '"99"');
  expect(() => action.commit(a.row)).toThrow(/本楼已更新/);
  expect(useMisc.getState().contractors.count).toBe(0);
});

it('新增人物子表冲突保留拒绝原因，已应用、空块或无可修复字段不能重放', () => {
  const a = request([{ op: 'insert', path: '/新增NPC/-', value: { 姓名: '守门人', 新增技能: [] }, 新增技能: [] }]);
  expect(() => previewLocalRepair(a)).toThrow(/第3条.*多余字段 技能/);
  const anchored = previewLocalRepair({ ...a, anchor: buildMvuSnapshot() });
  expect(anchored.preview.fixes.join()).toMatch(/跳过.*第3条.*多余字段 技能/);
  expect(anchored.preview.updates).toEqual([expect.stringContaining('契约者人数')]);
  const good = request();
  for (const mvu of [{ code: good.row.mvu!.code }, { code: '', pending: '无输出' },
    { code: good.row.mvu!.code.replace(/<JSONPatch>.*<\/JSONPatch>/, '<JSONPatch>[]</JSONPatch>'), pending: '未完成' }]) {
    expect(() => previewLocalRepair({ ...good, row: { ...good.row, mvu } })).toThrow();
  }
  expect(useMisc.getState().mvuRepaired).toBeUndefined();
});

it.each([true, false])('旧档缺少外层时，预览与落地一致且不能重复应用，独立=%s', separate => {
  const a = request();
  const json = JSON.stringify([{ op: 'replace', path: '/杂项/契约者人数', value: 2 }]);
  const code = separate ? json : '<JSONPatch>' + json + '</JSONPatch>';
  a.row.mvu = { code, separate, pending: 'MVU 变量更新失败：缺少唯一完整的 UpdateVariable 更新块' };
  const action = previewLocalRepair(a);
  expect(action.preview.fixes).toHaveLength(1);
  expect(action.preview.updates).toEqual([expect.stringContaining('/杂项/契约者人数')]);
  expect(useMisc.getState().contractors.count).toBe(0);
  expect(action.commit(a.row).record.code).toBe(code);
  expect(useMisc.getState().contractors.count).toBe(2);
  expect(() => action.commit(a.row)).toThrow();
  expect(() => previewLocalRepair(a)).toThrow('重复写入');
});

it('旧拒答楼即便含可修复的变量指令也不写入', () => {
  const a = request();
  a.row.content = '抱歉，我无法回应这个请求或按此设定生成内容。';
  expect(() => previewLocalRepair(a)).toThrow('正文模型拒绝');
  expect(useMisc.getState().mvuRepaired).toBeUndefined();
  expect(useMisc.getState().contractors.count).toBe(0);
});

const medicine = { 名称: '止血散', 类型: '灵药', 效果: '敷于伤处止血', 数量: 1, 品级: '绿色' };
const rumor = { op: 'insert', path: '/新增传闻/-', value: { 名称: '旧港', 流传版本: '旧港今天封航。' } };
function oldTurn(value: object, extra: object[] = []) {
  const a = request();
  const ops = [{ op: 'insert', path: '/NPC/曹坤', value: { 身份: '护卫', ...value } }, rumor, ...extra];
  a.row.content = '曹坤走近，解下药包塞回自己的背包。他说旧港今天封航。';
  a.row.mvu = { separate: true, pending: 'MVU 人物更新失败：新增NPC 第1人（曹坤），物品类型未知',
    code: '<UpdateVariable><Analysis>Arrival.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>' };
  return a;
}

it.each([{ 新增物品: [medicine] }, { 物品栏: { 止血散: medicine } }])('旧楼恢复灵药且跳过已移除的传闻，原文和细分类型保留', value => {
  const a = oldTurn(value);
  const action = previewLocalRepair(a);
  expect(action.sameBaseline).toBe(false);
  expect(action.preview.fixes).toEqual(expect.arrayContaining([
    expect.stringMatching(/止血散.*灵药.*消耗品/), expect.stringMatching(/跳过.*传闻/),
  ]));
  expect(Object.keys(useNpc.getState().npcs)).toHaveLength(0);
  expect(useMisc.getState().rumors).toHaveLength(0);
  const { record } = action.commit(a.row);
  expect(record.code).toBe(a.row.mvu!.code);
  expect(useNpc.getState().npcs.C1.items).toContainEqual(expect.objectContaining({
    name: '止血散', category: '消耗品', subType: '灵药', quantity: 1, gradeDesc: '绿色', effect: medicine.效果, equipped: false,
  }));
  expect(() => action.commit(a.row)).toThrow();
  expect(useMisc.getState().rumors).toHaveLength(0);
});

it('旧楼未识别的物品按凡物收纳，预览说明具体条目，不猜装备、不落地传闻', () => {
  const a = oldTurn({ 新增物品: [medicine, { ...medicine, 名称: '冰晶', 类型: '不明确' }] });
  const action = previewLocalRepair(a);
  expect(action.preview.fixes.join()).toMatch(/第2项.*冰晶.*不明确.*凡物/);
  expect(action.preview.updates.join()).toContain('"类型":"凡物"');
  expect(Object.keys(useNpc.getState().npcs)).toHaveLength(0);
  const { record } = action.commit(a.row);
  expect(record.code).toBe(a.row.mvu!.code);
  const carried = useNpc.getState().npcs.C1.items!.filter(it => ['止血散', '冰晶'].includes(it.name));
  expect(carried).toMatchObject([
    { name: '止血散', category: '消耗品', quantity: 1 },
    { name: '冰晶', category: '凡物', subType: '不明确', quantity: 1, equipped: false },
  ]);
  expect(useMisc.getState().rumors).toHaveLength(0);
});

it('严格模式拒绝已移除的传闻，普通修复也不能带入面板收支', () => {
  const value = { 新增物品: [medicine] };
  expect(() => previewLocalRepair({ ...oldTurn(value, [rumor]), strict: true })).toThrow(/传闻/);
  useItems.setState({ panelEvents: [{ id: 'P1', source: '装备强化', items: [], coins: [{ name: '乐园币', delta: -10, left: 0 }] }] });
  expect(() => previewLocalRepair(oldTurn(value))).toThrow(/面板收支/);
  expect(Object.keys(useNpc.getState().npcs)).toHaveLength(0);
  expect(useMisc.getState().rumors).toHaveLength(0);
});
