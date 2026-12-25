import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SLOT_DEFS } from '../../../systems/equipSlots';
import { RelicArt } from '../RelicArt';
import { detectGear, gearCatalog, type GearPart } from './catalog';
import type { RelicIdentity } from '../weaponKind';

const parts = Object.keys(gearCatalog) as GearPart[];
const category = (part: GearPart) => part === 'accessory' ? '饰品' : part === 'vehicle' ? '载具' : '防具';
const slot = (part: GearPart) => category(part) === '防具' ? 'armor:' + part : part + ':#1';
const render = (item: RelicIdentity, grade = 9) =>
  renderToStaticMarkup(createElement(RelicArt, { ...item, grade }));

describe('装备图鉴', () => {
  it('现有每个非武器位都有对应的无图外观，包括六个饰品位', () => {
    for (const {key,group} of SLOT_DEFS) {
      if (group === 'weapon') continue;
      const part = group === 'armor' ? key.split(':')[1] : group;
      const gear = detectGear({equipSlot:key,name:'拂晓',category:group === 'armor' ? '防具' : undefined});
      expect(gear?.part, key).toBe(part);
    }
  });

  it.each(parts)('%s 的十种外观能从背包名称、类型和槽位描述识别，均能独立绘制', part => {
    const options = gearCatalog[part];
    expect(new Set(options.map(s=>s.key)).size).toBe(10);
    const drawings = new Set<string>();
    for (const {key,label} of options) {
      const identity = {category:category(part),name:label};
      for (const item of [identity, {...identity, name:'静夜',subType:label},
        {...identity, name:'曦光',equipSlot:slot(part),appearance:'外观为' + label}]) {
        expect(detectGear(item), JSON.stringify(item)).toMatchObject({part,style:{key}});
      }
      for (const n of [0,1,9,12,15]) {
        const svg=render(identity,n);
        expect(svg).toContain('data-gear="'+part+':'+key+'"');
        expect(svg).not.toMatch(/NaN|undefined|data-weapon=/);
        if (n===1) drawings.add(svg.split('</defs>')[1].replace(/relic-[^)" ]+/g,'material'));
      }
    }
    expect(drawings.size).toBe(10);
  });

  it.each([
    ['上衣','upper'],['下衣','lower'],['下装','lower'],['外衣','upper'],['内衬','inner'],
    ['羽翼靴','feet'],['头盔','head'],['臂盾','arms'],['腕盾','arms'],['肩盾','shoulder'],['披风','shoulder'],['护手','hands'],['战术腰带','belt'],
  ])('通用或易混名称 %s 归到正确部位', (name,part) => {
    expect(detectGear({category:'防具',name})?.part).toBe(part);
  });

  it('已知细分优先，粗略部位允许细化，跨部位说明不会改掉正确的图标', () => {
    const armor = {category:'防具'};
    expect(detectGear({...armor,name:'夜行甲',subType:'风衣',appearance:'闪亮的腿甲'})?.style.label).toBe('风衣');
    expect(detectGear({...armor,name:'夜行百褶裙',subType:'下衣'})?.style.label).toBe('百褶裙');
    expect(detectGear({...armor,name:'无声',equipSlot:'armor:legs',description:'黑色战术裤'})?.style.label).toBe('战术裤');
    expect(detectGear({...armor,name:'夜行',equipSlot:'armor:inner',description:'与战靴搭配'})?.part).toBe('inner');
    expect(detectGear({...armor,name:'战术长裤'})?.style.label).toBe('战术裤');
    expect(detectGear({...armor,name:'夜行机械护臂',subType:'护臂'})?.style.label).toBe('机械臂');
    expect(detectGear({...armor,name:'霜刃·尖刺 肩甲',subType:'肩甲'})?.style.label).toBe('尖刺肩甲');
    expect(detectGear({category:'饰品',name:'龙牙耳坠',equipSlot:'weapon:off2'})?.style.label).toBe('耳坠');
    expect(detectGear({category:'特殊物品',name:'青云飞舟',equipSlot:'vehicle:#1'})?.style.label).toBe('远航飞舟');
  });

  it.each([
    ['材料','战靴碎片'],['宝石','头盔宝石'],['消耗品','隐形斗篷药剂'],['重要物品','战甲图纸'],
    ['防具','白银圆盾'],['武器','指虎'],['武器','飞剑'],['特殊物品','胸甲宝箱'],['工具','皮带打孔器'],
  ])('保留 %s / %s 原本的物品类型', (category,name) => {
    const item = {category,name,description:'可搭配战术裤和腰带'};
    expect(detectGear(item)).toBeUndefined();
    expect(render(item)).not.toContain('data-gear=');
  });
});
