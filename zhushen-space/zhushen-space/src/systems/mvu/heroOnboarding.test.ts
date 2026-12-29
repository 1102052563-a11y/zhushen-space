import { afterEach, beforeEach, expect, it } from 'vitest';
import { lkCharTrait, lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { usePlayer } from '../../store/playerStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useResource } from '../../store/resourceStore';
import { useOutfits } from '../../store/outfitStore';
import { TurnSettlement } from '../turnSettlement';
import { buildHero, planHero } from './hero';
import { buildCast, planCast } from './cast';
import { profileReview } from './profileReview';
import { buildResources, planResources } from './resources';
import { buildMvuPrompt, parseMvuReply } from './protocol';
import { prepareMvuSettlement } from './narrative';
import { buildMvuSnapshot } from './snapshot';
import { detailSamples } from './loadoutDetails';
import { captureContext, projectMvuContext } from './context';
import { isMvuOpening, validateOpeningProfile } from './openingProfile';
import { talentFields } from './heroFields';
import { repairOpeningClock } from './openingClock';
import { statusClockMinutes } from '../gameClock';
import type { VerifiedPatch } from './protocol';

const summary = '【开局设定】所属乐园：轮回乐园｜年龄：十九｜主角背景：学生';
const hero = () => usePlayer.getState().profile;
const prepare = (changes: Record<string, unknown>, narrative = '') => {
  const { data } = buildHero();
  return planHero(data, { ...data, 主角档案: { ...data.主角档案, ...changes } }, narrative, hero().level);
};
beforeEach(() => {
  useMisc.setState({ turnCount: 1, worldName: '边城', worldTier: '一阶' });
  usePlayer.getState().setProfile({ name: '秋林', background: summary, appearance: '', preParadiseJob: '学生' });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {} });
  useLocks.getState().clearLocks();
});
afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useResource.setState(useResource.getInitialState());
  useOutfits.setState(useOutfits.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  localStorage.clear();
});

const insert = (path: string, value: unknown) => ({ op: 'insert', path, value });
const identity = insert('/主角档案/身份', '契约者');
const bodyType = insert('/主角档案/体型', '人形');
const code = (ops: object[]) => '<UpdateVariable><Analysis>Opening.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const openingFields = [
  ...Object.entries({
    职业: '未转职', 头衔: '无', 竞技场排名: '未上榜', 契约者编号: '000071', 所属乐园: '轮回乐园',
    性别: '男', 种族: '人类', 种族详情: '普通人类，无特殊血统。', 外貌基底: '黑发灰眼，体格清瘦',
    性格: '沉稳', 性格详情: '习惯先观察再做决定。', 生图提示词: 'black hair, grey eyes', 背景: '自幼跟着祖父在港口读书。',
  }).map(([k, v]) => replace('/主角档案/' + k, v)),
  replace('/主角/状态', '一切正常'), replace('/世界/地点', '轮回乐园·大厅'), replace('/世界/时间', '轮回乐园·适应期 00:15'),
  replace('/杂项/轮回历', '轮回乐园·适应期 00:15'),
];
const opening = '# 轮回乐园·开局';
const enter = () => useMisc.setState({ worldName: '', worldTime: '', paradiseTime: '' });
const complete = [replace('/主角/外观', '深灰粗麻布长衫'), replace(identity.path, identity.value),
  replace(bodyType.path, bodyType.value), ...openingFields];

const initial = '轮回历·未知年份·入园日·初始时刻';
const origin = '轮回乐园·适应期 第1日 00:00';
it.each([
  { native: true, separate: true }, { relaxed: true, separate: true },
  { strict: true, separate: true }, { relaxed: true, separate: false },
])('首轮入园时刻同步两钟、经历和修复预览，保留模型原文 %o', policy => {
  enter();
  usePlayer.getState().setProfile({ homeParadise: '轮回乐园', deedLog: [] });
  const ops = complete.map(op => ['/世界/时间', '/杂项/轮回历'].includes(op.path) ? replace(op.path, initial) : op);
  const deed = { 时间: initial, 地点: '轮回乐园·大厅', 描述: '与轮回乐园签订契约，成为一阶契约者。' };
  ops.push(insert('/天赋/-', detailSamples.天赋), insert('/经历/-', deed));
  const raw = code(ops), story = '你与轮回乐园签订契约，站在大厅中。';
  let preview: VerifiedPatch | undefined;
  const ready = prepareMvuSettlement(policy.separate ? story : story + raw, policy.separate ? { update: raw } : {},
    opening, [], { ...policy, preview: patch => { preview = patch; } });
  expect(ready.plan.pending).toBeUndefined();
  expect(useMisc.getState().worldTime).toBe('');
  expect(preview?.operations).toHaveLength(ops.length);
  for (const path of ['/世界/时间', '/杂项/轮回历'])
    expect(preview?.operations[ops.findIndex(op => op.path === path)]).toMatchObject({ path, value: origin });
  expect(preview?.operations.at(-1)).toMatchObject({ value: { ...deed, 时间: origin } });
  expect(code(ops)).toBe(raw);
  ready.apply!();
  expect(useMisc.getState()).toMatchObject({ worldTime: origin, paradiseTime: origin });
  expect(hero().deedLog).toMatchObject([{ time: origin, description: deed.描述 }]);
  expect(statusClockMinutes(origin, origin)).toBe(0);
});

