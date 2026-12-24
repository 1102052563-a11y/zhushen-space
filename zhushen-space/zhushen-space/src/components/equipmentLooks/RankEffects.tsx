import type { CSSProperties } from 'react';
import { fields, gradeName, ranks, type Field } from './ranks';
import './RankEffects.css';

const etching = [
  '',
  '',
  'M6 95Q23 51 66 34L52 52 75 43M26 63Q12 37 34 10',
  'M-8 38Q20 10 47 38T102 38 M-8 48Q20 20 47 48T102 48',
  'M19 8 21 18 28 20 21 22 19 33 17 22 10 20 17 18ZM79 70l2 8 7 3-7 2-2 9-2-9-8-2 8-3Z',
  'M-5 48 25 12 53 48 22 84ZM24 48 52 12 82 48 52 84ZM52 48 83 12 116 48 83 84Z',
  'M-5 92Q15 8 107 27M-3 104Q17 20 106 37M42 32 46 18 54 25M75 28 80 14 86 27',
  'M8 14 39 43 19 41 42 52 7 84M91 14 61 44 81 42 58 52 95 85M50 8 58 44 50 84 42 44Z',
  'M-4 13 46 57 35 63 52 88 71 66 58 53 105 9 M-4 78 29 46 25 33 53 7 75 31 68 42 103 81',
  'M4 100Q62 81 32 30 54 45 51 66 82 42 62 0 97 31 77 61L95 42 75 87 40 100',
  'M67-2 35 23 51 29 16 63 43 52 37 72 63 56 46 103 M21 9 33 25 10 28 M64 58 87 43 76 77 106 61',
  'M2 102Q41 77 50 4Q67 48 98 67M7 27 36 43 34 24 49 38 63 19 68 44 92 29M17 55 39 72 66 56 92 77',
  'M1 51C4-31 98-4 98 48S10 127 8 63 83 9 87 44 39 97 26 62 62 19 72 51 40 63 51 50Z',
  'M-4 74 29 30 54 62 69 21 111 54M8 6 30 29 38-9 M24 101 52 62 76 93 93 65M68 23 90-7M49 61 53 55 59 61 53 68Z',
  'M-7 100C21 87 34 5 64 1S107 75 27 94 104 44 101 5M-8 77Q33 70 59 0M7 104Q60 84 78 37',
  'M-4 10 18 82 49 95 82 82 104 10 67 54 50 4 33 54Z M4 44 51 81 96 44 M50 34 43 57 50 67 57 57Z',
];
const motif: Record<Field, string> = {
  astral:'M8 89 64 10 92 56 12 47 67 93Z',
  dragon:'M8 88 39 9 42 51 75 4 60 68 96 38',
  crystal:'M51 3 97 51 51 98 5 51Z M51 3V98 M6 51H98',
  eclipse:'M13 14Q82 6 61 73L93 22Q96 99 19 90Q70 67 13 14Z',
};

export function RankMetal({id,grade,field}:{id:string;grade:number;field:Field}) {
  const r = ranks[grade];
  const accent = fields.find(x=>x.id===field)!;
  const tint = (percent:number, base='#0a1225') =>
    'color-mix(in srgb, currentColor '+percent+'%, '+base+')';
  const glint = grade>=9 ? r.edge : tint(r.weight+18, '#526781');
  const baseId = grade<2 ? id : id+'-alloy';
  return <defs>
    <linearGradient id={baseId} gradientTransform={'rotate('+r.tilt+' .5 .5)'} x1=".04" x2=".96" y1=".1" y2=".69">
      <stop stopColor={tint(r.weight*.27)} />
      <stop offset=".25" stopColor={tint(r.weight+3, '#243047')} />
      <stop offset=".32" stopColor={glint} />
      <stop offset=".39" stopColor={tint(r.weight*.94)} />
      <stop offset=".7" stopColor={tint(grade===8 ? 9 : r.weight*.29, grade<2 ? '#0a1225' : accent.shadow)} />
      {grade>=6 && <stop offset=".86" stopColor={tint(grade>=12 ? 46 : 78, grade>=12 ? accent.color : r.edge)} />}
      <stop offset="1" stopColor={tint(r.weight)} />
    </linearGradient>
    {grade>=2 && <pattern id={id} width="1" height="1" viewBox="0 0 100 100" preserveAspectRatio="none" patternUnits="objectBoundingBox">
      <rect width="100" height="100" fill={'url(#'+baseId+')'}/>
      <path d={etching[grade]} fill="none" stroke={r.edge} strokeWidth={grade>=9 ? 2:1.5}
        opacity={grade>=12 ? .31 : grade>=7 ? .27 : .18} />
      {grade>=7 && <path d={motif[field]} fill="none" stroke={accent.fine} strokeWidth="1.3" opacity=".22"/>}
      {grade>=10 && <path className="eq-metal-sheen" fill="#fff" opacity=".17" d="M-12 96 74-8H83L-4 96Z"/>}
      {grade>=13 && <path d="M76 9 80 23 93 28 80 32 76 47 72 32 59 28 72 23Z" fill={r.edge} opacity=".87"/>}
      {grade===15 && <path d="M5 25 17 87 50 95 87 87 95 25" fill="none" stroke="#ffedb7" strokeWidth="3.1"/>}
    </pattern>}
  </defs>;
}

