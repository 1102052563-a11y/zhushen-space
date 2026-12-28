import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useSettings } from '../../store/settingsStore';
import { useNpc } from '../../store/npcStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object, type Row } from './contextRows';
import { compactNpcFields } from './npcFieldView';
import { formatMvuMacro, formatMvuVariable } from './protocol';
import { profileReview } from './profileReview';
import { buildMvuSnapshot } from './snapshot';
import { insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { splitMvuRequest } from './request';

const original = [useSettings, useNpc, useMisc, useLocks, useCharacters].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
const input = '我与白榆交谈。';
const actor = (data: Row) => object(object(data.在场NPC).C1);
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const table = (text: string) => object(load(text.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0]));
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext() });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useMisc.setState({ turnCount: 2, tasks: [] });
  useLocks.getState().clearLocks();
  useNpc.getState().upsertNpc('C1', { name: '白榆', profession: '守卫', onScene: true, extra: { 自定义: '' } });
  useNpc.getState().upsertNpc('G1', { name: '白狐', profession: '狐狸', ownerId: 'B1', npcTag: '宠物', onScene: true });
});
afterEach(() => original.forEach(reset => reset()));

it.each([0, 1])('仅处理在场角色，保留空表、写入口、锁、零值和行动前查询，预算 %i', budget => {
  useLocks.getState().lock(lkNpcField('C1', 'personality'));
  useLocks.getState().lock(lkNpcField('C1', '位置'));
  const base = buildMvuSnapshot(input), saved = structuredClone(base.data);
  const policy = { ...captureContext(base.data), budget };
  const fourth = projectMvuContext(base, input, '', '随正文',
    { ...policy, options: { ...policy.options, compactNpcFields: false } });
  const day = projectMvuContext(base, input, '', '随正文', policy);
  expect(day.stats.sent).toBeLessThan(fourth.stats.sent);
  expect(day.stats.original).toBe(fourth.stats.original);
  expect(Object.values(day.stats.sections).reduce((sum, value) => sum + value, 0)).toBe(day.prompt.length);
  const visible = table(day.prompt);
  expect(visible).toMatchObject({ NPC: { C1: {
    物品: {}, 技能: {}, 天赋: {}, 称号: {}, 限时状态: {}, 经历: [], 记忆: [],
    性格: '', 好感度: 0, 战斗中: false, 附加信息: { 位置: '', 自定义: '' },
    _锁定: expect.arrayContaining(['性格', '附加信息/位置']),
  } } });
  expect(actor(day.data)).not.toHaveProperty('当前动机');
  expect(object(day.data.宠物).G1).not.toHaveProperty('当前动机');
  expect(day.prompt).toContain(profileReview(fourth.data));
  expect(day.prompt).toContain('有新事实时按原路径逐项 replace');
  for (const group of ['主角', '主角档案', '物品', '技能', '基础属性', '自定义变量'])
    expect(visible[group]).toEqual(table(fourth.prompt)[group]);
  expect(base.data).toEqual(saved);
});

it('只合并相同效果、编号和只读数值，独立倍率、不同描述和资源条件保留', () => {
  const raw = {
    在场NPC: { C1: { 在场: true,
      背包: { I1: { _编号: 'I1', 数量: 0, 已装备: false, 槽位: '', 效果: '挡风', 简介: '挡风', 外观: '',
        数值: { grade: 3, statLines: ['敏捷+1'] }, _数值: { grade: 3, statLines: ['敏捷+1'], affix: '夜行', combat: { secret: true } } } },
      技能: { S1: { _编号: '原名', 效果: '破甲', 描述: '破甲两秒', 数值: { grade: 1, summonProfile: { count: 2 } },
        _数值: { grade: 2, summonProfile: { count: 2 }, resGate: { id: '门槛', amount: 0 } } } },
      天赋: { 灵敏: { 效果: '明察', 描述: '明察', _锁定: ['描述'], 移除: false } },
      限时状态: { D1: { _编号: 'D1', 时长: '3回合', _开始回合: 0, _持续回合: 3, _战斗修正: { 倍率: 1 },
        效果: '减速', 描述: '减速', 属性加成: { 力量: 0 }, 解除: false } },
    } },
    宠物: { G2: { 在场: false, 种类: '黑猫', 阶位: '' } },
    自定义变量: { NPC: { 姓名: '', _数值: {} } },
  };
  const copy = structuredClone(raw), view = compactNpcFields(raw);
  const result = actor(view);
  expect(object(result.背包).I1).toEqual({ 数量: 0, 已装备: false, 槽位: '', 效果: '挡风',
    数值: { grade: 3, statLines: ['敏捷+1'] }, _数值: { affix: '夜行' } });
  expect(object(result.技能).S1).toEqual({ ...raw.在场NPC.C1.技能.S1, _数值: { grade: 2, resGate: { id: '门槛', amount: 0 } } });
  expect(result.天赋).toEqual(raw.在场NPC.C1.天赋);
  expect(object(result.限时状态).D1).toEqual({ 时长: '3回合', _开始回合: 0, _持续回合: 3, _战斗修正: { 倍率: 1 },
    效果: '减速', 属性加成: { 力量: 0 }, 解除: false });
  expect(view.自定义变量).toEqual(raw.自定义变量);
  expect(view.宠物).toEqual(raw.宠物);
  expect(raw).toEqual(copy);
  expect(formatMvuMacro(view, 'stat_data.在场NPC.C1.背包.I1.简介')).toBe('挡风');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1._数值.grade')).toBe('3');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1._数值.combat')).toBe('');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1')).not.toContain('简介');
});

