import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { resolveAttributes } from '../systems/attrBonus';
import { computeVitalBreakdown } from '../systems/derivedStats';
import { holoItemProps, holoNpcProps } from '../systems/holoProps';
import type { NpcRecord } from '../store/npcStore';
import { AttributeValue, DerivedStatsGrid, StatBreakdown, VitalDetails } from './StatBreakdown';

const attrs = { str: 145, agi: 100, con: 10, int: 20, cha: 10, luck: 5 };
const text = (html: string) => html.replace(/<[^>]+>/g, '');

it('主角和 NPC 的两种属性视图都能展开，括号显示封顶后的净变化', () => {
  for (const npc of [false, true]) for (const real of [false, true]) {
    const html = render(createElement(AttributeValue, {
      label: '力量', original: 145, total: 150, npc, real, expanded: true, toggle: vi.fn(),
    }));
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(`aria-label="${real ? '真实' : ''}力量 150，查看构成"`);
    expect(text(html)).toBe('150(+5)');
  }
});

it('真实属性按原始值编辑，直加、装备、百分比与阶位上限分别展示', () => {
  const { details } = resolveAttributes(attrs, [
    { name: '真实直加', kind: 'base', flat: { str: 2 }, pct: {} },
    { name: '装备', kind: 'equip', flat: { str: 3 }, pct: { str: 10 } },
  ], 150);
  const editBase = vi.fn((n: number) => createElement('button', null, String(n)));
  const detail = { label: '真实力量', detail: details.str, close: vi.fn() };
  const npc = text(render(createElement(StatBreakdown, detail)));
  const player = text(render(createElement(StatBreakdown, { ...detail, editBase })));
  expect(editBase).toHaveBeenCalledWith(145);
  expect(npc).not.toContain('点数字可改');
  for (const content of [npc, player]) {
    expect(content).toContain('真实直加+2装备+3装备（10%）+15阶位上限-15合计150');
  }
});

it('攻防公式只对六维乘真实倍率，区分换算、固定值和百分比', () => {
  const html = render(createElement(StatBreakdown, {
    label: '物理防御', formula: '体质×3', realMult: 5, close: vi.fn(),
    detail: { base: 212, items: [
      { name: '装备六维换算', amount: 30 }, { name: '装备防御', amount: 8 }, { name: '防御（10%）', amount: 25 },
    ], total: 275 },
  }));
  expect(text(html)).toContain('（体质×3）×5 + 等级×2');
  expect(text(html)).toContain('装备六维换算+30装备防御+8防御（10%）+25合计275');
});

it('未建档的 NPC 不显示默认攻防或可点开的虚构数据', () => {
  const stats = { realMult: 1, derived: { patk: 101, pdef: 202, matk: 303, mdef: 404 }, derivedBreakdown: vi.fn() };
  const html = render(createElement(DerivedStatsGrid, { stats, npc: true, missing: true }));
  expect(html.match(/disabled=""/g)).toHaveLength(4);
  expect(text(html)).toBe('物理攻击—物理防御—法术攻击—法术防御—');
  expect(text(render(createElement(DerivedStatsGrid, { stats })))).toBe('物理攻击101物理防御202法术攻击303法术防御404');
  expect(stats.derivedBreakdown).not.toHaveBeenCalled();
});

it('资源明细显示状态扣减和上限下界，负数只带一个符号', () => {
  const panel = (effect: string) => text(render(createElement(VitalDetails, {
    label: '生命 HP', close: vi.fn(),
    detail: computeVitalBreakdown('hp', attrs, [], [], [{ sourceLabel: '状态', name: '中毒', effect, appliedStatus: true }]),
  })));
  const content = panel('生命上限-20，最大生命降低10%');
  expect(content).toContain('状态·中毒-20状态·中毒-10%');
  expect(content).toContain('-18合计162');
  expect(content).not.toContain('+-');
  expect(panel('生命上限-300')).toContain('状态·中毒-300汇总·上限最低为零+100合计0');
});

it('物品检视保留百分比和宝石，排除条件加成，角色检视使用有效属性', () => {
  const item = { effect: '力量+2，力量+10%', combatStat: '力量+2', gems: [{ statText: '力量+3' }] };
  expect(holoItemProps(item).rows).toEqual([{ label: '力量', value: '+5 +10%' }]);
  expect(holoItemProps({ ...item, condBonus: true }).rows).toEqual([]);
  const npc = { id: 'C1', attrs, realm: '四阶·Lv.31', realAttrs: { str: 3 }, bioStrength: '旧缓存' } as NpcRecord;
  expect(holoNpcProps(npc).rows?.[0]).toEqual({ label: '力量', value: '148' });
  expect(holoNpcProps(npc).power?.value).not.toBe('旧缓存');
});
