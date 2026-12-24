import { afterEach, expect, it } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useEquipSets } from '../store/equipSetStore';
import { useNpc } from '../store/npcStore';
import { playerCombatStats, npcCombatStats } from './combatStats';
import { buildCombatant } from './combatEngine';
import { ensureNpcVitalsCap, npcPanelLimits } from './narrativeVitals';
import { playerMaxHp, playerMaxEp } from './playerVitals';
import { serializePlayerCard, serializeNpcCard } from './structuredRecall';

const attrs = { str: 100, agi: 100, con: 145, int: 100, cha: 40, luck: 5 };
const weapon: InventoryItem = {
  id: 'sword', equipped: true, name: '制式刀', category: '武器', gradeDesc: '蓝色', effect: '',
  quantity: 1, tags: [], addedAt: 0, combatStat: '物理攻击+100',
};
afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useItems.setState(useItems.getInitialState());
  useEquipSets.setState(useEquipSets.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  localStorage.clear();
});

it('四阶只放大属性项，面板、正文、入场使用同一套攻防和封顶后的血蓝', () => {
  usePlayer.getState().setProfile({ attrs, tier: '四阶', level: 31, realAttrs: {}, statusEffects: [] });
  const profile = usePlayer.getState().profile;
  const items = [{ ...weapon, effect: '体质+15' }];
  useItems.setState({ items });
  const stats = playerCombatStats(profile, items);
  expect(stats.attrs.con).toBe(150);
  expect(stats.combatAttrs.luck).toBe(5);
  expect(stats.maxHp).toBe(15000);
  expect(stats.vitalBreakdown('hp').total).toBe(15000);
  expect(stats.derived.patk).toBe(2162);
  expect(stats.derivedNoEq.patk).toBe(2062);
  expect(playerMaxHp()).toBe(15000);
  expect(playerMaxEp()).toBe(7500);
  expect(buildCombatant('B1', 'player')).toMatchObject({ ...stats.derived, maxHp: 15000, maxEp: 7500 });
  const text = serializePlayerCard(profile, { hp: 901, maxHp: 901 }, [], [], items,
    { maxNpcs: 0, maxSkills: 0, maxItems: 0 });
  expect(text).toContain('物攻2162');
  expect(text).toContain('901/15000');
  expect(playerCombatStats(profile, [{ ...weapon, enhanceLevel: 10 }]).derived.patk).toBe(2262);
});

it('套装和限时状态按一次计入，保留自定义转化、平值和百分比', () => {
  useEquipSets.setState({ sets: [{
    key: 'guard', name: '守护', emoji: '', theme: '防', desc: '', gradeDesc: '蓝色', pieces: 2,
    createdAt: 0, tiers: [{ need: 2, bonus: '体质+15' }],
  }] });
  const items = [{ ...weapon, equipSet: 'guard', effect: '生命上限+100' },
    { ...weapon, id: 'sword2', equipSet: 'guard', effect: '最大HP+10%' }];
  const profile = { ...usePlayer.getState().profile, attrs: { ...attrs, con: 100 }, tier: '四阶', level: 31,
    realAttrs: { con: 5 }, statusEffects: [{ id: 's', name: '临时', startTurn: 1, addedAt: 0, attrs: { int: 10 } }],
    hpRatio: { con: 10, int: 5 }, epRatio: { con: 8 } };
  const stats = playerCombatStats(profile, items);
  expect(stats.attrs).toMatchObject({ con: 120, int: 110 });
  expect(stats.ordinaryBreakdown.con.total).toBe(115);
  expect(stats.breakdown.con.total).toBe(120);
  expect(stats.maxHp).toBe(Math.round(((120 * 10 + 110 * 5) * 5 + 100) * 1.1));
  expect(stats.maxEp).toBe(120 * 8 * 5);
  expect(stats.vitalBreakdown('hp').total).toBe(stats.maxHp);
  expect(stats.vitalBreakdown('ep').total).toBe(stats.maxEp);
});

it('NPC 直加和临时状态进入正文与入场，两种演化均保留伤势和零血', () => {
  useNpc.getState().upsertNpc('C22', { name: '守卫', realm: '四阶·Lv.31', attrs, hp: 0, mp: 33, realAttrs: { con: 4 },
    statusEffects: [{ id: 's', name: '临时', startTurn: 1, addedAt: 0, attrs: { int: 10 } }] });
  const npc = useNpc.getState().npcs.C22;
  const stats = npcCombatStats(npc);
  expect(npcPanelLimits(npc)).toEqual({ maxHp: 14900, maxMp: 8250 });
  expect(buildCombatant('C22', 'enemy')).toMatchObject({ ...stats.derived, maxHp: 14900, maxEp: 8250, initHp: 0 });
  expect(serializeNpcCard(npc, [], [])).toContain('0/14900');
  for (const mode of [false, true]) {
    ensureNpcVitalsCap(undefined, mode);
    expect(useNpc.getState().npcs.C22).toMatchObject({ maxHp: 14900, maxMp: 8250, hp: 0, mp: 33 });
  }
});
