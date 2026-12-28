import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object, type Row } from './contextRows';
import { formatMvuVariable } from './protocol';
import { buildMvuSnapshot } from './snapshot';
import { splitMvuRequest } from './request';
import { insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { TurnSettlement } from '../turnSettlement';

const stores = [useSettings, useNpc, useCharacters, useMisc].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const actor = (view: Row, id = 'C1') => object(object(view.在场NPC)[id]);
const add = useNpc.getState().upsertNpc;
const speak = '我向云禾问好。';
const example = '"path":"/NPC/林川"';
const setup = () => {
  add('C1', { name: '云禾', profession: '店员', onScene: true, background: '旧铺传承', shortGoal: '重开分店', extra: { 位置: '柜台' } });
  add('C2', { name: '蓝月', profession: '村民', npcTag: '土著', onScene: true, background: '南方来客', shortGoal: '探望亲友' });
  add('C3', { name: '楚山', profession: '守卫', onScene: true, background: '城门守将' });
  useCharacters.getState().addSkill('C1', { id: 'S_C1_01', name: '识货', desc: '', effect: '鉴别矿石纯度', level: 'Lv.1' });
  return buildMvuSnapshot(speak);
};
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext() });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useMisc.setState({ turnCount: 0, tasks: [] });
});
afterEach(() => stores.forEach(reset => reset()));

it.each([0, 1])('日常按身份选择资料，明确查询和战斗可还原，预算 %i', budget => {
  const base = setup(), saved = structuredClone(base.data);
  const policy = { ...captureContext(base.data), budget };
  const view = (input: string, story = '') => projectMvuContext(base, input, story, '独立更新', policy, { json: true });
  const day = view(speak);
  expect(day.prompt).toContain('{"更新":[');
  expect(day.prompt).not.toMatch(/旧铺传承|重开分店|南方来客|鉴别矿石纯度|\/NPC\/C[12] (?:缺|尚无)/);
  expect(actor(day.data)).toMatchObject({ 姓名: '云禾', 附加信息: { 位置: '柜台' }, 技能: { S_C1_01: { 名称: '识货' } } });
  expect(actor(day.data, 'C2')).toMatchObject({ 短期目标: '探望亲友' });
  expect(actor(view('查阅云禾的档案').data).背景).toBe('旧铺传承');
  expect(view('查看云禾的技能').prompt).toContain('鉴别矿石纯度');
  expect(view('查看云禾的技能').prompt).not.toContain('旧铺传承');
  expect(view(speak, '突然遭遇敌人，进入战斗。').prompt).toContain('鉴别矿石纯度');
  expect(view('战斗结束，回到营地。').prompt).not.toContain('鉴别矿石纯度');
  expect(base.data).toEqual(saved);
});

it('两项开关互相独立，正文和变量宏保持一致，原档仍在', () => {
  const base = setup();
  const macros = contextForMacros(base, speak);
  expect(formatMvuVariable(macros, 'stat_data.NPC.C1.技能.S_C1_01.效果')).toBe('');
  expect(projectMvuContext(base, speak, '', '正文参考').data).toEqual(macros);
  expect(actor(macros, 'C3').背景).toBe('城门守将');
  useSettings.getState().setMvuContext({ compactNpcLoadout: false });
  const rich = projectMvuContext(base, speak, '', '随正文');
  expect(rich.prompt).toContain('鉴别矿石纯度');
  expect(rich.prompt).not.toContain('旧铺传承');
  useSettings.getState().setMvuContext({ compactNpcLoadout: true, tieredNpcs: false });
  const legacy = projectMvuContext(base, speak, '', '随正文');
  expect(legacy.prompt).not.toContain('鉴别矿石纯度');
  expect(legacy.prompt).toContain('旧铺传承');
  expect(legacy.prompt).not.toContain('不凑数量');
  expect(actor(base.data).背景).toBe('旧铺传承');
});

it('不依赖结算后的人际关系和任务状态，按行动前的队友标记和当前任务决定是否保留档案', () => {
  setup();
  add('C1', { partyMember: true });
  const base = buildMvuSnapshot(speak);
  const current = { ...base, data: { ...base.data, 任务: { T1: { 描述: '找到蓝月并索取证物', 状态: '进行中' } } } };
  const before = captureContext(current.data);
  add('C1', { partyMember: false });
  const view = projectMvuContext(current, speak, '', '独立更新', before);
  expect(actor(view.data).背景).toBe('旧铺传承');
  expect(actor(view.data, 'C2').背景).toBe('南方来客');
  expect(view.prompt).not.toContain('_队友:');
});

it('新服务人员使用简短说明，主要人物和纠错保留分级完整模板', () => {
  const base = buildMvuSnapshot('');
  const policy = captureContext(base.data);
  const project = (story: string, restoreRules = false) =>
    projectMvuContext(base, '等候', story, '独立更新', policy, { restoreRules }).prompt;
  const shop = '一名陌生店员走上前来，自称云禾。';
  expect(project(shop)).toContain('不凑数量');
  expect(project(shop)).not.toContain(example);
  for (const prompt of [project(shop, true), project('新人物登场，自称楚山，是守卫。')]) {
    expect(prompt).toContain('数量要求仅用于核心及主要人物');
    expect(prompt).toContain(example);
    expect(prompt).not.toContain('每名新 NPC 至少');
  }
});

it('恢复旧技能详情也不向模型或宏暴露战斗脚本，保留资源条件和原始数值', () => {
  const numeric = { grade: 1, combat: { effects: ['保密脚本'] }, basis: { hidden: true }, resCost: { id: 'rage', amount: 3 } };
  const data = { 在场NPC: { C1: { 技能: { S1: { 名称: '横扫', _数值: numeric } } } } };
  const text = formatMvuVariable(data, 'stat_data');
  expect(text).not.toMatch(/保密脚本|combat:|basis:/);
  expect(text).toContain('rage');
  expect(formatMvuVariable(data, 'stat_data.NPC.C1.技能.S1._数值.combat')).toBe('');
  expect(numeric.combat.effects).toEqual(['保密脚本']);
});

it('实际回合提交只给店员一份材料，不虚构装备和技能，保留后续写入路径', () => {
  const input = '新店员自称云禾。';
  const story = '云禾在柜台展示一块铁矿。';
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input);
  const request = splitMvuRequest(messages, input);
  const ops = [{ op: 'insert', path: '/NPC/云禾', value: { 姓名: '云禾', 身份: '店员',
    物品: [{ 名称: '铁矿', 品级: '白色', 类型: '材料', 效果: '可冶炼铁锭' }] } }];
  const result = prepareMvuSettlement(story + '<UpdateVariable><Analysis>New.</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', request.mvuOriginal!, input);
  expect(result.plan.pending).toBeUndefined();
  new TurnSettlement(1).apply(story, 'narrative', { mvu: result });
  const person = Object.values(useNpc.getState().npcs).find(n => n.name === '云禾')!;
  expect(person.items?.map(i => i.name)).toEqual(['铁矿']);
  expect(useCharacters.getState().characters[person.id]?.skills ?? []).toEqual([]);
  expect(useCharacters.getState().characters[person.id]?.traits ?? []).toEqual([]);
  const base = buildMvuSnapshot(speak);
  expect(projectMvuContext(base, speak, '', '随正文').prompt).not.toContain('可冶炼铁锭');
  expect(projectMvuContext(base, '查看云禾的物品', '', '随正文').prompt).toContain('可冶炼铁锭');
});
