import { ringCount } from './wornGrades';

// 光环在脚下的投影平面内转动，外沿每枚刻印对应一件同品级装备。
export function WornRings({count}:{count:number}) {
  if (!count) return null;
  const layers=ringCount(count);
  return <g className="eq-worn-rings" data-rings={layers} transform="translate(154 433) scale(1 .139)"
    fill="none" stroke="var(--eq-rank)" strokeWidth="2.2" pointerEvents="none">
    {Array.from({length:layers},(_,i)=><g key={i} className="eq-set-orbit">
      <circle r={148-i*12} opacity={i===0 ? .93 : .78} strokeDasharray={['55 3 8 4','12 7','29 4 5 4','2 5'][i]}/>
      {i>0 && <path d="M-7 0 0-18 7 0 0 18Z" transform={'translate(0 '+(148-i*12)+')'} fill="var(--eq-rank)"/>}
    </g>)}
    <g className="eq-set-marks">
      {Array.from({length:count},(_,i)=><g key={i} transform={'rotate('+(i*360/count)+') translate(0 147)'}>
        <path d="M-6 0 0-28 6 0 0 28Z" fill="var(--eq-rank)" strokeWidth="1"/>
        <circle r="2.8" fill="white" stroke="none"/>
      </g>)}
    </g>
  </g>;
}
