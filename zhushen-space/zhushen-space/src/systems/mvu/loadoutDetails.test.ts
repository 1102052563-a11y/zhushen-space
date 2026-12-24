import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, extractItemPresetFromJson } from '../../store/itemStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useLocks } from '../../store/lockStore';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { applyCharacterCommands, applyItemCommands, parseAllCharCommands, parseAllItemCommands } from '../stateParser';
import { computeAttrBreakdown } from '../attrBonus';
import { buildCast, planCast } from './cast';
import { buildGear, planGear } from './gear';
import { buildInventory, planInventory } from './inventory';
import { buildHonors, planHonors } from './honors';
import { parseMvuReply } from './protocol';
import { detailSamples as samples, loadoutDetailRules } from './loadoutDetails';
import { effectiveLength, loadoutLengthRule } from './detailLength';
import { runStateTransaction } from '../stateTransaction';
import type { Data } from './castFields';

const hero = () => useCharacters.getState().characters.B1;
const bag = () => useItems.getState().items;
const present = () => (buildCast('').data.在场NPC as Record<string, Data>).C1;
const first = (table: unknown) => Object.values(table as Record<string, Data>)[0];
const insert = (path: string, value: unknown) => ({ op: 'insert', path: path + '/-', value });
const parse = (data: Data, ...ops: object[]) => parseMvuReply('<UpdateVariable><Analysis>核实新条目</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', data);

afterEach(() => { vi.restoreAllMocks(); });
beforeEach(() => {
  useSettings.setState({ allowAutoEquip: true, allowAutoEquipNpc: true });
  useItems.setState({ items: [], recentlyDeleted: [] });
  useMisc.setState({ turnCount: 2, worldName: '雾港' });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C1', { name: '罗青', profession: '巡逻员', onScene: true });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
});

it('装备、技能和天赋效果按有效字计数，补录字数规则只注入 NPC 分区', () => {
  for (const [example, min, max] of [[samples.装备, 30, 65], [samples.技能, 40, 85], [samples.天赋, 30, 65]] as const) {
    const length = effectiveLength(example.效果);
    expect(length).toBeGreaterThanOrEqual(min);
    expect(length).toBeLessThanOrEqual(max);
  }
  expect(loadoutDetailRules('npc')).toContain(loadoutLengthRule);
  for (const section of ['item', 'gear', 'honors'] as const)
    expect(loadoutDetailRules(section)).not.toContain(loadoutLengthRule);
});

it('MVU 主角五类首建示例均能入库，后续快照原样读出', () => {
  const { 物品, 装备, 技能, 天赋, 称号 } = samples;
  const bagData = buildInventory().data, gear = buildGear('').data, honors = buildHonors().data;
  const planBag = planInventory(bagData, parse(bagData, insert('/新增物品', 物品)));
  const planEquipment = planGear(gear, parse(gear, insert('/新增装备', 装备), insert('/新增技能', 技能)));
  const planTitles = planHonors(honors, parse(honors, insert('/新增天赋', 天赋), insert('/新增称号', 称号)),
    '你觉醒了天赋听潮，获得了称号守灯人。');
  runStateTransaction('五类首建', () => { planBag(); planEquipment(); planTitles(); });
  expect(first(buildInventory().data.背包)).toMatchObject(物品);
  const g = buildGear('').data, h = buildHonors().data;
  expect(first(g.装备)).toMatchObject(装备);
  expect(first(g.技能)).toMatchObject(技能);
  expect(first(h.天赋)).toMatchObject(天赋);
  expect(first(h.称号)).toMatchObject(称号);
  expect(bag()).toHaveLength(2);
  expect(hero().skills).toHaveLength(1);
});

it('NPC 使用相同样例，装备放在人物新增物品中，五类资料均完整保留', () => {
  const { 物品, 装备, 技能, 天赋, 称号 } = samples;
  const before = buildCast('').data;
  const after = parse(before, insert('/在场NPC/C1/新增物品', 物品), insert('/在场NPC/C1/新增物品', 装备),
    insert('/在场NPC/C1/新增技能', 技能), insert('/在场NPC/C1/新增天赋', 天赋), insert('/在场NPC/C1/新增称号', 称号));
  runStateTransaction('人物五类首建', planCast(before, after, '罗青守在雾港门口。'));
  const row = present();
  expect(Object.values(row.背包 as Data)).toMatchObject([物品, 装备]);
  expect(first(row.技能)).toMatchObject(技能);
  expect(first(row.天赋)).toMatchObject(天赋);
  expect(first(row.称号)).toMatchObject(称号);
  expect(bag()).toHaveLength(0);
});

it('普通预设示例直接通过真实解析器，MVU 读取同一份物品数据，未注入的旧宏不再使用', async () => {
  const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
  const preset = extractItemPresetFromJson(await fs.readFile('public/presets/item.json', 'utf8'))!;
  const text = preset.entries.filter(r => r.enabled).map(r => r.content).join('\n');
  expect(text).not.toMatch(/all_characters_inventory|technique:|<thinking>/);
  for (const macro of ['player_items', 'player_equipment', 'npc_items', 'spirit_stones']) expect(text).toContain('$' + '{' + macro + '}');
  const output = preset.entries.find(r => r.identifier === 'im-output')!.content;
  const commands = parseAllItemCommands(output);
  expect(commands).toHaveLength(2);
  expect(applyItemCommands(commands).every(v => v.ok)).toBe(true);
  expect(bag()).toHaveLength(2);
  // 常规模式沿用独立的旧预设效果，MVU 的长例文不回填常规预设。
  expect(first(buildGear('').data.装备)).toMatchObject({ ...samples.装备, 效果: '便于反握；敏捷+1' });
  expect(first(buildInventory().data.背包)).toMatchObject(samples.物品);
});

