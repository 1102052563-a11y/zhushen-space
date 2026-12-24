import { useId } from 'react';
import type { Field } from '../equipmentLooks/ranks';
import './RelicField.css';

type Emblem = {
  grade: number;
  link: (name: string) => string;
  paint: (name: string) => string;
};
const tone = 'var(--relic-color)';
const rim = 'var(--relic-edge)';
const fire = 'var(--relic-field-fire)';
const dark = 'var(--relic-field-night)';
const pale = 'var(--relic-field-pale)';

// 天仪的三道黄道环共用一颗星。分度盘保持静止，内外指针各自运行。
function Astrolabe({ grade, link, paint }: Emblem) {
  return <>
    <path d="M22 107H141M30 113H128" stroke={paint('line')} strokeWidth=".8" />
    {grade >= 4 && <g opacity=".7">
      <path d="M1 146Q28 160 114 111L148 86M7 69Q51 58 139 121" stroke={fire} />
      <path d="M9 143Q71 155 155 65M28 160Q82 124 134 112" stroke={tone} strokeDasharray="2 5" />
    </g>}
    {grade >= 7 && <g stroke={paint('metal')}>
      <path d="M15 85 49 151 70 27 101 66 130 132 103 171 53 125 13 110" opacity=".54" />
      <path d="M28 43 70 27 109 51 125 29M49 151V186M113 159V198M26 109V151" strokeWidth=".7" />
      <path d="M43 150 49 143 55 150 49 157ZM61 27 70 19 79 27 70 35ZM120 29 125 24 130 29 125 34Z" fill={dark} />
      <use href={link('star')} x="70" y="27" stroke="none" fill={rim} />
      <use href={link('star')} x="49" y="185" stroke="none" fill={tone} />
    </g>}
    {grade >= 9 && <g>
      <path d="M39 129C-13 182 62 171 128 95Q151 71 158 53M37 87Q-21 38 54 66L152 129" stroke={paint('line')} strokeWidth="1.7" />
      <path className="relic-field-current" d="M39 129C-13 182 62 171 128 95Q151 71 158 53M37 87Q-21 38 54 66L152 129" stroke={rim} strokeWidth="2" strokeDasharray="12 174" strokeLinecap="round" />
      <circle cx="24" cy="165" r="5" fill={pale} stroke={tone} />
      <path d="M10 168Q19 171 34 162Q43 155 29 159" stroke={rim} />
    </g>}
    <g transform="translate(85 108)">
      <circle r={grade < 4 ? 17 : 35} stroke={tone} strokeOpacity=".59" />
      {grade >= 4 && <>
        <circle r="31" fill={dark} fillOpacity=".77" stroke={paint('metal')} />
        <circle r="28" stroke={pale} opacity=".78" strokeDasharray="1 3.4" strokeWidth="3" />
      </>}
      {grade >= 6 && <g stroke={tone}>
        <ellipse rx="58" ry="17" transform="rotate(-28)" />
        <ellipse rx="58" ry="17" transform="rotate(28)" opacity=".57" />
        <ellipse rx="18" ry="42" stroke={rim} opacity=".6" />
        <circle cx="-42" cy="31" r="3" fill={rim} stroke="none" />
      </g>}
      {grade >= 8 && <g className="relic-field-orbit">
        <circle r="52" strokeDasharray="39 3 1 4 7 11.35" stroke={pale} />
        <circle cx="-52" r="4" fill={tone} />
        <use href={link('star')} y="-52" fill={rim} />
      </g>}
      {grade >= 11 && <g stroke={paint('metal')}>
        <circle r="61" strokeWidth="7" strokeDasharray=".9 7.09" />
        <path d="M-63 0A63 63 0 0 1 0-63M63 0A63 63 0 0 1 0 63" strokeWidth="1.8" />
        {[0,90,180,270].map(a => <path key={a} transform={'rotate('+a+')'}
          d="M0-77 7-60 0-44-7-60ZM0-68V-52" fill={dark} />)}
      </g>}
      {grade >= 13 && <g stroke={pale} strokeWidth=".86">
        <path d="M0-46 40 23H-40ZM0 46 40-23H-40Z" opacity=".84" />
        <path d="M-64-34-52-47-48-30-42-35M54 30 69 42 50 47M-47 49-65 53-65 34M46-54 48-39 58-53" />
        <circle r="43" strokeDasharray="3 3" stroke={tone} />
      </g>}
      <circle r={grade >= 9 ? 38 : 22} fill={paint('glow')} />
      <g transform={`scale(${.47+grade*.05})`}>
        <path d="M0-36 6-9 25-16 11 0 25 17 6 9 0 36-6 9-25 17-11 0-25-16-6-9Z" fill={paint('metal')} stroke={rim} strokeWidth=".8" />
        <path d="M0-32V0L-19-12-6 0-19 12 0 0V32L5 6 21 13 9 0 21-13 5-6Z" fill={dark} opacity=".89" />
        <use href={link('star')} fill={rim} transform="scale(1.66)"/>
      </g>
      {grade >= 15 && <g stroke={tone} fill={paint('metal')}>
        <path d="M-37-61-19-52-33-85-10-68 0-102 10-68 33-85 19-52 37-61 22-42 0-62-22-42Z" fillRule="evenodd" />
        <path d="M0-91-6-70 0-55 6-70ZM-23-71-15-60-12-63ZM23-71 15-60 12-63Z" fill={dark} />
        <use href={link('star')} y="-70" fill={rim} stroke="none" />
        <path d="M-35 58-13 62 0 96 13 62 36 59 18 72 1 103-18 72ZM0 57-6 70 0 82 6 70Z" />
      </g>}
    </g>
  </>;
}

