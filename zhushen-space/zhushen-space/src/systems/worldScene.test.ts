import { beforeEach, afterEach, it, expect } from 'vitest';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useTeam, type DispatchRecord } from '../store/adventureTeamStore';
import { useMisc } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useFaction } from '../store/factionStore';
import { useLocks, lkNpcField } from '../store/lockStore';
import type { WorldOption } from '../components/WorldSelector';
import { activateWorldCard, returnFromWorld } from './worldEntry';
import { bindPreparedParty, registerPartyMember } from './partyRoster';
import { buildCast } from './mvu/cast';
import { legacyEntryView } from './mvu/entryBaseline';

const home = '轮回乐园';
const world = { name: '原生世界-烽火渡口', tier: '一阶' } as WorldOption;
const holiday = { name: '港湾假日', worldType: '休闲世界' } as WorldOption;
const restore = [useNpc, useMisc, useWorldRecord, useFaction, usePlayer, useLocks, useTeam, useItems].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const npc = () => useNpc.getState();
const put = (id: string, tag: string, patch: Partial<NpcRecord> = {}) =>
  npc().upsertNpc(id, { name: '同伴' + id, npcTag: tag, onScene: true, lastSeenTurn: 61, ...patch });
const present = () => Object.values(npc().npcs).filter(n => n.onScene).map(n => n.id).sort();
beforeEach(() => {
  useMisc.setState({ worldName: home, turnCount: 65, tasks: [], frozenTasks: [], archivedTasks: [] });
  useWorldRecord.setState({ records: [], activeId: undefined });
  useNpc.setState({ npcs: {} });
  useTeam.setState({ dispatchActive: undefined });
  useFaction.setState({ factions: {} });
  useLocks.getState().clearLocks();
});
afterEach(() => restore.forEach(fn => fn()));

it('从乐园选卡，办事员和未组队的契约者离场，不改档案、历史回合或乐园归属', () => {
  put('C20', '土著', { name: '周素', worldName: home, profession: '委托台办事员' });
  put('C21', '契约者', { name: '邬岚', profession: '驳运人', lastSeenTurn: 65, isFriend: true, keepForever: true });
  const prior = npc().npcs;
  activateWorldCard(world, 131);
  expect(present()).toEqual([]);
  expect(buildCast('【进入世界：原生世界-烽火渡口】').data.在场NPC).toEqual({});
  for (const id of ['C20','C21']) {
    expect(npc().npcs[id]).toEqual({ ...prior[id], updatedAt: expect.any(Number), onScene: false });
    expect(prior[id].onScene).toBe(true);
  }
  returnFromWorld(69, 138);
  expect(present()).toEqual([]);
  expect(npc().npcs.C20.frozenAt).toBeUndefined();
});

it('主角羁绊、随从、伙伴与同行者所属宠物保留，主人未到、循环归属、派遣和已召回者不登场', () => {
  const bond = npc().createCompanion({ name: '绯音', tag: '随从' });
  const pet = npc().createPet({ name: '青羽' });
  put('C3', '召唤物', { ownerId: 'C4' });
  put('C4', '伙伴');
  put('C5', '随从', { ownerId: 'C6' });
  put('C6', '契约者');
  put('C7', '召唤物', { ownerId: 'C8' });
  put('C8', '宠物', { ownerId: 'C7' });
  put('C9', '宠物', { onScene: false });
  put('C10', '眷属');
  put('C11', '契约者', { isBond: true });
  put('C12', '随从', { ownerId: 'C404' });
  put('C13', '伙伴');
  useTeam.setState({ dispatchActive: { memberIds: ['C13'] } as DispatchRecord });
  activateWorldCard(world, 131);
  expect(npc().disbandPartyForWorld(world.name)).toEqual([]);
  const expected = [bond, pet, 'C3', 'C4', 'C10', 'C11'].sort();
  expect(present()).toEqual(expected);
  put('C20', '土著', { worldName: world.name });
  put('C21', '契约者', { isFriend: true });
  put('C22', '土著', { worldName: world.name, keepForever: true });
  returnFromWorld(67, 134);
  expect(npc().disbandPartyForWorld(home)).toEqual([]);
  expect(present()).toEqual(expected);
  expect(npc().npcs.C20.frozenAt).toBe(67);
  expect(npc().npcs.C22.frozenAt).toBeUndefined();
  npc().leaveParty(bond);
  expect(npc().npcs[bond].partyMember).toBe(false);
});

