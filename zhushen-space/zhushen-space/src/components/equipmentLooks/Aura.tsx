import { WornRings } from './WornRings';
import { memo } from 'react';
import { AstralField } from './AstralField';
import { DragonField } from './DragonField';
import { EclipseField } from './EclipseField';
import { CrystalField } from './CrystalField';
import type { Field } from './ranks';
const fields = { astral:memo(AstralField), dragon:memo(DragonField), eclipse:memo(EclipseField), crystal:memo(CrystalField) };
import type { Look } from './types';

const tracery = {
  frost: { count: 12, d: 'M0-150 9-119 0-73-9-119ZM0-78V-143 M-15-133 0-115 15-133 M-17-119 0-98 17-119' },
  blaze: { count: 16, d: 'M0-78 Q-22-99 -9-126 Q-12-110 -4-107 Q-10-134 13-151 Q2-134 12-121 Q20-108 0-78Z M0-85 Q-8-104 3-116 L0-105 6-109Z' },
  thorn: { count: 10, d: 'M0-152 7-116 22-129 9-103 0-66-9-103-22-129-7-116Z M0-90V-137M-10-107 Q-38-108-39-145 Q-24-120-6-121' },
  lotus: { count: 14, d: 'M0-150 C36-118 12-99 0-74 C-12-99-36-118 0-150Z M0-141 Q-13-128 0-94 Q13-128 0-141Z' },
};

function Ornament({seal}:{seal:Look['seal']}) {
  if (!(seal in tracery)) return null;
  const motif=tracery[seal as keyof typeof tracery];
  return <g transform="translate(154 169)" stroke="var(--eq-flare)" strokeWidth="1" strokeLinejoin="round">
    {Array.from({length:motif.count},(_,i)=><path key={i} d={motif.d}
      transform={'rotate('+360*i/motif.count+')'} fill="currentColor" fillOpacity=".14" fillRule="evenodd"
      opacity={i%2 ? .45 : .78}/>)}
  </g>;
}