it('精确比较量化指标，保留不同伤害、目标数、资源门槛和不同单位', () => {
  const raw = { 宠物: { G1: { 在场: true, 技能: { S1: {
    伤害: '120%', 属性加成: '力量+10', 数值: { maxTargets: 2 },
    _数值: { combat: { secret: true }, resCost: { id: '怒气', amount: 0 }, resGate: { id: '专注', amount: 5 },
      mvu: { metrics: [
        { label: '目标上限', value: '2 名' }, { label: '目标上限', value: '2 组' },
        { label: '每段伤害', value: '110%' }, { label: '力量', value: '+1' }, { label: '力量', value: '+10' },
      ] } },
  } } } } };
  const text = formatMvuVariable(compactNpcFields(raw), 'stat_data.宠物');
  expect(text).toContain('目标上限 2 组，每段伤害 110%，力量 +1');
  expect(text).toContain('maxTargets: 2');
  expect(text).toContain('怒气');
  expect(text).toContain('专注');
  expect(text).not.toMatch(/目标上限 2 名|力量 \+10|secret|combat:/);
});

it.each([false, true])('按原路径首次写入档案、位置与宠物物品，锁定字段不可绕过，独立更新 %s', separate => {
  useLocks.getState().lock(lkNpcField('C1', 'personality'));
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, separate);
  const request = splitMvuRequest(messages, input, separate ? [useSettings.getState().api] : undefined);
  const source = request.mvuOriginal!;
  expect(source.prompt).toBe(renderMvu({ ...buildMvuSnapshot(input), input }, separate));
  expect(actor(source.actionData!).当前动机).toBe('');
  const plan = (ops: object[]) => {
    const story = '白榆站在西门旁，留心过往行人的动向。白狐得到一块铁矿。';
    const update = '<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    return prepareMvuSettlement(separate ? story : story + update, separate ? { ...source, update } : source, input);
  };
  const locked = plan([replace('/NPC/C1/性格', '守信')]);
  expect(locked.plan.pending ?? JSON.stringify(locked.issues)).toContain('锁定');
  const valid = plan([replace('/NPC/C1/附加信息/位置', '西门旁'),
    replace('/NPC/C1/当前动机', '他准备守住西门并逐一核对来往人员的通行凭据以免有人冒名潜入城中'),
    { op: 'insert', path: '/宠物/G1/物品/-', value: { 名称: '铁矿', 类型: '材料', 品级: '白色', 效果: '冶炼' } }]);
  expect(valid.plan.pending).toBeUndefined();
  valid.apply!();
  expect(useNpc.getState().npcs.C1.extra?.位置).toBe('西门旁');
  expect(useNpc.getState().npcs.C1.motiveNow).toContain('西门');
  expect(useNpc.getState().npcs.G1.items?.[0].name).toBe('铁矿');
});

it('开关只控制字段省略，重算使用行动前选项与数据，宏不恢复上轮已省略的装备详情', () => {
  useCharacters.getState().addSkill('C1', { id: 'S1', name: '巡查', level: 'Lv.1', desc: '辨认字迹', effect: '辨认字迹' });
  const base = buildMvuSnapshot(input), policy = captureContext(base.data);
  const before = projectMvuContext(base, input, '', '重算', policy, { json: true });
  const macros = contextForMacros(base, input);
  expect(formatMvuMacro(macros, 'stat_data.NPC.C1.技能.S1.描述')).toBe('');
  expect(formatMvuVariable(macros, 'stat_data')).toBe(before.prompt.split('<status_current_variable>\n')[1].split('\n</status_current_variable>')[0]);
  const details = contextForMacros(base, '查看白榆的技能');
  expect(formatMvuMacro(details, 'stat_data.NPC.C1.技能.S1.描述')).toBe('辨认字迹');
  expect(formatMvuMacro(details, 'stat_data.NPC.C1.技能.S1').match(/辨认字迹/g)).toHaveLength(1);
  useSettings.getState().setMvuContext({ compactNpcFields: false });
  useNpc.getState().upsertNpc('C1', { motiveNow: '回到营地' });
  expect(actor(contextForMacros(base, input)).当前动机).toBe('');
  expect(projectMvuContext(base, input, '', '重算', policy, { json: true }).prompt).toBe(before.prompt);
});