it('休闲局暂留已约队员，退队者不召回。任务结束仍交给原有队伍流程解散', () => {
  for (const id of ['C1','C2']) {
    put(id, '契约者');
    expect(registerPartyMember(id, home, '同伴' + id)).toBe(true);
  }
  put('C3', '契约者', { isBond: true });
  activateWorldCard(holiday, 131);
  expect(present()).toEqual([]);
  npc().leaveParty('C2');
  returnFromWorld(67, 134);
  expect(npc().npcs.C1).toMatchObject({ partyMember: true, partyNextWorld: true, onScene: false });
  expect(npc().npcs.C2).toMatchObject({ partyMember: false, partyNextWorld: false, onScene: false });
  activateWorldCard(world, 135);
  expect(present()).toEqual(['C1']);
  expect(npc().npcs.C1).toMatchObject({ partyMember: true, partyNextWorld: false, partyWorld: world.name });
  npc().setScene('C1', false);
  bindPreparedParty(world.name);
  expect(present()).toEqual([]);
  npc().setScene('C1', true);
  put('C4', '宠物', { ownerId: 'C1' });
  returnFromWorld(68, 136);
  expect(present()).toEqual([]);
  expect(npc().disbandPartyForWorld(home)).toEqual(['C1']);
  expect(npc().disbandPartyForWorld(home)).toEqual([]);
});

it('世界之间直接切换也清场，尊重在场锁，入场失败则整批回滚', () => {
  activateWorldCard(world, 131);
  put('C1', '契约者');
  put('C2', '契约者');
  useLocks.getState().lock(lkNpcField('C2', 'onScene'));
  const saved = npc().npcs;
  useMisc.setState({ addProfQuests: () => { throw Error('职业任务中断'); } });
  const next = { ...world, name: '雾谷' };
  expect(() => activateWorldCard(next, 133, { profTasks: [{ name: '巡逻' }] })).toThrow();
  expect(npc().npcs).toEqual(saved);
  activateWorldCard(next, 133);
  expect(present()).toEqual(['C2']);
});

// 模拟旧版本已登记了行程、首楼变量尚未结算，乐园现场和封存前的容器说明仍留在行动前快照中。
function pendingEntry() {
  useMisc.setState({ worldName: world.name, turnCount: 66 });
  const id = useWorldRecord.getState().activateWorld({ name: world.name, tier: world.tier, turn: 65 });
  const record = useWorldRecord.getState().getById(id)!;
  put('C20', '土著', { name: '周素', worldName: home });
  put('C21', '契约者', { name: '邬岚' });
  put('C22', '契约者', { name: '云初', partyWorld: world.name, partyMember: true });
  put('C23', '召唤物', { ownerId: 'C22' });
  put('C24', '宠物', { ownerId: 'C21' });
  const pouch: InventoryItem = {
    id: 'I_B1_12', name: '粗麻补给袋', category: '工具', gradeDesc: '白色',
    quantity: 1, equipped: false, tags: [], effect: '收纳杂物', addedAt: 1,
  };
  const cloth: InventoryItem = { ...pouch, id: 'I_B1_36', name: '备用麻布', category: '材料' };
  const box: InventoryItem = { ...pouch, id: 'I_B1_13', name: '腰间小匣', category: '饰品', equipped: true };
  useItems.setState({ items: [pouch, box], personalVault: [cloth] });
  const before = {
    rules: '沿用本楼原规则',
    data: {
      在场NPC: {
        C20: { 姓名: '周素', 在场: true }, C21: { 姓名: '邬岚', 在场: true },
        C22: { 姓名: '云初', 在场: true, 好感度: 35 },
      },
      _离场NPC: { C19: '旧友' },
      宠物: { C23: { 在场: true, 主人: 'C22' }, C24: { 在场: true, 主人: 'C21' } },
      主角: { 乐园币: 2476 },
      背包: {
        I_B1_12: { 名称: pouch.name, 数量: 2, 外观: '袋口翻出一卷备用麻布。', 简介: '内装粗盐一包、备用麻布一卷。' },
        I_B1_10: { 名称: '原有物资', 数量: 3 },
      },
      装备: { I_B1_13: { 名称: box.name, 外观: '匣盖刻有飞鸟。', 简介: '内含备用麻布一卷。', 效果: '便于取用' } },
    },
  };
  return { before, record, cloth };
}

