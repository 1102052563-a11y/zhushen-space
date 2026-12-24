import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useEquipSets } from '../../store/equipSetStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import { bioInnate, bioPower, bioStrengthLabel } from '../bioStrength';
import { playerBioStrength } from '../playerVitals';
import { buildRuntimeVars } from '../runtimeVars';
import { applyPlayerProfileCommands } from '../statusCommands';
import { serializePlayerCard } from '../structuredRecall';
import { buildHero, planHero, profileFields } from './hero';

const attrs = { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };
const label = (str: number) => bioStrengthLabel(bioInnate(attrs, '一阶', 1), bioPower({ ...attrs, str }, '一阶', 1));
const piece = (id: string, equipped: boolean): InventoryItem => ({
  id, equipped, equipSet: 'ember', name: id, category: '防具', gradeDesc: '蓝色',
  effect: '', quantity: 1, tags: [], addedAt: 0,
});
beforeEach(() => {
  useVariableMode.getState().setMode('mvu');
  usePlayer.getState().setProfile({ attrs, tier: '一阶', level: 1, realAttrs: {}, statusEffects: [], bioStrength: 'T9·源初' });
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [] });
});
afterEach(() => {
  useVariableMode.setState(useVariableMode.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useItems.setState(useItems.getInitialState());
  useEquipSets.setState(useEquipSets.getInitialState());
  localStorage.clear();
});

it('MVU 快照和运行时变量随穿戴、套装和限时加成更新，保留基础资质和原档案', () => {
  const snapshot = () => buildHero().data.主角档案;
  useEquipSets.setState({ sets: [{
    key: 'ember', name: '余烬', emoji: '', theme: '火', desc: '', gradeDesc: '蓝色', pieces: 2,
    createdAt: 0, tiers: [{ need: 2, bonus: '力量+35' }],
  }] });
  useItems.setState({ items: [piece('甲', true), piece('靴', false)] });
  expect(snapshot().生物强度).toBe(label(5));
  useItems.setState({ items: [piece('甲', true), piece('靴', true)] });
  expect(snapshot().生物强度).toBe(label(40));
  expect(snapshot().生物强度).not.toBe(label(5));
  useItems.setState({ items: [] });
  usePlayer.getState().setStatusEffects([{ id: 's', name: '爆发', startTurn: 1, addedAt: 0, attrs: { str: 100 } }]);
  expect(playerBioStrength()).toBe(label(50));
  expect(snapshot().生物强度).toBe(label(50));
  expect(buildRuntimeVars()['主角.生物强度']).toBe(label(50));
  const profile = usePlayer.getState().profile;
  usePlayer.getState().setStatusEffects([]);
  expect(snapshot().生物强度).toBe(label(5));
  expect(serializePlayerCard(profile, { hp: 100, maxHp: 100 }, [], [], [],
    { maxNpcs: 0, maxSkills: 0, maxItems: 0 })).toContain(label(50));
  expect(usePlayer.getState().profile.bioStrength).toBe('T9·源初');
});

it('MVU 只读防线拒绝直接写强度，常规模式仍可存取原 B1 字段', () => {
  const { data } = buildHero();
  expect(data.主角档案._锁定).toContain('生物强度');
  expect(profileFields).not.toHaveProperty('生物强度');
  const changed = { ...data, 主角档案: { ...data.主角档案, 生物强度: 'T7·半神' } };
  expect(() => planHero(data, changed, '', 1)).toThrow('主角档案.生物强度只读');
  useVariableMode.getState().setMode('standard');
  expect(buildRuntimeVars()['主角.生物强度']).toBe('T9·源初');
  applyPlayerProfileCommands('character.B1.bioStrength = "T3·勇士"', '', 1);
  expect(buildRuntimeVars()['主角.生物强度']).toBe('T3·勇士');
  useVariableMode.getState().setMode('mvu');
  expect(buildRuntimeVars()['主角.生物强度']).toBe(label(5));
});
