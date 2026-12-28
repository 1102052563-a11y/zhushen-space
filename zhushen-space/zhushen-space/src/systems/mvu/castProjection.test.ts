import { afterEach, beforeEach, expect, it } from 'vitest';
import { useNpc } from '../../store/npcStore';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useVariableMode } from '../../store/variableMode';
import { captureContext, projectMvuContext } from './context';
import { object } from './contextRows';
import { buildCast, planCast } from './cast';
import { buildMvuSnapshot } from './snapshot';
import { applyMvuPatch, buildMvuPrompt, formatMvuVariable, publicMvuData } from './protocol';
import { previewLocalRepair } from './localRepair';
import { retrySelection } from './moduleRetry';
import { issue } from './settlementGroups';
import { mirrorTransfer } from './tradeTransfer';
import { replayRules } from './replayRules';

const put = useNpc.getState().upsertNpc;
const people = () => useNpc.getState().npcs;
const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
const recall = set('/NPC/C8/在场', true);
const legacy = { op: 'insert', path: '/返场NPC/-', value: 'C8' };
const code = (op: object) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' +
  JSON.stringify([op]) + '</JSONPatch></UpdateVariable>';
function prepare(...ops: object[]) {
  const data = buildCast('').data;
  return planCast(data, applyMvuPatch(ops, data));
}

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ turnCount: 4, worldName: '雪山', mvuRepaired: undefined });
  put('C8', { name: '晚秋', onScene: false, background: '旧档', favor: 54, mvuUid: 'char_008' });
  put('G1', { name: '青羽', npcTag: '召唤物', profession: '鹰', ownerId: 'B1', onScene: false,
    realm: '一阶·Lv.2|召唤物', status: '休息', background: '鹰巢的旧事',
    items: [{ id: 'I_G1_01', name: '猎鹰脚环', effect: '追踪', quantity: 1, equipped: false,
      category: '饰品', gradeDesc: '白色', addedAt: 1 }] });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useLocks.getState().clearLocks();
  useMisc.setState(useMisc.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  localStorage.clear();
});

it('离场宠物即使被点名也只展示基本资料。旧快照、宏、完整与精简提示遵循同一范围', () => {
  const basic = { 姓名: '青羽', 种类: '鹰', 主人: 'B1', 类别: '召唤物', 在场: false, 状态: '休息', 阶位: '一阶·Lv.2|召唤物' };
  for (const input of ['', '召唤青羽 G1']) {
    const base = buildMvuSnapshot(input);
    expect(base.data.宠物).toEqual({ G1: basic });
    const old = { ...base.data, 宠物: { G1: { ...basic, 背景: '鹰巢的旧事', 背包: { I_G1_01: { 名称: '猎鹰脚环' } } } } };
    expect(publicMvuData(old).宠物).toEqual({ G1: basic });
    expect(formatMvuVariable(old, 'stat_data.宠物.G1.背景')).toBe('');
    const policy = captureContext(old);
    for (const budget of [0, 1]) {
      const view = projectMvuContext({ data: old, rules: base.rules }, input, '青羽', '独立更新', { ...policy, budget });
      expect(view.prompt).toContain('姓名: 青羽');
      expect(view.prompt).not.toMatch(/鹰巢的旧事|猎鹰脚环|返场NPC/);
    }
    expect(old.宠物.G1.背景).toBe('鹰巢的旧事');
  }
});

it('宠物出场后恢复原装备和详细档案，收回不改所有权、物品和背景', () => {
  const original = people().G1;
  const data = buildCast('').data;
  expect(() => mirrorTransfer(data, data, 'G1', { 名称: '猎鹰脚环' }, 1, false)).toThrow('未召唤');
  for (const field of ['背景', '状态', '主人', '阶位']) expect(() => prepare(set('/宠物/G1/' + field, '覆盖'))).toThrow();
  const call = set('/宠物/G1/在场', true);
  const action = prepare(call);
  useLocks.getState().lock(lkNpcField('G1', 'onScene'));
  expect(action).toThrow('锁定');
  expect(() => prepare(call)).toThrow('锁定');
  useLocks.getState().clearLocks();
  prepare(call)();
  expect(publicMvuData(buildCast('').data).宠物).toMatchObject({
    G1: { 在场: true, 背景: '鹰巢的旧事', 物品: { I_G1_01: { 名称: '猎鹰脚环' } } },
  });
  prepare(set('/宠物/G1/在场', false))();
  expect(people().G1).toMatchObject({ onScene: false, items: original.items, background: original.background, ownerId: 'B1' });
  expect(object(buildCast('').data.宠物).G1).not.toHaveProperty('背包');
});

