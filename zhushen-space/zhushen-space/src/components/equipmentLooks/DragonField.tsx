import './DragonField.css';

type DragonProps = { grade: number; id: string };

// 左侧使用绝对坐标，右侧引用整组几何。引用名带实例前缀，图鉴与装备栏可并排显示。
const reflection = 'translate(308 0) scale(-1 1)';

function Furnace({ id, grade }: DragonProps) {
  return <defs>
    <radialGradient id={id+'-heat'}>
      <stop stopColor="#ffd970" stopOpacity=".9" />
      <stop offset=".25" stopColor="#ff7727" stopOpacity=".68" />
      <stop offset=".58" stopColor="#e7240a" stopOpacity=".32" />
      <stop offset="1" stopColor="#900020" stopOpacity="0" />
    </radialGradient>
    <linearGradient id={id+'-flame'} x1=".25" x2=".55" y1="0" y2="1">
      <stop stopColor="#e00f10" stopOpacity=".25" />
      <stop offset=".38" stopColor="#fc3200" />
      <stop offset=".71" stopColor="#ff930e" />
      <stop offset="1" stopColor="#ffea88" />
    </linearGradient>
    <linearGradient id={id+'-rim'} x1=".02" y1="0" x2=".68" y2="1">
      <stop stopColor="#ff5429" />
      <stop offset=".23" stopColor="#fff6a9" />
      <stop offset=".47" stopColor="#ff8a21" />
      <stop offset=".74" stopColor="#e3300d" />
      <stop offset="1" stopColor="#ffae31" stopOpacity=".25" />
    </linearGradient>
    <path id={id+'-fault'} d="M151 438 124 437 105 440 68 435 37 431 16 426M72 435 45 438 27 436M105 440 97 444 66 447 54 445M97 444 103 447 126 450" />
    <path id={id+'-spark'} d="M0-8 1-2 5 0 1 1 0 9-1 1-5 0-1-2Z" />
    <g id={id+'-tongue'}>
      <path fill={`url(#${id}-flame)`} d="M0 0C-25-9-25-37-13-55Q-16-42-11-36C3-58-16-66 8-98-3-65 28-53 9-29Q19-35 20-46C28-23 16-6 0 0Z" />
      <path fill="#ffe987" d="M0-3C-14-11-18-25-11-31L-7-22C3-39-3-46 5-56 4-36 16-39 3-16L14-27Q12-10 0-3Z" />
      <path fill="#fffcdd" d="M0-5Q-8-10-3-17L-2-14 3-27Q7-17 0-5Z" />
    </g>
    {grade >= 6 && <>
      <linearGradient id={id+'-scale'} x1=".15" y1=".2" x2=".8" y2=".9">
        <stop stopColor="#791226" />
        <stop offset=".28" stopColor="#330b23" />
        <stop offset=".54" stopColor="#9f1815" />
        <stop offset=".7" stopColor="#320d22" />
        <stop offset="1" stopColor="#140d1e" />
      </linearGradient>
      <linearGradient id={id+'-wing'} x1="0" y1=".17" x2=".94" y2=".66">
        <stop stopColor="#ff9217" />
        <stop offset=".16" stopColor="#e82910" />
        <stop offset=".45" stopColor="#93051f" stopOpacity=".87" />
        <stop offset="1" stopColor="#2a0820" stopOpacity=".06" />
      </linearGradient>
    </>}
    {grade >= 9 && <linearGradient id={id+'-gold'} x1=".18" y1="0" x2=".65" y2="1">
      <stop stopColor="#fff9cf" />
      <stop offset=".27" stopColor="#ffca46" />
      <stop offset=".55" stopColor="#ff6615" />
      <stop offset=".7" stopColor="#ffce62" />
      <stop offset="1" stopColor="#ae1711" />
    </linearGradient>}
  </defs>;
}

