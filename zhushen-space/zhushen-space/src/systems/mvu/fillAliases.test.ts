import { expect, it } from 'vitest';
import { expandFillOperation } from './fillAliases';

const root = '/在场NPC/C1';
const gear = { 名称: '鹿皮靴', 类型: '防具', 品级: '白色', 数量: 1 };
const skill = { 名称: '辨路', 类型: '主动', 品级: '普通', 等级: 'Lv.1' };
const trait = { 名称: '耳聪', 品级: 'D' };
const title = { 名称: '守夜人', 品级: '绿色' };
const op = (path: string, value: unknown, op = 'add') => ({ op, path, value });
const insert = (key: string, value: unknown) => op(root + '/' + key + '/-', value, 'insert');
const replace = (path: string, value: unknown) => op(path, value, 'replace');
const batch = (source: unknown) => expandFillOperation(source, 'batch');
const single = (source: unknown) => expandFillOperation(source, 'single');
function unchanged(source: unknown) {
  for (const result of [batch(source), single(source)]) {
    expect(result).toEqual({ operations: [source], notes: [] });
    expect(result.operations[0]).toBe(source);
  }
}

it.each([
  [op('/stat_data' + root + '/技能/-', skill), insert('新增技能', skill)],
  [op(root + '/新增装备', gear, 'insert'), insert('新增物品', gear)],
  [op(root + '/装备/0', gear), insert('新增物品', gear)],
  [op(root + '/新增物品', gear), insert('新增物品', gear)],
  [op(root + '/天赋/-', trait), insert('新增天赋', trait)],
  [op(root + '/新增天赋/-', [trait], 'insert'), insert('新增天赋', trait)],
])('显式追加保留对象、人物和原有字段 %#', (source, expected) => {
  for (const result of [batch(source), single(source)]) {
    expect(result.operations).toEqual([expected]);
    const label = source.path.replace('/stat_data', '').replace('/在场NPC/', '/NPC/').replace('/新增', '/');
    expect(result.notes.join()).toContain(label);
    expect(result.notes.join()).not.toMatch(/在场NPC|新增|stat_data/);
    expect((result.operations[0] as typeof expected).value).toBe(expected.value);
  }
});

it('拆分新增数组时保留顺序，称号只在单人补录转换', () => {
  const list = [skill, { ...skill, 名称: '测距' }];
  for (const source of [replace(root + '/新增技能', list), op(root + '/新增技能/-', list, 'insert')]) {
    for (const result of [batch(source), single(source)]) {
      expect(result.operations).toEqual(list.map(value => insert('新增技能', value)));
      expect(result.notes.join()).toContain('2 条');
    }
  }
  const source = replace(root + '/新增称号', [title]);
  expect(batch(source)).toEqual({ operations: [source], notes: [] });
  expect(single(source).operations).toEqual([insert('新增称号', title)]);
  expect(single(op(root + '/称号/-', title)).operations).toEqual([insert('新增称号', title)]);
});

it('新人物数组逐人拆分，内部装备技能天赋别名不改原对象，不推测姓名和编号', () => {
  const first = Object.freeze({ 姓名: '沈姝', 身份: '猎人', 装备: [gear], 技能: [skill], 天赋: [trait] });
  const second = { 姓名: '乔风', 身份: '向导', 新增技能: [skill] };
  const source = replace('/stat_data/新增NPC', [first, second]);
  const expected = { 姓名: '沈姝', 身份: '猎人', 新增物品: [gear], 新增技能: [skill], 新增天赋: [trait] };
  expect(batch(source).operations).toEqual([op('/新增NPC/-', expected, 'insert'), op('/新增NPC/-', second, 'insert')]);
  expect(single(source)).toEqual({ operations: [source], notes: [] });
  expect(batch(op('/新增NPC/-', first, 'insert')).operations).toEqual([op('/新增NPC/-', expected, 'insert')]);
  unchanged(op('/新增NPC', [{ ...first, 新增物品: [gear] }]));
  unchanged(op('/新增NPC', [{ ...first, 编号: 'C9' }]));
});

