import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { runStateTransaction } from '../stateTransaction';
import { captureTurnValues } from '../turnChanges';
import { buildCast } from './cast';
import { prepareMvuSettlement, renderMvu } from './narrative';
import { mvuReceipt } from './receipt';
import { buildMvuSnapshot } from './snapshot';

const story = '巡逻员林川站在城门口，举起短枪拦住你。';
const block = (ops: object[]) => '<UpdateVariable><Analysis>New patrol.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const person = {
  UID: 'char_008', 名称: '林川', 身份: '巡逻员', 人物类型: 'NPC', 性别: '男性', 位阶: '一阶', 等级: 2,
  所属势力: '城卫队', 位置: '西门', 状态: '警戒', HP_Cur: 250, HP_Max: 500, EP_Cur: 100, EP_Max: 100,
  外观与性格: '外观：褐发；性格：沉稳', 人物介绍与能力: '负责检查路引', 是否已离场: '否', 人物移除倒计时: 10,
  技能: { 拦截: { 类型: '主动', 等级: 2, 消耗: '5 EP', 层级: '入门', 标签: '枪术、拦截', 效果: { 控制: '封路' } }, 识伪: '辨别印记' },
  装备: { 主武器: { 名称: '短枪', 品质: '绿色', 攻击力: 5, 特效: '刺击' }, 头部: '铜盔' },
  天赋: { 夜视: { 品级: 'D', 描述: '看清暗处' } },
  特性Buff: { 专注: { 持续时间: '3回合', 效果: '观察入城行人' }, 警觉: { 效果: '留心异常' } },
  物品栏: { item_001: { UID: 'item_001', 持有者: 'char_008', 名称: '夜巡灯', 标签: '光源', 数量: 2, 类型: '工具', 描述: '照亮证件' } },
};
const oldCard = { op: 'add', path: '/人物档案库/char_008', value: person };
const npc = () => useNpc.getState().npcs.C1;
const config = useSettings.getState().allowAutoEquipNpc;
beforeEach(() => {
  useMisc.setState({ worldName: '边城', turnCount: 6 });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useSettings.setState({ allowAutoEquipNpc: true });
});
afterEach(() => {
  useSettings.setState({ allowAutoEquipNpc: config });
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it.each([true, false])('原卡整条新增与本机同一结算链相接，独立模式 %s', separate => {
  const before = captureTurnValues();
  const snap = buildMvuSnapshot(), prompt = renderMvu(snap, separate);
  const code = block([oldCard]);
  const m = prepareMvuSettlement(story + (separate ? '' : code), { prompt, update: separate ? code : undefined });
  expect(m.plan.pending).toBeUndefined();
  runStateTransaction('原卡建档', m.apply!);
  const n = npc(), after = captureTurnValues();
  expect(n).toMatchObject({ name: '林川', personality: '沉稳', onScene: true, kitDone: true, mvuUid: 'char_008' });
  expect(n.statusEffects?.[0]).toMatchObject({ name: '专注', durationTurns: 3 });
  expect(n.extra?.['特性·警觉']).toContain('留心异常');
  expect(after.characters.C1.skills[0].tags).toEqual(['枪术', '拦截']);
  expect(n.hp).toBe(Math.round(n.maxHp! / 2));
  expect(n.mp).toBe(n.maxMp);
  expect(n.items).toHaveLength(3);
  expect(n.items.filter(it => it.equipped).map(it => it.equipSlot)).toEqual(['weapon:main', 'armor:head']);
  expect(n.items.find(it => it.name === '夜巡灯')?.quantity).toBe(2);
  expect(after.characters.C1.skills.map(sk => sk.name)).toEqual(['拦截', '识伪']);
  expect(after.characters.C1.traits[0].name).toBe('夜视');
  expect(after.characters.B1).toBe(before.characters.B1);
  expect(useItems.getState().items).toEqual(before.items);
  expect(after.currency).toEqual(before.currency);
  const r = mvuReceipt(before, after, snap.data, story);
  expect(r?.changes.join('')).toContain('技能 2 · 天赋 1 · 装备 2（穿戴 2） · 其他物品 1');
  expect(r?.gaps.join('')).not.toContain('未记录');
  expect(r?.gaps.join('')).toContain('技能缺1、天赋缺1、装备缺1，可点「补全档案」');
  expect(buildCast('').data.在场NPC).toMatchObject({ C1: { _原卡编号: 'char_008', 技能: { S_C1_01: { 名称: '拦截' } },
    背包: { I_C1_01: { 槽位: 'weapon:main' } } } });
});

it('简版返回保留真实资料并提示缺项，避免自动追加虚构能力', () => {
  const before = captureTurnValues();
  const m = prepareMvuSettlement(story + block([{ op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员' } }]), {});
  expect(m.plan.pending).toBeUndefined();
  runStateTransaction('缺项', m.apply!);
  const r = mvuReceipt(before, captureTurnValues(), m.before!.data, story);
  expect(r?.gaps.join('')).toContain('未记录技能、天赋、装备');
  expect(npc().items).toEqual([]);
  expect(npc().kitDone).toBeFalsy();
});

it('原卡编号冲突、伪造只读属性、越权路径和混杂坏行均不能留下部分数据', () => {
  for (const invalid of [
    { ...oldCard, path: '/人物档案库/char_002' },
    { ...oldCard, path: '/人物档案库/char_008/技能' },
    { ...oldCard, op: 'remove' },
    { ...oldCard, value: { ...person, 物品栏: { 灯: { 持有者: 'B1' } } } },
    { ...oldCard, value: { ...person, 体力比例: 1 } },
    { ...oldCard, value: { ...person, 技能: { 拦截: { 效果: '挡路', 等级: -1 } } } },
  ]) {
    const plan = prepareMvuSettlement(story + block([invalid]), {});
    expect(plan.plan.pending).toBeTruthy();
    expect(plan.apply).toBeUndefined();
    expect(npc()).toBeUndefined();
  }
});
