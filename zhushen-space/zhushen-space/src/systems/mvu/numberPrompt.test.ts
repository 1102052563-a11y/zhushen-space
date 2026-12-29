import { afterEach, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { useCharacters, type Skill } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import { TurnSettlement } from '../turnSettlement';
import { getMvuNumbers } from './abilityNumbers';
import { buildCast } from './cast';
import { npcNumberRule, turnNumberRule } from './loadoutDetails';
import { fillMvuLoadout } from './loadoutFill';
import { insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { formatMvuMacro, formatMvuVariable } from './protocol';
import { profileReview } from './profileReview';
import { requestMvuUpdate, rerollMvuUpdate, splitMvuRequest } from './request';
import { buildMvuSnapshot } from './snapshot';
import { useMvuRollFailure } from '../../store/mvuRollFailure';

const settings = useSettings.getState();
const input = '我问守卫路况。';
const story = '守卫方榆走近了。';
const ep = { ...settings.api, baseUrl: 'test', apiKey: 'test', modelId: 'deepseek-chat' };
const signal = new AbortController().signal;
const reply = (ops: object[] = []) =>
  '<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const prepare = (separate = false) => insertMvuPrompt([
  { role: 'system', content: '剧情' }, { role: 'user', content: input },
], input, separate);

afterEach(() => {
  vi.restoreAllMocks();
  useNpc.setState(useNpc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useSettings.setState(settings, true);
  useMvuRollFailure.setState({ failure: undefined });
  localStorage.clear();
});

it('合并更新与独立更新同一套数值要求，完整人物示例逐条有量化结果', () => {
  const baseline = buildMvuSnapshot();
  for (const separate of [false, true]) {
    const text = renderMvu(baseline, separate);
    expect(text.split(turnNumberRule)).toHaveLength(2);
    expect(text).not.toContain('不虚构倍率');
    for (const hint of ['主角、NPC、宠物、召唤物', '升级按原编号', '治疗生命上限', '护盾', '概率眩晕',
      '最多叠加', '继承30%', '位移5米', '暴击率+5%', '临时', '负面']) expect(text).toContain(hint);
    const example = JSON.parse(text.match(/<JSONPatch>([\s\S]+?)<\/JSONPatch>/)![1])[0].value;
    expect(example.技能).toHaveLength(3);
    expect(example.天赋).toHaveLength(2);
    for (const row of example.技能) {
      if (row.类型 === '主动') {
        expect(row.目标).toBeTruthy();
        expect(row.消耗).toMatch(/^\d+ EP$/);
        expect(row.冷却).toMatch(/^\d+回合$/);
      }
      expect(row.伤害 || row.效果).toMatch(/\d/);
    }
    for (const row of example.天赋) {
      expect(row.属性加成).toBeTruthy();
      expect(row.属性加成 === '无' ? row.效果 : row.属性加成).toMatch(/\d/);
    }
    for (const row of example.物品) {
      if (!['武器', '防具', '饰品'].includes(row.类型)) continue;
      expect(row.攻防).toMatch(/\d/);
      expect(row.耐久).toMatch(/^\d+\/\d+$/);
      expect(row.评分).toMatch(/^\d+$/);
    }
  }
});

it.each(['deepseek-chat', 'gemini-2.5-flash'])('%s 单次更新后衣装与能力不足只在本地补齐', async modelId => {
  settings.setMvuBreak({ strategy: 'builtin', randomHeader: false });
  const endpoint = { ...ep, modelId };
  const content = reply([{ op: 'insert', path: '/NPC/方榆', value: {
    姓名: '方榆', 身份: '守卫', 新增技能: [{ 名称: '斩击', 等级: 'Lv.1', 类型: '主动', 效果: '挥剑斩击。' }],
    新增天赋: [{ 名称: '钢铁意志', 品级: 'D', 效果: '更加坚韧。' }],
    新增物品: [{ 名称: '值守短刀', 类型: '武器', 品级: '白色', 效果: '贴身作战。' }],
  } }]);
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: endpoint });
  const split = splitMvuRequest(prepare(true), input, [endpoint]);
  expect(split.story.map(m => m.content).join('')).not.toContain(turnNumberRule);
  const result = await requestMvuUpdate(split.mvuUpdate!, story, signal);
  const plan = prepareMvuSettlement(story, result, input);
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.issues).toBeUndefined();
  new TurnSettlement(1).apply(story, 'narrative', { mvu: plan });
  const actor = useCharacters.getState().characters.C1;
  expect(actor.skills).toHaveLength(3);
  expect(actor.skills[0].damage).toMatch(/\d/);
  expect(actor.traits).toHaveLength(2);
  expect(actor.traits[0].name).toBe('钢铁意志');
  for (const ability of [...actor.skills, ...actor.traits]) {
    expect(getMvuNumbers(ability.numeric)?.metrics.some(m => /\d/.test(m.value)), ability.name).toBe(true);
  }
  const gear = useNpc.getState().npcs.C1.items!;
  expect(gear).toHaveLength(3);
  expect(gear[0].name).toBe('值守短刀');
  for (const item of gear) expect(item.combatStat).toMatch(/\d/);
  expect(plan.receipt?.gaps.join('')).not.toContain('补全档案');
  const messages = send.mock.calls[0][1];
  expect(messages.map(m => m.content).join('')).toContain(turnNumberRule);
  expect(messages.at(-1)?.content).toContain(modelId.includes('deepseek') ? '效果必须有数字' : '按模板逐行核验');
  expect(send).toHaveBeenCalledTimes(1);
});