// 地面余烬 → 熔岩裂隙 → 火柱。裂隙先画暗边，再共用同一条高亮内芯。
function Hearth({ grade, id }: DragonProps) {
  const spark = '#'+id+'-spark';
  const tongue = '#'+id+'-tongue';
  return <>
    <ellipse cx="89" cy="428" rx={60+grade*3} ry={12+grade*1.3} fill={`url(#${id}-heat)`} opacity={Math.min(.89, grade*.13)}/>
    <g className="eq-dragon-cinder" fill="#ff963b">
      <path d="M51 405 55 397 55 404ZM79 398 80 393 82 397ZM35 419 37 415 39 419Z" />
      <use href={spark} x="61" y="394" fill="#ffcd7e" />
      {grade >= 2 && <path d="M44 378 39 387 42 378ZM29 401 30 392 33 398ZM65 366 70 359 68 366Z" />}
    </g>
    {grade >= 2 && <>
      <use href={'#'+id+'-fault'} stroke="#7a1719" strokeWidth="3.4" />
      <use href={'#'+id+'-fault'} stroke="#ffbd41" strokeWidth="1.25" />
    </>}
    {grade >= 3 && <g className="eq-dragon-flicker">
      <use href={tongue} transform="translate(47 435) rotate(-26) scale(.54 .53)" />
      {grade >= 4 && <use href={tongue} transform="translate(67 441) rotate(-9) scale(.47 .85)" />}
      {grade >= 5 && <use href={tongue} transform="translate(41 427) rotate(-11) scale(.66 1.14)" />}
    </g>}
    {grade >= 4 && <g className="eq-dragon-cinder" fill="#ff8d35">
      <use href={spark} x="21" y="357" />
      <path d="M21 392 17 385 16 377 20 381ZM45 328 51 317 49 325ZM33 347 33 337 38 334Z" />
    </g>}
    {grade >= 5 && <path stroke={`url(#${id}-rim)`} strokeWidth="1.5" d="M153 454Q-49 440 26 394M83 444Q-13 427 4 406" />}
    {grade >= 8 && <g className="eq-dragon-flicker">
      <use href={tongue} transform="translate(38 382) rotate(-19) scale(-.64 1.46)" />
      <use href={tongue} transform="translate(35 398) rotate(7) scale(.44 1.02)" />
    </g>}
  </>;
}

// 六级开始抽出翼骨。以肩胛为固定点，先长出小翼，随后才有翼膜和破焰刃。
function EmberWing({ grade, id }: DragonProps) {
  const scale = `url(#${id}-scale)`;
  const rim = `url(#${id}-rim)`;
  const gold = `url(#${id}-gold)`;
  const size = grade >= 9 ? 1 : .70+(grade-6)*.095;
  return <g transform={`translate(106 183) scale(${size}) translate(-106 -183)`}>
    <g className="eq-dragon-wing">
      {grade >= 9 && <>
        <path fill={`url(#${id}-wing)`} d="M119 159Q42 124-4 49L21 116-12 96Q19 149 1 199L19 187Q4 235 26 263L34 243Q52 299 108 319Z" />
        <path fill="#2d0619" opacity=".67" d="M14 96Q71 160 95 157L22 121Q32 153 11 180L31 171Q19 217 27 240L45 209Q34 254 82 284L91 234Z" />
        <path stroke={gold} strokeWidth="1.45" d="M-5 55Q50 134 99 151M-9 102 28 134 4 190 19 178M28 134 28 210 40 225 47 197M28 134 73 232 83 208" />
      </>}
      <path fill={scale} stroke={rim} d="M114 163Q68 152 15 102L17 123-14 75 1 126 41 164Q33 202 55 235L59 211 75 258 103 233Z" />
      <path fill={rim} d="M-11 88 15 128 11 112Q31 135 88 155L52 159 69 190 28 152 31 163 3 136Z" />
      <path stroke="#ffb240" opacity=".9" d="M-7 98 5 128 36 154M47 165 81 213 58 173 96 197M55 217 49 186 67 211" />
      {grade >= 7 && <>
        <path fill={scale} stroke={rim} d="M88 184 43 172 14 146-15 122Q-8 171 34 209L24 211 46 241 38 255 69 311 80 226Z"/>
        <path fill={rim} d="M-11 131Q13 165 62 188L35 185 54 207 18 183ZM30 213 63 238 49 233 68 290 44 254 49 244Z" />
        <path className="eq-dragon-vein" d="M-10 133Q13 179 48 183L33 180 58 216M47 229 61 251 52 251 65 279" />
      </>}
      {grade >= 8 && <>
        <path fill={scale} stroke={rim} d="M62 233C5 209 8 184-16 162L-4 203 18 222 1 215Q4 248 56 285L49 266 92 316Z" />
        <path fill={rim} d="M-12 175Q14 221 55 236L20 220 6 234 12 209-3 201ZM10 229Q24 252 57 262L39 262 50 277Z" />
      </>}
      {grade >= 10 && <>
        <path stroke={gold} strokeWidth="1.4" fill={scale} d="M102 154Q34 121-13 34L-8 90 6 77 18 110 36 121 19 80 55 123 98 142Z"/>
        <path fill={gold} d="M-10 47Q26 110 71 137L13 69 28 111 16 98 4 66-6 80Z"/>
        <path fill="#ff5819" d="M-17 112Q0 117 6 158L-6 135-3 154ZM-17 204 3 227 12 267-3 247-6 227Z" />
        <path className="eq-dragon-vein" d="M-8 54 19 90 12 74M-13 120-3 136M-12 216 5 249" />
      </>}
      {grade >= 14 && <path fill={gold} d="M-17 79Q0 151 26 156L13 152 38 183Q-4 150-17 79ZM-16 146Q-6 181 27 201L18 202 42 230Q-3 201-16 146ZM-13 193Q-12 237 29 265L37 289-1 246-8 246Z" />}
    </g>
  </g>;
}

