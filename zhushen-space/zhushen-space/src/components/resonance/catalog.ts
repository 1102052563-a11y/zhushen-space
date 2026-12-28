import { gearCatalog, detectGear, type GearPart } from '../itemEffects/gear/catalog';
import { detectWeapon, weaponKinds, type WeaponKind } from '../itemEffects/weaponKind';
import { relicProps, type RelicItem } from '../itemEffects/relicProps';
import { equipSigns, garmentMark, gearTitle, weaponTitle } from './motifs';
import { MAX_ENHANCE } from '../../systems/enhanceEngine';

export type ForgeItem = RelicItem & { enhanceLevel?: number };
export const locations = {
  weapon:'武器', head:'头部', upper:'外衣', inner:'内衬', lower:'下装', shoulder:'肩部',
  arms:'手臂', hands:'手部', belt:'腰带', feet:'鞋子', accessory:'饰品', vehicle:'载具', shield:'通用防具',
};
export type Family = keyof typeof locations;
export const families = Object.keys(locations) as Family[];
const weapons: Record<WeaponKind, [string,string]> = {
  sword:['长剑','ff541c'],greatsword:['巨剑','ff7d21'],katana:['太刀','67cfff'],scimitar:['弯刀','60efde'],
  dagger:['匕首','9862ff'],twin:['双刃短刀','f05464'],rapier:['刺剑','9becff'],gunblade:['枪刃','675cff'],
  claw:['手爪','ff4264'],axe:['战斧','f44727'],hammer:['战锤','ffaf3b'],scythe:['战镰','b369ff'],
  lance:['长枪','6ca9ff'],halberd:['方天画戟','ff433b'],chain:['链枷','fc7958'],bow:['长弓','42ceff'],
  crossbow:['十字弩','5ee8ce'],gun:['突击步枪','ff7235'],pistol:['手枪','ff9960'],revolver:['左轮','fbc14b'],
  sniper:['狙击枪','3aceff'],shotgun:['霰弹枪','ef5544'],heavy:['重炮','ff7d3e'],staff:['法杖','9a74ff'],
  wand:['魔杖','5cdfff'],orb:['法球','e05df2'],chakram:['环刃','61e1f7'],fan:['铁扇','5ce7c5'],
};
const familyHues:Record<GearPart,string>={head:'#f6b34f',upper:'#ff6342',inner:'#66bfff',lower:'#7fcfff',shoulder:'#c7a4ff',hands:'#f4764f',arms:'#42e0c8',belt:'#e7b249',feet:'#69dfff',accessory:'#bb84ff',vehicle:'#6ca8ff'};
const accents='ffc65d ab90ff 49e8d1 74baff f9a55e 83a6ff ea6d88 72dcb2 bb95ff ff7558'.split(' ');
function mix(a:string,b:string,k:number){
  return '#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-k)+parseInt(b.slice(i,i+2),16)*k).toString(16).padStart(2,'0')).join('');
}
export interface Motif {
  id:number;
  key:string;
  label:string;
  index:number;
  part:Family;
  color:string;
  title:string;
  glyph:string;
  item:ForgeItem;
}

// 图鉴和真实物品都从原有的款式列表取形。强化色不读取品阶。
function entries(part:Family):Omit<Motif,'id'>[]{
  if(part==='weapon')return weaponKinds.map((key,index)=>{
    const [label,hex]=weapons[key];
    return {part,key,index,label,color:'#'+hex,title:weaponTitle(key),glyph:equipSigns[key],
      item:{category:'武器',name:label,equipSlot:'weapon:main'}};
  });
  if(part==='shield')return [{part,key:'shield',index:0,label:'盾牌',color:'#67e8d3',title:'万垒同心',
    glyph:equipSigns.shield,item:{category:'防具',name:'盾牌'}}];
  const category=part==='accessory'?'饰品':part==='vehicle'?'载具':'防具';
  return gearCatalog[part].map(({key,label},index)=>({
    key,index,label,part,title:gearTitle(part,index),glyph:garmentMark(part,index),
    color:[0,4,7].includes(index)?familyHues[part]:mix(familyHues[part],'#'+accents[index],.78),
    item:{name:label,category,equipSlot:category==='防具'?'armor:'+part:part+':#1'},
  }));
}
export const inventory:Motif[]=families.flatMap(entries).map((m,id)=>({...m,id}));
const byKey=new Map(inventory.map(m=>[m.part+':'+m.key,m]));
export function identify(item:ForgeItem):Motif|undefined {
  const props=relicProps(item);
  const gear=detectGear(props);
  if(gear)return byKey.get(gear.part+':'+gear.style.key);
  const weapon=detectWeapon(props);
  if(weapon)return byKey.get('weapon:'+weapon);
  if(/盾|圆牌/.test(props.name||''))return byKey.get('shield:shield');
  return undefined;
}
export function forgeTone(m:Motif|undefined,n:number){
  const h=m?.color??'#fbb454';
  return !n?'#939fb2':n<=3?mix('#cfdaef',h,.18*n):h;
}
export function forgeLevel(level:unknown){
  const n=Number(level);
  return Number.isFinite(n)?Math.min(MAX_ENHANCE,Math.max(0,Math.floor(n))):0;
}