it('开局时间不覆盖已有时钟、异地、冲突、非法时间或重复操作，后续回合继续拒绝初始时刻', () => {
  enter();
  const profile = { 所属乐园: '轮回乐园' };
  const before = { 主角档案: profile, 世界: { 名称: '', 时间: '' }, 杂项: { 轮回历: '' } };
  const after = { 主角档案: profile, 世界: { 名称: '', 时间: initial, 地点: '轮回乐园·大厅' }, 杂项: { 轮回历: initial } };
  const patch: VerifiedPatch = { operations: [
    { op: 'replace', path: '/世界/时间', value: initial }, { op: 'replace', path: '/杂项/轮回历', value: initial },
  ], indices: [17, 19] };
  for (const [old, next, ops] of [
    [{ ...before, 世界: { 时间: origin, 名称: '' } }, after, patch],
    [{ ...before, 杂项: { 轮回历: origin } }, after, patch],
    [before, { ...after, 世界: { ...after.世界, 地点: '边城·大厅' } }, patch],
    [before, { ...after, 杂项: { 轮回历: origin } }, patch],
    [before, after, { operations: [...patch.operations, patch.operations[0]] }],
    [before, after, { operations: patch.operations.slice(1) }],
  ] satisfies [typeof before, typeof after, VerifiedPatch][]) {
    const snapshot = structuredClone([next, ops]);
    const notes: string[] = [];
    repairOpeningClock(old, next, ops, notes);
    expect(notes).toEqual([]);
    expect([next, ops]).toEqual(snapshot);
  }
  for (const value of ['未知', '轮回乐园·适应期 25:99', '轮回历·入园日·时间不详']) {
    const next = { ...after, 世界: { ...after.世界, 时间: value }, 杂项: { 轮回历: value } };
    const ops: VerifiedPatch = { operations: [
      { op: 'replace', path: '/世界/时间', value }, { op: 'replace', path: '/杂项/轮回历', value },
    ] };
    repairOpeningClock(before, next, ops, []);
    expect(next.世界.时间).toBe(value);
  }
  const data = { ...after, 新增经历: [{ 时间: initial }, { 时间: '前一夜' }] };
  repairOpeningClock(before, data, patch, []);
  expect(data.新增经历).toEqual([{ 时间: origin }, { 时间: '前一夜' }]);
  expect(patch.indices).toEqual([17, 19]);
  useMisc.setState({ turnCount: 2 });
  usePlayer.getState().setProfile({ homeParadise: '轮回乐园' });
  const later = prepareMvuSettlement('在大厅等候。', { update: code([
    replace('/世界/时间', initial), replace('/杂项/轮回历', initial), replace('/世界/地点', '轮回乐园·大厅'),
  ]) }, opening, [], { strict: true });
  expect(later.plan.pending).toContain('时间格式');
});

it.each([{ native: true }, { strict: true }])('首轮新店员漏写装备时随主角同轮入档，按首轮标准补足三件 %o', policy => {
  enter();
  const prompt = buildMvuPrompt(buildMvuSnapshot(opening).data, '', { opening: true });
  const example = JSON.parse(prompt.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/)![1])[0].value;
  const npc = { ...example, 身份: '店员', 职业: '店员', 阶位: '一阶·Lv.2|店员', 物品: [] };
  const story = '你进入大厅，乐园显示天赋听潮。店员林川正在查验凭证。';
  const update = code([...complete, insert('/天赋/-', detailSamples.天赋), insert('/NPC/林川', npc)]);
  const mvu = prepareMvuSettlement(story, { update }, opening, [], policy);
  expect(mvu.plan.pending).toBeUndefined();
  expect(useNpc.getState().npcs).toEqual({});
  new TurnSettlement(1).apply(story, 'narrative', { mvu });
  const items = useNpc.getState().npcs.C1.items;
  expect(new Set(items.map(it => it.name)).size).toBe(3);
  expect(items.filter(it => it.equipped)).toHaveLength(3);
  expect(hero().contractorId).toBe('000071');
});

