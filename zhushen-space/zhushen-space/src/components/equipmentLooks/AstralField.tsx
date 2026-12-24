import './AstralField.css';

const brass = 'var(--eq-astral-brass)';
const gold = 'var(--eq-astral-glint)';
const ice = 'var(--eq-astral-ice)';
const tint = 'var(--eq-astral-tint)';
const light = 'var(--eq-astral-light)';
const rank = 'var(--eq-rank)';
const blue = 'var(--eq-astral-azure)';
const violet = 'var(--eq-astral-violet)';

// 用复合路径刻出十二宫。静态刻线只需一次布局，且无需单独调度大量星点。
function radialMarks(count: number, inner: number, outer: number) {
  return Array.from({ length: count }, (_, i) => {
    const a = i * 2 * Math.PI / count;
    const at = (r: number) => (154 + Math.sin(a)*r).toFixed(2)+' '+(170 - Math.cos(a)*r).toFixed(2);
    return 'M'+at(i%3 ? inner : inner - 9)+'L'+at(outer);
  }).join('');
}
const zodiac = radialMarks(36, 137, 145);
const rays = radialMarks(72, 151, 166);
const chart = [
  [12, 141], [31, 97], [69, 81], [60, 47], [99, 23],
  [214, 31], [246, 23], [270, 70], [297, 89], [287, 119],
  [35, 293], [17, 336], [48, 354], [33, 385], [71, 399],
  [245, 294], [284, 320], [263, 356], [301, 387], [265, 400],
];
const dust = chart.map(([x,y]) => 'M'+x+' '+y+'h.1').join('');
const starMap = 'M12 141 31 97 69 81 60 47 99 23M214 31 246 23 270 70 297 89 287 119 270 70M35 293 17 336 48 354 33 385 71 399M245 294 284 320 263 356 301 387 265 400';
const twinkles = [
  [31,97,.65], [287,119,.74], [48,354,.7], [284,320,.83],
  [99,23,.62], [214,31,.7], [33,385,.52], [301,387,.67],
];

