import { afterEach, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { usePlayer } from '../store/playerStore';
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { useSettings } from '../store/settingsStore';
import { decideNpcTick, runNpcAutonomy } from './npcAutonomy';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useEquipSets } from '../store/equipSetStore';
import { ATTR_KEYS, attributeBonus, parseAttrBonus, parseAttrRequirement, type StatDetail } from './attrBonus';
import { npcCombatStats, playerCombatStats } from './combatStats';
import { buildCombatant } from './combatEngine';
import { aggregatePassives, equipmentPassive } from './combatTags';
import { quantifyEquipment, quantifySkill, quantifyTalent } from './mvu/abilityNumbers';
import { currentPlayerStats } from './playerVitals';
import { readStoryActor } from './autoDice';
import { applyItemActiveBuff } from './statusAttrs';
import { serializePlayerCard } from './structuredRecall';

const attrs = { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 5 };
const hero = { ...usePlayer.getState().profile, attrs, level: 1, tier: '一阶', statusEffects: [], realAttrs: {} };
const sword: InventoryItem = { id: 's', name: '铁剑', category: '武器', effect: '', combatStat: '物攻+20',
  equipped: true, quantity: 1, gradeDesc: '白色', tags: [], addedAt: 0 };
const stone = (id: string, statText: string): SocketedGem => ({
  gemId: id, name: '嵌石' + id, attr: '自定义', slot: '通用', tier: '白色', high: false, statText,
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useSettings.setState(useSettings.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useGame.setState(useGame.getInitialState());
  useItems.setState(useItems.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useEquipSets.setState(useEquipSets.getInitialState());
  localStorage.clear();
});

function checkTotals(stats: ReturnType<typeof playerCombatStats>) {
  function check(detail: StatDetail, total: number) {
    expect(detail.total).toBe(total);
    expect(detail.items.reduce((a, b) => a + b.amount, detail.base)).toBeCloseTo(total);
  }
  for (const key of ATTR_KEYS) {
    check(stats.attrBreakdown(key), stats.attrs[key]);
    check(stats.attrBreakdown(key, true), stats.ordinaryBreakdown[key].total);
  }
  for (const key of ['patk', 'pdef', 'matk', 'mdef'] as const) check(stats.derivedBreakdown(key), stats.derived[key]);
  expect(stats.vitalBreakdown('hp').total).toBe(stats.maxHp);
  expect(stats.vitalBreakdown('ep').total).toBe(stats.maxEp);
}

it('装备六维与直接攻防都在穿脱差值中，强化只放大本体，多个同值宝石分别结算', () => {
  const item = { ...sword, enhanceLevel: 10, combatStat: '物攻+20、体质+1',
    affix: '敏捷+3、法术攻击力+7、物防+4',
    effect: '物理攻击力+20、敏捷+3、生命上限+10【镶嵌加成：基础攻击+4；基础攻击+4；体质+2】',
    numeric: { statLines: ['体质+1', '法术攻击力+7', '魔抗+6', '生命上限+10'] },
    gems: [stone('1', '基础攻击+4'), stone('2', '基础攻击+4'), stone('3', '体质+2')] };
  const stats = playerCombatStats(hero, [item]);
  expect(stats.attrs).toEqual({ ...attrs, agi: 13, con: 13 });
  expect(stats.derived).toEqual({ patk: 99, pdef: 45, matk: 39, mdef: 38 });
  expect(stats.maxHp).toBe(270);
  expect(stats.derivedNoEq).toEqual(playerCombatStats(hero, [{ ...item, equipped: false }]).derived);
  expect(stats.derivedBreakdown('patk').items.map(i => i.amount)).toEqual([9, 40, 4, 4]);
  const cleared = playerCombatStats(hero, [{ ...item, gems: [] }]);
  expect(cleared.derived.patk).toBe(91);
  expect(cleared.attrs.con).toBe(11);
  checkTotals(stats);
});

it('效果、词缀和数值行中的攻防可代替品级估算，能同时叠加非装备来源，虚拟套装不额外获得品级值', () => {
  useEquipSets.setState({ sets: [{ key: 'x', name: '星纹', emoji: '', theme: '', desc: '', createdAt: 0,
    gradeDesc: '白色', pieces: 2, tiers: [{ need: 2, bonus: '体质+2、生命上限+20、物防+5、法攻+10%' }] }] });
  const gear = [
    { ...sword, equipSet: 'x', combatStat: undefined, effect: '物理攻击力+12-16' },
    { ...sword, id: 'a', equipSet: 'x', combatStat: undefined, numeric: { statLines: ['法术防御力+20'] } },
  ];
  const stats = playerCombatStats(hero, gear, [{ effect: '物攻+4、智力+5' }], [{ attrBonus: '物防+6、最大EP+10' }]);
  expect(stats.derived).toEqual({ patk: 60, pdef: 49, matk: 52, mdef: 60 });
  expect(stats.maxHp).toBe(260);
  expect(stats.maxEp).toBe(235);
  expect(stats.derivedNoEq).toEqual(playerCombatStats(hero, [], [{ effect: '物攻+4、智力+5' }], [{ attrBonus: '物防+6、最大EP+10' }]).derived);
  checkTotals(stats);
});

it('百分比与平值分开结算，支持负数、同段多项和全角符号，不截取百分比或伤害公式的数字', () => {
  expect(parseAttrBonus('力量+30% 敏捷+12.5％')).toEqual({});
  expect(parseAttrBonus('物攻+17 力量＋3 敏捷-2、智力提高4、+5点体质')).toEqual({ str: 3, agi: -2, con: 5, int: 4 });
  expect(parseAttrBonus('法力+15，攻击力+18，力量需求30，消耗5点智力，体质10%伤害')).toEqual({});
  expect(parseAttrRequirement('力量15%')).toEqual({ normal: {}, real: {} });
  expect(attributeBonus({ attrBonus: '力+2、体-1、全属性+10%' }).pct).toEqual({ str: 10, agi: 10, int: 10, con: 10, cha: 10, luck: 10 });
  const stats = playerCombatStats(hero, [{ ...sword, effect: '力量+5，力量+20%，物攻+10%，防御力-25%' }]);
  expect(stats.attrs.str).toEqual(18);
  expect(stats.derived).toMatchObject({ patk: 103, pdef: 24 });
  checkTotals(stats);
});

it('已佩戴称号及合成附加效果进入主角、NPC、战斗、检定与正文，未佩戴称号不生效', () => {
  for (const id of ['B1', 'C8']) {
    useCharacters.getState().addTitle(id, { name: '夜行', equipped: true, rarity: 'A', effect: '力量+3、生命上限+20', bonusEffect: '法防+6、智力+2' });
    useCharacters.getState().addTitle(id, { name: '旧日', rarity: 'S', effect: '力量+100' });
  }
  usePlayer.getState().setProfile(hero);
  const stats = currentPlayerStats();
  expect(stats.attrs).toEqual({ ...attrs, str: 13, int: 12 });
  expect(stats.derived).toMatchObject({ patk: 54, mdef: 41 });
  expect(stats.maxHp).toBe(220);
  expect(npcCombatStats({ ...defaultNpcRecord('C8'), attrs, realm: '一阶·Lv.1' }).derived).toEqual(stats.derived);
  expect(buildCombatant('B1', 'player')).toMatchObject({ ...stats.derived, maxHp: 220 });
  expect(readStoryActor().attrs).toEqual(stats.attrs);
  expect(serializePlayerCard(hero, { hp: 20, maxHp: stats.maxHp }, [], [], [], { maxNpcs: 0, maxSkills: 0, maxItems: 0 })).toContain('物攻54');
  useCharacters.getState().unequipTitle('B1');
  expect(currentPlayerStats().attrs).toEqual(attrs);
  checkTotals(stats);
});

it('限时效果发动后加一次，移除后回落，不改基础；条件词缀和主动技能不常驻', () => {
  const item = { ...sword, affix: '【铁骨】体质+1【爆发】命中后力量+20、物攻+50、生命上限+80，持续3回合',
    activeEffect: '使用后获得持续3回合的「怒火」状态：力量+5、物攻+10、生命上限+20' };
  const cast = quantifySkill({ name: '怒火', skillType: '主动', level: 'Lv.1', desc: '', effect: item.activeEffect, attrBonus: '力量+5' });
  expect(playerCombatStats(hero, [item], [cast]).derived.patk).toBe(62);
  usePlayer.getState().setProfile(hero);
  useItems.setState({ items: [item] });
  expect(currentPlayerStats().maxHp).toBe(220);
  expect(applyItemActiveBuff(item)).toBe(true);
  const active = currentPlayerStats();
  expect(active.attrs.str).toBe(15);
  expect(active.derived.patk).toBe(92);
  expect(active.maxHp).toBe(240);
  usePlayer.getState().setStatusEffects([]);
  expect(currentPlayerStats().derived.patk).toBe(62);
  expect(usePlayer.getState().profile.attrs).toEqual(attrs);
  checkTotals(active);
});

it('MVU 混合加成与装备重洗不会丢失或重复，攻击百分比不再额外叠一份战斗增伤', () => {
  const trait = quantifyTalent({ name: '钢骨', rarity: 'A', attrBonus: '体质+2、生命上限+10、物攻+6', desc: '', effect: '体质+2' });
  const item = quantifyEquipment({ ...sword, affix: '敏捷+3、暴击率+5%', effect: '物理攻击力+10%' });
  const stats = playerCombatStats(hero, [{ ...item, affix: '敏捷+4、暴击率+5%' }], [], [trait]);
  expect(stats.maxHp).toBe(250);
  expect(stats.attrs.agi).toBe(14);
  const rerolled = { ...item, affix: '【魔剑】物攻+2、体质+4、暴击率+5%' };
  const updated = playerCombatStats(hero, [rerolled]);
  expect(updated.attrs).toMatchObject({ agi: 10, con: 14 });
  expect(updated.derived).toMatchObject({ patk: 70, matk: 32 });
  expect(stats.derived.patk).toBe(88);
  const old = { effect: '物理攻击力+10%', numeric: { mvu: {}, combat: { passive: { dmgDealtPct: 0.1, critChance: 0.12 } } } };
  expect(aggregatePassives([old])).toEqual({ critChance: 0.12 });
  checkTotals(stats);
});

it('永久攻防只取相对初始值的变化，旧档超限也有对应差额', () => {
  const normal = playerCombatStats(hero, []);
  useGame.getState().setPlayerField('atk', useGame.getState().player.atk + 8);
  useGame.getState().setPlayerField('def', useGame.getState().player.def + 3);
  const updated = playerCombatStats(hero, []);
  expect(updated.derived.patk).toBe(normal.derived.patk + 8);
  expect(updated.derived.pdef).toBe(normal.derived.pdef + 3);
  const legacy = playerCombatStats({ ...hero, attrs: { ...attrs, str: 100 } }, []);
  expect(legacy.attrs.str).toBe(50);
  checkTotals(legacy);
  checkTotals(playerCombatStats({ ...hero, tier: '三阶', level: 31 }, [sword]));
});

it('离场 NPC 成长写回含装备和真实倍率的上限，保留受伤状态', () => {
  const npc = { ...defaultNpcRecord('C19'), name: '林甲', personality: '冷静', attrs, realm: '四阶·Lv.32',
    onScene: false, hp: 22, mp: 8, items: [{ ...sword, gradeDesc: '白色', effect: '体质+2、最大EP+15' }],
    auto: { phase: 'mission' as const, turns: 1, world: '试炼世界' } };
  useNpc.setState({ npcs: { [npc.id]: npc } });
  useSettings.setState({ npcAutonomyOn: true, npcAutonomyEvery: 1, npcAutonomyDeath: false });
  const turn = Array.from({ length: 100 }, (_, i) => i + 1).find(t => decideNpcTick(npc, t).patch?.attrs);
  expect(turn).toBeDefined();
  runNpcAutonomy(turn!);
  const actual = useNpc.getState().npcs[npc.id];
  expect(actual.attrs).not.toEqual(attrs);
  const stats = npcCombatStats(actual);
  expect(actual).toMatchObject({ maxHp: stats.maxHp, maxMp: stats.maxEp, hp: 22, mp: 8 });
  expect(stats.maxHp).toBeGreaterThanOrEqual(1200);
});

it('装备暴击、穿透与减伤读取当前镶嵌、词缀和数值栏，忽略回显与未触发项', () => {
  const item = { ...sword, effect: '暴击率+5%【镶嵌加成：暴击率+20%】', affix: '暴击率+5%【暴怒】命中后暴击率+30%',
    numeric: { statLines: ['穿透15%护甲', '受到伤害减少10%'] },
    gems: [stone('a', '暴击率+3%'), stone('b', '暴击率+3%')] };
  const passive = equipmentPassive([item]);
  expect(passive.critChance).toBeCloseTo(0.11);
  expect(passive).toMatchObject({ pierce: 0.15, dmgTakenPct: -0.1 });
  expect(equipmentPassive([{ ...item, gems: [] }]).critChance).toBeCloseTo(0.05);
});

it('敌方明示的单体最终值不再叠装备，零值有效，缺项和自定义上限仍走统一公式', () => {
  const npc = { ...defaultNpcRecord('C7'), attrs, realm: '一阶·Lv.1', enemyCount: 2,
    items: [{ ...sword, affix: '体质+2、智力+1、力量+5、最大生命+10' }],
    enemyStats: { patk: 22, pdef: 0, maxHp: 140, maxEp: 40 } };
  const stats = npcCombatStats(npc);
  expect(stats.derived).toMatchObject({ patk: 22, pdef: 0, matk: 35 });
  expect(stats.derivedBreakdown('pdef')).toMatchObject({ total: 0, enemyFinal: true, items: [] });
  expect(stats.vitalBreakdown('hp')).toMatchObject({ total: 140, enemyFinal: true });
  expect(stats.vitalBreakdown('ep')).toMatchObject({ total: 40, enemyFinal: true });
  const custom = npcCombatStats({ ...npc, hpRatio: { con: 5 }, enemyStats: { maxHp: 140 } });
  expect(custom.maxHp).toBe(70);
  expect(custom.vitalBreakdown('hp').total).toBe(70);
  expect(custom.derived.patk).toBe(82);
  expect(custom.maxEp).toBe(165);
});