it.each([true, false])('原生宽松首楼按空栏补入身份和体型，保留原文、序号和预检结果，独立=%s', separate => {
  enter();
  useCharacters.getState().addTrait('B1', { name: '听潮', effect: '听出30米内船声', desc: '听出30米内船声', rarity: 'C' });
  const text = '沈砚以契约者身份站在长廊边。';
  const ops = [{ op: 'replace', path: '/主角/外观', value: '深灰粗麻布长衫' }, identity, bodyType,
    ...openingFields, ...['类型', '等级', '描述', '来源', '属性加成', '备注'].map(k =>
      replace('/天赋/听潮/' + k, detailSamples.天赋[k as keyof typeof detailSamples.天赋]))];
  const raw = code(ops);
  const result = prepareMvuSettlement(separate ? text : text + raw, separate ? { update: raw } : {}, '', [], {
    separate, relaxed: true, preview: patch => expect(patch.operations).toEqual(ops.map(op => ({ ...op, op: 'replace' }))),
  });
  expect(result.plan.pending).toBeUndefined();
  expect(result.issues).toBeUndefined();
  expect(result.repairs?.join()).toMatch(/第2条.*身份.*replace.*第3条.*体型.*replace/);
  expect(hero().identity).toBeFalsy();
  new TurnSettlement(1).apply(text, 'narrative', { mvu: result });
  expect(hero()).toMatchObject({ identity: '契约者', bodyType: '人形', appearance: '深灰粗麻布长衫' });
  expect(useMisc.getState().worldTime).toBe('轮回乐园·适应期 00:15');
  expect(code(ops)).toBe(raw);
  expect(profileReview(buildHero().data)).toBe('');
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([{
    name: '听潮', effect: '听出30米内船声', level: '觉醒·Lv.1', source: '守夜时觉醒', note: '暴雨会干扰判断',
  }]);
  expect(result.receipt?.changes.join()).toContain('主角天赋「听潮」更新');
});

it.each([{ native: true }, { relaxed: true, lenient: true }, { strict: true }, { lenient: true }])(
  '首轮不接受空数组、档案漏项、缺天赋或残缺新人，完整后一次写入 %o', policy => {
    enter();
    const run = (ops: object[]) => prepareMvuSettlement('你进入大厅，乐园显示天赋听潮。', { update: code(ops) }, opening, [], policy);
    const all = [...complete, insert('/天赋/-', detailSamples.天赋)];
    for (const [ops, reason] of [
      [[], '初始天赋'], [complete, '初始天赋'],
      [all.filter(op => op.path !== '/主角档案/背景'), '背景'],
      [[...all, insert('/NPC/江遥', { 姓名: '江遥', 身份: '商人' })], '首轮人物档案'],
    ] as const) {
      const failure = run([...ops]);
      expect(failure.plan.pending).toContain(reason);
      expect(failure.apply).toBeUndefined();
    }
    expect(hero().identity).toBeFalsy();
    const ready = run(all);
    expect(ready.plan.pending).toBeUndefined();
    ready.apply!();
    expect(hero().contractorId).toBe('000071');
    expect(hero().background).toBe(summary + '【补充背景】自幼跟着祖父在港口读书。');
    expect(useCharacters.getState().characters.B1.traits).toMatchObject([{
      name: '听潮', rarity: 'C', category: '技巧类', effect: detailSamples.天赋.效果, level: '觉醒·Lv.1',
      desc: detailSamples.天赋.描述, source: '守夜时觉醒', attrBonus: '智力+1', note: '暴雨会干扰判断',
    }]);
  });

