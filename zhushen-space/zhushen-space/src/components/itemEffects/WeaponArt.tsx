import type { ReactElement, ReactNode } from 'react';
import type { WeaponKind } from './weaponKind';

type ExtraWeapon = Exclude<WeaponKind, 'sword' | 'staff' | 'bow' | 'lance' | 'hammer' | 'gun'>;
interface Props {
  kind: ExtraWeapon;
  grade: number;
  steel: string;
  enamel: string;
  gold: string;
  stone: string;
  body: string;
  crest(x: number, y: number, scale?: number): ReactElement;
  shine(x: number, y: number, scale?: number): ReactElement;
}

const color = 'var(--relic-color, #99f6e4)';
const edge = 'var(--relic-edge, #dafbff)';
const ivory = '#fffde6';
const ink = '#081124';
const mirror = (piece: ReactNode) => <>{piece}<g transform="scale(-1 1)">{piece}</g></>;

/** 共享实物图的金属渐变和品级宝石。武器以握点或轴心为局部原点，旋转后保持在 160 方框内。 */
export function WeaponArt({kind, grade, steel, enamel, gold, stone, body, crest, shine}: Props) {
  const fine = grade >= 9, ornate = grade >= 12, mythic = grade >= 15;
  const handle = <g>
    <path d="M-6-6H6V34L0 48-6 34Z" stroke={gold} strokeWidth="2" fill={body}/>
    <path d="M-5 4 5 10-5 16 5 22-5 28 5 34" stroke={color} strokeWidth="2"/>
    <path d="M-10 34 0 28 10 34 0 46Z" fill={gold}/>
    <path d="M0 32 6 35 0 41-6 35Z" fill={enamel}/>
  </g>;
  const longHandle = <g>
    <path d="M-5-10H5L7 103 0 118-7 103Z" fill={body} stroke={gold} strokeWidth="2"/>
    <path d="M-3 19H2V104L-3 99Z" fill={enamel}/>
    <path d="M-5 29 5 36-5 44 5 51-5 58 5 66-5 76" stroke={gold} strokeWidth="2"/>
    {fine && crest(0,96,.54)}
  </g>;
  const bladeMarks = <path stroke={edge} strokeWidth="1.25" d="M0-97 4-79 0-66-4-79ZM0-83V-29"/>;
  const knife = <g>
    {handle}
    <path d="M-17-14-20-43 7-107 18-61 17-23 8-11Z" fill={steel} stroke={edge}/>
    <path d="M5-99 3-38 16-29 6-12-16-22-12-42Z" fill={enamel}/>
    <path d="M5-99 0-52-15-27-12-43Z" fill={ivory}/>
    <path d="M-3-27 6-69 12-41Z" fill={ink}/>
    <path d="M-33-33-16-22 2-27 17-18 30-26 21-4 2 2-23-9Z" fill={gold} stroke={ink}/>
    <path d="M-27-25-10-16-17-13Z" fill={ivory}/>
    {fine && <path d="M12-67 22-54 14-49 23-44 14-36" fill={gold}/>}
    {crest(0,-13,.98)}
  </g>;
  switch (kind) {
    case 'greatsword':
      return <g transform="translate(49 112) rotate(45)">
        {handle}
        <path fill={body} stroke={gold} strokeWidth="2" d="M-28-21-40-90-6-142 31-111 29-84 22-77 31-69 22-63 33-51 26-23Z"/>
        <path fill={steel} d="M-6-141-24-87-13-22-27-27-39-90ZM-5-139 30-110 28-89 18-94Z"/>
        <path fill={enamel} d="M-5-134 15-88 16-40 2-21-17-49-19-85Z"/>
        <path fill={ink} d="M-4-116 9-85 4-42-4-31-13-78Z"/>
        {bladeMarks}
        <path fill={gold} d="M-52-42-16-27 0-48 17-27 47-36 34-10 0 10-42-14Z"/>
        <path d="M-43-31-15-20-37-19ZM39-29 30-17 13-17Z" fill={ivory}/>
        {fine && <path d="M-27-91-18-54-25-67ZM6-119 26-97 14-100Z" fill={gold}/>}
        {crest(0,-15,1.4)}{shine(-28,-104,.88)}
      </g>;
    case 'katana':
      return <g transform="translate(61 103) rotate(37) scale(.9)">
        <path d="M-5-3H5V56L0 60-5 56Z" fill={body} stroke={gold} strokeWidth="1.8"/>
        <path d="M-4 5 4 12-4 19 4 26-4 33 4 40-4 47 4 54" stroke={edge} strokeWidth="2"/>
        <path fill={steel} stroke={edge} d="M-9-10Q-6-103 31-137 13-100 9-10Z"/>
        <path fill={enamel} d="M-7-16Q-3-98 25-130 6-96 2-13Z"/>
        <path fill={ivory} d="M8-22Q9-76 24-121 13-79 8-22Z"/>
        <path fill={gold} d="M-33-11Q-7-21 35-11L21-5-19-4Z"/>
        <path d="M-4 49Q-55 30-35-16T-55-63Q-25-23-46-9T-28 61Z" fill={enamel} stroke={gold}/>
        {fine && <path stroke={edge} strokeWidth="2" d="M-6-30 3-43 1-54 8-77"/>}
        {ornate && <path d="M11-31 28-48 18-21 33-29 22-9 6-10Z" fill={gold}/>}
        {crest(0,-11,.82)}{shine(12,-99,.84)}
      </g>;
    case 'scimitar':
      return <g transform="translate(66 115) rotate(55) scale(.92)">
        {handle}
        <path fill={steel} stroke={edge} d="M-20-4Q-93-77-44-134-31-79 20-37L12-6Z"/>
        <path fill={enamel} d="M-8-13Q-70-70-45-126-41-78 15-35Z"/>
        <path fill={ink} d="M10-27Q-26-54-40-93-32-55 1-23Z"/>
        <path fill={ivory} d="M-53-115Q-81-61-20-6-66-61-53-115Z"/>
        <path fill={gold} d="M-39-29-18-20 8-7 43-33Q36-2-5 8L-32-9Z"/>
        <path stroke={gold} strokeWidth="5" d="M26-10Q31 29 3 35"/>
        {fine && <path d="M-38-71-8-39-21-47-32-43Z" fill={gold}/>}
        {crest(0,-8,1.07)}{shine(-58,-98)}
      </g>;
    case 'dagger':
      return <g transform="translate(48 111) rotate(43) scale(1.18)">
        <path d="M-30-51-17-88-8-84-4-48-28-16Z" fill={body} stroke={gold}/>
        {knife}{shine(-6,-70,.85)}
      </g>;
    case 'twin':
      return <g transform="translate(80 91)">
        <g transform="translate(20 14) rotate(-36)">{knife}</g>
        <g transform="translate(-21 14) rotate(36) scale(-1 1)">{knife}</g>
        {shine(23,-59,.72)}
      </g>;
    case 'rapier':
      return <g transform="translate(50 103) rotate(47)">
        {handle}
        <path fill={steel} stroke={edge} d="M0-132 7-24 0-4-7-24Z"/>
        <path fill={color} d="M0-128 4-24 0-15Z"/>
        <path d="M37-19C58 11-26 38-32-12Q-35-40 0-25 25-35 30-48Q54-8 0 32" stroke={gold} strokeWidth="4"/>
        <path d="M-36-23Q-13-10 0-40 16-10 40-23 23 0 0 5-26-3-36-23Z" fill={enamel} stroke={gold} strokeWidth="2"/>
        {fine && <path d="M-31-5C-54 3-19 47 32 0Q48-12 27-19" stroke={edge} strokeWidth="2.4"/>}
        {crest(0,-14)}{shine(28,-45,.8)}
      </g>;
    case 'gunblade':
      return <g transform="translate(50 97) rotate(51) scale(.92)">
        <path fill={body} stroke={steel} strokeWidth="2" d="M-17 20-17-25 18-23 21 22 14 28 36 47 18 64-4 23Z"/>
        <path d="M-13-23-12-120 4-83 6-20Z" fill={steel} stroke={edge}/>
        <path d="M-11-127 21-91 25-23 6-4 1-71Z" fill={enamel}/>
        <path d="M-8-118 21-91 23-71 11-80Z" fill={ivory}/>
        <path d="M-18-79H5V-1H-18Z" fill={body} stroke={steel} strokeWidth="2"/>
        <path d="M-9-73V-25M-14-62H-3M-14-53H-3M-14-44H-3" stroke={color} strokeWidth="3"/>
        <path d="M-22-31H22L33-17 23-9H-21ZM-1 25 14 20 31 45 20 55Z" fill={gold}/>
        <path d="M-18 1Q-44 33 8 32" stroke={steel} strokeWidth="4"/>
        {crest(-1,2,1.32)}{shine(-9,-81)}
      </g>;
    case 'claw':
      return <g transform="translate(6 16) scale(.86) rotate(38 80 80)">
        <path d="M43 70H117L124 111 97 140H63L36 111Z" fill={body} stroke={steel} strokeWidth="2"/>
        <path d="M38 89H122L103 117 80 124 52 113Z" fill={enamel} stroke={gold}/>
        {[-1,0,1].map(n=><g key={n} transform={`translate(${80+n*32} 84) rotate(${n*9})`}>
          <path d={n ? 'M-10 0-14-25 0-79 13-29 8-2Z' : 'M-13-5-16-33 0-91 16-33 12-5Z'} fill={steel} stroke={edge}/>
          <path d="M-1-72 9-33 3-6-9-14Z" fill={enamel}/>
          <path d="M-13-15 0-8 13-15 10 2H-11Z" fill={gold}/>
        </g>)}
        {crest(80,103,1.06)}{shine(80,25)}
      </g>;
    case 'axe':
      return <g transform="translate(87 65) rotate(38) scale(.90)">
        {longHandle}
        {mirror(<>
          <path d="M-4-30Q-48-24-54-40-86 3-43 53L-35 17-5 14Z" fill={steel} stroke={edge}/>
          <path d="M-8-24-48-30Q-65-3-44 31L-39 12-9 4Z" fill={enamel} stroke={gold}/>
          <path d="M-52-18-39 5-16-10Z" fill={body}/>
          {fine && <path d="M-46-25-38-7-22-15" stroke={ivory} strokeWidth="2"/>}
        </>)}
        <path d="M0-54 13-25 13 16 0 32-13 16-13-25Z" fill={gold}/>
        {crest(0,-7,1.24)}{shine(-51,-31,.88)}
      </g>;
    case 'scythe':
      return <g transform="translate(63 54) rotate(24) scale(.84)">
        <path d="M66 12 74 13 42 126 32 129Z" fill={body} stroke={gold} strokeWidth="2"/>
        <path d="M93-5Q-12-66-58 79-4 2 47 27L56 14 84 26Z" fill={steel} stroke={edge}/>
        <path d="M82-6Q-10-55-49 63-8-2 37 10L42 20 55 7 78 16Z" fill={enamel}/>
        <path d="M63-9Q-9-28-35 40-8 3 26-2L33 4 51-4Z" fill={body}/>
        <path d="M93-7 66-29 50-18 55 28 82 24Z" fill={gold}/>
        <path d="M49 47 56 54 43 61 51 68 39 76" stroke={color} strokeWidth="2"/>
        {crest(66,5,1.25)}{shine(-22,7)}
      </g>;
    case 'halberd':
      return <g transform="translate(97 61) rotate(43) scale(.91)">
        {longHandle}
        <path fill={steel} stroke={edge} d="M0-69 14-38 9-15 12 2 0 15-12 2-8-19-13-38Z"/>
        <path fill={enamel} d="M0-63 7-38 0 5-7-38Z"/>
        {mirror(<>
          <path fill={gold} d="M-7-21-37-30-39-17-10-10ZM-8-6-31 12-24 20-5 8Z"/>
          <path d="M-22-53Q-47-17-18 24-63 15-47-27Z" fill={steel} stroke={gold} strokeWidth="2"/>
          <path d="M-35-33-48-15-30 14Q-42-9-35-33Z" fill={enamel}/>
        </>)}
        {crest(0,-4)}{shine(-3,-42)}
      </g>;
    case 'chain':
      return <g transform="rotate(-13 80 80)">
        <path d="M10 114 23 135 101 40 83 29Z" fill={body} stroke={gold} strokeWidth="2"/>
        <path d="M26 115 41 114 38 101 51 101 47 85 62 86 59 72" stroke={edge} strokeWidth="3"/>
        {[0,1,2,3,4,5].map(n=><ellipse key={n} cx={0} cy={0} rx="8" ry="12" stroke={steel} strokeWidth="4.6"
          transform={`translate(${90+40*Math.sin(n*.47)} ${32+11*n}) rotate(${n*27-64})`}/>)}
        <g transform="translate(109 115)">
          {[0,45,90,135,180,225,270,315].map(n=><path key={n} transform={`rotate(${n})`} fill={steel} stroke={gold} d="M0-41 9-18-7-18Z"/>)}
          <circle r="25" fill={body} stroke={gold} strokeWidth="2"/>
          <circle r="19" fill={enamel}/>
          {crest(0,0,1.19)}
        </g>
        {crest(86,38,.81)}{shine(125,46)}
      </g>;
    case 'crossbow':
      return <g transform="translate(75 84) rotate(39) scale(.84)">
        <path d="M-81-8 0 47 81-8" stroke={ivory} strokeWidth="1.8"/>
        {mirror(<>
          <path d="M0-53-57-65-82-7-72 0-48-43 0-22Z" fill={body} stroke={gold} strokeWidth="2"/>
          <path d="M-11-45-52-59-73-13-44-50-13-32Z" fill={enamel}/>
          <path d="M-18-28-48-31-29-6-12-12Z" fill={steel}/>
        </>)}
        <path fill={steel} stroke={gold} d="M-27 65-12 46-22 4-15-55 15-55 22 4 12 46 27 65 0 82Z"/>
        <path fill={enamel} d="M-10-47H10L14 0 0 74-14 0Z"/>
        <path fill={ink} d="M-3-64H3V35H-3Z"/>
        <path fill={gold} d="M0-92 15-59 0-63-15-59Z"/>
        <path d="M0-73V38" stroke={edge} strokeWidth="2"/>
        {crest(0,3,1.23)}{shine(-55,-58)}
      </g>;
    case 'pistol':
      return <g transform="translate(80 73) rotate(-31) scale(.94)">
        <path fill={body} stroke={gold} strokeWidth="2" d="M-60-26H72V2H28L9 24H-22L-57 53-78 31-47 2Z"/>
        <path d="M-49-2H20L11 18H-17L-19 2-59 45-69 33Z" fill={ink}/>
        <path d="M-10 0Q-8 11 5 8" stroke={steel} strokeWidth="4"/>
        <path fill={steel} stroke={ink} d="M-68-12-53-35H62L75-29 79-4H-65Z"/>
        <path fill={enamel} d="M-51-30H66L73-11H-64ZM-50 9-34 20-58 46-71 33Z"/>
        <path fill={body} d="M-31-26H47L58-17H-37Z"/>
        <path d="M-44-27-52-14M-36-27-44-14M64-28V-15M4-20H41" stroke={edge} strokeWidth="2.3"/>
        {crest(-24,-6,1.18)}{shine(62,-33)}
      </g>;
    case 'revolver':
      return <g transform="translate(84 81) rotate(-28) scale(.94)">
        <path d="M-44-23H65L79-30V0L1 5-20 19-60 47-83 38Q-80 14-59 8L-45-3-65-24-61-34Z" fill={steel} stroke={ink}/>
        <path fill={enamel} d="M-46-15-23 9-58 39-78 35-69 19-54 13Z"/>
        <path fill={body} stroke={gold} d="M-11-19H76V-7H-11Z"/>
        <ellipse cx="-9" cy="11" rx="16" ry="11" stroke={gold} strokeWidth="3"/>
        <path fill={body} stroke={gold} strokeWidth="2" d="M-34-33H-2L6-20 2 1H-35L-41-13Z"/>
        <path d="M-27-27H-5M-27-17H-5M-27-7H-5M16-14H66" stroke={edge} strokeWidth="2"/>
        {crest(-48,6,1.05)}{shine(66,-18)}
      </g>;
    case 'sniper':
      return <g transform="translate(78 79) rotate(-36) scale(.94)">
        <path fill={body} stroke={steel} strokeWidth="2" d="M-88-10H-21L-6-3 34-9V3H-4L-11 21-26 17-24 5H-43L-66 23H-88Z"/>
        <path fill={steel} d="M20-8H89V-2H20ZM74-12H95V2H74Z"/>
        <path fill={enamel} stroke={gold} d="M-85-8H18L36 0H-43L-68 19-85 17Z"/>
        <path d="M-39-8V-22H0V-8M29 3 49 37M29 3 12 31" stroke={steel} strokeWidth="4"/>
        <path fill={body} stroke={gold} d="M-54-30H-36V-27H-5L14-34V-14L-5-21H-36V-18H-54Z"/>
        <path fill={color} d="M8-30H14V-17H8ZM75-9H92V-5H75Z"/>
        {crest(-25,0,.84)}{shine(11,-32,.85)}
      </g>;
    case 'shotgun':
      return <g transform="translate(81 79) rotate(-32) scale(.89)">
        <path fill={body} stroke={gold} strokeWidth="2" d="M-85-9H56V10H-26L-63 30-85 36Z"/>
        <path fill={enamel} stroke={ink} d="M-78-6H-24L-30 10-79 29Z"/>
        <path fill={steel} stroke={ink} d="M-24-17H85V-5H-24ZM-14-5H85V8H-14Z"/>
        <path stroke={edge} strokeWidth="2" d="M27-15H84M33-2H84"/>
        <path fill={body} stroke={gold} d="M7-1H50L60 9 46 20H10Z"/>
        <path d="M13 4 39 16M22 4 46 15M30 4 51 13" stroke={color} strokeWidth="3"/>
        <path fill={gold} d="M-88-11H-77V34H-88ZM75-18H82V10H75Z"/>
        {crest(-22,2,1.34)}{shine(81,-17)}
      </g>;
    case 'heavy':
      return <g transform="translate(80 83) rotate(-28) scale(.9)">
        <path d="M-63-11V-36H-18V-17M-7 11V41M-49 19-62 46" stroke={steel} strokeWidth="10"/>
        <path fill={steel} stroke={ink} d="M-78-26H74V17H-78Z"/>
        <path fill={enamel} stroke={ink} d="M-72-28-34-34-4-16V19L-35 35-72 21Z"/>
        <path fill={body} stroke={gold} d="M-65-22-33-26-8-14V14L-34 25-61 16Z"/>
        <path d="M1-22H75M1-10H75M1 2H75M1 14H75" stroke={ink} strokeWidth="7"/>
        <path d="M5-22H70M5-10H70M5 2H70M5 14H70" stroke={color} strokeWidth="2.5"/>
        <path fill={gold} d="M6-30H15V24H6ZM50-30H59V24H50Z"/>
        <ellipse cx="73" cy="-4" rx="11" ry="27" fill={ink} stroke={steel} strokeWidth="3"/>
        {crest(-35,0,1.52)}{shine(50,-26)}
      </g>;
    case 'wand':
      return <g transform="translate(103 55) rotate(40)">
        <path d="M-9 19H9L2 107 0 117-3 105Z" fill={steel} stroke={gold}/>
        <path d="M-7 24H7L0 93Z" fill={enamel}/>
        <path d="M0-55 12-19 50-16 22 8 28 44 0 25-28 44-22 8-50-16-12-19Z" fill={gold} stroke={edge}/>
        <path d="M0-41 10-14 38-12 14 4 20 31 0 17-20 31-14 4-38-12-10-14Z" fill={enamel}/>
        <circle r="19" fill={ink} stroke={gold} strokeWidth="2"/>
        {fine && <path d="M-9 28Q-45 68-14 84-20 61-2 43M9 28Q34 31 36 66L21 53Z" fill={enamel}/>}
        {crest(0,0,1.32)}{shine(-34,-15)}
      </g>;
    case 'orb':
      return <g transform="rotate(-19 80 80)">
        <circle cx="80" cy="80" r="60" stroke={gold} strokeWidth="5"/>
        <circle cx="80" cy="80" r="54" stroke={edge} strokeWidth="2" strokeDasharray="2 5"/>
        <circle cx="80" cy="80" r="45" fill={stone} stroke={gold} strokeWidth="2"/>
        <path d="M36 82Q41 44 78 38L66 47 62 58Z" fill={ivory} opacity=".68"/>
        <path d="M34 63C-46 68 70 128 139 90Q171 76 126 62" stroke={gold} strokeWidth="5"/>
        {mirror(<path d="M68 62 53 30 35 26 35 42 18 59 11 54 4 80 18 104 28 78 21 68 50 47Z" fill={enamel} stroke={gold}/>)}
        {ornate && <path fill={gold} d="M80 1 98 29 80 22 61 28ZM80 159 99 129 80 138 61 130Z"/>}
        {crest(80,79,1.49)}{shine(58,49)}
      </g>;
    case 'chakram':
      return <g transform="translate(80 80) rotate(-15)">
        <circle r="43" stroke={gold} strokeWidth="15"/>
        <circle r="43" stroke={enamel} strokeWidth="10"/>
        {[0,60,120,180,240,300].map(n=><g key={n} transform={`rotate(${n})`}>
          <path d="M-34-38Q-12-74 45-61 19-55 9-40L-6-35Z" fill={steel} stroke={edge}/>
          <path d="M-29-39Q-6-61 32-62L-7-42Z" fill={enamel}/>
          <path d="M-15-47 3-45 14-35-5-40Z" fill={gold}/>
          {ornate && <path d="M-8-36 7-26 2-37Z" fill={color}/>}
        </g>)}
        <path d="M-44-6 44-6 44 6-44 6Z" stroke={gold} fill={body}/>
        {crest(0,0,1.37)}{shine(35,-61)}
      </g>;
    case 'fan':
      return <g transform="translate(77 115) rotate(7) scale(.94)">
        <path d="M0 13-71-35-62-62-41-79-12-95 15-94 40-86 65-61 74-35Z" fill={enamel} stroke={gold} strokeWidth="2"/>
        <path d="M-66-33Q-5-98 70-36L42-18Q0-64-36-17Z" fill={body} stroke={edge}/>
        {[-60,-40,-20,0,20,40,60].map((angle,n)=>
          <g key={angle} transform={`rotate(${angle})`}>
            <path d={n===0||n===6 ? 'M0-86 6-62 2 12H-3L-6-63Z':'M0-104 5-84 1 11H-2L-5-84Z'} fill={steel} stroke={gold}/>
            {fine && <path d="M0-80 2-67 0-55-2-67Z" fill={color}/>}
          </g>)}
        <path d="M3 5Q36 2 53 15L39 21 28 15 11 14Z" fill={enamel}/>
        {crest(0,0,1.25)}{mythic && shine(-30,-87)}{shine(51,-63)}
      </g>;
  }
}