it('档案文字与说明只使用原有编号，组内 HP 等不受支持的字段独立交回下游核对', () => {
  const text = '谨慎';
  expect(batch(op('/主角/职业', '向导')).operations).toEqual([replace('/主角档案/职业', '向导')]);
  expect(batch(replace('/主角档案', { 身份: '契约者', 职业: '向导' })).operations).toEqual([
    replace('/主角档案/身份', '契约者'), replace('/主角档案/职业', '向导'),
  ]);
  const source = replace(root, { 性格: text, HP: 90, 补充说明: { E3: '说明甲', E1: '说明乙' }, 新增天赋: [trait] });
  expect(batch(source).operations).toEqual([
    replace(root + '/性格', text), replace(root + '/HP', 90),
    replace(root + '/补充说明/E3', '说明甲'), replace(root + '/补充说明/E1', '说明乙'), insert('新增天赋', trait),
  ]);
  for (const path of [root + '/性格', root + '/补充说明/E12']) {
    const source = op(path, text);
    expect(batch(source).operations).toEqual([replace(path, text)]);
    expect(single(source)).toEqual({ operations: [source], notes: [] });
  }
});

it.each([[root, '沈姝'], ['/主角档案', '无痕']] as const)('组级姓名仅核对，不写入只读姓名子项 %s', (path, name) => {
  const names = { B1: '无痕', C1: '沈姝', C2: '乔风' };
  const source = replace(path, { 姓名: name, 性格: '谨慎' });
  unchanged(source);
  expect(expandFillOperation(source, 'batch', names).operations).toEqual([
    replace(path + '/性格', '谨慎'),
  ]);
  for (const mismatch of ['乔风', name + ' ', '', name.slice(1)]) {
    const other = replace(path, { 姓名: mismatch, 性格: '谨慎' });
    expect(expandFillOperation(other, 'batch', names)).toEqual({ operations: [other], notes: [] });
  }
  const equipment = op(path, { 姓名: '乔风', 新增物品: [gear] });
  expect(expandFillOperation(equipment, 'single', names).operations).toEqual([equipment]);
});

it('NPC 公开路径按原编号或唯一姓名定位，兼容外貌字段，正常映射不报告格式错误', () => {
  const names = { C1: '沈姝', C3: '卫青' };
  for (const key of ['沈姝', 'C1']) {
    const path = '/NPC/' + key;
    expect(expandFillOperation(replace(path + '/性格', '沉稳'), 'batch', names)).toEqual({
      operations: [replace(root + '/性格', '沉稳')], notes: [],
    });
    expect(expandFillOperation(replace('/stat_data' + path + '/外貌', '青衣'), 'batch', names).operations)
      .toEqual([replace(root + '/外观', '青衣')]);
    const group = op(path, { 姓名: '沈姝', 装备: [gear], 技能: [skill], 天赋: [trait] });
    expect(expandFillOperation(group, 'single', names).operations).toEqual([
      insert('新增物品', gear), insert('新增技能', skill), insert('新增天赋', trait),
    ]);
  }
  for (const body of [{ 姓名: '卫青', 技能: [skill] }, { 姓名: '沈姝' }, { 外貌: '甲', 外观: '乙' }]) {
    const bad = op('/NPC/C1', body);
    expect(expandFillOperation(bad, 'batch', names).operations).toEqual([bad]);
  }
});

it.each(['batch', 'single'] as const)('旧在场路径用快照唯一姓名定位，不猜测同名、未知姓名或编号 %s', kind => {
  const names = { C1: '沈姝', C3: '卫青', B1: '无痕' };
  for (const path of ['/在场NPC/沈姝', '/stat_data/在场NPC/沈姝']) {
    const raw = op(path + '/技能/-', skill);
    expect(expandFillOperation(raw, kind, names).operations).toEqual([insert('新增技能', skill)]);
    expect(expandFillOperation(op(path, { 姓名: '沈姝', 装备: [gear] }), kind, names).operations)
      .toEqual([insert('新增物品', gear)]);
    expect(expandFillOperation(raw, kind, { ...names, C7: '沈姝' }).problem).toMatch(/姓名对应多个人物/);
    const wrong = op(path, { 姓名: '卫青', 装备: [gear] });
    expect(expandFillOperation(wrong, kind, names).operations).toEqual([wrong]);
  }
  for (const key of ['未登场', '无痕', '沈', 'C999', 'B1', 'G1', 'constructor', '__proto__']) {
    const newActor = op('/在场NPC/' + key, { 身份: '守卫', 新增物品: [gear] });
    expect(expandFillOperation(newActor, kind, names).operations).toEqual([newActor]);
  }
  for (const path of ['/在场NPC/沈姝/技能/S_C1_1', '/在场NPC/沈姝/背包/I_C1_3', '/在场NPC/沈姝/HP']) {
    const original = op(path, skill);
    expect(expandFillOperation(original, kind, names).operations).toEqual([original]);
  }
});

