import { afterEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useCharacters } from '../../store/characterStore';
import { useFaction } from '../../store/factionStore';
import { useOutfits } from '../../store/outfitStore';
import { useVariableMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { previewLocalRepair } from './localRepair';
import { buildMvuSnapshot } from './snapshot';
import { previewMvuContext, captureContext, contextForMacros, projectMvuContext } from './context';
import { splitMvuRequest } from './request';
import { applyMvuPatch, formatMvuMacro, publicMvuData } from './protocol';
import { insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { retrySelection } from './moduleRetry';
import { replayRules } from './replayRules';
import { issue } from './settlementGroups';

const removed = ['万族','领地','冒险团','剧情弧','原著路线','经济','传闻','世界事件','世界历','穿搭','世界声誉','成就'];
const visible = ['主角','世界','物品','自定义变量','主角档案','基础属性','经历',
  '限时状态','装备','技能','天赋','称号','NPC','宠物','_离场NPC','能量条','任务','杂项','交易事件'];
const input = '查看' + removed.join('、');
const code = (patch: object[]) => '<UpdateVariable><Analysis>Check.</Analysis><JSONPatch>' +
  JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
const original = [useMisc, useNpc, useOutfits, useCharacters, useFaction, useVariableMode].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
afterEach(() => original.forEach(restore => restore()));

function activities() {
  useMisc.setState({ worldName: '雪山', turnCount: 2 });
  useFaction.getState().upsertFaction('F1', { name: '琉璃卫队', worldName: '雪山', inCurrentWorld: true, goal: '保护宫殿' });
  useFaction.getState().upsertFaction('F2', { name: '星月商团', worldName: '雪山', inCurrentWorld: true, goal: '开拓商路' });
  useCharacters.getState().addSubProfession('B1', { name: '制茶师', category: '制造', tier: '新手', recipeLabel: '茶谱',
    desc: '茶艺', effect: '制茶', recipes: [] });
  useCharacters.getState().addRecipe('B1', '制茶师', { id: 'R1', name: '雪茶', progress: 10, tier: '熟练',
    materials: '茶叶', output: '微凉', desc: '好喝' });
}

it('平时没有职业和势力，联合、独立、重算和宏都只看本轮涉及的资料', () => {
  activities();
  const action = '在客栈歇脚';
  const active = '琉璃卫队请我冲泡雪茶';
  const base = buildMvuSnapshot(action);
  const before = structuredClone(base.data);
  for (const budget of [0, 2200]) {
    const policy = { ...captureContext(base.data), budget };
    const quiet = projectMvuContext(base, action, '', '随正文', policy);
    expect(quiet.prompt).not.toMatch(/星月商团|琉璃卫队|制茶师|雪茶|^ {0,2}(副职业|势力|_势力归档):/m);
    expect(quiet.data).not.toHaveProperty('副职业');
    expect(quiet.data).not.toHaveProperty('势力');
    for (const view of [projectMvuContext(base, active, '', '随正文', policy),
      projectMvuContext(base, action, active, '独立更新', policy), projectMvuContext(base, action, active, '重算', policy)]) {
      expect(view.data).toMatchObject({ 势力: { F1: { 名称: '琉璃卫队' } }, 副职业: { 制茶师: { 配方: { 雪茶: {} } } } });
      expect(view.prompt).not.toMatch(/星月商团|开拓商路/);
      expect(view.prompt).toContain('  副职业:\n    type:');
      expect(view.prompt).toContain('  势力:\n    type:');
    }
  }
  expect(formatMvuMacro(contextForMacros(base, action), 'stat_data.势力.F1.名称')).toBe('');
  expect(formatMvuMacro(contextForMacros(base, active), 'stat_data.势力.F1.名称')).toBe('琉璃卫队');
  expect(base.data).toEqual(before);
});

it('未发送的档案不能猜号修改，独立更新可按本轮正文唤醒原档', () => {
  activities();
  const action = '去客栈休息';
  const text = '琉璃卫队改为守桥，并请我冲泡雪茶。';
  const rows = [{ role: 'system' as const, content: '故事' }, { role: 'user' as const, content: action }];
  const updates = [
    { op: 'replace', path: '/势力/F1/目标', value: '守桥' },
    { op: 'replace', path: '/副职业/制茶师/配方/雪茶/基础增量', value: 5 },
  ];
  const joint = splitMvuRequest(insertMvuPrompt(rows, action), action);
  for (const op of updates) {
    const result = prepareMvuSettlement(text + code([op]), joint.mvuOriginal!, action, [], { strict: true });
    expect(result.plan.pending).toContain('未列在本轮变量表中');
  }
  const split = splitMvuRequest(insertMvuPrompt(rows, action, true), action, []);
  const source = { ...split.mvuOriginal, update: code(updates) };
  const result = prepareMvuSettlement(text, source, action, [], { strict: true });
  expect(result.plan.pending).toBeUndefined();
  expect(result.apply).toBeDefined();
  result.apply!();
  expect(useFaction.getState().factions.F1.goal).toBe('守桥');
  expect(useFaction.getState().factions.F2.goal).toBe('开拓商路');
  expect(useCharacters.getState().characters.B1.subProfessions![0].recipes![0].progress).toBe(15);
});

it.each([true, false])('本地原码与人工修正都不能猜号修改未发送的势力或副职业，独立=%s', separate => {
  activities();
  useVariableMode.setState({ mode: 'mvu' });
  const input = '在客栈歇脚';
  const content = separate ? '在客栈休息。' : '琉璃卫队请我冲泡雪茶。';
  const rows = [{ role: 'system' as const, content: '故事' }, { role: 'user' as const, content: input }];
  const source = splitMvuRequest(insertMvuPrompt(rows, input, separate), input, separate ? [] : undefined).mvuOriginal!;
  for (const op of [
    { op: 'replace', path: '/势力/F1/目标', value: '守桥' },
    { op: 'replace', path: '/副职业/制茶师/配方/雪茶/基础增量', value: 5 },
  ]) {
    const update = code([op]);
    const result = prepareMvuSettlement(separate ? content : content + update,
      separate ? { ...source, update } : source, input);
    expect(result.plan.pending).toContain('未列在本轮变量表中');
    const row: ChatMessage = { id: 4, role: 'assistant', content,
      mvu: { code: update, pending: result.plan.pending, separate, issues: result.issues } };
    const attempt = { turn: 2, row, input, anchor: result.before };
    expect(() => previewLocalRepair(attempt)).toThrow('未列在本轮变量表中');
    expect(() => previewLocalRepair({ ...attempt, code: update.replace('Check.', 'Fixed.') }))
      .toThrow('未列在本轮变量表中');
  }
  expect(useFaction.getState().factions.F1.goal).toBe('保护宫殿');
  expect(useCharacters.getState().characters.B1.subProfessions![0].recipes![0].progress).toBe(10);
});

it.each([true, false])('匹配上轮近况或独立正文唤醒的条目仍可本地修复，独立=%s', separate => {
  activities();
  useVariableMode.setState({ mode: 'mvu' });
  const input = '再做一份';
  const scene = '琉璃卫队请我冲泡雪茶。';
  const content = separate ? scene : '又做好了一份。';
  const rows = [{ role: 'system' as const, content: '故事' }, { role: 'user' as const, content: input }];
  const source = splitMvuRequest(insertMvuPrompt(rows, input, separate), input,
    separate ? [] : undefined, separate ? '' : scene).mvuOriginal!;
  const update = code([
    { op: 'replace', path: '/势力/琉璃卫队/目标', value: '守桥' },
    { op: 'replace', path: '/副职业/制茶师/配方/雪茶/基础增量', value: 5 },
  ]);
  const result = prepareMvuSettlement(separate ? content : content + update,
    separate ? { ...source, update } : source, input);
  expect(result.issues).toBeUndefined();
  const row: ChatMessage = { id: 4, role: 'assistant', content,
    mvu: { code: update, pending: '旧版解析失败', separate } };
  const action = previewLocalRepair({ turn: 2, row, input, anchor: result.before });
  expect(action.sameBaseline).toBe(true);
  expect(action.preview.updates).toHaveLength(2);
});

it('完整、精简、独立、预览都只保留指定分组，点名不能使已移除模块回流', () => {
  useMisc.setState({ worldName: '雪山', turnCount: 111 });
  useOutfits.getState().addOutfit('B1', { name: '特别衣柜标识', desc: '', tags: '', imageTags: '' });
  useNpc.getState().upsertNpc('C1', { name: '张林', onScene: true, partyMember: true, isFriend: true, partyWorld: '雪山' });
  useNpc.getState().upsertNpc('G1', { name: '白狐', onScene: true, npcTag: '宠物', ownerId: 'B1' });
  const base = buildMvuSnapshot(input);
  const context = captureContext(base.data);
  expect(Object.keys(publicMvuData(previewMvuContext(input).data)).sort()).toEqual([...visible,'_精简说明'].sort());
  for (const group of removed) {
    expect(base.data).not.toHaveProperty(group);
    expect(base.data).not.toHaveProperty('新增' + group);
    expect(formatMvuMacro(base.data, 'stat_data.' + group)).toBe('');
  }
  for (const p of [renderMvu(base), renderMvu(base, true), previewMvuContext(input).prompt,
    projectMvuContext(base, input, input, '重算', { ...context, budget: 2000 }).prompt]) {
    const data = load(p.split('<status_current_variable>\n')[1].split('\n</status_current_variable>')[0]) as Record<string, unknown>;
    for (const k of visible) expect(Object.hasOwn(data,k)).toBe(true);
    for (const k of [...removed,'返场NPC','势力','_势力归档','副职业']) expect(p).not.toMatch(new RegExp('^ {0,2}(新增)?' + k + ':', 'm'));
    expect(data).toMatchObject({ NPC: { C1: { _好友: true } }, 宠物: { G1: { 主人: 'B1' } }, 交易事件: [] });
    expect(p).not.toMatch(/_队友:|_队伍世界:|_纪念英灵:|特别衣柜标识|\/穿搭\/|来源事件/);
  }
});

it('旧档重算不公开已移除的字段，允许同名自定义变量和人名，不改动原快照', () => {
  const before = buildMvuSnapshot();
  const old = { ...before.data, 在场NPC: { C1: { 姓名: '万族', _队友: true, _好友: true } },
    主角经历: [{ 描述: '路过小摊' }, { 描述: '晋升二阶' }], 成就: {}, 新增成就: [], 世界声誉: {}, 穿搭: { B1: {} }, 传闻: {}, 新增传闻: [], 自定义变量: { 传闻: '保留' } };
  const rules = replayRules(before.rules + '\n  传闻:\n    type: object\n  穿搭:\n    type: object');
  expect(rules).toBe(before.rules);
  const view = publicMvuData(old);
  expect(view.NPC).toEqual({ C1: { 姓名: '万族', _好友: true } });
  expect(view.经历).toEqual([{ 描述: '晋升二阶' }]);
  for (const k of ['世界声誉', '成就', '返场NPC', '传闻']) expect(view).not.toHaveProperty(k);
  expect(view).not.toHaveProperty('新增传闻');
  expect(view).not.toHaveProperty('穿搭');
  expect(old.在场NPC.C1._队友).toBe(true);
  expect(formatMvuMacro(old,'stat_data.自定义变量.传闻')).toBe('保留');
  expect(formatMvuMacro(old,'stat_data.在场NPC.C1._队友')).toBe('');
  expect(applyMvuPatch([{ op:'replace', path:'/自定义变量/传闻', value:'新值' }],old).自定义变量).toEqual({ 传闻:'新值' });
  expect(() => applyMvuPatch([{ op:'move', from:'/传闻', to:'/世界/天气' }],old)).toThrow('精简版');
});

it.each([...removed.map(group => '/stat_data/' + group + '/名称'), '/新增传闻/-', '/新增世界历/-', '/新增世界事件/-', '/新增成就/-'])(
  '旧路径 %s 不能写入或重试，不影响独立的天气更新', path => {
    const op = { op:'insert', path, value:'旧值' };
    const ops = [op, { op:'replace', path:'/世界/天气', value:'小雨' }];
    const update = code(ops);
    expect(() => retrySelection({ code: update, issues: [issue(110, '误写', '跳过', [0])] }, 0)).toThrow('精简版');
    expect(prepareMvuSettlement('小雨。',{ update },'',[],{ strict:true }).apply).toBeUndefined();
    const result = prepareMvuSettlement('小雨。',{ update });
    expect(result.issues).toMatchObject([{ level: '跳过', indices: [0] }]);
    expect(result.apply).toBeDefined();
    result.apply!();
    expect(useMisc.getState().weather).toBe('小雨');
  });
