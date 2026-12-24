import { fields, type Field } from './ranks';
import type { ReactElement, ReactNode } from 'react';

export type Variant = 0 | 1 | 2 | 3;
type Seal = 'stars'|'crest'|'wind'|'sun'|'frost'|'thorn'|'blaze'|'lotus';
function style(name: string, seal: Seal, color: string, flare: string, trim: string, fabric: string) {
  return { name, seal, color, flare, trim, fabric };
}
type Style = ReturnType<typeof style>;
function wardrobe<T extends string>(id: T, name: string, ...styles: [Style, Style, Style, Style]) {
  return { id, name, styles };
}

// 每一行都是一个职业。光色、收边和织物分开定义，锁定光效时仍有各自的衣料。
export const looks = [
  wardrobe('warrior','战士',
    style('苍钢双锋','crest','#72d6fa','#ffc98a','#f4cc93','#142a42'),
    style('赤鬃破阵','blaze','#fc6c43','#ffd583','#ffc173','#6b201e'),
    style('黑棘执刑','thorn','#c281fc','#ff477b','#d299ed','#271933'),
    style('白曜王卫','sun','#ffe7a5','#78ddff','#fbe4a4','#294065')),
  wardrobe('mage','法师',
    style('星月秘典','stars','#bba0ff','#76e3ff','#cfbbff','#282249'),
    style('熔火咏唱','blaze','#ff6435','#ffda69','#ffc568','#561727'),
    style('深渊巫契','thorn','#c377ff','#46efb3','#df9aff','#241633'),
    style('冰晶王庭','frost','#90e2ff','#ebe8ff','#e0f9ff','#284476')),
  wardrobe('spellblade','近战法师',
    style('星环剑舞','stars','#51e8db','#9583ff','#b3ffef','#132f47'),
    style('雷霆破军','blaze','#808dff','#ffeb81','#efddab','#1a2457'),
    style('蚀魂魔刃','thorn','#f05596','#7644f8','#f992c5','#331938'),
    style('曙光裁决','sun','#ffce68','#fff5cc','#ffe6ac','#624037')),
  wardrobe('ranger','游侠',
    style('苍林鹰哨','wind','#79deb3','#ffe090','#e8d39a','#133931'),
    style('荒野兽猎','blaze','#ec8948','#ffdd9a','#fdcf97','#573424'),
    style('夜棘追踪','thorn','#89a0fc','#aa55f1','#98c8f8','#232442'),
    style('白鹿月弓','frost','#c2f5ff','#a3dcb7','#fff3bd','#245855')),
  wardrobe('paladin','圣骑士',
    style('金翼誓约','sun','#ffd479','#fff6cc','#ffe7ad','#35304a'),
    style('怒火审判','blaze','#ff7147','#ffcf58','#ffd173','#5a1b1c'),
    style('堕落圣堂','thorn','#a681fa','#df396b','#beacfc','#241d3a'),
    style('蔷薇王卫','lotus','#ff9ba7','#ffdda1','#ffe0a5','#6e293e')),
  wardrobe('assassin','刺客',
    style('暮影双刃','wind','#b68aff','#ff78b9','#f596b6','#302046'),
    style('猩红猎杀','blaze','#ff4458','#ffac68','#ff8765','#551a26'),
    style('诡面毒蛛','thorn','#89e981','#a26bf6','#bce98e','#1b302d'),
    style('银翼密令','frost','#b6e2ff','#ffe5b9','#daf6ff','#213757')),
  wardrobe('gunner','枪械师',
    style('黄铜游侠','crest','#ffac67','#f0e8be','#efb776','#493225'),
    style('重炮狂徒','blaze','#ff742f','#fbea50','#fcca55','#59262c'),
    style('幽冥特工','thorn','#58e9f5','#956bfe','#72dcee','#172743'),
    style('白金礼装','sun','#ffdf85','#f2f8ff','#fae6b5','#363a55')),
  wardrobe('oracle','神官',
    style('圣羽祈愿','sun','#ffe7ac','#ff9dba','#ffe7bf','#573c52'),
    style('赤莲净业','lotus','#ff705f','#ffc43e','#ffd583','#6c1d27'),
    style('鸦羽丧钟','thorn','#a586f8','#ff516a','#bd9ed8','#201833'),
    style('琉璃禅心','lotus','#6cebdc','#ddff9f','#f4e1a6','#21505a')),
  wardrobe('lancer','龙骑士',
    style('苍穹龙枪','crest','#87b1ff','#89f6fa','#c1dfff','#1b315f'),
    style('熔岩逆鳞','blaze','#ff7747','#ffda58','#ffbc70','#602423'),
    style('冥龙葬骑','thorn','#9d67f9','#5cfff3','#ad9eff','#251740'),
    style('白龙圣使','sun','#ffedbc','#aad8ff','#fff0ab','#324972')),
  wardrobe('summoner','召唤师',
    style('双灵盟约','stars','#6feaca','#9aa2ff','#a2ffe5','#193c44'),
    style('焰龙御使','blaze','#ff8848','#ffdb66','#ffd893','#551e29'),
    style('亡魂牧者','thorn','#81f6ce','#c371ea','#c0e1bd','#183033'),
    style('森灵花冠','lotus','#97e290','#ffbdb2','#e5eda0','#1e4730')),
  wardrobe('berserker','狂战士',
    style('赤焰战狂','blaze','#ff685d','#ffc672','#ffc173','#481927'),
    style('霜狼酋长','frost','#7ccfff','#caeaff','#bfdfff','#1f3b5b'),
    style('骸骨食魂','thorn','#c9ee7e','#8c4be7','#e8d6ad','#2b2332'),
    style('狮心英灵','sun','#ffc465','#fae5a0','#ffdc98','#553237')),
  wardrobe('ronin','浪人',
    style('落樱旅人','wind','#ff91a2','#ffe3b2','#ffd5aa','#462738'),
    style('赤鬼修罗','blaze','#ff573a','#ffbd5c','#ebb770','#611927'),
    style('无月鸦天狗','thorn','#a899ef','#e44572','#b4a5f6','#261e39'),
    style('鹤羽剑圣','wind','#cde9f3','#f8c766','#fff2c0','#244261')),
];
export type Profession = typeof looks[number];
export type LookId = Profession['id'];
export type Look = Omit<Style,'name'> & { id: LookId; name: string; variant: Variant; title: string };
export const variants: readonly Variant[] = [0,1,2,3];
export function costume(job: Profession, variant: Variant = 0): Look {
  const {name:title, ...colors} = job.styles[variant];
  return {id:job.id, name:job.name, variant, title, ...colors};
}