// 龙首从舞台外侧向内探出；上颌瞳火与下颌吐息之间始终留负空间。
function Wyrm({ grade, link, paint }: Emblem) {
  return <>
    <path d="M11 114Q63 95 125 111L100 115 148 128" stroke={paint('line')} />
    <path d="M37 112 56 103 82 106 110 122 72 113Z" fill={paint('metal')} opacity={grade < 4 ? .66 : 1} />
    {grade >= 4 && <>
      <path d="M12 49Q34 77 51 79L44 60Q59 82 89 89L69 107Q20 98 12 49Z" fill={paint('metal')} />
      <path d="M22 65Q38 85 77 95L69 100 39 91Z" fill={dark} />
      <path d="M22 132Q51 153 83 125Q76 161 42 171L47 158 24 163 35 151Z" stroke={tone} fill={paint('glass')} />
    </>}
    {grade >= 6 && <g className="relic-field-breathe">
      <path d="M36 194C55 153 5 163 21 87Q16 122 42 128Q21 113 49 65Q35 103 71 105Q54 64 111 23Q96 55 131 73L118 58Q155 82 119 124L93 126 69 157 55 184 57 172Z" fill={paint('glow')} />
      <path d="M22 163Q2 140 16 107L22 124 46 136Q31 142 25 128ZM74 84Q49 57 89 31Q72 55 109 82L91 74 118 99Z" fill={fire} opacity=".55" />
    </g>}
    {grade >= 8 && <g>
      <path d="M74 103Q10 130 30 184L36 164Q52 191 93 195Q50 163 71 144L64 165 88 148 107 164 99 134Z" fill={paint('glass')} stroke={tone} />
      <path d="M39 165Q26 144 58 126L46 151 60 146 49 167 55 177ZM62 125 90 138 78 141 66 153 64 142 57 144Z" fill={paint('metal')} />
      <path d="M41 164Q32 121 85 116M47 178 56 173 69 187M43 156 55 159" stroke={pale} opacity=".8" />
    </g>}
    {grade >= 11 && <g>
      <path d="M84 86Q31 74 45 9L58 31 65 19 77 48 95 8 97 57 118 36Q99 64 127 90Z" stroke={tone} fill={paint('glass')} />
      <path d="M48 17 68 51 66 37 85 66 90 24 81 51 89 65 79 60Q80 74 117 81L111 57 122 86 84 78Z" fill={paint('metal')} />
      <path d="M99 45 115 25 132 17 110 49 131 38 121 57M74 41 52 19" stroke={pale} />
    </g>}
    {grade >= 13 && <g>
      <path d="M54 201Q4 184 9 137Q-2 123 9 72L13 111 33 118 23 139Q15 164 48 181L39 182ZM31 72Q8 23 35 9Q21 46 52 60L40 57 65 86Z" fill={paint('metal')} />
      <path d="M29 170Q17 179 49 206L20 192 24 209 4 170M9 83Q-4 52 14 27" stroke={fire} />
      <path d="M22 22C34 70 0 59 31 126Q12 111 27 88Q11 82 26 49Z" fill={pale} opacity=".63" />
    </g>}
    {grade >= 7 && <>
      <path d="M121 93 135 116 126 128 107 124 85 117 73 121 54 115 41 132 26 126 7 96 30 108 19 84 48 95 60 81 42 55 87 78 103 78Z"
        fill={paint('glass')} stroke={tone} strokeWidth="1.1" />
      <path d="M58 86 111 94 125 113 132 115 121 99 90 84 92 79 52 61 70 83Z" fill={paint('metal')} />
      <path d="M54 104 79 91 69 101 91 117 63 111 50 122 38 113 25 115 16 105 41 111Z" fill={paint('metal')} />
      <path d="M78 94 103 95 113 106 92 104Z" fill={dark} />
      <path d="M84 95 100 97 106 102 94 101Z" fill={pale} />
      <path d="M113 113 126 116 130 123 123 119 107 121M51 88 61 93 44 104 31 97M92 87 111 94" stroke={rim} />
      <path d="M82 120 92 132 94 125 115 136 133 132 110 148 88 142 69 127Z" stroke={tone} fill={paint('glass')} />
      <path d="M86 122 106 127 97 129 117 137 103 141ZM119 121 126 125 120 134Z" fill={rim} />
    </>}
    {grade >= 9 && <g stroke={paint('metal')}>
      <path d="M101 78Q116 47 137 41L116 71 127 65 111 85ZM51 115 44 139 51 135 26 162 44 156Q35 165 47 181L55 156 84 138Z" fill={paint('glass')} />
      <path d="M57 125 43 151 58 142 53 159 68 138M114 76 121 59" stroke={rim} />
      <path d="M99 112Q70 110 68 133C67 164 121 185 139 150M108 110Q85 104 81 121C76 130 97 154 131 146" stroke={pale} opacity=".85" />
      <use href={link('star')} x="96" y="98" stroke="none" fill={rim} transform="translate(28 29) scale(.7)" />
    </g>}
    {grade >= 12 && <>
      <ellipse cx="125" cy="132" rx="40" ry="28" fill={paint('glow')} />
      <path className="relic-field-breathe" d="M103 131C139 136 147 149 128 158Q157 146 150 138Q146 125 129 132L140 125Q124 125 103 131Z" fill={fire} />
      <path d="M99 128Q114 131 128 133L141 142 126 137 129 142Z" fill={rim} />
    </>}
    {grade >= 15 && <g fill={paint('metal')}>
      <path d="M12 32Q43 80 112 79L93 59 148 86Q99 93 53 73ZM69 170Q116 154 129 193L109 179Q90 177 80 194Q73 162 52 178Z" />
      <path d="M101 174Q131 188 106 208L73 204Q91 201 85 187Z" fill={dark} stroke={rim} />
      <circle cx="97" cy="190" r="29" fill={paint('glow')} />
      <circle cx="97" cy="190" r="10" stroke={rim} />
      <use href={link('star')} x="97" y="190" fill={pale} />
      <path d="M58 200Q65 208 85 199M125 190Q135 198 114 209M11 44Q34 58 43 75" stroke={rim} fill="none" />
    </g>}
  </>;
}