it('未结算的旧入场快照只移走未同行者及其宠物，隐藏已封存的装物清单，保留当时账目', () => {
  const { before, record } = pendingEntry();
  const original = structuredClone(before);
  const oldRoster = npc().npcs;
  const oldBag = useItems.getState();
  const view = legacyEntryView(before, record);
  expect(view.rules).toBe(before.rules);
  expect(view.data).toEqual({
    在场NPC: { C22: before.data.在场NPC.C22 },
    _离场NPC: { C19: '旧友', C20: '周素', C21: '邬岚' },
    宠物: { C23: before.data.宠物.C23 },
    主角: before.data.主角,
    背包: { I_B1_12: { 名称: '粗麻补给袋', 数量: 2 }, I_B1_10: before.data.背包.I_B1_10 },
    装备: { I_B1_13: { 名称: '腰间小匣', 外观: '匣盖刻有飞鸟。', 效果: '便于取用' } },
  });
  expect(legacyEntryView(view, record)).toEqual(view);
  expect(before).toEqual(original);
  expect(npc().npcs).toBe(oldRoster);
  expect(useItems.getState()).toBe(oldBag);
});

it('已有入场清理标记、非活动行程和无行程时直接使用原快照', () => {
  const { before, record } = pendingEntry();
  const original = structuredClone(before);
  expect(legacyEntryView(before, { ...record, entryScoped: true })).toBe(before);
  expect(legacyEntryView(before, { ...record, status: 'left' })).toBe(before);
  expect(legacyEntryView(before, { ...record, status: 'draft' })).toBe(before);
  expect(legacyEntryView(before, undefined)).toBe(before);
  expect(before).toEqual(original);
});

it('同名物仍有随身份额、容器不同名或只写收纳用途时保留说明', () => {
  const { before, record, cloth } = pendingEntry();
  const { items } = useItems.getState();
  useItems.setState({ items: [...items, { ...cloth, id: 'I_B1_40' }] });
  const carried = legacyEntryView(before, record);
  expect(carried.data.背包).toEqual(before.data.背包);
  expect(carried.data.装备).toEqual(before.data.装备);
  useItems.setState({ items });
  before.data.背包.I_B1_12.名称 = '历史物品';
  before.data.装备.I_B1_13.简介 = '用于收纳备用麻布。';
  const view = legacyEntryView(before, record);
  expect(view.data.背包).toEqual(before.data.背包);
  expect(view.data.装备).toEqual(before.data.装备);
});

it('旧休闲局不会把任务世界队员和所属召唤物视作同行', () => {
  const { before, record } = pendingEntry();
  const view = legacyEntryView(before, { ...record, cardSnapshot: { worldType: '休闲世界' } });
  expect(view.data.在场NPC).toEqual({});
  expect(view.data.宠物).toEqual({});
  expect(view.data._离场NPC).toMatchObject({ C22: '云初' });
  expect(npc().npcs.C22).toMatchObject({ partyMember: true, onScene: true });
});
