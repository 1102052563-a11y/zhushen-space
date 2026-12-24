import { useState } from 'react';
import { useSettings } from '../../store/settingsStore';
import { holoItemProps } from '../../systems/holoProps';
import HoloCard from '../HoloCard';
import HoloInspector from '../HoloInspector';
import { fields, quality, type Field } from '../equipmentLooks/ranks';
import { RelicStage } from './RelicStage';

type ObjectInfo = NonNullable<Parameters<typeof quality>[0]> & {
  name?:string;
  category?:string;
  image?:string;
  subType?:string;
  appearance?:string;
  intro?:string;
  notes?:string;
  description?:string;
  effect?:unknown;
  affix?:unknown;
};
const pref='zhushen:item-field:v1';
function readField():Field {
  try {
    const id=localStorage.getItem(pref);
    return fields.find(f=>f.id===id)?.id ?? 'astral';
  } catch { return 'astral'; }
}

export function ItemShowcase({item}:{item:ObjectInfo}) {
  const [field,choose]=useState(readField);
  const [open,inspect]=useState(false);
  const effects=useSettings(s=>s.holoCardFx);
  const photo=typeof item.image==='string'&&item.image ? holoItemProps(item) : null;
  function select(value:Field) {
    choose(value);
    try { localStorage.setItem(pref,value); } catch { /* 禁用持久存储时仍可在本次查看时切换。 */ }
  }
  return <>
    <RelicStage grade={quality(item)} category={item.category} name={item.name}
      subType={item.subType} appearance={item.appearance}
      description={[item.intro,item.description,item.notes,item.effect].filter(x=>typeof x==='string').join(' ')} field={field} onField={select} effects={effects}>
      {photo && <button type="button" className="relic-photo" onClick={()=>inspect(true)} aria-label="放大检视物品图片" title="点击放大检视">
        <HoloCard {...photo} width={152} mode="hover" style={{width:'100%',height:'100%'}}/>
      </button>}
    </RelicStage>
    {photo && open && <HoloInspector {...photo} open onClose={()=>inspect(false)}/>}
  </>;
}