// 星轨天仪。星等沿真实装备品级递进，天球独立于职业和前景装备色。
export function AstralField({ grade, id }: { grade: number; id: string }) {
  if (grade < 1) return null;
  const key = (name: string) => id + '-astral-' + name;
  const href = (name: string) => '#' + key(name);
  const paint = (name: string) => 'url(' + href(name) + ')';
  const metal = paint('metal');
  const flash = (x: number, y: number, size = 1) =>
    <use href={href('star')} transform={`translate(${x} ${y}) scale(${size})`}/>;
  const worlds = grade >= 9;
  const cosmic = grade >= 13;

  return <g pointerEvents="none" className="eq-astral-field" fill="none" stroke="none" aria-hidden="true">
    <defs>
      <linearGradient id={key('metal')} x1=".1" y1="0" x2=".95" y2=".5">
        <stop stopColor={brass}/>
        <stop offset=".26" stopColor={gold}/>
        <stop offset=".53" stopColor={brass} stopOpacity=".35"/>
        <stop offset=".83" stopColor={light}/>
        <stop offset="1" stopColor={brass}/>
      </linearGradient>
      <radialGradient id={key('flare')}>
        <stop stopColor="#fffcee"/>
        <stop offset=".2" stopColor={gold} stopOpacity=".73"/>
        <stop offset=".53" stopColor={brass} stopOpacity=".2"/>
        <stop offset="1" stopColor={brass} stopOpacity="0"/>
      </radialGradient>
      <g id={key('star')} stroke="none">
        <circle r="17" fill={paint('flare')}/>
        <path fill={gold} d="M0-17 2-3 7-7 3-2 14 0 3 2 7 7 2 3 0 17-2 3-7 7-3 2-14 0-3-2-7-7-2-3Z"/>
        <path fill="#fffcdf" d="M0-10 1-1 9 0 1 1 0 10-1 1-9 0-1-1Z"/>
      </g>
      <radialGradient id={key('sky')}>
        <stop stopColor="var(--eq-astral-fog)" stopOpacity=".1"/>
        <stop offset=".51" stopColor="var(--eq-astral-fog)" stopOpacity=".97"/>
        <stop offset=".73" stopColor={blue} stopOpacity=".48"/>
        <stop offset=".87" stopColor={tint} stopOpacity=".18"/>
        <stop offset="1" stopColor={violet} stopOpacity="0"/>
      </radialGradient>
      {grade >= 4 && <linearGradient id={key('ecliptic')}>
        <stop stopColor={gold}/>
        <stop offset=".18" stopColor={tint}/>
        <stop offset=".6" stopColor={violet} stopOpacity=".18"/>
        <stop offset=".94" stopColor={ice}/>
        <stop offset="1" stopColor={gold}/>
      </linearGradient>}
      {grade >= 5 && <radialGradient id={key('sphere')} cx=".24" cy=".21" r=".86">
        <stop stopColor="#fffde6"/>
        <stop offset=".18" stopColor={rank}/>
        <stop offset=".46" stopColor={blue}/>
        <stop offset=".74" stopColor="var(--eq-astral-moon)"/>
        <stop offset=".93" stopColor="#091121"/>
        <stop offset="1" stopColor={ice}/>
      </radialGradient>}
      {worlds && <g id={key('planet')}>
        <ellipse rx="46" ry="9" stroke={metal} strokeWidth="2.5" opacity=".74"/>
        <circle r="23" fill={paint('sphere')} stroke={ice} strokeWidth=".8"/>
        <path d="M-20-11Q-7-3 22-6M-22-4Q-6 4 22 1M-18 13Q-7 18 18 14" stroke={tint} opacity=".42"/>
        <path d="M-46 0A46 9 0 0 0 46 0" stroke={metal} strokeWidth="2.8"/>
        <path d="M-50-2A50 13 0 0 0 50-2" stroke={ice} opacity=".73"/>
        <path d="M-37 6Q-13 11 20 8" stroke={light} strokeWidth="1.2"/>
      </g>}
      {grade >= 11 && <g id={key('meridian')}>
        <path d="M6 91V290M16 88V302M4 213 11 227 18 213 11 163Z" stroke={metal} strokeWidth=".85"/>
        <path d="M11 106V160M11 227V276" stroke={ice} strokeDasharray="2 5"/>
        <path d="M11 140 16 204 11 219 6 204Z" fill={metal}/>
        {flash(11,205,.7)}
      </g>}
      {cosmic && <>
        <radialGradient id={key('gas')}>
          <stop stopColor={tint} stopOpacity=".9"/>
          <stop offset=".38" stopColor={blue} stopOpacity=".71"/>
          <stop offset=".72" stopColor={violet} stopOpacity=".35"/>
          <stop offset="1" stopColor={blue} stopOpacity="0"/>
        </radialGradient>
        <g id={key('whorl')}>
          <ellipse rx="103" ry="60" fill={paint('gas')}/>
          <path d="M-91 15C-66-69 132-48 50 9Q90-26 8-30-67-32-91 15M93-10C58 63-118 64-43-5C-81 57 65 40 93-10"
            fill={paint('ecliptic')} opacity=".56"/>
          <path d="M-78 12C-77-20-19-32 4-16Q-35-21-15 4M78-14C43 36-46 34-23 2" stroke={ice} opacity=".61"/>
          <path d="M-98-3C-50-74 82-45 73-7M98 0C59 69-95 41-57 3" stroke={tint} strokeWidth="2.5" strokeLinecap="round" strokeDasharray=".1 6 .1 12 .1 3"/>
          <ellipse rx="38" ry="20" fill={paint('flare')}/>
        </g>
      </>}
    </defs>

    {/* 围绕天轴布置星云，腰间留出空间。 */}
    <ellipse cx="154" cy="184" rx="175" ry="182" fill={paint('sky')} opacity={grade < 4 ? .3 : 'var(--eq-astral-disk)'}/>
    {cosmic && <g opacity="var(--eq-astral-haze)">
      <use href={href('whorl')} transform="translate(48 223) rotate(-61) scale(1.3 .85)"/>
      <use href={href('whorl')} transform="translate(260 192) rotate(119) scale(1.33 .85)"/>
      {grade >= 15 && <>
        <use href={href('whorl')} transform="translate(154 396) rotate(-5) scale(1.72 .87)"/>
        <use href={href('whorl')} transform="translate(154 59) rotate(-5) scale(1.7 .81)"/>
      </>}
    </g>}

    {grade >= 2 && <path d={dust} stroke={ice} strokeLinecap="round" strokeWidth="2.8" opacity=".9"/>}
    {grade >= 6 && <path d={starMap} stroke={ice} strokeWidth=".95" opacity=".7"/>}
    <g className="eq-astral-pulse">
      {twinkles.slice(0,grade < 3 ? 2 : grade < 6 ? 4 : 8).map(([x,y,s]) =>
        <use key={x} href={href('star')} transform={`translate(${x} ${y}) scale(${s})`}/>)}
    </g>

    <g stroke={tint} opacity={worlds ? .85 : .63}>
      <circle cx="154" cy="170" r="133" strokeWidth="1.2"/>
      {grade >= 3 && <circle cx="154" cy="170" r="138" strokeWidth="4" strokeDasharray="1 5.02"/>}
      {grade >= 5 && <g className="eq-astral-dial" stroke={metal}>
        <circle cx="154" cy="170" r="146" strokeWidth="1.65" strokeDasharray="55 4 11 6.45"/>
        <path d={zodiac} strokeWidth="1.4"/>
        {grade >= 7 && <circle cx="154" cy="170" r="151" strokeDasharray="2 9 2 9 36 21"/>}
      </g>}
      {grade >= 14 && <g stroke={metal}>
        <path d={rays} strokeWidth="1.35"/>
        <circle cx="154" cy="170" r="161" strokeDasharray="22 5 11 2" className="eq-astral-trail"/>
      </g>}
    </g>
    {grade >= 4 && <g stroke={paint('ecliptic')}>
      <ellipse cx="154" cy="188" rx="182" ry="64" transform="rotate(-32 154 188)" strokeWidth="1.75"/>
      {grade >= 5 && <circle cx="16" cy="286" r="8" fill={paint('sphere')}/>}
      {grade >= 7 && <ellipse cx="154" cy="188" rx="182" ry="64" transform="rotate(32 154 188)" strokeWidth="1.5"/>}
      {grade >= 8 && <>
        <path d="M-6 233Q154 506 314 233" strokeWidth="1.65"/>
        <path d="M-6 238Q154 511 314 238" strokeDasharray="1 8 3 3" strokeWidth="4" className="eq-astral-trail"/>
        <circle cx="52" cy="314" r="9" fill={paint('sphere')}/>
        <circle cx="256" cy="314" r="6" fill={paint('sphere')}/>
      </>}
    </g>}

    {worlds && <use href={href('planet')} transform="translate(268 49) rotate(-27)"/>}
    {grade >= 10 && <g transform="translate(41 49)">
      <circle r="36" stroke={metal} strokeWidth="1.4" strokeDasharray="34 3 2 6"/>
      <circle r="26" fill={paint('sphere')}/>
      <path d="M4-26A26 26 0 1 0 22 15Q-24 15 4-26" fill={metal}/>
      {flash(18,12,.95)}
    </g>}
    {grade >= 11 && <>
      <use href={href('meridian')}/>
      <use href={href('meridian')} transform="translate(308 0) scale(-1 1)"/>
    </>}
    {grade >= 12 && <g>
      <path d="M18 311Q16 407 154 421 292 407 290 311M7 366Q154 470 301 366" stroke={metal} strokeWidth="1.5"/>
      <use href={href('planet')} transform="translate(40 368) rotate(24) scale(.73)"/>
      <use href={href('planet')} transform="translate(267 369) rotate(-27) scale(.57)"/>
    </g>}
    {grade >= 15 && <g className="eq-astral-pulse">
      <path d="M10 97 154 6 298 97M16 113 154 14 292 113M30 209 154 451 278 209" stroke={metal} strokeWidth="1.25"/>
      <path d="M4 161H304M4 273H304" stroke={metal} strokeWidth="1.6"/>
      {flash(30,161,1.85)}{flash(278,161,1.85)}
      {flash(26,273,1.22)}{flash(282,273,1.22)}
      {flash(76,32,1.26)}{flash(232,32,1.26)}
    </g>}
  </g>;
}
