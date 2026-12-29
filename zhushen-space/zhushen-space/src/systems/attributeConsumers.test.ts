import { afterEach, expect, it, vi } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { useNpc } from '../store/npcStore';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useTeam } from '../store/adventureTeamStore';
import { useEquipSets } from '../store/equipSetStore';
import { useGemSets } from '../store/gemSetStore';
import { useResource } from '../store/resourceStore';
import { currentPlayerStats, followPlayerVitals, playerResourceMax, syncDerivedVitals, vitalsBaseline } from './playerVitals';
import { getPlayerEffectiveAttrs, playerUnmetRequirements } from './playerAttrs';
import { buildPlayerSnapshot } from './mpSnapshot';
import { buildMonumentSnapshot, buildNpcMonumentSnapshot } from './monument';
import { createRaidCombat } from './raidCombat';
import { buildCombatant } from './combatEngine';

const attrs = { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 0 };
const blade: InventoryItem = { id: 's1', equipped: true, name: '刻刀', category: '武器', gradeDesc: '蓝色',
  effect: '力量+4、体质+3、暴击率+8%', combatStat: '物理攻击+100', enhanceLevel: 10, equipSet: 'guard',
  quantity: 1, tags: [], addedAt: 0 };
const ring: InventoryItem = { ...blade, id: 's2', name: '戒指', category: '饰品', effect: '', enhanceLevel: 0, combatStat: '法防+30' };
const guard = { key: 'guard', name: '守护', emoji: '', theme: '防', desc: '', gradeDesc: '蓝色',
  pieces: 2, createdAt: 0, tiers: [{ need: 2, bonus: '体质+5' }] };
const energy = { id: 'blood', name: '血气', maxFormula: { con: 2, int: 1 }, cur: 20 };

function start() {
  usePlayer.getState().setProfile({ name: '守卫', attrs, level: 31, tier: '四阶', realAttrs: {}, statusEffects: [] });
  useGame.getState().refillPlayer(1000, 750);
}

afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useGame.setState(useGame.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useResource.setState(useResource.getInitialState());
  useSkillTree.setState(useSkillTree.getInitialState());
  useTeam.setState(useTeam.getInitialState());
  useGemSets.setState(useGemSets.getInitialState());
  useEquipSets.setState(useEquipSets.getInitialState());
  useMp.getState().reset();
  useCombat.getState().exitCombat();
  localStorage.clear();
});

it('装备门槛、能量公式、角色卡和实战共用封顶后的有效六维', () => {
  start();
  usePlayer.getState().setProfile({
    attrs: { ...attrs, con: 137 }, realAttrs: { con: 1 },
    statusEffects: [{ id: 's', name: '护体', attrs: { con: 1, int: 2 }, startTurn: 0, addedAt: 0 }],
  });
  useEquipSets.setState({ sets: [guard] });
  useItems.setState({ items: [blade, ring, { ...blade, id: 'other', equipped: false }] });
  useCharacters.getState().addSkill('B1', { id: 's', name: '静心', effect: '', desc: '', level: 'Lv.1', attrBonus: '智力+3' });
  useCharacters.getState().addTrait('B1', { name: '稳固', effect: '', desc: '', level: 'Lv.1', rarity: 'S', attrBonus: '体质+4' });
  useResource.setState({ resources: [energy] });
  const stats = currentPlayerStats();
  expect(stats.attrs).toMatchObject({ con: 150, str: 14, int: 15 });
  expect(getPlayerEffectiveAttrs()).toEqual(stats.attrs);
  expect(playerUnmetRequirements('真实体质150')).toEqual([]);
  expect(playerUnmetRequirements('真实体质151')[0]).toMatchObject({ need: 151, have: 150 });
  expect(playerResourceMax(energy)).toBe((150 * 2 + 15) * 5);
  expect(playerResourceMax({ max: 80 })).toBe(80);
  expect(buildMonumentSnapshot().resources).toEqual([{ name: '血气', cur: 20, max: 1575 }]);
  expect(buildPlayerSnapshot()).toMatchObject({ attrs: stats.attrs, derived: stats.derived, maxHp: stats.maxHp, maxEp: stats.maxEp });
  expect(buildCombatant('B1', 'player')).toMatchObject({ ...stats.derived, attrs: stats.combatAttrs });
  expect(usePlayer.getState().profile.attrs.con).toBe(137);
});