it('旧返场数组仅作内部兼容。新路径和旧路径均恢复原编号且不可借此越权', () => {
  const base = buildMvuSnapshot();
  expect(publicMvuData(base.data)).toMatchObject({ _离场NPC: { C8: '晚秋' } });
  expect(publicMvuData(base.data)).not.toHaveProperty('返场NPC');
  expect(formatMvuVariable(base.data, 'stat_data.返场NPC')).toBe('');
  const rules = replayRules(base.rules + '\n  返场NPC:\n    type: array\n    check:\n      - 向 /返场NPC/- insert 原编号字符串。');
  const prompt = buildMvuPrompt(base.data, rules);
  expect(prompt).toContain('/NPC/C8/在场');
  expect(prompt).not.toContain('返场NPC');
  expect(() => prepare(set('/NPC/C8/好感度', 20))).toThrow();
  expect(() => prepare(recall, legacy)).toThrow('唯一');
  expect(() => prepare(set('/NPC/C77/在场', true))).toThrow();
  useLocks.getState().lock(lkNpcField('C8', 'onScene'));
  expect(() => prepare(recall)).toThrow();
  expect(() => prepare(legacy)).toThrow();
  useLocks.getState().clearLocks();
  for (const op of [recall, legacy]) {
    prepare(op)();
    expect(people().C8).toMatchObject({ onScene: true, favor: 54, background: '旧档', mvuUid: 'char_008' });
    prepare(set('/NPC/C8/在场', false))();
  }
});

it('旧返场修复预览和分组重算改用公开在场路径，拒绝换人和反向改写', () => {
  const row = { id: 7, role: 'assistant' as const, content: '晚秋回来了。', mvu: { code: code(legacy), separate: true,
    pending: '缺少返场依据', issues: [issue(400, '待核对', '跳过', [0])] } };
  const { preview } = previewLocalRepair({ row, turn: 4, input: '' });
  expect(preview.updates).toEqual(['第1条 replace /NPC/C8/在场\nfalse → true']);
  const retry = retrySelection(row.mvu, 0);
  const request = retry.constrain([{ role: 'user', content: '修复' }])[0].content;
  expect(request).toContain('/NPC/C8/在场');
  expect(request).not.toContain('返场NPC');
  const before = buildMvuSnapshot().data;
  expect(retry.combine(code(recall), before).code).toContain('/NPC/C8/在场');
  expect(() => retry.combine(code(set('/NPC/C8/在场', false)), before)).toThrow('超出');
  expect(() => retry.combine(code(set('/NPC/C9/在场', true)), before)).toThrow('超出');
  expect(people().C8.onScene).toBe(false);
});

it('人物经历仅发送最近三条不同的重要记录，原档保留日常行动和早期经历', () => {
  put('C1', { name: '向导', onScene: true });
  for (const text of ['首次进入雪山世界', '晋升二阶', '击败山贼首领', '救下晚秋', '击败山贼首领', '去桥边散步']) {
    useNpc.getState().appendDeed('C1', text);
  }
  const before = people().C1.deedLog;
  const row = object(object(publicMvuData(buildCast('').data).NPC).C1);
  expect(row._经历).toMatchObject([{ description: '晋升二阶' }, { description: '救下晚秋' }, { description: '击败山贼首领' }]);
  expect(JSON.stringify(row)).not.toMatch(/去桥边散步|首次进入雪山/);
  expect(people().C1.deedLog).toBe(before);
  expect(before?.at(-1)?.description).toBe('去桥边散步');
  prepare(...['在桥边歇脚', '救下晚秋', '查明身世', '晋升三阶'].map(描述 => ({
    op: 'insert', path: '/NPC/C1/经历/-', value: { 描述 },
  })))();
  expect(people().C1.deedLog?.slice(before?.length).map(d => d.description)).toEqual(['查明身世']);
});