export type LookArtProps = {
  look: LookId;
  variant: Variant;
  plate: (key: string, art: ReactNode) => ReactElement;
  pair: (art: ReactNode) => ReactElement;
};

// 光晕和符文有独立配色，不能改变装备槽位的品级颜色。
export const palettes = [
  { id:'frost', name:'霜月', color:'#81d8ff', flare:'#e2edff' },
  { id:'jade', name:'翡翠', color:'#52e6c5', flare:'#d4fa9f' },
  { id:'gold', name:'鎏金', color:'#ffd17d', flare:'#fff0bc' },
  { id:'ember', name:'熔火', color:'#ff7050', flare:'#ffca70' },
  { id:'rose', name:'绯樱', color:'#ff8ca6', flare:'#ffe3b2' },
  { id:'astral', name:'星紫', color:'#b38aff', flare:'#71d8ff' },
] as const;
export type PaletteId = 'auto' | typeof palettes[number]['id'];
export interface Appearance {
  look: LookId;
  variants: Partial<Record<LookId,Variant>>;
  palette: PaletteId;
  field: Field;
  motion: boolean;
}
const prefKey = (owner: string) => 'zhushen:equipment-look:v1:' + owner;
export function readAppearance(owner: string): Appearance {
  let stored: Partial<Appearance> | null = null;
  try { stored = JSON.parse(localStorage.getItem(prefKey(owner)) || 'null'); }
  catch { /* 无持久存储时使用初始外观 */ }
  const selected: Appearance['variants'] = {};
  for (const {id} of looks) {
    const v = stored?.variants?.[id];
    if (v !== undefined && variants.includes(v)) selected[id] = v;
  }
  return {
    variants: selected,
    field: fields.find(item => item.id === stored?.field)?.id ?? fields[0].id,
    look: looks.find(item => item.id === stored?.look)?.id ?? 'warrior',
    palette: palettes.find(item => item.id === stored?.palette)?.id ?? 'auto',
    motion: stored?.motion !== false,
  };
}
export function rememberAppearance(owner: string, value: Appearance) {
  try { localStorage.setItem(prefKey(owner), JSON.stringify(value)); }
  catch { /* 仍可在当前页面切换 */ }
}