it('只变更团队、技能树、装备套装和宝石套装定义也会同步生命上限，不会自动补血', async () => {
  start();
  const gem: SocketedGem = { name: '石', slot: '通用', attr: '守护', set: 'stone', tier: '白色', high: false, statText: '', gemId: 'g' };
  useItems.setState({ items: [blade, { ...ring, gems: [gem, { ...gem, gemId: 'g2' }] }] });
  useGame.getState().refillPlayer(1300, 750);
  const stop = followPlayerVitals();
  try {
    useTeam.setState({ established: true, disbanded: false, perks: [{ name: '强身', desc: '体质+2' }] });
    await Promise.resolve();
    expect(useGame.getState().player).toMatchObject({ maxHp: 1500, hp: 1300 });
    const progress = { activeTreeId: 'T', ranks: { a: 1 }, grantedRefs: [], spent: 1, aiBonusPP: 0 };
    useSkillTree.setState({ progress: { B1: progress }, trees: {
      T: { id: 'T', profession: '守卫', version: 1, source: 'manual', branches: [], nodes: [
        { id: 'a', name: '盾', branch: 'b', layer: 1, kind: 'minor', tierGate: '', cost: 1, grants: {}, prereqs: [], ptAttr: { con: 1 } },
      ] },
    } });
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(1600);
    useSkillTree.setState({ progress: { B1: { ...progress, ranks: { a: 2 } } } });
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(1700);
    useEquipSets.setState({ sets: [guard] });
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(2200);
    useGemSets.setState({ sets: [{ ...guard, key: 'stone', members: ['守护'] }] });
    await Promise.resolve();
    expect(useGame.getState().player).toMatchObject({ maxHp: 2700, hp: 1300 });
    useTeam.setState({ disbanded: true });
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(2500);
  } finally { stop(); }
});

it('换装批次仅按最终上限下调当前值，原生明确指定的资源值单独保留', async () => {
  start();
  useItems.setState({ items: [blade] });
  useGame.getState().refillPlayer(1300, 750);
  useResource.setState({ resources: [{ ...energy, cur: 180 }] });
  const stop = followPlayerVitals();
  try {
    useItems.setState({ items: [] });
    useItems.setState({ items: [{ ...blade, id: 'new' }] });
    await Promise.resolve();
    expect(useGame.getState().player.hp).toBe(1300);
    expect(useResource.getState().resources[0].cur).toBe(180);
    useGame.getState().setPlayerField('hp', 1200);
    useItems.setState({ items: [] });
    await Promise.resolve();
    expect(useGame.getState().player).toMatchObject({ hp: 1000, maxHp: 1000 });
    expect(useResource.getState().resources[0].cur).toBe(150);
    const before = vitalsBaseline();
    usePlayer.getState().setAttr('con', 5);
    syncDerivedVitals(before, ['/主角/生命上限', '/能量条/blood/当前值']);
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(1000);
    expect(useResource.getState().resources[0].cur).toBe(150);
    usePlayer.getState().setAttr('con', 6);
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(600);
  } finally { stop(); }
});

it('NPC 入碑快照保留原始和有效六维，重算变动后的血蓝上限', () => {
  useNpc.getState().upsertNpc('C9', { name: '卫兵', attrs, realm: '四阶·Lv.31', realAttrs: { con: 2 },
    statusEffects: [{ id: 's', name: '护体', attrs: { int: 2 }, startTurn: 0, addedAt: 0 }],
    items: [blade], maxHp: 10, maxMp: 10 });
  expect(buildNpcMonumentSnapshot('C9')).toMatchObject({
    baseAttrs: attrs, realAttrs: { con: 2 }, attrsIncludeReal: true, attrs: { con: 15, int: 12 }, maxHp: 1500, maxEp: 900,
  });
});

it.each([false, true])('房主入场只计算一次装备攻防，旧版来宾卡=%s', legacy => {
  start();
  useItems.setState({ items: [blade, ring] });
  const stats = currentPlayerStats();
  const snapshot = legacy ? { ...buildPlayerSnapshot(), derived: undefined, gearPassive: undefined } : buildPlayerSnapshot();
  const guest = { seatId: 'seat2', playerId: 'P2', name: '队友' };
  useMp.setState({ role: 'host', status: 'connected', seats: [guest], cards: [{ ...guest, snapshot }] });
  const api = createRaidCombat({
    combatDrivingRef: { current: false }, combatFinishingRef: { current: false }, raidRef: { current: null },
    currentEncounterRef: { current: null }, raidGenerationRef: { current: 0 }, raidRollsRef: { current: {} },
    appliedRewardRef: { current: {} }, finishBattle: vi.fn(), setGenError: vi.fn(),
  });
  api.startCombatWithSelection({ enemyIds: ['C1'], allyIds: [] });
  const guestBlock = useCombat.getState().battle.initialState.MP_seat2;
  expect(guestBlock).toMatchObject({ level: 31, attrs: stats.combatAttrs, maxHp: stats.maxHp, maxEp: stats.maxEp });
  if (legacy) expect(guestBlock.patk).toBe(14 * 5 * 4 + 31 * 2 + 100);
  else expect(guestBlock).toMatchObject(stats.derived);
  expect(guestBlock.passive?.critChance).toBeCloseTo(0.08);
});