it.each([{ native: true }, { relaxed: true, lenient: true }, { strict: true }, { lenient: true }])(
  '首轮只提取原样创角摘要后的入园来历，拒绝空回显、占位及改写 %o', policy => {
    enter();
    const detail = '在渡船上醒来，跟随接引人进入乐园。';
    const run = (background: string) => {
      const ops = complete.map(op => op.path === '/主角档案/背景' ? replace(op.path, background) : op);
      return prepareMvuSettlement('你进入大厅。', { update: code([...ops, insert('/天赋/-', detailSamples.天赋)]) },
        opening, [], policy);
    };
    for (const value of [
      summary, summary + '｜', summary + '｜入园来历：  ', summary + '｜入园来历：未知',
      summary + '【补充背景】无', summary + '会主席｜入园来历：' + detail,
      summary.replace('十九', '二十') + '｜入园来历：' + detail,
      summary + '｜入园来历：' + summary, summary + '【补充背景】【补充背景】' + detail,
    ]) {
      const failure = run(value);
      expect(failure.plan.pending).toContain('/主角档案 缺背景');
      expect(failure.apply).toBeUndefined();
    }
    const merged = summary + '【补充背景】' + detail;
    expect(run(merged).plan.pending).toBeUndefined();
    expect(run(summary + '| 入园来历: ' + detail).plan.pending).toBeUndefined();
    const ready = run(summary + '｜入园来历：' + detail);
    expect(ready.plan.pending).toBeUndefined();
    expect(hero().background).toBe(summary);
    ready.apply!();
    expect(hero().background).toBe(merged);
    expect(profileReview(buildHero().data)).not.toContain('创角摘要');
  });

it('首轮原始背景锁仍有效，补齐背景不代填其他缺项', () => {
  enter();
  const before = buildMvuSnapshot(opening).data;
  const profile = before.主角档案 as Record<string, unknown>;
  const after = { ...before, 主角档案: { ...profile, 背景: summary + '｜入园来历：从渡口醒来。', 体型: '' } };
  expect(() => validateOpeningProfile(before, after)).toThrow(/缺[^；]*体型/);
  useLocks.getState().lock(lkPlayerField('background'));
  const ops = [...complete.filter(op => op.path !== '/主角档案/背景'), insert('/天赋/-', detailSamples.天赋)];
  const run = (...more: object[]) => prepareMvuSettlement('你进入大厅。', { update: code([...ops, ...more]) },
    opening, [], { strict: true });
  expect(run(replace('/主角档案/背景', after.主角档案.背景)).plan.pending).toContain('锁定');
  expect(run().plan.pending).toBeUndefined();
  expect(hero().background).toBe(summary);
});

const talentPath = '/天赋/听潮/等级';
function selectTalent(level?: string) {
  enter();
  useCharacters.getState().addTrait('B1', { name: '听潮', rarity: 'C', category: '技巧类', level,
    effect: '听出三十米内船声', desc: '分辨船声', source: '开局自带' });
}
const talentInfo = [replace('/天赋/听潮/属性加成', '无'), replace('/天赋/听潮/备注', '无')];

it.each([{ native: true, separate: true }, { strict: true, separate: true }, { relaxed: true, strict: true, separate: true },
  { relaxed: true, separate: false }])('首轮已有天赋误填无等级时修正预览和落库，原回复不变 %o', policy => {
  selectTalent();
  const ops = [...complete, replace(talentPath, '无'), ...talentInfo];
  const raw = code(ops), story = '你在大厅看到自己的天赋。';
  let preview: VerifiedPatch | undefined;
  const ready = prepareMvuSettlement(policy.separate ? story : story + raw, policy.separate ? { update: raw } : {},
    opening, [], { ...policy, preview: patch => { preview = patch; } });
  expect(ready.plan.pending).toBeUndefined();
  expect(ready.issues ?? []).toEqual([]);
  expect(preview?.operations[complete.length]).toMatchObject({ path: talentPath, op: 'replace', value: '觉醒·Lv.1' });
  expect((ready.repairs ?? ready.receipt?.checks)?.join()).toContain('首轮天赋等级');
  expect(useCharacters.getState().characters.B1.traits[0].level).toBeFalsy();
  ready.apply!();
  expect(code(ops)).toBe(raw);
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([
    { name: '听潮', level: '觉醒·Lv.1', rarity: 'C', effect: '听出三十米内船声', attrBonus: '无', note: '无' },
  ]);
});

it('开局重算遇到“无”保留创角等级，不放过擅改、重复写入和字段锁', () => {
  selectTalent('觉醒·Lv.3');
  const run = (...ops: object[]) => prepareMvuSettlement('在大厅。', { update: code([...complete, ...talentInfo, ...ops]) },
    opening, [], { relaxed: true, strict: true });
  const none = replace(talentPath, '无');
  expect(run(replace(talentPath, '觉醒·Lv.1')).plan.pending).toContain('应保留创角等级');
  expect(run(replace(talentPath, '觉醒·Lv.2'), none).plan.pending).toContain('等级');
  useLocks.getState().lock(lkCharTrait('B1', '听潮', 'level'));
  expect(run(none).plan.pending).toBeTruthy();
  useLocks.getState().clearLocks();
  const result = run(none);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(useCharacters.getState().characters.B1.traits[0].level).toBe('觉醒·Lv.3');
});