it('新人姓名来自路径，只能按明确中文姓名创建，禁止改写编号、混用姓名或伪造归属', () => {
  const names = { C1: '沈姝' };
  const body = Object.freeze({ 身份: '医师', 外貌: '青衣', 装备: [gear], 技能: [skill], 天赋: [trait] });
  for (const verb of ['add', 'insert']) {
    const raw = op('/NPC/叶青', body, verb);
    expect(expandFillOperation(raw, 'batch', names).operations).toEqual([op('/新增NPC/-', {
      姓名: '叶青', 身份: '医师', 外观: '青衣', 新增物品: [gear], 新增技能: [skill], 新增天赋: [trait],
    }, 'insert')]);
    expect(expandFillOperation(raw, 'single', names).operations).toEqual([raw]);
  }
  for (const raw of [
    op('/NPC/叶青', { ...body, 姓名: '沈姝' }), op('/NPC/叶青', { ...body, uid: 'C2' }),
    op('/NPC/叶青', { ...body, 物品: [gear] }), op('/NPC/叶青', { 技能: [skill] }),
    replace('/NPC/叶青', body), op('/NPC/叶青/新增技能', skill), op('/NPC/C999', body),
    op('/NPC/B1', body), op('/NPC/char_123', body), op('/NPC/1', body), op('/NPC/G1', body),
  ]) expect(expandFillOperation(raw, 'batch', names).operations).toEqual([raw]);
});

it('说明屏蔽未确认的子键与内容，过长的已知路径有长度上限', () => {
  const source = replace(root, { 未知字段内容: '内部文本' });
  const result = batch(source);
  expect(result.operations).toEqual([replace(root + '/未知字段内容', '内部文本')]);
  expect(result.notes.join()).not.toMatch(/未知字段内容|内部文本/);
  const long = batch(op('/在场NPC/C' + '1'.repeat(300) + '/性格', '谨慎'));
  expect(long.notes[0].length).toBeLessThanOrEqual(160);
});

it.each([
  insert('新增技能', skill), replace(root + '/性格', '谨慎'), op('/新增物品', [gear]), op('/装备/0', gear),
  op(root + '/装备/0/数量', 2), op(root + '/装备/0/效果', '改写'), replace(root + '/装备/0', gear),
  replace(root + '/技能', [skill]), replace(root + '/装备', [gear]), replace(root + '/新增技能/0', skill),
  op(root + '/技能/S_C1_1', skill), op(root + '/背包/I_C1_1', gear), op(root + '/天赋/耳聪', trait),
  op(root + '/装备/0', { 数量: 2 }), op(root + '/装备/0', { 名称: '鹿皮靴', 数量: 2 }),
  op(root + '/装备/0', { ...gear, id: 'I_C1_3' }), op(root + '/新增物品', { ...gear, 主人: 'C2' }),
  op(root + '/装备/0', { ...gear, _锁定: [] }), op(root + '/技能/-', skill, 'remove'),
  op(root + '/HP', 30, 'delta'), op(root + '/性格', 1), op('/主角/等级', '12'), op(root + '/_待详述/E1', '说明'),
  op(root + '/补充说明/1', '说明'), op(root + '/补充说明/技能', '说明'), op('/在场NPC/沈姝/技能/-', skill),
  op('/在场NPC/0/技能/-', skill), op('/宠物/G1/技能/-', skill), op('/在场NPC', { C1: { 性格: '谨慎' } }),
  op(root, { '补充说明/E2': '绕过层级' }), op(root, { 编号: 'C2', 性格: '谨慎' }), op(root, {}),
  op(root + '/新增物品', []), { ...op(root + '/技能/-', skill), from: '/在场NPC/C2/技能/-' },
  { op: 'move', from: root + '/技能/-', to: '/在场NPC/C2/技能/-' }, {}, null,
])('标准操作不变，有歧义的存量、数值、删除、跨人或内部路径不推断 %#', source => {
  unchanged(source);
});
