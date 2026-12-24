import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RelicArt } from './RelicArt';
import { detectWeapon, weaponKinds, type WeaponKind, type RelicIdentity } from './weaponKind';

const examples: Record<WeaponKind, string> = {
  sword:'破晓', greatsword:'双手巨剑', katana:'太刀', scimitar:'弯刀', dagger:'匕首',
  twin:'双刃短刀', rapier:'刺剑', gunblade:'枪刃', claw:'手爪', axe:'战斧',
  hammer:'战锤', scythe:'战镰', lance:'长枪', halberd:'方天画戟', chain:'链枷',
  bow:'长弓', crossbow:'十字弩', gun:'突击步枪', pistol:'手枪', revolver:'左轮',
  sniper:'狙击枪', shotgun:'霰弹枪', heavy:'重炮', staff:'法杖', wand:'魔杖',
  orb:'法球', chakram:'环刃', fan:'铁扇',
};
const render = (props:RelicIdentity, grade = 9) =>
  renderToStaticMarkup(createElement(RelicArt, { grade, ...props }));

describe('物品造型识别', () => {
  it.each(weaponKinds)('识别 %s，渲染对应的武器图与品级纹章', kind => {
    const item = { category:'武器', name:examples[kind] };
    expect(detectWeapon(item)).toBe(kind);
    const art = [1,9,12,15].map(n=>render(item,n));
    for (const svg of art) {
      expect(svg).toContain('data-weapon="'+kind+'"');
      expect(svg).not.toMatch(/NaN|undefined/);
    }
    expect(new Set(art.map(x=>x.length)).size).toBe(4);
  });

  it('每类有不同的实物主体，不能只修改标识或换颜色', () => {
    const shapes = weaponKinds.map(kind => render({ category:'武器', name:examples[kind] })
      .split('</defs>')[1].replace(/relic-[^)" ]+/g, 'material'));
    expect(new Set(shapes).size).toBe(weaponKinds.length);
  });

  it.each([
    ['双刃斧','axe'], ['双手剑','greatsword'], ['龙枪','lance'], ['红缨枪','lance'],
    ['长枪管步枪','gun'], ['枪剑·暮刃','gunblade'], ['军用左轮手枪','revolver'],
    ['重型狙击步枪','sniper'], ['霰弹枪','shotgun'], ['多管机枪','heavy'],
    ['月轮环刃','chakram'], ['逆鳞短剑','dagger'], ['弓弩','crossbow'],
    ['月光短法杖','wand'], ['魔导法球','orb'], ['铁扇','fan'],
  ])('处理包含复合词的 %s', (name,kind) => {
    expect(detectWeapon({ category:'武器', name })).toBe(kind);
  });

  it('已入库物品先读细分类与名称，未知名称再读外观与描述', () => {
    expect(detectWeapon({category:'武器',name:'夜幕',subType:'双刃短刀',appearance:'长枪'})).toBe('twin');
    expect(detectWeapon({category:'武器',name:'月剑',subType:'法杖'})).toBe('staff');
    expect(detectWeapon({category:'武器',name:'夜幕手枪',subType:'枪械',appearance:'狙击枪'})).toBe('pistol');
    expect(detectWeapon({category:'武器',name:'夜幕',subType:'枪械',appearance:'一把银色左轮手枪'})).toBe('revolver');
    expect(detectWeapon({category:'武器',name:'夜幕',appearance:'一柄长枪',description:'火枪'})).toBe('lance');
    expect(detectWeapon({category:'武器',name:'夜幕',description:'这是一柄双手大剑'})).toBe('greatsword');
    expect(detectWeapon({category:'武器',name:'夜幕'})).toBe('sword');
  });

  it.each([
    ['材料','断剑碎片'], ['材料','长枪枪头'], ['武器','旧剑鞘'], ['特殊物品','步枪弹匣'],
    ['道具','枪械技能书'], ['消耗品','枪刃药剂'], ['饰品','枪神戒指'],
    ['饰品','太刀吊坠'], ['饰品','烈焰法杖'], ['防具','刀锋手甲'], ['防具','魔法盾'],
    ['宝石','炽热法球'], ['工具','铁锤'], ['特殊物品','长剑宝箱'], ['载具','火炮战车'],
  ])('非武器 %s / %s 不因名字或说明带武器名而误判', (category,name) => {
    const item = {category,name,appearance:'双剑形状',description:'提升剑术伤害'};
    expect(detectWeapon(item)).toBeUndefined();
    const svg = render(item);
    expect(svg).not.toContain('data-weapon=');
    expect(svg).toContain('<path');
  });
});
