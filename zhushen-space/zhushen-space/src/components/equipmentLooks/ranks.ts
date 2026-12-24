import { ITEM_GRADES } from '../../store/itemStore';

export const fields = [
  { id:'astral', name:'星轨天仪', color:'#87bcff', fine:'#ffe4a6', shadow:'#121f48' },
  { id:'dragon', name:'熔核龙焰', color:'#ff8459', fine:'#ffe098', shadow:'#431321' },
  { id:'crystal', name:'霜晶王庭', color:'#71f2e8', fine:'#e7f3ff', shadow:'#10324b' },
  { id:'eclipse', name:'幽冥蚀月', color:'#ca97ff', fine:'#ff749d', shadow:'#281337' },
] as const;
export type Field = typeof fields[number]['id'];

export { ranks } from '../../systems/equipmentRankData';
export { equipmentGradeNumber as quality } from '../../store/itemStore';
export const gradeName = (n:number) => ITEM_GRADES[n-1] || '未标品级';