function addSkill() {
  const numeric: Skill['numeric'] = {
    kind: 'skill', grade: 1, combat: { effects: [{ tag: 'deal', times: 2, mult: 1.1 }] },
    resCost: { id: 'rage', amount: 5 },
    mvu: {
      source: 'mixed', profile: '伤害', scope: 'combat', auto: ['不可外发'],
      basis: { tier: 2, affinity: 'physical' },
      metrics: [{ label: '每段伤害', value: '物理攻击110%' }, { label: '段数', value: '2 段' }],
    },
  };
  useCharacters.getState().addSkill('B1', {
    id: 'S_B1_01', name: '连击', level: 'Lv.1', desc: '', damage: '物理攻击110%', effect: '连续攻击', numeric,
  });
  return () => useCharacters.getState().updateSkill('B1', 'S_B1_01', {
    numeric: { ...numeric, combat: { effects: [{ tag: 'deal', times: 2, mult: 1.2 }] } },
  });
}

it('量化摘要与资源条件对正文、独立变量接口和宏可见，详细战斗配置仍只存于本地', () => {
  addSkill();
  const base = buildMvuSnapshot();
  const copy = structuredClone(base.data);
  for (const key of ['stat_data', 'stat_data.技能', 'stat_data.技能.S_B1_01', 'stat_data.技能.S_B1_01._数值']) {
    const text = formatMvuVariable(base.data, key);
    expect(text).toContain('段数 2 段');
    expect(text).toContain('rage');
    expect(text).not.toMatch(/不可外发|mult:|metrics:|combat:|basis:/);
    if (!key.endsWith('._数值')) expect(text.split('物理攻击110%')).toHaveLength(2);
  }
  expect(formatMvuMacro(base.data, 'stat_data.技能.S_B1_01._数值.mvu.auto')).toBe('');
  expect(formatMvuMacro(base.data, 'stat_data.技能.S_B1_01._数值.combat')).toBe('');
  expect(formatMvuMacro(base.data, 'stat_data.技能.S_B1_01._数值.机制')).toBe('段数 2 段');
  expect(base.data).toEqual(copy);
});

it.each([false, true])('等待时仅内部战斗参数变动仍取消写入，独立更新=%s', async separate => {
  const change = addSkill();
  const split = splitMvuRequest(prepare(separate), input, separate ? [ep] : undefined);
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: reply(), api: ep });
  const source = separate ? await requestMvuUpdate(split.mvuUpdate!, story, signal) : split.mvuOriginal!;
  const prose = separate ? story : story + reply();
  expect(prepareMvuSettlement(prose, source, input).plan.pending).toBeUndefined();
  change();
  expect(renderMvu(buildMvuSnapshot(input), separate)).toBe(source.prompt);
  expect(prepareMvuSettlement(prose, source, input).plan.pending).toContain('已改变');
  expect(send).toHaveBeenCalledTimes(separate ? 1 : 0);
});

it('重算等待期间内部参数改变，也不覆盖原有结果', async () => {
  const change = addSkill();
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep });
  const send = vi.spyOn(api, 'apiChatFallback').mockImplementation(async () => {
    change();
    return { content: reply(), api: ep };
  });
  await expect(rerollMvuUpdate(buildMvuSnapshot(input), input, story, 10, signal, () => true)).rejects.toThrow(/变量已改变/);
  expect(send).toHaveBeenCalledOnce();
});

it('人物已初始化后手动清空不再提示首建缺口，补录仍可按原路径提交有依据的新资料', async () => {
  useNpc.getState().upsertNpc('C1', { name: '方榆', profession: '守卫', onScene: true,
    mvuLoadoutReady: { gear: true, skills: true, traits: true } });
  expect(profileReview(buildCast(input).data)).not.toContain('尚无');
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep });
  settings.setMvuBreak({ strategy: 'off' });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: reply(), api: ep });
  await fillMvuLoadout(input, story, 1, signal, () => true, 'C1', 'automatic');
  const content = send.mock.calls[0][1][0].content;
  expect(content).toContain(npcNumberRule);
  const data = load(content.split(/<\/?status_current_variable>/)[1]);
  expect(data).toMatchObject({ NPC: { C1: { _尚缺: { 技能: 0, 天赋: 0, 物品: 0 } } } });
  expect(useCharacters.getState().characters.C1).toBeUndefined();
  expect(send).toHaveBeenCalledOnce();
});
