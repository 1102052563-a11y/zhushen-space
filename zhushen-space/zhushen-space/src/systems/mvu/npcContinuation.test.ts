import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { previewLocalRepair } from './localRepair';
import { retrySelection } from './moduleRetry';
import { prepareMvuSettlement } from './narrative';
import { applyMvuPatch, type VerifiedPatch } from './protocol';
import { issue } from './settlementGroups';
import { buildMvuSnapshot } from './snapshot';

const story = '巡路民兵马洛在车旁包扎伤口，守卫叶青向他走来。';
const set = (path: string, value: unknown, op = 'replace') => ({ op, path, value });
const add = (path: string, value: unknown) => set(path, value, 'insert');
const person = add('/NPC/马洛', { 姓名: '马洛', 身份: '巡路民兵' });
const status = set('/NPC/马洛/状态', '左小腿伤口感染');
const bandage = add('/NPC/马洛/物品/-', { 名称: '布条', 数量: 1, 类型: '消耗品', 品级: '白色', 效果: '包扎' });
const weather = set('/世界/天气', '薄雾');
const block = (ops: object[]) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ worldName: '灰石村', turnCount: 1, mvuRepaired: undefined });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it.each([false, true])('同批首建后按姓名补状态和子表，预检不写档不改原文，原生=%s', native => {
  const ops = [person, status, add('/NPC/叶青', { 身份: '守卫' }), bandage,
    set('/stat_data/NPC/叶青/信任', 7), add('/NPC/马洛/记忆/-', { 内容: '守卫抵达。' }), weather];
  const update = block(ops);
  const result = prepareMvuSettlement(story, { update }, '', [], { native, relaxed: !native, strict: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  expect(result.receipt?.checks ?? []).toEqual([]);
  expect(useNpc.getState().npcs).toEqual({});
  result.apply!();
  const { C1, C2 } = useNpc.getState().npcs;
  expect(C1).toMatchObject({ name: '马洛', status: status.value, items: [{ name: '布条', quantity: 1 }] });
  expect(C2).toMatchObject({ name: '叶青', trust: 7 });
  expect(useCharacters.getState().characters.C1.memory?.shortTerm[0].content).toBe('守卫抵达。');
  expect(useMisc.getState().weather).toBe('薄雾');
  expect(block(ops)).toBe(update);
});

const patrol = {
  姓名: '卢卡斯·佩恩', 身份: '港务督查署下城第三检疫区协巡卫', 阶位: '一阶', 等级: 2,
  生物强度: 'T1·兵卒', 阵营: '港务督查署', 编号: '督巡·3-112', 在场: false, 好感度: -30, 关系: 'B1:冷淡',
  位置: '锈潮港·下城第三检疫区·鲸油巷口旧鲸油熬炼厂外', 状态: '无伤',
  外貌: '年轻巡卫，黄铜鸟喙滤毒面具，油布制服，胸前黄铜编号牌，端单发后膛步枪',
  动机: '执行宵禁盘查，防止偷渡者混入',
};
const newcomer = (value: { 姓名: string } & Record<string, unknown>) => add('/NPC/' + value.姓名, value);

it('宽松模式单次提交两名巡卫和三名居民，保留胸牌号码、所属势力、动机、关系及离场状态', () => {
  const { 编号: _badge, ...base } = patrol;
  const names = ['安德烈', '西蒙', '劳拉'];
  const ops = [newcomer(patrol), newcomer({ ...patrol, 姓名: '托马斯', 编号: '督巡·3-047' }),
    ...names.map(姓名 => newcomer({ ...base, 姓名, 身份: '搬运工', 生物强度: 'T0·杂鱼',
      阵营: '港口工会', 关系: 'B1:陌生', 好感度: 0, 动机: '赶在宵禁前回家' }))];
  const code = block(ops);
  const row = { id: 4, role: 'assistant' as const, content: '巡卫查完工牌，三名工人离开了鲸油巷。',
    mvu: { separate: true, code, pending: '新增NPC的字段或编号不正确' } };
  const local = previewLocalRepair({ turn: 1, row, input: '', relaxed: true, strict: true, anchor: buildMvuSnapshot() });
  expect(local.preview.updates).toHaveLength(5);
  expect(local.preview.fixes.join()).toMatch(/当前动机.*所属势力.*胸牌/);
  expect(useNpc.getState().npcs).toEqual({});
  expect(local.commit(row).record.code).toBe(code);
  const all = useNpc.getState().npcs;
  expect(Object.keys(all)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5']);
  expect(all.C1).toMatchObject({ name: patrol.姓名, profession: patrol.身份, realm: '一阶·Lv.2|' + patrol.身份,
    onScene: false, favor: -30, status: '无伤', relations: 'B1:冷淡', motiveNow: patrol.动机,
    appearance5: patrol.外貌, extra: { 位置: patrol.位置, 所属势力: patrol.阵营, 胸牌: patrol.编号 } });
  expect(all.C2.extra.胸牌).toBe('督巡·3-047');
  for (const [i, name] of names.entries()) expect(all['C' + (3 + i)]).toMatchObject({
    name, relations: 'B1:陌生', onScene: false, extra: { 所属势力: '港口工会' }, motiveNow: '赶在宵禁前回家',
  });
  for (const n of Object.values(all)) {
    expect(n.mvuUid).toBeUndefined();
    expect(n.contractorId).toBeFalsy();
  }
});

it('手动严格模式不转写编号，宽松模式拒绝内部编号、伪造绑定、危险文本和冲突描述', () => {
  const verify = (extra: object, relaxed = true) => prepareMvuSettlement(story,
    { update: block([newcomer({ ...patrol, ...extra })]) }, '', [], { relaxed, strict: true });
  expect(verify({}, false).plan.pending).toContain('编号');
  for (const 编号 of ['C1', 'B1', 'G1', 'char_01', 112, '112', '督巡·3-112\n', '督巡·3-112<C1>'])
    expect(verify({ 编号 }).plan.pending).toContain('编号');
  for (const patch of [{ 当前动机: '回家' }, { 附加信息: { 所属势力: '另一势力' } },
    { 附加信息: { 胸牌: '督巡·3-113' } }, { 所属势力: '另一势力' }]) expect(verify(patch).plan.pending).toContain('冲突');
  for (const patch of [{ mvuUid: 'char_01' }, { _编号: 'C1' }, { 附加信息: { 编号: 'C1' } },
    { 动机: '<state/>' }, { 阵营: { 名称: '卫队' } }]) expect(verify(patch).apply).toBeUndefined();
  expect(useNpc.getState().npcs).toEqual({});
});

it.each(['/NPC/马洛', '/新增NPC/-'])('宽松模式首建 %s 保留描述和一条文字记忆，不据此增加技能', path => {
  const card = { 姓名: '马洛', 身份: '巡路民兵', 位置: '车旁', 性格: '谨慎',
    性格详情: '遇到陌生人先观察。', 能力: '会辨认方向。', 记忆: '与守卫在车旁初次见面。',
    附加信息: { 所属势力: '村卫队', 能力: '会辨认方向。' } };
  const update = block([weather, add(path, card)]);
  const result = prepareMvuSettlement(story, { update }, '', [], { relaxed: true, strict: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  expect(result.repairs?.join()).toMatch(/第2条.*文字记忆.*附加信息\/性格详情.*附加信息\/能力/);
  expect(useNpc.getState().npcs).toEqual({});
  result.apply!();
  const actor = useNpc.getState().npcs.C1;
  expect(actor).toMatchObject({ personality: card.性格, extra: {
    位置: card.位置, 所属势力: '村卫队', 性格详情: card.性格详情, 能力: card.能力,
  } });
  const sheet = useCharacters.getState().characters.C1;
  expect(sheet.memory?.shortTerm.map(entry => entry.content)).toEqual([card.记忆]);
  expect(sheet.skills ?? []).toHaveLength(0);
  expect(block([weather, add(path, card)])).toBe(update);
});

it('人物描述只兼容首建且受文本、重复字段和冲突检查约束', () => {
  const run = (extra: object, relaxed = true) => prepareMvuSettlement(story,
    { update: block([newcomer({ 姓名: '马洛', 身份: '巡路民兵', ...extra })]) }, '', [], { relaxed, strict: true });
  expect(run({ 能力: '熟悉草药' }, false).plan.pending).toContain('能力');
  for (const key of ['能力', '性格详情', '记忆']) {
    expect(run({ [key]: '两行\n文字' }).apply).toBeUndefined();
    expect(run({ [key]: '   ' }).apply).toBeUndefined();
  }
  for (const key of ['能力', '性格详情']) {
    expect(run({ [key]: { 名称: '越权' } }).apply).toBeUndefined();
  }
  expect(run({ 能力: '不同文字', 附加信息: { 能力: '原文' } }).plan.pending).toContain('冲突');
  expect(run({ 性格详情: '不同文字', 附加信息: { 性格详情: '原文', 性格补充: '已有' } }).plan.pending).toContain('冲突');
  expect(run({ 记忆: '重复', 新增记忆: [{ 内容: '原文' }] }).plan.pending).toContain('重复');
  expect(run({ 记忆: [{ 内容: '普通数组' }] }).plan.pending).toBeUndefined();
  expect(useNpc.getState().npcs).toEqual({});
});

const badge = { 名称: '六角形旧铜牌', 类型: '重要物品', 品级: '白色', 数量: 1, 已装备: false };
const toby = (item: object) => add('/NPC/托比·维恩', { 姓名: '托比·维恩', 身份: '搬运工', 物品: [item] });

it('第五楼托比旧铜牌按实物入 NPC 背包，后续材料追加不附加功能、不改主角库存', () => {
  const hero = structuredClone(useItems.getState().items);
  const update = block([toby(badge)]);
  const scene = '搬运工托比·维恩向你亮出一枚六角形旧铜牌，随即收回。';
  const first = prepareMvuSettlement(scene, { update }, '', [], { relaxed: true });
  expect(first.plan.pending).toBeUndefined();
  expect(first.issues).toBeUndefined();
  expect(first.repairs?.join()).toMatch(/已装备.*六角形旧铜牌.*未说明/);
  first.apply!();
  const held = () => useNpc.getState().npcs.C1.items;
  expect(held()).toMatchObject([{ id: 'I_C1_01', name: badge.名称, category: '重要物品', gradeDesc: '白色',
    quantity: 1, equipped: false, effect: '未说明' }]);
  const next = block([add('/NPC/C1/物品/-', { 名称: '碎铜块', 类型: '材料', 品级: '白色', 数量: '3' })]);
  const second = prepareMvuSettlement('托比捡走三块碎铜。', { update: next }, '', [], { relaxed: true, strict: true });
  expect(second.plan.pending).toBeUndefined();
  expect(second.issues).toBeUndefined();
  second.apply!();
  expect(held()[1]).toMatchObject({ name: '碎铜块', category: '材料', quantity: 3, equipped: false, effect: '未说明' });
  for (const item of held()) for (const field of ['numeric', 'affix', 'combatStat', 'activeEffect', 'equipSlot'])
    expect(item).not.toHaveProperty(field);
  expect(useItems.getState().items).toEqual(hero);
  expect(block([toby(badge)])).toBe(update);
});

it('物品占位仅限明确的 NPC 实物，不补装备、技能、数量不明、数值加成或伪造归属', () => {
  const attempt = (op: object, relaxed = true) => prepareMvuSettlement(story, { update: block([op]) }, '', [], { relaxed, strict: true });
  expect(attempt(toby(badge), false).plan.pending).toContain('效果');
  for (const patch of [{ 类型: '武器' }, { 类型: '饰品' }, { 类型: '功法' }, { 类型: '消耗品' }, { 数量: undefined },
    { 数量: '1个' }, { 数量: 0 }, { 数量: -1 }, { 已装备: true }, { 槽位: '主手' }, { 词缀: '力量+1' },
    { 属性加成: '体质+3' }, { 数值: {} }, { 持有者: 'B1' }, { 名称: '乐园币' }]) {
    expect(attempt(toby({ ...badge, ...patch })).apply, JSON.stringify(patch)).toBeUndefined();
  }
  const skill = add('/NPC/托比·维恩', { 姓名: '托比·维恩', 身份: '搬运工',
    技能: [{ 名称: '开锁', 类型: '主动', 等级: 'Lv.1', 品级: '普通' }] });
  expect(attempt(skill).apply).toBeUndefined();
  expect(useNpc.getState().npcs).toEqual({});
});

it('宽松模式能收下漏写品级的随身物品，按评分或白色补齐，不覆盖显式品级', () => {
  const item = { 名称: '纱布', 类型: '消耗品', 数量: 1, 效果: '包扎' };
  const update = block([person, status, add('/NPC/马洛/物品/-', item)]);
  const result = prepareMvuSettlement(story, { update }, '', [], { relaxed: true });
  expect(result.issues).toBeUndefined();
  result.apply!();
  expect(useNpc.getState().npcs.C1.items).toMatchObject([{ name: '纱布', gradeDesc: '白色' }]);
  const more = block([add('/NPC/C1/物品/-', { ...item, 名称: '夹板', 评分: 25 }),
    add('/NPC/C1/物品/-', { ...item, 名称: '止痛药', 评分: 25, 品级: '蓝色' })]);
  const second = prepareMvuSettlement(story, { update: more }, '', [], { relaxed: true });
  expect(second.issues).toBeUndefined();
  second.apply!();
  expect(useNpc.getState().npcs.C1.items.map(x => x.gradeDesc)).toEqual(['白色', '绿色', '蓝色']);
});

it('旧版路径经本地预览保持首建与后续项目的原始序号，提交和预览一致', () => {
  const code = block([{ ...person, path: '/新增NPC/-' }, status, bandage, weather]);
  const row = { id: 2, role: 'assistant' as const, content: story, mvu: { separate: true, code, pending: '初次建档失败' } };
  const action = previewLocalRepair({ turn: 1, row, input: '', relaxed: true });
  const { updates, fixes } = action.preview;
  expect(updates).toHaveLength(2);
  expect(updates[0]).toMatch(/^第1条.*\n.*左小腿伤口感染/);
  expect(updates[0]).toContain('布条');
  expect(updates[1]).toMatch(/^第4条/);
  expect(fixes.join()).toMatch(/第2条.*第1条.*第3条.*第1条/);
  expect(action.commit(row).record.code).toBe(code);
  expect(useNpc.getState().npcs.C1.items[0].name).toBe('布条');
});

it('隔离重算按原始序号定位，坏值不能吞掉其他字段或错指行号', () => {
  const original = [person, status, weather];
  let preview: VerifiedPatch | undefined;
  const data = buildMvuSnapshot().data;
  const notes: string[] = [];
  const result = applyMvuPatch(original, data, undefined, notes, { preview: patch => { preview = patch; } }, [1, 5, 8]);
  expect(preview?.indices).toEqual([1, 8]);
  expect(result.新增NPC).toEqual([{ ...person.value as object, 状态: status.value }]);
  expect(notes.join()).toMatch(/第6条.*第2条/);
  expect(person.value).not.toHaveProperty('状态');
  expect(() => applyMvuPatch([person, status, set('/世界/天气', 1, 'bad')], data, undefined, [], {}, [1, 5, 8])).toThrow(/第9条/);
});

it('已有 NPC 的生图提示词沿用生图标签，旧楼未写入组可保留原文校验并重放', () => {
  useNpc.getState().upsertNpc('C3', { name: '马洛', onScene: true, imageTags: 'old' });
  const tags = set('/NPC/C3/生图提示词', 'dark coat, standing guard');
  const ops = [weather, status, tags, add('/NPC/C3/记忆/-', { 内容: '在车旁包扎伤口。' })];
  const code = block(ops);
  const retry = retrySelection({ code, separate: true, issues: [issue(400, '目标路径不存在', '跳过', [1, 2, 3])] }, 0);
  const draft = retry.draft();
  expect(draft).not.toContain('/世界/天气');
  const data = buildMvuSnapshot().data;
  const replay = retry.combine(draft, data);
  expect(() => retry.combine(draft.replace('/NPC/C3/', '/NPC/C4/'), data)).toThrow(/超出所选范围/);
  expect(replay.code).toContain(JSON.stringify(ops));
  const result = prepareMvuSettlement(story, { update: replay.code }, '', [], { separate: true, strict: true });
  expect(result.issues).toBeUndefined();
  expect(result.repairs?.join()).toContain('第3条：NPC 生图提示词按生图标签保存');
  expect(useNpc.getState().npcs.C3.imageTags).toBe('old');
  result.apply!();
  expect(useNpc.getState().npcs.C3).toMatchObject({ imageTags: tags.value, status: status.value });
  expect(useCharacters.getState().characters.C3.memory?.shortTerm).toHaveLength(1);
  expect(useMisc.getState().weather).toBe('薄雾');
});

it('生图别名仅处理人物顶层文本，拒绝锁定、未知路径、越权、冲突和非法值', () => {
  useNpc.getState().upsertNpc('C3', { name: '马洛', onScene: true, imageTags: 'old' });
  const tags = set('/NPC/C3/生图提示词', 'guard');
  const verify = (...ops: object[]) => prepareMvuSettlement(story, { update: block(ops) }, '', [], { strict: true });
  for (const path of ['/NPC/C4/生图提示词', '/NPC/C3/生图提示词/内容', '/NPC/C3/生图提示', '/NPC/C3/_头像提示词'])
    expect(verify({ ...tags, path }).apply).toBeUndefined();
  for (const value of [123, ['guard'], 'a\nb', 'a'.repeat(2049)])
    expect(verify({ ...tags, value }).apply).toBeUndefined();
  const canonical = set('/NPC/马洛/生图标签', 'other');
  for (const rows of [[tags, canonical], [canonical, tags]]) expect(verify(...rows).apply).toBeUndefined();
  expect(verify(tags, { ...canonical, value: tags.value }).apply).toBeDefined();
  const data = buildMvuSnapshot().data;
  expect(() => applyMvuPatch([tags], data, () => {})).toThrow();
  useLocks.getState().lock(lkNpcField('C3', 'imageTags'), 'old');
  for (const path of [tags.path, '/在场NPC/C3/生图提示词', '/stat_data/NPC/马洛/生图提示词'])
    expect(verify(status, { ...tags, path }).plan.pending).toContain('锁定');
  expect(useNpc.getState().npcs.C3.imageTags).toBe('old');
});

it('同批新人物的档案和续写支持生图提示词，拒绝冲突的两种拼写', () => {
  const data = buildMvuSnapshot().data;
  const create = (extra: object) => add('/NPC/马洛', { 身份: '民兵', ...extra });
  const tags = set('/NPC/马洛/生图提示词', 'guard');
  for (const ops of [[create({ 生图提示词: 'guard' })], [person, tags], [create({ 生图标签: 'guard' }), tags]]) {
    const result = applyMvuPatch(ops, data);
    expect(result.新增NPC).toMatchObject([{ 生图标签: 'guard' }]);
    expect(result.新增NPC).not.toHaveProperty('0.生图提示词');
  }
  expect(() => applyMvuPatch([create({ 生图标签: 'old' }), tags], data)).toThrow(/冲突/);
});

it('冲突、抢占编号、歧义或跨人物时不合并，已有角色锁不得绕过', () => {
  const data = buildMvuSnapshot().data;
  for (const rows of [
    [status, person], [person, status, { ...status, value: '无伤' }],
    [person, { ...person, path: '/NPC/-' }, status], [person, set('/NPC/马洛/姓名', '叶青')],
    [person, set('/NPC/马洛/_原卡编号', 'char_4')], [person, set('/NPC/马洛/编号', 'C4')],
    [person, { ...status, path: '/NPC/C1/状态' }], [person, { ...status, extra: true }],
    [person, { ...status, op: 'delta' }], [person, { ...bandage, value: { _私密: '不可写' } }],
  ]) expect(() => applyMvuPatch(rows, data)).toThrow();
  useNpc.getState().upsertNpc('C1', { name: '马洛', onScene: false, status: '旧状态' });
  expect(() => applyMvuPatch([person, status], buildMvuSnapshot().data)).toThrow();
  useNpc.getState().upsertNpc('C1', { onScene: true });
  useLocks.getState().lock(lkNpcField('C1', 'status'), '旧状态');
  const plan = prepareMvuSettlement(story, { update: block([person, status]) }, '', [], { relaxed: true, strict: true });
  expect(plan.apply).toBeUndefined();
  expect(useNpc.getState().npcs.C1.status).toBe('旧状态');
});

const patrolBlade = { 名称: '巡路短刀', 类型: '武器', 品级: '白色', 数量: 1, 效果: '近战', 已装备: true, 槽位: 'weapon:main' };
const fullCard = {
  姓名: '马洛', 身份: '巡路民兵', 类别: '土著', 形态: '人形', HP: 260, _HP上限: 260, EP: 150, _EP上限: 160,
  基础属性: { 力量: 14, 敏捷: 13, 体质: 15, 智力: 16, 魅力: 12, 幸运: 3 }, 物品: [patrolBlade],
  _已建档属性: true, _属性锁定: false, _属性点: 0, _真实属性点: 0, _技能点: 0, _已有小传: false,
  小传: '', 心声: '', _归属世界: '灰石村', 退出队伍: false, _好友: false, _羁绊: false,
  _长期保留: false, _有头像: false, _助战: false, _已发初始装备: true, _锁定: [],
  性格: '谨慎', 性格详情: '先确认环境。', 附加信息: { 性格详情: '说话简短。', 能力: '识路。' },
};

it('入场新人物只略过空锁、空记忆和回显回合，颈饰沿用项链槽，保留客户端回合', () => {
  const charm = { 名称: '通讯颈环', 类型: '饰品', 品级: '白色', 数量: 1, 已装备: true, 槽位: 'accessory:neck', 效果: '通话', _强化等级: 0 };
  const trait = { 名称: '警觉', 品级: 'D', 等级: '觉醒·Lv.1', 效果: '辨别响动', 移除: false, _锁定: [] };
  const value = { ...fullCard, 在场: true, _最近在场回合: 931, _记忆: {}, 物品: { I_1: charm }, 天赋: { 警觉: trait } };
  const update = block([newcomer(value)]);
  const run = (extra: object) => prepareMvuSettlement(story, { update: block([newcomer({ ...value, ...extra })]) },
    '', [], { relaxed: true, strict: true, separate: true });
  for (const unsafe of [{ _最近在场回合: -1 }, { _最近在场回合: '1' }, { _记忆: { core: [] } },
    { 天赋: [{ ...trait, _锁定: ['名称'] }] }, { 物品: [{ ...charm, _强化等级: 3 }] }]) expect(run(unsafe).apply).toBeUndefined();
  const result = run({});
  expect(result.plan.pending).toBeUndefined();
  expect(result.repairs?.join()).toContain('颈饰按项链槽读取');
  result.apply!();
  const actor = useNpc.getState().npcs.C1;
  expect(actor.lastSeenTurn).toBe(1);
  expect(actor.items?.[0]?.name).toBe(charm.名称);
  expect(useCharacters.getState().characters.C1.traits?.[0].name).toBe(trait.名称);
  expect(block([newcomer(value)])).toBe(update);
});

it('仅对原编号下的新增装备接受零强化和空槽回显，只入包，不覆盖旧物品', () => {
  useNpc.getState().upsertNpc('C9', { name: '马洛', onScene: true, worldName: '灰石村', npcTag: '土著' });
  const item = { 名称: '织物护臂', 类型: '防具', 品级: '白色', 效果: '防护', 数量: 1, 已装备: true, 槽位: '',
    标签: ['衣物'], 攻防: '防御力+1', 耐久: '6/8', 评分: '3', 条件加成: false, _强化等级: 0, _有图片: false, 数值: { grade: 1 } };
  const run = (extra: object, relaxed = true) => prepareMvuSettlement(story,
    { update: block([add('/NPC/C9/物品/-', { ...item, ...extra })]) }, '', [], { relaxed, strict: true, separate: true });
  for (const unsafe of [{ _强化等级: 1 }, { _强化等级: '0' }, { _有图片: true }, { 数值: { _强化等级: 0 } }, { 槽位: '不明' }])
    expect(run(unsafe).apply).toBeUndefined();
  expect(run({}, false).apply).toBeUndefined();
  const result = run({});
  expect(result.repairs?.join()).toContain('仅入包');
  result.apply!();
  expect(useNpc.getState().npcs.C9.items).toMatchObject([{ name: item.名称, equipped: false, durability: item.耐久 }]);
});

it.each([true, false])('新档能量按本地上限折算，两段性格均保存，穿戴遵守开关 %s', wear => {
  const before = useSettings.getState().allowAutoEquipNpc;
  useSettings.setState({ allowAutoEquipNpc: wear });
  try {
    const update = block([weather, newcomer(fullCard)]);
    const result = prepareMvuSettlement(story, { update }, '', [], { relaxed: true, strict: true, separate: true });
    expect(result.plan.pending).toBeUndefined();
    expect(result.issues).toBeUndefined();
    expect(result.repairs?.join()).toContain('按 EP 与上限的比例');
    expect(useNpc.getState().npcs).toEqual({});
    result.apply!();
    const actor = useNpc.getState().npcs.C1;
    expect(actor.hp).toBe(actor.maxHp);
    expect(actor.mp).toBe(Math.round(actor.maxMp! * 150 / 160));
    expect(actor.extra).toMatchObject({ ...fullCard.附加信息, 性格补充: fullCard.性格详情 });
    expect(actor.items?.find(x => x.name === patrolBlade.名称)?.equipped).toBe(wear);
    expect(actor.isFriend).toBeFalsy();
    expect(block([weather, newcomer(fullCard)])).toBe(update);
  } finally {
    useSettings.setState({ allowAutoEquipNpc: before });
  }
});

it('仅宽松新建接受一致的显示列，越界能量、锁、积分、空槽矛盾不得静默通过', () => {
  const run = (extra: object, relaxed = true) => prepareMvuSettlement(story,
    { update: block([newcomer({ ...fullCard, ...extra })]) }, '', [], { relaxed, strict: true });
  expect(run({}, false).apply).toBeUndefined();
  expect(run({ EP: 0 }).plan.pending).toBeUndefined();
  expect(run({ 物品: { I_1: patrolBlade } }).plan.pending).toBeUndefined();
  for (const patch of [{ EP: -1 }, { EP: 161 }, { EP: '150' }, { _EP上限: '160' }, { EP_Max: 160 },
    { _技能点: 3 }, { _属性锁定: true }, { _助战: true }, { _好友: true }, { _归属世界: '远方' },
    { _其他: false }, { _锁定: ['姓名'] }, { 退出队伍: true }, { 附加信息: { _属性点: 0 } }])
    expect(run(patch).apply, JSON.stringify(patch)).toBeUndefined();
  for (const change of [{ 槽位: '' }, { 槽位: 'armor:upper' }, { 槽位: '不明' }, { 已装备: false }, { 已装备: 'true' }])
    expect(run({ 物品: [{ ...patrolBlade, ...change }] }).apply, JSON.stringify(change)).toBeUndefined();
  expect(useNpc.getState().npcs).toEqual({});
});