// 霜晶的生长方向取自同一座多面棱柱；前后两排用不同的切面透明度。
function Spire({ x, y, length, angle, width = 1, paint }: {
  x: number; y: number; length: number; angle: number; width?: number; paint: Emblem['paint'];
}) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${width} ${length/100})`}>
    <path d="M0 0-15-24-11-74 0-100 13-73 16-29Z" fill={paint('glass')} stroke={tone} />
    <path d="M0-100-11-74-5-58 13-73ZM-10-71-15-24-4-14-4-56Z" fill={paint('metal')} />
    <path d="M0-100-4-58 13-73ZM-3-14 13-72 15-30Z" fill={rim} opacity=".66" />
    <path d="M0 0-4-58 13-73 0-100M-14-24-4-14 15-30" stroke={pale} opacity=".85" />
  </g>;
}

function CrystalCourt({ grade, link, paint }: Emblem) {
  return <>
    <path d="M11 110H145M35 105H108M60 115H127" stroke={paint('line')}/>
    {grade >= 6 && <g fill={paint('glass')} stroke={tone} opacity=".73">
      <path d="M44 79 94 26 131 78 127 144 78 187 38 139ZM60 85 90 50 116 79 115 129 82 162 55 138Z" fillRule="evenodd" />
      <path d="M24 109 63 52 111 46 144 110 102 157 51 165ZM13 113 83 74 148 116 82 136Z" fill="none" />
    </g>}
    {grade >= 11 && <>
      <path d="M29 60 86 18 146 57 139 148 88 198 29 154Z" stroke={tone} strokeDasharray="27 4 7 3" />
      <path d="M48 44V170M72 35V191M124 46V156M34 56H133L87 186Z" stroke={fire} opacity=".48" />
      <path d="M28 69V34L39 48 49 36 57 49 85 10 115 47 132 30 138 48 145 42V79L113 54 86 36 53 62Z" stroke={pale} fill={paint('glass')} />
      <use href={link('star')} x="48" y="47" fill={rim} />
    </>}
    {grade >= 13 && <g opacity=".9">
      <Spire x={75} y={121} length={101} angle={-38} paint={paint} />
      <Spire x={71} y={111} length={91} angle={-125} paint={paint} width={.66}/>
      <Spire x={110} y={108} length={76} angle={164} paint={paint} width={.72} />
      <path d="M25 40 34 23 39 45 32 56ZM10 84 17 68 17 87 10 97ZM50 160 60 180 55 202 44 181Z" fill={paint('metal')} stroke={rim} />
    </g>}
    {grade >= 4 && <g>
      <Spire x={85} y={134} length={84} angle={-66} paint={paint} width={.77} />
      <Spire x={91} y={128} length={57} angle={49} paint={paint} width={.8} />
    </g>}
    {grade >= 7 && <>
      <Spire x={87} y={135} length={105} angle={-12} paint={paint} />
      <Spire x={106} y={131} length={76} angle={18} width={.83} paint={paint} />
      <Spire x={76} y={128} length={89} angle={-32} width={.82} paint={paint} />
    </>}
    {grade >= 8 && <g transform="translate(88 118)">
      <path d="M-63-2-14-18 2-43 12-17 58-13 34 5 5 32-18 19Z" fill={paint('glass')} stroke={rim} />
      <path d="M-57 0-21 13-11-7 3 18 41-7 23 13 6 28-21 18Z" fill={paint('metal')} />
      <path d="M-33 17-10 36 2 63 15 34 33 22 8 33 0 50-9 34Z" fill={tone} />
    </g>}
    <g transform="translate(85 110)">
      <g transform={grade < 4 ? 'scale(.63)' : 'scale(1)'}>
        <path d="M0-29 18 0 0 31-19 0Z" stroke={rim} fill={paint('glass')} />
        <path d="M0-26-16 0 0-7 0 24 15 0 0 7Z" fill={paint('metal')} />
        <path d="M-18 0H18M0-28V29" stroke={pale} />
      </g>
      {grade >= 9 && <>
        <circle r="41" fill={paint('glow')} />
        <g className="relic-field-orbit" stroke={rim} strokeWidth="1.3">
          {[0,60,120,180,240,300].map(a => <path key={a} transform={'rotate('+a+')'}
            d="M0 0V-34M-6-27 0-21 6-27M-5-18 0-13 5-18" />)}
        </g>
        <use href={link('star')} fill="white" />
      </>}
    </g>
    {grade >= 15 && <>
      <path d="M56 33 77 10 86 20 99 4 122 31 101 21 87 43 77 23ZM27 166 51 169 86 205 119 176 147 164 113 198 84 214Z" fill={paint('metal')} stroke={rim}/>
      <g className="relic-field-float">
        <path d="M11 140 17 112 35 145 26 154ZM104 174 121 153 116 179 106 188ZM129 49 134 16 143 38 140 51Z" fill={paint('glass')} stroke={pale}/>
        <use href={link('star')} x="85" y="189" fill={rim} />
        <use href={link('star')} x="134" y="29" fill={rim} />
      </g>
    </>}
  </>;
}

// 蚀月的泪滴、锁链与眼形共用同一垂轴；低阶只保留弦月剪影。
function Eclipse({ grade, link, paint }: Emblem) {
  return <>
    <path d="M1 111H148" stroke={paint('line')} />
    {grade >= 4 && <g stroke={paint('metal')} fill={paint('glass')}>
      <path d="M104 111Q21 98 22 28Q-13 106 81 120L55 123 68 142Z" />
      <path d="M36 83Q30 123 79 131L109 116 64 159Q40 163 35 192Q17 154 46 132L26 142Z" />
      <path d="M8 87Q27 100 50 102M28 86 30 57 41 76 47 68 64 91ZM46 174Q70 136 114 137" stroke={fire} fill="none" />
    </g>}
    {grade >= 6 && <g fill={paint('glass')} stroke={rim}>
      <path d="M33 36Q72 64 98 14L85 60 114 47 101 84 117 66 84 116 76 91 35 64 57 66Z" />
      <path d="M50 67 84 46 75 80 59 73 81 95Z" fill={paint('metal')} stroke="none"/>
    </g>}
    {grade >= 7 && <g>
      <path d="M33 38Q61 36 80 18L61 11 51 23 44 13ZM116 36 134 25 134 42 118 66 106 67Z" fill={paint('metal')} />
      <path d="M32 52Q90 109 155 30M23 162Q84 144 125 190M41 75Q74 88 131 51" stroke={tone} opacity=".77" />
      <path d="M92 97V169M75 113V184M106 122V161" stroke={pale} strokeDasharray="3 2" />
      <path d="M91 151 98 165 92 180 86 165ZM75 170 78 183 75 192 70 185Z" fill={paint('metal')} stroke={tone} />
    </g>}
    {grade >= 8 && <g strokeLinecap="round">
      <path id={link('fetter').slice(1)} d="M2 61Q46 204 161 122M2 147Q56 33 170 64" stroke={tone} />
      <use href={link('fetter')} stroke={paint('metal')} strokeWidth="6" strokeDasharray="7 8" />
      <use href={link('fetter')} stroke={dark} strokeWidth="3" strokeDasharray="7 8" />
    </g>}
    <g transform="translate(81 110)">
      <circle r={grade < 4 ? 25 : 44} fill={paint('glow')} />
      <g transform={`scale(${grade < 4 ? .47 : 1})`}>
        <path d="M15-41A43 43 0 1 0 41 16Q-20 29 15-41Z" fill={paint('metal')} stroke={tone} />
        <path d="M-13-31Q-59 19 15 38Q-40 23-13-31Z" fill={dark} />
      </g>
      {grade >= 9 && <g>
        <path d="M-53-29Q-33-11-32-26L-22-13Q7-25 38-7L61-22 44 4 20 17 0 43-19 20-45 14-37 8Z" stroke={paint('metal')} fill={dark} />
        <path d="M-39 6-17 11 0 33 19 12 39 5M-31-20-21-4-6-14 32-9" stroke={fire} />
        <g className="relic-field-blink">
          <path d="M-36-7Q-5-23 32-4Q-4 29-36-7Z" fill={tone} stroke={rim} />
          <path d="M-31-7Q-1-22 26-4Q-5 11-31-7Z" fill={fire} />
          <circle r="12" cy="-2" fill={rim} />
          <path d="M0-14Q-10-3 0 13Q9-7 0-14Z" fill={dark} />
          <circle cx="-6" cy="-5" r="2.6" fill="white"/>
        </g>
        <path d="M0 26 7 37 0 57-7 37Z" fill={paint('metal')} stroke={rim} />
      </g>}
    </g>
    {grade >= 11 && <>
      <path d="M36 69Q6 9 83 12Q27 21 66 53ZM124 78Q154 34 113 8L131 33Q144 60 103 64Z" fill={paint('metal')}/>
      <path d="M33 51Q28 24 61 24M139 64Q151 34 133 15M15 170Q7 186 57 207" stroke={pale}/>
      <use href={link('star')} x="91" y="33" fill={rim}/>
    </>}
    {grade >= 13 && <g fill={paint('glass')} stroke={paint('metal')}>
      <path d="M17 76 7 39 22 49 16 16 29 34 33 10 43 37Q57 48 37 68ZM24 140 3 177 18 166 12 196 34 184 71 217 60 194 101 204 119 181 147 168 115 171 139 151 94 179 75 192 39 176Z" />
      <path d="M17 180 31 154 28 172 35 167 39 181 60 198M26 50 28 62 35 53 35 42" stroke={rim} fill="none" />
    </g>}
    {grade >= 15 && <g transform="translate(81 49)">
      <circle r="45" fill={paint('glow')} />
      <g className="relic-field-orbit" fill={paint('glass')} stroke={tone}>
        {[0,60,120,180,240,300].map(a => <path key={a} transform={'rotate('+a+')'}
          d="M0-4Q-18-15-6-27L0-39 10-24Q14-11 0-4ZM0-25V-9" />)}
      </g>
      <circle r="13" stroke={rim} fill={fire}/>
      <use href={link('star')} fill={rim} />
      <use href={link('star')} y="136" fill={pale} />
    </g>}
  </>;
}

const designs = { astral: Astrolabe, dragon: Wyrm, crystal: CrystalCourt, eclipse: Eclipse };

export function RelicField({ grade, field }: { grade: number; field: Field }) {
  const scope = useId().replace(/:/g, '') + '-relic-';
  const link = (name: string) => '#' + scope + name;
  const paint = (name: string) => 'url(' + link(name) + ')';
  const crest = { grade, link, paint };
  const Motif = designs[field];
  return <svg className="relic-field" viewBox="0 0 460 220" aria-hidden="true" data-field={field}
    fill="none" strokeLinejoin="round" pointerEvents="none">
    <defs>
      <linearGradient id={scope+'metal'} x1=".19" y1="0" x2=".59" y2="1">
        <stop stopColor={pale} />
        <stop offset=".19" stopColor={tone} />
        <stop offset=".43" stopColor={rim} />
        <stop offset=".48" stopColor={tone} />
        <stop offset=".8" stopColor={fire} />
        <stop offset="1" stopColor={tone} />
      </linearGradient>
      <linearGradient id={scope+'glass'} x1=".13" y1=".3" x2=".88" y2=".65">
        <stop stopColor={fire} stopOpacity=".6" />
        <stop offset=".35" stopColor={dark} />
        <stop offset=".75" stopColor={tone} stopOpacity=".28" />
        <stop offset="1" stopColor={dark} />
      </linearGradient>
      <linearGradient id={scope+'line'} gradientUnits="userSpaceOnUse" x1="0" x2="157">
        <stop stopColor={tone} stopOpacity="0" />
        <stop offset=".31" stopColor={rim}/>
        <stop offset=".69" stopColor={tone}/>
        <stop offset="1" stopColor={tone} stopOpacity="0"/>
      </linearGradient>
      <radialGradient id={scope+'glow'}>
        <stop stopColor={rim} stopOpacity=".81"/>
        <stop offset=".2" stopColor={tone} stopOpacity=".68"/>
        <stop offset=".67" stopColor={fire} stopOpacity=".24"/>
        <stop offset="1" stopColor={fire} stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={scope+'veil'}>
        <stop offset=".39" stopColor={tone} stopOpacity="0" />
        <stop offset=".68" stopColor={tone} stopOpacity=".38" />
        <stop offset=".78" stopColor={fire} stopOpacity=".27" />
        <stop offset="1" stopColor={fire} stopOpacity="0" />
      </radialGradient>
      <path id={scope+'star'} d="M0-14Q1-1 10 0Q1 1 0 14Q-1 1-10 0Q-1-1 0-14" />
      <g id={scope+'wing'}>
        {grade >= 2 && <path d="M186 27A95 95 0 0 0 186 193M157 47A96 96 0 0 0 157 173" stroke={tone} opacity=".52" />}
        {grade >= 3 && <g className="relic-field-float" fill={rim}>
          <use href={link('star')} x="56" y="87" transform="translate(24 36) scale(.53)" />
          <path d="M113 127 117 133 113 140 109 133ZM28 114 31 117 28 120 25 117Z" />
        </g>}
        {grade >= 5 && <ellipse className="relic-field-breathe" cx="85" cy="110" rx="86" ry="83" fill={paint('veil')} opacity=".8"/>}
        {grade >= 10 && <g stroke={paint('line')}>
          <path d="M8 39 40 90 128 90 152 39M10 182 43 131H128L168 182" />
          <path d="M0 59 65 59 130 169H160M0 167H59L134 56H160" strokeDasharray="1 5" strokeWidth="2" />
          <path d="M0 110 59 107 142 110 70 113Z" fill={paint('line')} />
        </g>}
        <Motif {...crest} />
        {grade >= 12 && <g className="relic-field-float">
          <path d="M10 75 15 83 10 91 5 83ZM39 182 42 188 39 193 36 188ZM119 11 122 16 119 21 116 16Z" stroke={rim} fill={paint('glass')}/>
          <use href={link('star')} x="136" y="75" fill={rim}/>
          <use href={link('star')} x="19" y="136" fill={tone}/>
          <use href={link('star')} x="69" y="155" fill={rim} transform="translate(40 77) scale(.5)" />
        </g>}
        {grade >= 14 && <g>
          <path d="M12 86Q15 21 78 17L45 9 72 9 110 27M125 177Q57 230 19 158L31 198 5 188" stroke={tone} opacity=".78"/>
          <path d="M9 77 18 43 45 27 32 28 61 12 36 16 18 33 11 22ZM145 196 105 211 115 204 81 212 112 196 117 201Z" fill={paint('metal')} />
          <path d="M8 94Q15 25 100 14M131 197Q73 233 17 166" strokeDasharray="2 5" strokeWidth="2" stroke={rim} />
          <use href={link('star')} x="20" y="39" fill={pale} />
          <use href={link('star')} x="110" y="195" fill={pale} />
        </g>}
      </g>
    </defs>
    <g opacity={Math.min(1, .34 + grade * .075)}>
      <ellipse cx="230" cy="110" rx="146" ry="124" fill={paint('veil')} />
      <circle cx="230" cy="110" r="87" stroke={tone} strokeOpacity=".44" />
      {grade >= 5 && <g transform="translate(230 110)">
        <circle className="relic-field-orbit" r="94" stroke={rim} opacity=".58" strokeDasharray="51 7 2 5 4 29.44" />
        <circle r="99" stroke={tone} strokeWidth="4" strokeDasharray="1 7.64" opacity=".59" />
      </g>}
      {grade >= 10 && <path d="M172 22Q230 0 288 22M172 198Q230 220 288 198" stroke={rim} />}
      <use href={link('wing')} />
      <use href={link('wing')} transform="translate(460 0) scale(-1 1)" />
    </g>
  </svg>;
}