it('首轮新天赋只修正明确填无的等级，其他必填项仍然校验', () => {
  enter();
  const run = (row: object) => prepareMvuSettlement('在大厅。', { update: code([...complete, insert('/天赋/-', row)]) },
    opening, [], { relaxed: true });
  const talent = { ...detailSamples.天赋, 等级: '无' };
  expect(run({ ...talent, 等级: '待定' }).plan.pending).toContain('缺等级');
  expect(run({ ...talent, 品级: '无' }).plan.pending).toContain('缺品级');
  const result = run(talent);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(useCharacters.getState().characters.B1.traits[0].level).toBe('觉醒·Lv.1');
});

it.each(['名称', ...Object.keys(talentFields)])('首轮天赋逐项拒绝缺少%s和占位符', key => {
  enter();
  const before = buildMvuSnapshot(opening).data;
  for (const value of [undefined, '  ', '待定']) {
    expect(() => validateOpeningProfile(before, { ...before, 新增天赋: [{ ...detailSamples.天赋, [key]: value }] })).toThrow(key);
  }
});

it('首轮继承已有条目和原锁，不允许重复发放、删掉天赋或用效果充当描述', () => {
  enter();
  useCharacters.getState().addTrait('B1', { name: '听潮', rarity: 'A', effect: '听出30米内船声', desc: '听出30米内船声' });
  useLocks.getState().lock(lkCharTrait('B1', '听潮', 'note'));
  useLocks.getState().lock(lkPlayerField('gender'));
  const ops = [...complete.filter(op => op.path !== '/主角档案/性别'),
    replace('/天赋/听潮/等级', '觉醒·Lv.1'), replace('/天赋/听潮/类型', '感知类'),
    replace('/天赋/听潮/属性加成', '无'), replace('/天赋/听潮/来源', '开局自带')];
  const run = (...more: object[]) => prepareMvuSettlement('你站在大厅。', { update: code([...ops, ...more]) }, opening, [], { relaxed: true });
  expect(run().plan.pending).toContain('描述');
  expect(run(insert('/天赋/-', detailSamples.天赋)).plan.pending).toContain('重复');
  expect(run(replace('/天赋/听潮/移除', true)).plan.pending).toContain('移除');
  expect(run(replace('/天赋/听潮/品级', 'D')).plan.pending).toContain('保留创角品级');
  const ready = run(replace('/天赋/听潮/描述', '从浪声分辨来船'));
  expect(ready.plan.pending).toBeUndefined();
  ready.apply!();
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([{ name: '听潮', rarity: 'A', attrBonus: '无' }]);
});

it('原生开局不能混用整表和新增队列漏过残缺天赋，无加成天赋不按名称发放属性', () => {
  enter();
  const talent = { ...detailSamples.天赋, 名称: '敏锐听觉', 效果: '可听清30米内脚步声', 描述: '听声辨位', 属性加成: '无' };
  const add = insert('/天赋/-', talent);
  const bad = prepareMvuSettlement('抵达大厅。', { update: code([...complete, replace('/天赋', [{ 名称: '缺项' }]), add]) },
    opening, [], { native: true });
  expect(bad.plan.pending).toContain('主角天赋第1项缺品级');
  const ready = prepareMvuSettlement('抵达大厅。', { update: code([...complete, add]) }, opening);
  expect(ready.plan.pending).toBeUndefined();
  ready.apply!();
  expect(useCharacters.getState().characters.B1.traits).toMatchObject([{ name: '敏锐听觉', attrBonus: '无' }]);
});

it.each(['随正文', '独立更新', '重算', '正文参考'] as const)('首轮%s保留空栏、完整规则和天赋，第二轮恢复精简', phase => {
  enter();
  const base = buildMvuSnapshot();
  const input = '自定义入园对白';
  const policy = { ...captureContext(base.data), budget: 1 };
  const view = projectMvuContext(base, input, '', phase, policy, { json: phase === '独立更新' });
  expect(view.stats.full).toBe(true);
  expect(view.prompt).toContain('【首轮强制建档】');
  expect(view.prompt).toContain('主角缺初始天赋');
  expect(view.prompt).toContain('未指定等级写“觉醒·Lv.1”');
  expect(view.prompt).toContain('首轮 NPC 必填清单');
  expect(view.prompt).not.toContain('未知留空');
  expect(view.data.主角档案).toMatchObject({ 身份: '', 职业: '', 外貌基底: '', 种族详情: '' });
  useMisc.setState({ turnCount: 2 });
  const next = buildMvuSnapshot();
  expect(isMvuOpening(next.data, opening)).toBe(false);
  expect(projectMvuContext(next, input, '', phase).prompt).not.toContain('【首轮强制建档】');
  expect(prepareMvuSettlement('原地休息。', { update: code([]) }, input).plan.pending).toBeUndefined();
});