// 以轮廓、切面和冠翼区分品级，让相邻的金色装备在小屏幕仍容易辨别。
const gems = [
  '', 'M10 3 16 10 10 17 4 10Z', 'M10 17Q3 13 4 8L16 3Q17 14 10 17ZM6 15 14 6',
  'M10 2 17 6V13L10 18 3 13V6ZM3 7H17L10 17 5 7', 'M10 1 12 8 18 10 12 12 10 19 8 12 2 10 8 8Z',
  'M3 10 7 4 12 10 7 16ZM8 10 13 4 17 10 13 16Z',
  'M10 2 14 9 10 16 6 9ZM2 5 4 12 10 18 16 12 18 5',
  'M10 1 12 6 17 3 14 9 19 11 13 13 10 19 7 13 1 11 6 9 3 3 8 6Z',
  'M4 2 10 7 16 2 14 9 19 7 15 14 10 18 5 14 1 7 6 9ZM10 8V16',
  'M10 1 14 8 10 15 6 8ZM1 4 4 13 10 18 16 13 19 4 14 10 17 12',
  'M5 17Q0 10 6 5L7 10 11 1 14 9 17 6Q19 17 10 18L8 13Z',
  'M10 4 13 11 10 17 7 11ZM1 2 5 6 8 15 2 11 5 10ZM19 2 15 6 12 15 18 11 15 10Z',
  'M10 2 17 6 18 13 10 18 2 13 3 6ZM10 5 14 10 10 15 6 10ZM1 10H19',
  'M10 1 12 6 18 4 15 10 19 15 13 14 10 19 7 14 1 15 5 10 2 4 8 6ZM10 6 13 10 10 14 7 10Z',
  'M1 9C2 0 9 6 10 10S18 20 19 10 11 6 10 10 1 20 1 9ZM10 1V19',
  'M1 4 6 9 10 1 14 9 19 4 16 15 10 19 4 15ZM3 10 10 14 17 10M10 6 12 10 10 12 8 10Z',
];
export function RankGem({grade}:{grade:number}) {
  if(!grade) return null;
  return <svg className="eq-rank-gem" viewBox="0 0 20 20" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" strokeLinecap="round">
    <path d={gems[grade]} fill="currentColor" fillOpacity=".16"/>
  </svg>;
}

const symbols:Record<Field,string>={
  astral:'M12 1 14 10 20 12 14 14 12 23 10 14 4 12 10 10Z M2 20C-4 11 26-1 22 6S0 27 2 18Z',
  dragon:'M12 2 5 9 1 5 4 15 9 21 7 14 12 17 17 14 15 21 20 15 23 5 19 9Z M12 2V13 M6 10 9 12M18 10 15 12',
  crystal:'M12 1 18 10 12 23 6 10ZM12 1V23M1 7 3 17 12 23 21 17 23 7 15 14 9 14Z',
  eclipse:'M13 2A10 10 0 1 0 22 14Q10 18 13 2Z M18 2 19 6 23 7 19 8 18 12 17 8 13 7 17 6Z',
};
export function RankSelector({grade,count,field,select}:{grade:number;count:number;field:Field;select:(value:Field)=>void}){
  return <div className="eq-families" role="group" aria-label="装备品级特效">
    <div className="eq-field-title">
      <strong>品级特效</strong>
      <span>{grade ? '主环 · '+gradeName(grade)+' ×'+count : '穿戴有品级的装备后显现'}</span>
    </div>
    <p className="eq-ring-rule">同品级件数最多的生效，同数取高阶。满 3、6、9 件各增加一重光环。</p>
    <div className="eq-field-buttons">
      {fields.map(f=><button key={f.id} type="button" aria-pressed={field===f.id} data-field-choice={f.id}
        style={{'--fx-color':f.color,'--fx-shadow':f.shadow} as CSSProperties}
        onClick={()=>select(f.id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
          <path d={symbols[f.id]}/>
        </svg>{f.name}
      </button>)}
    </div>
  </div>;
}