it('普通嵌套物品的取得、备注、宝石和装备加成在 NPC 与主角读回一致', () => {
  const gem = { name: '潮汐石', category: '宝石', gradeDesc: '绿色', quantity: 1, effect: '水下照明',
    gemAttr: '敏捷', gemSlot: '饰品', acquisition: '守卫赠送', notes: '易碎' };
  const armor = { name: '旧甲', category: '防具', gradeDesc: '白色', quantity: 1,
    effect: '保温，体质+1', combatStat: '防御力 12', attrBonus: '体质+1、力量+2', affix: '【水纹】抵御潮气' };
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const cmds = [gem, armor].map(item => 'createItem(' + JSON.stringify({ owner: 'C1', item, reason: '委托报酬' }) + ')');
  applyItemCommands(parseAllItemCommands('<upstore>' + cmds.join('\n') + '</upstore>'));
  expect(new Set(useNpc.getState().npcs.C1.items.map(it => it.id)).size).toBe(2);
  expect(Object.values(present().背包 as Data)).toMatchObject([
    { 备注: '易碎', 获得途径: '守卫赠送', 宝石属性: '敏捷', 宝石部位: '饰品' },
    { 效果: '保温，体质+1；力量+2', 攻防: '防御力 12' },
  ]);
  const before = buildGear('').data;
  planGear(before, parse(before, insert('/新增装备', { 名称: '旧甲', 类型: '防具', 品级: '白色', 效果: armor.effect,
    攻防: armor.combatStat, 属性加成: armor.attrBonus })))();
  expect(bag()[0].effect).toBe('保温，体质+1；力量+2');
  expect(computeAttrBreakdown(undefined, [], [], bag()).con.equip).toBe(1);
  expect(computeAttrBreakdown(undefined, [], [], bag()).str.equip).toBe(2);
});

it('普通技能、天赋和称号跨模式保留，称号后续补写描述不会清空额外效果和佩戴', () => {
  const text = [
    'addSkill("B1",{"name":"折影突刺","level":"Lv.2","rarity":"精良","skillType":"主动","target":"单体","effect":"突刺","cost":"5 EP","cooldown":"2回合","damage":"120%","layerProgress":"第1层","layers":"2","layerEffects":"第1层侧移","note":"受地形影响"})',
    'addTalent("B1",{"name":"听潮","rarity":"C","level":"一阶","effect":"循声定位","attrBonus":"智力+1","source":"守夜时觉醒"})',
    'addTitle("B1",{"name":"守灯人","rarity":"绿色","source":"护航","obtainedTime":"第3日","effect":"辨认航标","bonusEffect":"灯下辨伪","equipped":true})',
    'addTitle("B1",{"name":"守灯人","desc":"雾港荣誉"})',
  ].join('\n');
  const commands = parseAllCharCommands('<upstore>' + text + '</upstore>');
  expect(commands).toHaveLength(4);
  applyCharacterCommands(commands);
  expect(first(buildGear('').data.技能)).toMatchObject({ 类型: '主动', 品级: '精良', 消耗: '5 EP', 总层数: '2', 各层效果: '第1层侧移', 备注: '受地形影响' });
  const honors = buildHonors().data;
  expect(first(honors.天赋)).toMatchObject({ 属性加成: '智力+1', 来源: '守夜时觉醒' });
  expect(first(honors.称号)).toMatchObject({ 来源: '护航', 获得时间: '第3日', 额外效果: '灯下辨伪', 已佩戴: true, 描述: '雾港荣誉' });
  expect(hero().titles).toHaveLength(1);
});

it('装备开关独立，主角关闭时 NPC 仍有可用槽位提示', () => {
  useSettings.setState({ allowAutoEquip: false, allowAutoEquipNpc: true });
  expect(buildGear('').rules).toMatch(/NPC 和宠物可穿戴.*weapon:off3.*accessory:#6/);
  useSettings.setState({ allowAutoEquip: true, allowAutoEquipNpc: false });
  expect(buildGear('').rules).toContain('NPC 和宠物自动装备关闭');
});

it('真实负面天赋按 NPC 同规则通过，不能把已有正常品级改为负面', () => {
  const before = buildHonors().data;
  const curse = { 名称: '旧伤', 品级: '负面', 效果: '受寒时疼痛' };
  planHonors(before, parse(before, insert('/新增天赋', curse)), '你获得了旧伤。')();
  expect(first(buildHonors().data.天赋)).toMatchObject(curse);
  const normal = buildHonors().data;
  planHonors(normal, parse(normal, insert('/新增天赋', samples.天赋)), '你觉醒了听潮。')();
  const now = buildHonors().data;
  expect(() => planHonors(now, parse(now, { op: 'replace', path: '/天赋/听潮/品级', value: '负面' }), '')).toThrow(/天赋品级/);
});