it('仅修复唯一、可写、空白或完全等值的本轮字段，拒绝跨字段替换和非法体型', () => {
  usePlayer.getState().setProfile({ identity: '契约者', contractorId: '008', personality: '  ' });
  const run = (ops: object[], relaxed = true) =>
    prepareMvuSettlement('登上高台。', { update: code(ops) }, '', [], { relaxed, strict: true });
  expect(run([identity, insert('/主角档案/性格', '冷静'), insert('/主角/外观', '灰衣')]).plan.pending).toBeUndefined();
  expect(run([bodyType], false).plan.pending).toContain('insert');
  for (const ops of [
    [insert(identity.path, '冒险者')], [insert('/主角档案/原职业', '侦察兵')],
    [insert('/主角档案/契约者编号', '008')], [insert('/主角档案/生物强度', 'T1')],
    [insert('/主角档案/未知资料', '甲')], [insert('/主角/姓名', '秋林')], [insert('/主角/等级', 1)],
    [insert(bodyType.path, '不存在')], [insert(bodyType.path, { 类型: '人形' })],
    [{ ...bodyType, op: 'replace', value: '兽形' }, bodyType], [bodyType, bodyType],
    [insert('/主角档案/职业', '法师'), { ...identity, extra: true }],
  ]) expect(run(ops).plan.pending).toBeTruthy();
  useLocks.getState().lock(lkPlayerField('bodyType'));
  useLocks.getState().lock(lkPlayerField('identity'));
  expect(run([bodyType]).plan.pending).toBeTruthy();
  expect(run([identity]).plan.pending).toBeTruthy();
  expect(hero().bodyType).toBeFalsy();
});

it('修复的写入仍按原路径核对并发修改，并保留独立操作', () => {
  usePlayer.getState().setProfile({ identity: '来客' });
  const before = buildMvuSnapshot();
  usePlayer.getState().setProfile({ identity: '' });
  const result = prepareMvuSettlement('抵达哨所。', {
    update: code([identity, { op: 'replace', path: '/世界/天气', value: '晨雾' }]),
    actionData: before.data, actionRules: before.rules,
  }, '', [], { relaxed: true });
  expect(result.issues?.[0].reason).toContain('生成期间变量已改变');
  result.apply!();
  expect(hero().identity).toBe('');
  expect(useMisc.getState().weather).toBe('晨雾');
});

it('开局摘要保留年龄与背景，补录只替换后段，编号保留前导零且写入后标为只读', () => {
  const review = (turn: number) => profileReview({ ...buildHero().data, 主角: { 外观: '' }, 杂项: { _累计回合: turn } });
  expect(review(1)).toContain('创角摘要');
  expect(review(1)).toContain('开局沿用');
  expect(review(1)).toContain('/主角/外观');
  prepare({ 职业: '医师', 身份: '契约者', 烙印等级: 2, 契约者编号: '000058', 背景: '在医馆长大' })();
  expect(hero()).toMatchObject({ background: summary + '【补充背景】在医馆长大', profession: '医师',
    preParadiseJob: '学生', identity: '契约者', brandLevel: '2', contractorId: '000058' });
  expect(buildHero().data.主角档案._锁定).toContain('契约者编号');
  expect(() => prepare({ 契约者编号: '12' })).toThrow();
  prepare({ 背景: '在医馆长大，师从老郎中' })();
  expect(hero().background).toBe(summary + '【补充背景】在医馆长大，师从老郎中');
  expect(review(2)).not.toMatch(/开局沿用|创角摘要/);
});

it.each(['', '机械师'])('世界任务指定的临时岗位不覆盖职业「%s」和契约者身份，其他更新仍生效', profession => {
  usePlayer.getState().setProfile({ profession, identity: '契约者' });
  const job = '三号货栈临时记账学徒';
  prepare({ 职业: job, 身份: job, 头衔: '过磅记录员' }, '任务内容：作为三号货栈的临时记账学徒，你需在外港封锁期内活下来。')();
  expect(hero()).toMatchObject({ profession, identity: '契约者', preParadiseJob: '学生', title: '过磅记录员' });
  expect(buildHero().rules).toContain('不覆盖契约者身份、长期职业或原职业');
});

