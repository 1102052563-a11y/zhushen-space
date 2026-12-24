import { afterEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { keyOf, type Write } from './castFields';
import { planCastRows } from './castRows';
import { parseCombatStat } from '../derivedStats';
import { parseAttrBonus } from '../attrBonus';
import { baselineOptions } from './loadoutDefaults';

afterEach(() => {
  useCharacters.setState(useCharacters.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
});

const professions = ['武斗家', '魔法师', '女神官', '侦察兵', '铁匠', '行商', '柜台小姐', '旅人'];

it('各职业和通用候选的效果各自独立，按字母和数字计数均满足字数范围', () => {
  const effects = new Map<string, string>();
  for (const profession of professions) {
    const options = baselineOptions({ name: '叶青', realm: '', profession });
    for (const [kind, rows] of Object.entries(options)) {
      const [min, max] = kind === '新增技能' ? [40, 85] : [30, 65];
      for (const row of rows) {
        const name = String(row.名称);
        const effect = String(row.效果);
        const length = effect.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
        expect(length, name).toBeGreaterThanOrEqual(min);
        expect(length, name).toBeLessThanOrEqual(max);
        effects.set(name, effect);
      }
    }
  }
  // 七个职业各有八条，另有十七条共用候选。
  expect(effects.size).toBe(7 * 8 + 17);
  expect(new Set(effects.values()).size).toBe(effects.size);
});

it.each(professions)(
  '%s 的本地候选有可读取的数值，写入后不强制穿戴或给主角加成', profession => {
    const npc = { ...defaultNpcRecord('C1'), name: '叶青', profession };
    useNpc.setState({ npcs: { C1: npc } });
    const options = baselineOptions(npc);
    const names = Object.values(options).flat().map(row => keyOf(String(row.名称)));
    expect(new Set(names).size).toBe(names.length);
    expect(options.新增物品.length).toBeGreaterThanOrEqual(5);
    expect(options.新增技能.length).toBeGreaterThanOrEqual(5);
    expect(options.新增天赋.length).toBeGreaterThanOrEqual(4);
    const previousHero = useCharacters.getState().characters.B1;
    const steps: Write[] = [];
    planCastRows(npc, {}, options, steps, '');
    for (const apply of steps) apply();
    const items = useNpc.getState().npcs.C1.items!;
    expect(items).toHaveLength(options.新增物品.length);
    for (const item of items) {
      expect(item).toMatchObject({ quantity: 1, equipped: false, gradeDesc: '白色', numeric: { grade: 1 }, score: '6' });
      expect(item.durability).toMatch(/^\d+\/\d+$/);
      expect(Object.values(parseCombatStat(item.combatStat)).some(v => v > 0)).toBe(true);
      expect(['武器', '防具', '饰品']).toContain(item.category);
    }
    const ch = useCharacters.getState().characters.C1;
    expect(ch.skills).toHaveLength(options.新增技能.length);
    expect(ch.traits).toHaveLength(options.新增天赋.length);
    for (const skill of ch.skills) {
      expect(skill.cost).toMatch(/^\d+ EP$/);
      expect(skill.cooldown).toMatch(/^\d+回合$/);
      expect(skill.target).toBeTruthy();
      expect(skill.numeric).toMatchObject({ kind: 'skill', grade: 1 });
      expect(skill.damage, skill.name).toBeFalsy();
      expect(skill.attrBonus).toBeFalsy();
    }
    for (const trait of ch.traits) {
      expect(trait.numeric).toMatchObject({ kind: 'talent', rarity: 'd' });
      expect(Object.values(parseAttrBonus(trait.attrBonus)), trait.name).toEqual([1]);
    }
    expect(useCharacters.getState().characters.B1).toBe(previousHero);
  });

it('以职业优先选取候选，身份或称谓可兜底，同名重试不受上次结果修改影响', () => {
  const npc = { name: '女神官', realm: '一阶·Lv.1|向导', profession: '魔法师' };
  const pick = (n: Parameters<typeof baselineOptions>[0]) => baselineOptions(n).新增技能.slice(0, 3).map(r => r.名称);
  const first = pick(npc);
  expect(first.some(s => ['定点引导', '术式描摹', '收束余波'].includes(String(s)))).toBe(true);
  expect(pick({ ...npc, profession: '' })).not.toEqual(first);
  expect(pick({ name: npc.name, realm: '' })).not.toEqual(pick({ ...npc, profession: '' }));
  baselineOptions(npc).新增技能[0].名称 = '改名';
  expect(pick(npc)).toEqual(first);
});
