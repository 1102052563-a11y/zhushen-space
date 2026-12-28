import { useState } from 'react';
import { useSettings } from '../../store/settingsStore';
import { holoItemProps } from '../../systems/holoProps';
import HoloCard from '../HoloCard';
import HoloInspector from '../HoloInspector';
import { fields, type Field } from '../equipmentLooks/ranks';
import { AtlasButton } from '../resonance/AtlasButton';
import type { ForgeItem } from '../resonance/catalog';
import { ForgeMark } from '../resonance/ForgeMark';
import { Resonance } from '../resonance/Resonance';
import { RelicStage } from './RelicStage';
import { relicProps } from './relicProps';
const pref='zhushen:item-field:v1';
function readField():Field {
  try {
    const id=localStorage.getItem(pref);
    return fields.find(f=>f.id===id)?.id ?? 'astral';
  } catch { return 'astral'; }
}

export function ItemForgeLabel({item}:{item:ForgeItem}) {
  if (!(Number(item.enhanceLevel) > 0)) return null;
  return <div className="inline-flex items-center gap-1 text-xs text-dim">强化 <ForgeMark item={item}/></div>;
}

export function ItemShowcase({item}:{item:ForgeItem}) {
  const [field,choose]=useState(readField);
  const [open,inspect]=useState(false);
  const [expanded, setExpanded] = useState(false);
  const effects=useSettings(s=>s.holoCardFx);
  const photo=typeof item.image==='string'&&item.image ? holoItemProps(item) : null;
  function select(value:Field) {
    choose(value);
    try { localStorage.setItem(pref,value); } catch { /* 禁用持久存储时仍可在本次查看时切换。 */ }
  }
  return <>
    <RelicStage {...relicProps(item)} field={field} onField={select} effects={effects}>
      {photo && <button type="button" className="relic-photo" onClick={()=>inspect(true)} aria-label="放大检视物品图片" title="点击放大检视">
        <HoloCard {...photo} width={152} mode="hover" style={{width:'100%',height:'100%'}}/>
      </button>}
    </RelicStage>
    {effects && (item.enhanceLevel ?? 0) > 0 && (
      <div className="mt-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
            className="inline-flex items-center justify-center gap-1.5 min-h-9 text-[13px] text-dim hover:text-god">
            {expanded ? '收起强化特效' : '查看强化特效'}
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={expanded ? 'rotate-180' : ''}>
              <path d="M2 4 6 8 10 4" stroke="currentColor" strokeWidth="1.5" fill="none"/>
            </svg>
          </button>
          <AtlasButton item={item}/>
        </div>
        {expanded && <Resonance kind="gear" item={item}/>}
      </div>
    )}
    {photo && open && <HoloInspector {...photo} open onClose={()=>inspect(false)}/>}
  </>;
}