it.each(['秋林假扮成向导。', '你的临时身份：向导。', '你临时担任向导，跟随车队。'])('临时身份不会转写职业或挤占同轮新取得的身份：%s', line => {
  prepare({ 职业: '向导', 身份: '契约者' }, line)();
  expect(hero()).toMatchObject({ profession: '', identity: '契约者' });
});

it.each([
  ['向导', '韩奎假扮成向导。你完成了正式转职，成为向导。'],
  ['向导', '你临时担任向导。考核通过，你正式转职为向导。'],
  ['向导', '你临时担任向导助理。你正式获得职业向导。'],
  ['临时工', '你正式获得隐藏职业「临时工」。'],
  ['向导', ''],
])('没有同一临时岗位的明确依据时，保留原有职业写入逻辑：%s %s', (job, line) => {
  prepare({ 职业: job }, line)();
  expect(hero().profession).toBe(job);
});

const temporaryJob = '三号货栈临时记账学徒';
const revocation = '职业一栏仍挂着灰石港世界切入时生成的『三号货栈临时记账学徒』衍生表层标识。脱离灰石港封锁区并完成最终清算后，这项临时雇工身份对应的异界契约约束早已终止，仅余一条灰色待归档记录。林远以意识点选解除并注销该衍生临时身份，灰色字样随即敛散清空，职业栏恢复成未转职的空白底框，身上再无老锚头货栈的半点挂靠痕迹。';

it('旧档注销临时岗位并恢复未转职空白时，允许清空职业且不改身份和背景', () => {
  usePlayer.getState().setProfile({ name: '林远', profession: temporaryJob, identity: '契约者' });
  prepare({ 职业: '' }, revocation)();
  expect(hero()).toMatchObject({ profession: '', identity: '契约者', preParadiseJob: '学生', background: summary });
});

it.each([
  ['临时装卸工', revocation],
  ['机械师', revocation.replace(temporaryJob, '机械师')],
  [temporaryJob, revocation.replace('注销', '未注销')],
  [temporaryJob, revocation.replace('注销', '准备注销')],
  [temporaryJob, revocation.replace('注销', '查看')],
  [temporaryJob, revocation.replace('未转职的空白', '原来的职业')],
  [temporaryJob, ''],
])('注销证据不充分不能清空职业 %s', (profession, story) => {
  usePlayer.getState().setProfile({ profession });
  expect(() => prepare({ 职业: '' }, story)).toThrow('职业应为单行文本');
  expect(hero().profession).toBe(profession);
});

it('明确注销仍保留锁、其他字段非空及原值复核', () => {
  usePlayer.getState().setProfile({ profession: temporaryJob, identity: '契约者' });
  expect(() => prepare({ 职业: '  ' }, revocation)).toThrow();
  expect(() => prepare({ 身份: '' }, revocation)).toThrow();
  const apply = prepare({ 职业: '' }, revocation);
  usePlayer.getState().setProfile({ profession: '机械师' });
  expect(apply).toThrow('已改变');
  usePlayer.getState().setProfile({ profession: temporaryJob });
  useLocks.getState().lock(lkPlayerField('profession'));
  expect(() => prepare({ 职业: '' }, revocation)).toThrow('已锁定');
});

it('锁定、占位和提交时玩家修改的内容不能被初次补录覆盖', () => {
  useLocks.getState().lock(lkPlayerField('appearance'));
  expect(profileReview({ ...buildHero().data, 主角: { 外观: '' } })).not.toContain('/主角/外观');
  const apply = prepare({ 职业: '向导' });
  useLocks.getState().lock(lkPlayerField('profession'));
  expect(apply).toThrow('锁定');
  const edit = prepare({ 外貌基底: '灰发' });
  usePlayer.getState().setProfile({ baseAppearance: '黑发', identity: '契约者' });
  expect(edit).toThrow('已改变');
  for (const value of ['未知', 'addNpc(2)', '']) expect(() => prepare({ 身份: value })).toThrow();
  expect(hero().baseAppearance).toBe('黑发');
});

