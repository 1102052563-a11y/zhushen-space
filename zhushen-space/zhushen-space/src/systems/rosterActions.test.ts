import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultNpcRecord, useNpc, type NpcRecord } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { archiveInactive, clearRosterRows, removableRows } from './rosterActions';

vi.mock('./npcLibrary', () => ({ archiveNpc: vi.fn() }));

const original = { misc: useMisc.getState(), npc: useNpc.getState() };
const npc = (id: string, name: string, patch: Partial<NpcRecord> = {}) =>
  ({ ...defaultNpcRecord(id), name, ...patch });
const guard = npc('C4', '守卫');
const vendor = npc('C5', '商人', { onScene: false });
const pet = npc('G8', '影狼', { npcTag: '宠物' });
const summon = npc('G9', '飞鸟', { npcTag: '召唤物' });
const frozen = npc('C7', '冰卫', { frozenAt: 1 });
const archived = npc('C8', '旧友', { archived: true });
const rows = [guard, vendor, pet, summon, frozen, archived];

beforeEach(() => {
  useNpc.setState({ npcs: Object.fromEntries(rows.map(r => [r.id, r])) });
  useMisc.setState({ turnCount: 40 });
});
afterEach(() => {
  useNpc.setState(original.npc);
  useMisc.setState(original.misc);
});

it('区分宠物名册与 NPC，过滤归档和封存', () => {
  expect(removableRows(rows, true)).toEqual([pet, summon]);
  expect(removableRows(rows, false)).toEqual([guard, vendor]);
  expect(clearRosterRows([pet, summon], true)).toBe(true);
  expect(Object.values(useNpc.getState().npcs)).toEqual([guard, vendor, frozen, archived]);
});

it('筛选后清空只移除明确列出的档案', () => {
  expect(clearRosterRows([guard], false)).toBe(true);
  expect(Object.values(useNpc.getState().npcs)).toEqual(rows.slice(1));
});

it('清空期间如有任意一条被替换则整批停止', () => {
  const fresh = { ...guard, name: '新守卫' };
  useNpc.setState(s => ({ npcs: { ...s.npcs, C4: fresh } }));
  expect(clearRosterRows([vendor, guard], false)).toBe(false);
  expect(clearRosterRows([pet], false)).toBe(false);
  expect(clearRosterRows([archived], false)).toBe(false);
  expect(clearRosterRows([frozen], false)).toBe(false);
  expect(Object.values(useNpc.getState().npcs)).toEqual([fresh, ...rows.slice(1)]);
});

it('清理提醒只能归档依然过期的离场角色，不能删除角色', () => {
  archiveInactive([guard, vendor, frozen]);
  expect(useNpc.getState().npcs.C5).toMatchObject({ name: '商人', archived: true, onScene: false });
  expect(useNpc.getState().npcs.C4).toEqual(guard);
  expect(useNpc.getState().npcs.C7).toEqual(frozen);
});

it('更新后的档案、保留角色和改名档案不接受过期提示', () => {
  for (const patch of [{ keepForever: true }, { lastSeenTurn: 38 }, { name: '同号新角色' }, { isBond: true }]) {
    useNpc.setState({ npcs: { C5: { ...vendor, ...patch } } });
    archiveInactive([vendor]);
    expect(useNpc.getState().npcs.C5.archived).toBeFalsy();
  }
});