// 光环只负责空间层次。命中区域始终来自前方的装备组件。
export function Aura({ look, id, grade, count, field }: { look:Look; id:string; grade:number; count:number; field:Field }) {
  const Emission = fields[field];
  const ray = look.seal === 'sun';
  const angle = look.seal === 'wind' ? -26 : 0;
  return <g className={'eq-aura eq-seal-' + look.seal} pointerEvents="none" fill="none" stroke="currentColor">
    <defs>
      <radialGradient id={id+'-lightwell'}>
        <stop stopColor="var(--eq-aura)" stopOpacity=".43"/>
        <stop offset=".56" stopColor="var(--eq-aura)" stopOpacity=".12"/>
        <stop offset="1" stopColor="var(--eq-aura)" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id+'-sweep'} x2="0" y2="1">
        <stop stopColor="var(--eq-flare)" stopOpacity=".06"/>
        <stop offset=".33" stopColor="var(--eq-flare)" stopOpacity=".72"/>
        <stop offset="1" stopColor="var(--eq-aura)" stopOpacity="0"/>
      </linearGradient>
      <path id={id+'-spark'} d="M0-7C.8-1 1-1 5 0 1 1 1 1 0 7-1 1-1 1-5 0-1-1-1-1 0-7" />
    </defs>
    <ellipse cx="154" cy="160" rx="200" ry="220" fill={'url(#'+id+'-lightwell)'} stroke="none"/>
    <g opacity={grade ? Math.min(.46, .10+grade*.025) : .25} className="eq-celestial" transform={'rotate('+angle+' 154 169)'}>
      <circle cx="154" cy="169" r="139" opacity=".30"/>
      <circle cx="154" cy="169" r="143" strokeDasharray="1 11.48" strokeWidth="5" opacity=".43"/>
      <circle cx="154" cy="169" r="151" strokeWidth=".7" opacity=".25"/>
      <g className="eq-orbit">
        <circle cx="154" cy="169" r="147" strokeDasharray="68 3 2 3 1 39" stroke="var(--eq-flare)" opacity=".69"/>
        {Array.from({length:8}, (_,i)=><g key={i} transform={'rotate('+i*45+' 154 169)'}>
          <path d="M154 12 159 22 154 30 149 22Z" strokeWidth=".8" opacity=".8"/>
          <use href={'#'+id+'-spark'} x="154" y="22" fill="var(--eq-flare)" stroke="none"/>
        </g>)}
      </g>
      {look.seal === 'stars' && <g stroke="var(--eq-flare)" strokeWidth=".8">
        <path opacity=".6" d="M154 30 274 239H34ZM34 99H274L154 308Z"/>
        <path opacity=".44" d="M34 99 154 30 274 99V239L154 308 34 239Z"/>
        <circle cx="154" cy="169" r="108" strokeDasharray="3 6" opacity=".5"/>
      </g>}
      {look.seal === 'crest' && <g stroke={'url(#'+id+'-sweep)'} strokeWidth="1.3">
        <path d="m154 12 135 106-34 148-101 105L53 266 19 118Z"/>
        <path d="m154 4 110 83 25 67-135 191L19 154 44 87Z"/>
        <path d="M20 128 154 29 288 128M8 166 154 307 300 166" opacity=".55"/>
      </g>}
      {look.seal === 'wind' && <g stroke={'url(#'+id+'-sweep)'}>
        <path d="M12 217C-15 81 142-18 242 72 150 40 33 92 12 217Z" fill={'url(#'+id+'-sweep)'} opacity=".72"/>
        <path d="M283 108Q270 246 63 304Q268 282 283 108M239 92C115 18 3 166 20 263" strokeWidth="1.5"/>
        <path d="M69 277Q234 242 287 85" strokeDasharray="12 7"/>
      </g>}
      <Ornament seal={look.seal}/>
      {ray && <g stroke="var(--eq-flare)">
        {Array.from({length:36},(_,i)=><path key={i} transform={'rotate('+i*10+' 154 169)'}
          d={i%3 ? 'M154 38V70' : 'M154 21 158 64 154 130 150 64Z'} opacity={i%3 ? .24:.58}/>)}
      </g>}
    </g>
    <g opacity={grade ? .12 : .28} stroke={'url(#'+id+'-sweep)'}>
      <circle cx="154" cy="86" r="73" strokeWidth="1.8"/>
      <circle cx="154" cy="86" r="79" strokeDasharray="20 3 2 4"/>
      <path d="M85 24Q-1 121 50 337M223 24Q309 121 258 337"/>
    </g>
    {grade>0 && <g className="eq-rank-field" stroke="none" fill="none" data-rank={grade}>
      <Emission grade={grade} id={id+'-'+field}/>
    </g>}
    <g className="eq-grounds" opacity={grade >= 10 ? .74 : .5}>
      <ellipse cx="154" cy="431" rx="148" ry="27" stroke="none" fill={'url(#'+id+'-lightwell)'}/>
      <ellipse cx="154" cy="434" rx="146" ry="19" opacity=".48"/>
      <ellipse cx="154" cy="434" rx="133" ry="16" strokeDasharray="29 6 8 4" opacity=".65"/>
      <ellipse cx="154" cy="434" rx="119" ry="13" stroke="var(--eq-flare)" opacity=".79"/>
      <path d="M8 433h30m232 0h30M145 451l9-4 9 4-9 4Z" fill="var(--eq-flare)"/>
    </g>
    {grade>0 && <WornRings count={count}/>}
    <g stroke="none" fill="var(--eq-flare)">
      {Array.from({length:Math.min(18,2+grade)},(_,i)=>{
        const x = 8 + (i*19 % 66);
        return <g key={i} transform={'translate('+(i%2 ? x : 308-x)+' '+(48+i*103%381)+')'}>
          <g className="eq-ember" style={{animationDelay:(-i*.735)+'s'}}>
            {i%3===0 ? <use href={'#'+id+'-spark'} transform="scale(.68)"/> : <circle r={i%2 ? 1:1.5}/>}
          </g>
        </g>;
      })}
    </g>
  </g>;
}