it('开局随从与宠物按原编号补录，区分不可覆盖的身份、职业与物种', () => {
  useNpc.getState().createCompanion({ name: '苏宁', realm: '一阶·Lv.2|青衣使者', profession: '药师', background: '来自边城' });
  useNpc.getState().upsertNpc('G1', { name: '小白', ownerId: 'C1', npcTag: '宠物', profession: '白狐', onScene: true });
  useLocks.getState().lock(lkNpcField('G1', 'items'));
  useLocks.getState().lock(lkNpcField('G1', '种族'));
  const { data } = buildCast('');
  const review = profileReview(data);
  expect(review).toContain('/NPC/C1');
  expect(review).toContain('范例台词');
  expect(review).toContain('/宠物/G1');
  expect(review.split('/宠物/G1')[1].split('。')[0]).not.toMatch(/自述|台词|背包|附加信息\/种族/);
  expect(data.在场NPC).toMatchObject({ C1: { 身份: '青衣使者', 职业: '药师' } });
  expect(data.宠物).toMatchObject({ G1: { 种类: '白狐', 主人: 'C1' } });
  const patch = (value: object[]) => planCast(data, parseMvuReply('<UpdateVariable><Analysis>First.</Analysis><JSONPatch>' +
    JSON.stringify(value) + '</JSONPatch></UpdateVariable>', data), '苏宁喂了小白。');
  const set = (path: string, value: unknown) => ({ op: 'replace', path, value });
  expect(() => patch([set('/在场NPC/C1/身份', '冒名使者')])).toThrow();
  expect(() => patch([set('/宠物/G1/职业', '黑熊')])).toThrow('种类');
  expect(() => patch([set('/宠物/G1/附加信息/种族', '灵狐')])).toThrow('附加字段不可用');
  patch([set('/在场NPC/C1/阶位', '一阶·Lv.3|冒名使者'),
    set('/在场NPC/C1/年龄', 21), set('/在场NPC/C1/自述', '我在边城行医。'),
    set('/在场NPC/C1/附加信息/所属势力', '青衣堂'),
    set('/在场NPC/C1/范例台词', '先把手伸出来。'), set('/在场NPC/C1/原则底线', '先救伤者'),
    set('/宠物/G1/常驻外貌', '雪白绒毛')])();
  expect(useNpc.getState().npcs.C1).toMatchObject({ age: '21', realm: '一阶·Lv.3|青衣使者', profession: '药师',
    npcTag: '随从', extra: { 所属势力: '青衣堂' } });
  expect(buildCast('').data.在场NPC).toMatchObject({ C1: { 身份: '青衣使者' } });
  expect(useNpc.getState().npcs.G1).toMatchObject({ ownerId: 'C1', baseAppearance: '雪白绒毛' });
  const nextReview = profileReview(buildCast('').data);
  expect(nextReview).toMatch(/\/NPC\/C1[^。]*小传/);
  expect(nextReview).not.toContain('新增小传');
});

it('新召唤物按原卡比例建档，专属持有物和技能保留，不能伪造内部比例', () => {
  const { data } = buildCast('');
  const pet = { 名称: '青羽', 主人: 'B1', 人物类型: '召唤物', 种类: '鹰', 形态: '兽形',
    位阶: '一阶', 等级: 2, 外观与性格: '外观：青羽金瞳；性格：警觉', HP_Cur: 50, HP_Max: 100,
    技能: { 俯冲: { 效果: '迅速下落' } }, 物品栏: { 兽粮: { 数量: 2, 效果: '补充体力' } } };
  const plan = (entry: object) => planCast(data, { ...data, 新增宠物: [entry] }, '你召唤了青羽。');
  expect(() => plan({ ...pet, 体力比例: 1 })).toThrow();
  expect(() => plan({ ...pet, 主人: 'C999' })).toThrow();
  plan(pet)();
  const n = useNpc.getState().npcs.G1;
  expect(n).toMatchObject({ ownerId: 'B1', npcTag: '召唤物', appearanceDetail: '青羽金瞳', personality: '警觉',
    profession: '鹰', items: [{ name: '兽粮', quantity: 2 }] });
  expect(n.hp).toBe(Math.round(n.maxHp! / 2));
  expect(useCharacters.getState().characters.G1.skills[0].name).toBe('俯冲');
});

it('开局资源独立于衣柜，能量条更新不覆盖玩家中途手改', () => {
  useResource.setState({ resources: [{ id: 'focus', name: '专注', cur: 9, max: 50 }] });
  const dress = useOutfits.getState().addOutfit('B1', { name: '白袍', desc: '', tags: '', imageTags: '' });
  const { data, rules } = buildResources();
  expect(data).not.toHaveProperty('穿搭');
  expect(rules).not.toMatch(/穿搭|衣柜/);
  const next = structuredClone(data);
  next.能量条.focus.当前值 = 7;
  const apply = planResources(data, next);
  useOutfits.getState().removeOutfit('B1', dress);
  apply();
  expect(useResource.getState().resources[0].cur).toBe(7);
  const again = planResources(next, data);
  useResource.getState().setCur('focus', 15);
  expect(again).toThrow('能量条已变更');
  expect(useResource.getState().resources[0].cur).toBe(15);
});