// 侧面龙首的轮廓避开中央头盔。鳞片与翼骨在肩上交接。
function Drake({ grade, id }: DragonProps) {
  const gold = `url(#${id}-gold)`;
  const scale = `url(#${id}-scale)`;
  const hot = `url(#${id}-flame)`;
  return <>
    <ellipse cx="45" cy="74" rx="90" ry="83" fill={`url(#${id}-heat)`} />
    {grade >= 13 && <g className="eq-dragon-breath">
      <path fill={hot} d="M3 87C-29 133 22 147 7 175L15 164Q19 190-8 211C-13 194 5 172-11 161L-9 179Q-26 144-12 130L-17 119Z" />
      <path fill="#fff2a9" d="M3 94C-18 126 5 139 5 164L1 149-11 142-6 139-13 126-2 102ZM7 178 2 195-4 200Z" />
    </g>}
    <g className="eq-dragon-head" stroke={gold} strokeWidth="1.15" fill={scale}>
      <path d="M29 70Q63 55 94 138L80 124 115 170 80 151Q62 123 61 111L62 130Q34 104 29 70Z" />
      <path fill="#43091a" d="M24 48 52 39 78 61 103 69 85 78 107 95 76 92 99 117 68 101 82 120 57 116 43 99Z" />
      <path fill={hot} stroke="none" d="M57 56 74 69 91 71 76 79 98 91 68 81 83 102 58 88 70 110 51 92Z" />
      <path fill={scale} d="M20 52Q57 23 103 11L80 33 107 22Q89 45 57 53L84 50 54 65 27 68Z" />
      <path fill={gold} stroke="none" d="M32 45 94 15 62 40 88 32 41 54Z" />
      <path d="M26 63 11 42 23 19 23 37 39 46 58 44 81 49 63 61 74 68 50 73 45 88 15 109 5 105 31 80-8 92-14 76 1 68 8 67Z" />
      <path fill={gold} stroke="none" d="M20 26 17 43 32 52 2 73-6 71 11 63 23 59 10 43ZM-9 77 14 75 32 67 18 79-6 86Z" />
      <path fill="#1e0814" stroke="none" d="M-7 88 32 72 49 67 40 87 14 100 4 95 27 84-2 92ZM18 61 46 44 64 46 42 61Z" />
      <path fill="#ffef92" stroke="none" d="M-4 86 1 99 4 84 8 90 13 81 16 86 24 77ZM14 103 17 92 19 98 27 86 27 95Z" />
      <path stroke="none" fill={gold} d="M11 68 33 50 58 39 69 26 65 41 84 39 54 48 43 49ZM36 67 67 59 53 71 47 83 47 70 28 75ZM26 102 41 84 62 81 43 104 48 92Z" />
      <path className="eq-dragon-eye" strokeWidth="1.5" d="M22 61 46 50 40 57 34 60Z" />
      <path fill="#2f120f" stroke="none" d="M33 56 37 54 35 60ZM-6 78 3 76-3 81Z" />
      <path fill="none" stroke="#ffb94e" d="M9 87C-11 115 61 121 38 175Q64 142 34 119M22 98 46 88 52 95 63 84M75 121 67 108 91 125" />
      {grade >= 14 && <>
        <path d="M38 45C39 27 64 20 53 2Q75 17 56 32L83 21 62 41 30 51Z" />
        <path fill={gold} stroke="none" d="M60 12Q66 26 48 34L42 46 35 46 42 32Z" />
        <path stroke="var(--eq-rank,#ffe8b7)" fill="none" d="M48 27 54 35M56 20 61 26M54 57 64 51 75 51" />
      </>}
      {grade >= 15 && <>
        <path fill={gold} stroke="none" d="M53 64Q87 68 120 43L96 68 113 66 88 79 60 74 74 71ZM54 80 88 90 106 110 69 96 99 131 73 115Z" />
        <path fill="none" stroke="#fff7ce" strokeWidth="1.25" d="M16 42 29 50 49 41 66 32M64 69 99 64M0 74 12 68 20 71" />
      </>}
    </g>
  </>;
}

