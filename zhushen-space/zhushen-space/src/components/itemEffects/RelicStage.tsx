import { memo, type CSSProperties, type ReactNode } from 'react';
import { fields, gradeName, ranks, type Field } from '../equipmentLooks/ranks';
import { RankGem } from '../equipmentLooks/RankEffects';
import { RelicArt } from './RelicArt';
import { RelicField } from './RelicField';
import './RelicStage.css';

const roman=['','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII','XIV','XV'];
const Art=memo(RelicArt);
const Emission=memo(RelicField);
interface StageProps {
  field:Field;
  grade:number;
  name?:string;
  category?:string;
  subType?:string;
  appearance?:string;
  description?:string;
  effects?:boolean;
  motion?:boolean;
  children?:ReactNode;
  onField?:(field:Field)=>void;
}

// 同一物品在背包、装备栏、交易与试穿页共用画面。等级只能由当前物品决定。
export function RelicStage({field,grade,name,category,subType,appearance,description,effects=true,motion=true,children,onField}:StageProps) {
  const metal=ranks[grade];
  const family=fields.find(f=>f.id===field)!;
  return <div className="relic-stage" data-grade={grade} data-field={field}
    data-rich={metal.cut} data-motion={motion&&effects} data-media={!!children}
    style={{'--relic-color':metal.tone,'--relic-edge':metal.edge,'--relic-shadow':family.shadow,
      '--relic-accent':family.color} as CSSProperties}>
    <div className="relic-canvas">
      {effects&&grade>0 && <Emission grade={grade} field={field}/>}
      <div className="relic-floor" aria-hidden="true"/>
      {children || <div className="relic-icon" title="物品造型示意">
        <Art category={category} name={name} grade={grade} subType={subType} appearance={appearance} description={description}/>
      </div>}
      <div className="relic-frame" aria-hidden="true">
        {[0,1,2,3].map(i=><svg key={i} viewBox="0 0 58 45" fill="none" stroke="currentColor">
          <path d="M2 26V2H52M6 17V6H30" opacity=".75"/>
          {grade>=5&&<path d="M4 37 6 25 8 37 6 43ZM44 6 36 10 25 6 36 4Z" fill="currentColor"/>}
          {grade>=9&&<path d="M2 20 20 2M2 11 11 2 11 11Z" fill="currentColor"/>}
          {grade>=12&&<path d="M7 24 14 19 17 12 33 6M13 14 18 12 12 24 12 18 5 25Z"/>}
          {grade===15&&<path d="M3 1H55L40 3H12L3 12V34L1 39V2Z" fill="var(--relic-edge)"/>}
        </svg>)}
      </div>
    </div>
    <div className="relic-band">
      <strong><RankGem grade={grade}/>{gradeName(grade)}</strong>
      {grade>0&&<><i/><span>{metal.title}</span><i/><b aria-hidden="true">{roman[grade]}</b></>}
    </div>
    {onField&&effects&&grade>0&&<div className="relic-choices" role="group" aria-label="物品特效">
      {fields.map(f=><button type="button" key={f.id} aria-pressed={field===f.id}
        data-item-field={f.id} onClick={()=>onField(f.id)} style={{'--choice':f.color} as CSSProperties}>
        {f.name}
      </button>)}
    </div>}
  </div>;
}
