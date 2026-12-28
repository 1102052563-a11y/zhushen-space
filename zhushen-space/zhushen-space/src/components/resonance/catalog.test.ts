import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ITEM_GRADES } from '../../store/itemStore';
import { MAX_ENHANCE } from '../../systems/enhanceEngine';
import { gearCatalog } from '../itemEffects/gear/catalog';
import { weaponKinds } from '../itemEffects/weaponKind';
import { ForgeMark } from './ForgeMark';
import { forgeLevel, forgeTone, identify, inventory } from './catalog';

describe('强化特效图鉴', () => {
  it('28 种武器、11 部位各 10 款和独立盾牌均有专属纹章与名称', () => {
    const keys = [
      ...weaponKinds.map(key => 'weapon:' + key),
      ...Object.entries(gearCatalog).flatMap(([part, styles]) => styles.map(({ key }) => part + ':' + key)),
      'shield:shield',
    ];
    expect(inventory).toHaveLength(139);
    expect(inventory.map(m => m.part + ':' + m.key).sort()).toEqual(keys.sort());
    expect(new Set(inventory.map(m => m.title)).size).toBe(inventory.length);
    for (const m of inventory) {
      expect(m.title, m.label).toHaveLength(4);
      expect(m.glyph, m.label).toBeTruthy();
    }
  });

  it.each(inventory)('$part / $label 在背包、装备槽及所有品阶下保持相同的强化特效', m => {
    const name = '霜影·' + m.label;
    const loose = { category: m.item.category, name };
    expect(identify(m.item)).toEqual(m);
    expect(identify(loose)).toEqual(m);
    const equipSlot = m.part === 'weapon' ? 'weapon:off3' : m.part === 'accessory' ? 'accessory:#6' : m.item.equipSlot;
    for (const gradeDesc of ITEM_GRADES) {
      const match = identify({ ...loose, equipSlot, gradeDesc, enhanceLevel: 16 });
      expect(match, gradeDesc).toEqual(m);
      expect(forgeTone(match, 16)).toBe(m.color);
    }
  });

  it('旧档等级限制在 0 至 16，所有合法等级原样保留', () => {
    for (let n = 0; n <= MAX_ENHANCE; n++) expect(forgeLevel(n)).toBe(n);
    expect([undefined, NaN, Infinity, -1, '8', 7.9, 32].map(forgeLevel)).toEqual([0, 0, 0, 0, 8, 7, 16]);
  });

  it('未强化无徽记，低级刻痕和各档展开的纹章逐级增加，换品阶不改徽记', () => {
    const mark = (enhanceLevel: number, gradeDesc = '白色') => renderToStaticMarkup(
      createElement(ForgeMark, { item: { name: '霁月太刀', category: '武器', enhanceLevel, gradeDesc } }),
    );
    expect(mark(0)).toBe('');
    for (const n of [1, 2, 3]) expect(mark(n).split('◆').length - 1).toBe(n);
    const steps = [3, 4, 7, 10, 13, 16].map(n => mark(n).split('<path').length - 1);
    expect(steps[0]).toBe(0);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(mark(16, '创世')).toBe(mark(16));
    expect(mark(16)).toContain('居合残照');
  });
});