function SunGate({ grade, id }: DragonProps) {
  const gold = `url(#${id}-gold)`;
  const rim = `url(#${id}-rim)`;
  return <>
    <ellipse cx="154" cy="92" rx="130" ry="114" fill={`url(#${id}-heat)`} opacity={grade===15 ? .82 : .45}/>
    <g className="eq-dragon-gate" stroke={gold}>
      <circle cx="154" cy="89" r="75" strokeWidth="2" strokeDasharray="70 8 5 7 10 14" />
      <circle cx="154" cy="89" r="81" strokeDasharray="1 4.3" strokeWidth="4" opacity=".85"/>
      <circle cx="154" cy="89" r="68" strokeDasharray="8 4 1 3" stroke="var(--eq-rank,#ffd695)" />
    </g>
    {grade >= 14 && <g fill={gold}>
      <path id={id+'-crest'} d="M124 4Q57 57 101 133L74 116 86 146Q54 126 61 75L54 95Q56 37 124 4Z"/>
      <use href={'#'+id+'-crest'} transform={reflection}/>
    </g>}
    {grade >= 15 && <>
      <path id={id+'-crown'} fill={gold} stroke="#ffb843" strokeWidth=".7" d="M161 87Q98 89 75 9L107 41 103 6 125 31 128 4 147 42 154 6 159 69Z" />
      <use href={'#'+id+'-crown'} transform={reflection} />
      <path id={id+'-crown-inlay'} fill="#a82e13" d="M88 31 117 57 108 22 137 56 131 19 150 61Z" />
      <use href={'#'+id+'-crown-inlay'} transform={reflection} />
      <path fill="none" stroke={rim} d="M80 6Q107 34 154 49T228 6M100 5 118 19M129 4 136 11M208 5 190 19M179 4 172 11" />
    </>}
  </>;
}

// 最高品级的龙尾从两侧回卷，留出靴底和人物外缘。
function Ascension({ id }: { id: string }) {
  const gold = `url(#${id}-gold)`;
  return <>
    <path fill={`url(#${id}-scale)`} stroke={gold} strokeWidth="1.3"
      d="M29 194C64 201-4 282 27 352L15 333C14 371 67 411 134 429Q46 421 17 373L23 414Q-24 367-8 308L-16 319C-15 266 32 254 29 194Z"/>
    <path fill={gold} d="M-13 302Q29 231 32 213L23 247 28 235 20 270 8 261 9 274-1 277 6 285-5 287-2 296-9 311 0 305Q-10 346 16 395L8 353 24 374 5 324 13 332 12 267-3 304Z" />
    <path fill="#ff3318" d="M-14 335Q-9 388 50 428L40 423Q18 415 3 402L14 416Q-20 397-14 335Z" />
    <path fill={gold} d="M-6 375Q18 421 89 431L47 428 54 437 16 413 26 425Z" />
    <path className="eq-dragon-vein" d="M25 230Q12 269 5 300T22 369Q55 422 128 428M-9 362Q2 401 41 419"/>
    <path fill="none" stroke="#ff8e26" d="M32 386Q-22 328 34 257M-11 359 11 381M-6 344 7 356 12 343M-9 322 4 336 10 321M-4 300 4 309 13 294M3 282 11 294 17 277" />
    <path fill="#63171d" stroke={gold} d="M19 283 34 311 17 341 2 312Z" />
    <path fill="var(--eq-rank,#ffe680)" stroke="#fff1ac" d="M18 296 24 312 17 327 11 311Z" />
    <use href={'#'+id+'-spark'} x="18" y="311" fill="#fffde5" />
  </>;
}

export function DragonField({ grade, id }: DragonProps) {
  if (!(grade >= 1)) return null;
  const level = Math.min(15, Math.floor(grade));
  const p = { grade: level, id: id+'-dragon' };
  const side = p.id+'-side';
  return <g className="eq-dragon-field" pointerEvents="none" aria-hidden="true"
    stroke="none" fill="none" strokeLinejoin="round" strokeLinecap="round">
    <Furnace {...p} />
    {level >= 11 && <SunGate {...p} />}
    <g id={side}>
      {level >= 6 && <>
        <ellipse cx="55" cy="213" rx="100" ry="205" fill={`url(#${p.id}-heat)`} opacity={.17+level*.027} />
        <EmberWing {...p} />
      </>}
      {level === 15 && <Ascension id={p.id} />}
      {level >= 12 && <Drake {...p} />}
      <Hearth {...p} />
      {level >= 7 && <g className="eq-dragon-cinder" fill="#ffeeb8">
        <use href={'#'+p.id+'-spark'} x="14" y="222" />
        <use href={'#'+p.id+'-spark'} x="46" y="172" />
        <use href={'#'+p.id+'-spark'} x="5" y="283" />
        <path d="M13 150 14 142 17 150 15 153ZM24 237 33 211 29 232ZM34 268 37 273 30 286Z" />
      </g>}
    </g>
    <use href={'#'+side} transform={reflection} />
  </g>;
}
