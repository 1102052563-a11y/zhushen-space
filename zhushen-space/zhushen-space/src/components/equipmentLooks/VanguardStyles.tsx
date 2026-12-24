import type { ReactElement, ReactNode } from 'react';
import type { LookArtProps } from './types';

// Parts replace their counterparts within the existing hit regions.
// The mantle is the only decorative layer. It always sits behind the armour.
type Style = {
  mantle: ReactElement;
  head: ReactElement;
  shoulder: ReactElement;
  main: ReactElement;
  off: ReactElement;
};
type Variant = LookArtProps['variant'];

function Mirror({ children, axis = 154 }: { children: ReactNode; axis?: number }) {
  return <>{children}<g transform={`translate(${axis * 2} 0) scale(-1 1)`}>{children}</g></>;
}

function Rune({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path className="eq-ink" d="M0-15 11 0 0 15-11 0Z" />
    <path className="eq-trim" d="M0-15 11 0 0 15-11 0Z" />
    <path className="eq-magic" d="M0-10 5 0 0 10-5 0Z" />
    <path className="eq-shine" d="M0-10V2L-5 0Z" />
  </g>;
}

function Rose({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    {[0,72,144,216,288].map(a => <g key={a} transform={`rotate(${a})`}>
      <path d="M-8-3Q-16-16-3-22L1-19Q17-24 12-6L2 6Z" />
      <path className="eq-trim" d="M-9-12Q-1-20 10-10L9-5" />
    </g>)}
    <circle className="eq-ink" r="12" />
    <path className="eq-magic" d="M0-12 11-5 9 6-2 11-11 4-9-5 2-7 7 0-1 5-5 0 1-2-1 1 3-1 1-4-6-2-5 5 3 8 9-2Z" />
  </g>;
}

function Flare({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <circle className="eq-ink" r="18" />
    <circle className="eq-trim" r="17" />
    <circle className="eq-rune" r="14" strokeDasharray="12 3 2 5" />
    <path className="eq-magic" d="M0-25 4-5 22 0 4 4 0 25-4 4-22 0-4-5Z" />
    <path fill="var(--eq-flare)" stroke="none" d="M0-14 3-2 11 0 3 2 0 14-3 2-11 0-3-2Z" />
  </g>;
}

// Common face opening with distinct crowns, gorgets and visors.
function Visor({ teeth = false }: { teeth?: boolean }) {
  return <>
    <path d="M132 32 154 22 176 32 180 59 171 79 154 93 137 79 128 59Z" />
    <Mirror>
      <path className="eq-facet" d="M130 48 154 57V90L136 76Z" />
      <path className="eq-ink" d="M130 44 154 53V69L135 60Z" />
      <path className="eq-eye" d="M134 50 151 56 146 59 138 56Z" />
      {teeth ? <path className="eq-bright" d="M136 62 144 67 141 80ZM145 66 151 71 148 84Z" />
        : <path className="eq-trim" d="M135 59 150 67 154 91M140 65 148 79" />}
    </Mirror>
    <path d="M154 41 160 54 154 78 148 54Z" />
  </>;
}

// 圣骑士 · 怒火审判
function Judgment(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M83 104 154 78V369L127 336 106 394 72 342 49 374 67 262 17 318 53 222Z" />
      <path className="eq-magic" opacity=".64" d="M89 125Q39 88 39 35L65 66 56 11 82 59 83 27 105 89Z" />
      <path className="eq-rune" d="M72 266 59 353 74 324 104 372 108 338M33 71 50 105" />
    </Mirror>,
    head: <>
      <Visor />
      <Mirror>
        <path d="M154 40 139 28 113 6 121 34 105 26 118 54 136 72 132 40 154 55Z" />
        <path className="eq-shine" d="M114 11 141 36 130 41Z" />
        <path className="eq-trim" d="M113 34 126 51 130 62M136 42 154 48" />
      </Mirror>
      <path d="M154 2 169 28 154 58 139 28Z" />
      <Rune x={154} y={30} />
    </>,
    shoulder: <Mirror>
      <path d="M57 124 48 69 80 91 99 64 113 87 121 116 101 149 85 135 53 154Z" />
      <path d="M32 90 70 104 88 78 108 93 112 126 73 120 44 136Z" />
      <path className="eq-shine" d="M36 94 71 107 89 81 108 97 81 115Z" />
      <path className="eq-line" d="M49 126 72 112 107 124M69 130 93 135 107 129" />
      <Flare x={91} y={108} size={.78} />
    </Mirror>,
    main: <g transform="translate(61 224) rotate(2)">
      <path d="M-6-45 0-64 6-45 7 158H-7Z" />
      <path className="eq-trim" d="M-7-32 7-26M-7 30 7 36M-7 45 7 51M-7 60 7 66" />
      <Mirror axis={0}>
        <path d="M0 67 20 88 31 79 53 91 51 160 33 176 21 161 0 179Z" />
        <path className="eq-facet" d="M1 99 39 96 34 154 1 164Z" />
        <path d="M31 83 47 96 46 160 31 169Z" />
        <path className="eq-shine" d="M34 90 43 96 44 147Z" />
        <path className="eq-rune" d="M5 99 25 110 15 127 24 143 5 151" />
      </Mirror>
      <path d="M0 76 22 128 0 202-22 128Z" />
      <Flare x={0} y={125} />
    </g>,
    off: <g transform="translate(241 224) rotate(-6)">
      <path d="M-55-57-33-48 0-67 33-48 55-57 49 57 29 87 0 104-29 87-49 57Z" />
      <Mirror axis={0}>
        <path d="M0-42 40-31 37 49 0 86Z" />
        <path className="eq-facet" d="M9-25 36-29 31 44 6 65Z" />
        <path className="eq-trim" d="M0-57 36-40 49-48 44 54 24 82 0 96M16 20 32-9 28 37 13 58" />
        <path className="eq-bright" d="M0 66 16-3 30-21 17 7 28-1 18 32Z" />
      </Mirror>
      <Flare x={0} y={-7} size={1.6} />
    </g>,
  };
}

// 圣骑士 · 堕落圣堂
function Fallen(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M97 88 154 70V354L112 317 78 409 81 307 17 398 42 301 7 329 60 165 20 64 93 110Z" />
      <path className="eq-trim" d="M50 219 18 314 47 282 28 368 80 295M93 123 29 76 45 112" />
      <path className="eq-rune" d="M145 14A55 55 0 0 0 107 94M99 39 109 26M97 54 91 72" />
    </Mirror>,
    head: <>
      <Visor teeth />
      <Mirror>
        <path d="M154 16 128 36 108 26 94 4 99 44 130 63 154 46Z" />
        <path className="eq-facet" d="M98 21 112 47 148 33 130 60 102 43Z" />
        <path d="M133 39 121 57 109 105 142 78 133 67Z" />
        <path className="eq-trim" d="M154 27Q118 30 119 91M116 40 134 41" />
      </Mirror>
      <Rune x={154} y={35} size={1.3} />
    </>,
    shoulder: <Mirror>
      <path d="M59 143 66 92 102 74 119 88 112 135 95 160 77 132 50 179Z" />
      <path d="M35 54 76 93 69 43 102 96 115 89 107 131 76 119 41 143 62 112Z" />
      <path className="eq-facet" d="M43 68 74 107 77 66 98 112 84 111 58 124 66 110Z" />
      <path className="eq-rune" d="M57 97 74 112 72 96M81 86 99 114 107 105" />
      <Rune x={94} y={123} />
    </Mirror>,
    main: <g transform="translate(61 224) rotate(5)">
      <path d="M-5-36-13-43 0-66 13-43 5-36 6 37H-6Z" />
      <path d="M-19 19 30 21 27 63 36 74 23 115 31 106 12 176-8 208-24 132-16 144-29 65-19 71Z" />
      <path className="eq-facet" d="M1 35 27 25 22 67 30 75 11 134 17 128-8 198Z" />
      <path className="eq-rune" d="M0 39 14 62-5 88 9 106-6 164-1 131-12 116-3 105-15 70Z" />
      <path d="M-48 1-18 28 0 17 15 27 43 9 32 37 12 41 0 72-12 41-33 34Z" />
      <Rune x={0} y={38} />
    </g>,
    off: <g transform="translate(243 218)">
      <path d="M-48-84-24-27 0-68 24-27 48-84 42 38 15 82 0 123-15 82-42 38Z" />
      <Mirror axis={0}>
        <path className="eq-ink" d="M0-17 31-28 29 31 0 72Z" />
        <path className="eq-trim" d="M0-49 33 0 46-62 36 30 0 99M0-28 17 3 13 37 0 54" />
        <path d="M0 9 54-16 42 15 56 9 38 37 0 51 22 23Z" />
      </Mirror>
      <Rune x={0} y={13} size={1.6} />
    </g>,
  };
}

// 圣骑士 · 蔷薇王卫
function Roseguard(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M98 84Q87 229 6 340L49 334 26 386 88 356 68 405 154 354V78Z" />
      <path className="eq-trim" d="M90 158Q67 290 21 331L62 323 42 371 96 347 80 391 144 347" />
      <path className="eq-rune" d="M135 4Q70 15 100 69M118 8 101 6 105 17M93 47 78 37 93 63" />
    </Mirror>,
    head: <>
      <Visor />
      <Mirror>
        <path d="M154 24 134 10 136 31 109 13 125 54 154 47Z" />
        <path className="eq-facet" d="M118 24 133 42 154 38 154 47 126 51Z" />
        <path className="eq-trim" d="M123 38 154 44M123 22 128 32M133 64 123 91 137 83" />
        <Rose x={130} y={48} size={.58} />
      </Mirror>
      <path d="M154 1 143 27 154 47 165 27Z" />
      <Rune x={154} y={29} size={.72} />
    </>,
    shoulder: <Mirror>
      <path d="M108 80Q61 71 42 111L68 104 44 134 74 128 64 150 107 141 123 112Z" />
      <path className="eq-shine" d="M95 83 52 104 99 100 58 127 100 114 80 139 111 130Z" />
      <path className="eq-trim" d="M57 102 98 90M62 125 83 110M82 136 96 122" />
      <Rose x={96} y={106} size={1.15} />
    </Mirror>,
    main: <g transform="translate(62 223) rotate(11)">
      <path d="M-4-36 0-49 4-36 7 27 0 216-7 27Z" />
      <path className="eq-rune" d="M0 48V177" />
      <path d="M-28 46Q-34 4-16-27L-8 15 0 11 30 18 10 35Q17 85-2 94L6 53-13 30Z" />
      <path className="eq-trim" d="M-7-25Q-35-9-20 29L25 23M4 61Q14 44 18 75" />
      <Rose x={0} y={28} size={.79} />
    </g>,
    off: <g transform="translate(242 239)">
      <circle r="59" />
      <circle className="eq-ink" r="49" />
      {[0,60,120,180,240,300].map(angle => <g key={angle} transform={`rotate(${angle})`}>
        <path d="M0-65 9-49 0-25-10-49Z" />
        <path className="eq-trim" d="M0-54V-36M9-46Q41-34 36-24T23-37" />
      </g>)}
      <Rose x={0} y={0} size={1.47} />
    </g>,
  };
}

// 狂战士 · 霜狼酋长
function FrostWolf(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M73 89 154 82V343L126 309 81 406 82 316 25 372 63 253 2 289 44 171 8 101Z" />
      <path className="eq-rune" d="M52 193 15 275 69 237 38 344 82 301M41 78 19 45 30 79 12 70" />
    </Mirror>,
    head: <>
      <path d="M114 54 154 27 194 54 183 98 154 120 125 98Z" />
      <Mirror>
        <path d="M154 23 133 31 106 4 107 43 91 40 111 72 102 97 130 85 122 115 145 97 154 66Z" />
        <path className="eq-ink" d="M111 15 130 38 115 37ZM108 45 146 61 153 79 125 69Z" />
        <path className="eq-shine" d="M114 41 132 35 154 27 146 54Z" />
        <path className="eq-eye" d="M118 53 143 62 140 67 132 65Z" />
        <path className="eq-bright" d="M127 79 139 76 133 105Z" />
        <path className="eq-line" d="M126 47 142 54 148 45M115 68 121 82 132 74" />
      </Mirror>
      <path d="M154 45 165 66 173 80 154 96 135 80 143 66Z" />
      <path className="eq-ink" d="M142 78 154 74 166 78 154 89Z" />
      <Rune x={154} y={37} size={.8} />
    </>,
    shoulder: <Mirror>
      <path d="M118 74 87 68 50 80 31 66 34 94 5 89 30 121 14 125 55 153 51 139 76 161 84 142 104 153 104 133 129 127Z" />
      <path className="eq-facet" d="M16 99 47 107 41 88 62 105 95 82 114 127 102 114 92 141 79 124 71 143 46 127 29 126 44 119Z" />
      <path d="M66 114 47 44 83 87 88 35 114 96 98 131Z" />
      <path className="eq-shine" d="M49 51 70 110 79 98ZM90 41 96 122 109 94Z" />
      <path className="eq-rune" d="M59 76 82 116 91 65 104 98" />
      <Rune x={87} y={119} />
    </Mirror>,
    main: <g transform="translate(58 237) rotate(3)">
      <path d="M0-63 7-39 8 121 0 147-8 121-7-39Z" />
      <path d="M-13 56 32 26 18 62 59 42 74 81 67 131 80 181 44 156 35 113 10 121-33 157-26 118-44 86-17 94Z" />
      <path className="eq-facet" d="M6 81 47 58 68 95 54 92 69 158 40 107 17 109-26 142-20 111-37 93-8 98Z" />
      <path className="eq-shine" d="M52 56 61 55 74 85 66 132 76 172 53 134 62 104Z" />
      <path className="eq-rune" d="M-21 127 12 91 39 78 48 97 55 91 62 133M-8 20 8 25M-7 31 8 36" />
      <Rune x={0} y={95} size={1.4} />
    </g>,
    off: <g transform="translate(250 237) rotate(-15)">
      <path d="M-6-48 4-67 6 20 26-1 22 42 10 51 13 100 0 179-12 62-27 40-29 4-8 20Z" />
      <path className="eq-shine" d="M-25 14-1 34V167L-10 59Z" />
      <path className="eq-facet" d="M1 35 20 21 8 51 10 98 1 156Z" />
      <path className="eq-rune" d="M0 51V115M-8 71 0 90 10 71" />
      <Rune x={0} y={38} />
    </g>,
  };
}

function Skull({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path d="M-28-12Q-30-36 0-37T28-12L23 1 28 8 16 17 13 33H-13L-16 17-28 8-23 1Z" />
    <path className="eq-shine" d="M-25-11Q-27-29 3-34L-4-8Z" />
    <Mirror axis={0}>
      <path className="eq-ink" d="M-24-12-3-5-7 7-19 8-24 1ZM-2 6 0 15-6 14Z" />
      <path className="eq-eye" d="M-19-5-8-2-12 3-18 2Z" />
      <path className="eq-line" d="M-12 19-11 32M-6 20-6 32M-14 25H0" />
    </Mirror>
    <path className="eq-trim" d="M8-33 0-24 4-21-4-15M0 21V33" />
  </g>;
}

// 狂战士 · 骸骨食魂
function SoulEater(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M63 106 85 40 154 99V253L120 345 123 275 55 407 80 284 22 368 45 250 12 305Z" />
      <path className="eq-trim" d="M74 221 35 332 82 266 68 351 116 274" />
    </Mirror>,
    head: <>
      <Mirror>
        <path d="M140 97C65 91 79 16 137 6Q73 49 137 67L155 76Z" />
        <path className="eq-facet" d="M101 28Q69 77 144 86L133 74Q85 62 101 28Z" />
        <path className="eq-trim" d="M88 44 102 43M89 55 104 52M94 70 113 60M106 82 121 63" />
        <path d="M122 57 109 82 117 109 139 125 154 109V37Z" />
        <path className="eq-bright" d="M118 82 129 87 127 119Z" />
      </Mirror>
      <Skull x={154} y={73} size={1.21} />
    </>,
    shoulder: <Mirror>
      <path d="M118 76 71 68 17 93 1 128 43 117 28 156 74 138 89 160 112 147 131 116Z" />
      <path d="M96 85 65 30 71 82 21 53 49 96 19 104 43 97 31 137 78 109Z" />
      <path className="eq-facet" d="M41 117 67 100 68 134 36 146 54 118 30 119Z" />
      <Skull x={87} y={109} size={.98} />
      <path className="eq-trim" d="M39 126 47 108 62 100M70 125Q97 170 123 126M103 130 117 117" />
    </Mirror>,
    main: <g transform="translate(58 237) rotate(2)">
      <path d="M-7-74 0-86 7-74 6 159-4 175-12 138Z" />
      <path d="M-19 74Q77 51 99 184L78 152 88 181Q33 106-12 141L-46 174-29 129-46 98-23 106-18 43 2 78Z" />
      <path className="eq-shine" d="M4 80Q66 65 95 171L70 130 81 155 42 112 47 126 0 104Z" />
      <path className="eq-facet" d="M75 159Q33 105-12 136L-31 151-16 113 31 112Z" />
      <path className="eq-rune" d="M-32 111-11 124 18 100 46 107 33 88 50 94 72 125M-5 26 7 35M-6 39 7 48" />
      <Skull x={0} y={106} size={.87} />
    </g>,
    off: <g transform="translate(249 244)">
      <path className="eq-line" strokeWidth="6" d="M0-39Q-35 16 14 77" />
      <path d="M-30 43 2 63 37 37 30 79 53 93 28 111 39 137 9 129-18 168-21 124-49 112-30 81Z" />
      <path className="eq-facet" d="M-39 105-10 64 28 54 21 84 47 93 16 112-14 150-16 117Z" />
      <Skull x={1} y={90} />
    </g>,
  };
}

// 狂战士 · 狮心英灵
function Lionheart(): Style {
  return {
    mantle: <Mirror>
      <path className="eq-fabric" d="M74 85Q76 271 2 374L59 359 33 415 110 374 154 395V91Z" />
      <path className="eq-trim" d="M42 277 17 363 72 346 54 395 128 358 154 373" />
    </Mirror>,
    head: <>
      <Mirror>
        <path d="M154 3 131 23 111 11 113 39 84 25 104 66 89 80 117 95 112 119 154 129Z" />
        <path className="eq-shine" d="M116 20 140 43 154 11V79L117 72 101 42 127 64Z" />
        <path className="eq-line" d="M105 42 144 79 128 35M108 73 137 93 125 84 124 104" />
      </Mirror>
      <path d="M121 55 130 32 154 24 178 32 187 55 175 76 183 86 171 109 154 123 137 109 125 86 133 76Z" />
      <Mirror>
        <path className="eq-ink" d="M122 43 150 57 143 69 131 62Z" />
        <path className="eq-eye" d="M131 50 145 57 139 60Z" />
        <path d="M149 61 130 77 129 88 154 84V62Z" />
        <path className="eq-bright" d="M133 87 143 90 137 109Z" />
        <path className="eq-trim" d="M139 85 141 95 154 106M148 105 154 114" />
      </Mirror>
      <path className="eq-ink" d="M143 74H165L154 84Z" />
      <Flare x={154} y={40} size={.7} />
    </>,
    shoulder: <Mirror>
      <path d="M115 75 90 52 65 70 13 35 31 78 5 72 31 98 12 130 67 152 96 140 118 155 129 102Z" />
      <path d="M32 106 50 71 96 65 118 104 101 137 83 125 46 127Z" />
      <path className="eq-shine" d="M37 105 52 75 89 70 114 102 78 90Z" />
      <path className="eq-trim" d="M24 55 50 81M21 126 59 139 81 133M51 115 70 101 96 120" />
      <Flare x={83} y={99} size={1.17} />
    </Mirror>,
    main: <g transform="translate(58 237) rotate(5)">
      <path d="M0-68 7-43 8 86-6 89-7-43Z" />
      <path d="M-18 25 20 31 48 139 76 177 45 173 60 193 12 177-9 139Z" />
      <path className="eq-shine" d="M-14 37 2 42 17 155 50 186 14 176-4 132Z" />
      <path className="eq-facet" d="M16 43 46 144 67 174 40 165 49 181 22 159Z" />
      <path className="eq-trim" d="M0 49 13 70 17 130 33 165 7 147Z" />
      <path d="M-36 61-34 17 0 32 44 3 29 40 0 59-22 39Z" />
      <Flare x={0} y={39} size={.72} />
    </g>,
    off: <g transform="translate(250 237)">
      <path d="M-34-34-10-48 23-42 41-19 35 26 5 56-29 31Z" />
      {[0,1,2].map(i => <g key={i} transform={`translate(${22*i-25} 0) rotate(${9-i*7})`}>
        <path d="M-8 26 3 12 11 51Q14 108-11 141L-4 89Z" />
        <path className="eq-rune" d="M0 29 5 54 2 108" />
      </g>)}
      <Flare x={9} y={-25} size={.83} />
    </g>,
  };
}

// Long weapons share a socket at the left gauntlet. Local y = -218 is the point.
function Lance({ children, tilt }: { children: ReactNode; tilt: number }) {
  return <g transform={`translate(54 218) rotate(${tilt})`}>
    <path d="M-5-121H5V163L13 181 0 224-13 181-5 163Z" />
    <path className="eq-trim" d="M-5-41 5-37M-5-30 5-26M-5 32 5 36M-5 42 5 46M0 58V167M-8 181 0 207 8 181" />
    {children}
  </g>;
}

function DragonBrow() {
  return <>
    <path d="M112 56 125 31 156 27 177 46 170 76 138 99 112 83Z" />
    <path className="eq-ink" d="M114 58 155 46 136 73 113 70Z" />
    <path className="eq-eye" d="M119 61 142 55 133 63 123 65Z" />
    <path d="M109 72 133 67 154 49 151 77 122 97Z" />
    <path className="eq-facet" d="M123 93 135 72 147 61 149 76Z" />
    <path className="eq-line" d="M115 75 139 68M118 81 138 76M122 87 135 82" />
  </>;
}

// 龙骑士 · 熔岩逆鳞
function Molten(): Style {
  return {
    mantle: <>
      <path className="eq-fabric" d="M108 98 175 93 246 180 288 336 233 291 284 389 221 347 147 282 74 383Z" />
      <path className="eq-rune" d="M217 253 265 313 239 265M197 281 263 369 225 344" />
      <path className="eq-magic" d="M116 66Q55 29 83 12L92 39 99 25 106 44 114 42ZM251 292 274 351 256 328Z" />
    </>,
    head: <>
      <DragonBrow />
      <path d="M89 43 126 45 116 19 142 37 169 5 167 30 207 9 180 53 200 48 172 76 138 91 154 51 105 64Z" />
      <path className="eq-facet" d="M99 47 138 51 160 23 155 40 198 17 168 55 189 52 151 78 161 47 108 60Z" />
      <path className="eq-shine" d="M107 47 131 49 119 23 143 40 166 11 147 46 111 55Z" />
      <path className="eq-rune" d="M103 51 135 55 158 41 180 32 169 51 177 55 156 73" />
      <Rune x={153} y={44} />
    </>,
    shoulder: <>
      <path d="M107 89 79 71 46 48 57 92 43 134 72 114 89 145 103 115Z" />
      <path className="eq-facet" d="M50 55 80 88 77 107 94 137 69 109 48 127 63 95Z" />
      <path d="M188 96 246 6 245 54 296 17 264 88 303 68 273 171 296 152 272 245 241 200 236 152Z" />
      <path className="eq-ink" d="M208 89 239 30 233 72 278 38 259 89 289 84 265 157 283 173 268 219 245 181Z" />
      <path d="M185 87 241 58 221 98 296 36 263 94 295 89 244 131 271 122 244 167 220 134Z" />
      <path className="eq-facet" d="M211 102 281 51 245 103 280 94 232 131 251 124 239 156Z" />
      <path className="eq-rune" strokeWidth="2" d="M213 79 237 24 231 64M231 100 277 61 245 107 282 96 240 133M245 131 259 163 250 151 267 200 272 182M57 71 67 102 78 97 89 123" />
      <path d="M153 86 206 61 226 115 251 150 212 124 205 141 176 123Z" />
      <path className="eq-shine" d="M160 86 201 66 214 89 190 84 171 110Z" />
      <path className="eq-trim" d="M163 95 193 77 229 132 195 111 205 134" />
      <Rune x={190} y={102} size={1.5} />
    </>,
    main: <Lance tilt={-4}>
      <path d="M0-217 15-146 42-174 29-117 14-96 35-101 6-43 0-58-10-35-26-110-40-158-14-139Z" />
      <path className="eq-shine" d="M0-211V-68L-13-128-33-145-19-112-10-54Z" />
      <path className="eq-facet" d="M0-198 12-130 35-159 25-116 12-94 25-99 7-56Z" />
      <path className="eq-rune" strokeWidth="2" d="M0-194-4-129 1-125-14-105 0-86 18-104 13-114 29-145M-29-131-16-109-14-77" />
      <Rune x={0} y={-89} size={1.28} />
    </Lance>,
    off: <g transform="translate(219 236) rotate(-22)">
      <path d="M-23-39 3-33 29-54 22 22 39-2 28 60 14 96 16 72-13 158-18 52-39 26-22 27Z" />
      <path className="eq-facet" d="M18-21 9 49 28 27-8 139-2 53-18 39Z" />
      <path className="eq-shine" d="M-20 19 3 34-11 123Z" />
      <path className="eq-rune" d="M-12 44-5 61 18 38 7 62 0 62-10 104" />
      <Rune x={2} y={36} />
    </g>,
  };
}

// 龙骑士 · 冥龙葬骑
function Deathwing(): Style {
  return {
    mantle: <>
      <path className="eq-fabric" d="M78 98 182 110 223 175 295 377 244 328 255 393 193 317 196 383 149 269 122 333 56 373 76 283Z" />
      <path className="eq-trim" d="M229 289 282 359 248 329M229 343 251 385M107 245 64 361 91 342" />
    </>,
    head: <>
      <DragonBrow />
      <path d="M97 66 108 45 136 28Q185 43 178 1L189 16Q197 54 141 49L103 79Z" />
      <path d="M147 44Q202 53 222 11Q221 53 168 63L204 60 176 79 140 87Z" />
      <path className="eq-facet" d="M114 48 148 36 179 34 188 15 185 35 145 47 105 72ZM154 58Q200 44 216 31 197 54 162 64L172 69 142 84Z" />
      <path className="eq-trim" d="M108 58 134 36 162 40M179 47 184 59M191 42 197 54M203 36 208 44" />
      <path className="eq-bright" d="M103 71 116 64 105 86ZM118 67 127 64 119 80Z" />
      <Rune x={157} y={55} size={1.18} />
    </>,
    shoulder: <>
      <path d="M97 86 68 53 50 72 55 132 68 108 84 144 107 116Z" />
      <path d="M190 87 248 12 290 32 255 39 307 107 280 95 304 177 272 151 273 239 233 199Z" />
      <path className="eq-ink" d="M211 91 252 30 290 95 270 81 293 163 266 139 266 218 240 190Z" />
      <path d="M179 93 237 14 261 4 247 20 300 67 249 40 285 121 245 78 268 181 237 135 239 197 213 118Z" />
      <path className="eq-facet" d="M193 87 246 14 238 37 264 98 232 57 253 149 223 103 230 160Z" />
      <path className="eq-trim" d="M193 97 240 20 275 48M237 47 271 101M236 69 257 150M231 119 233 171" />
      <path className="eq-rune" d="M283 92 274 91 286 143 261 130 257 193 245 178M70 71 64 98 78 95 90 121" />
      <path d="M166 74 202 64 219 86 231 133 198 119 170 137 173 103Z" />
      <Skull x={195} y={103} size={.85} />
    </>,
    main: <Lance tilt={-6}>
      <path d="M1-216Q63-182 71-88L58-119 56-80Q27-154 3-123L-8-83-27-124-17-174-9-145Z" />
      <path className="eq-facet" d="M4-197 36-161 58-115 50-132 49-110 17-143-5-129-1-163Z" />
      <path className="eq-shine" d="M3-211Q51-171 68-97L42-158 20-168 7-143Z" />
      <path className="eq-trim" d="M3-195 16-163 31-157 47-136M-18-145-13-112-4-144" />
      <path d="M-20-131 5-149 30-123 18-97 27-72 12-79 4-55-12-88-25-92Z" />
      <Skull x={3} y={-110} size={.76} />
      <path className="eq-rune" d="M-6-67-18-51-5-29M19-85 36-65 29-39" />
    </Lance>,
    off: <g transform="translate(226 239) rotate(-16)">
      <path d="M-4-67 0-82 5-67 6 48 35 70 30 108 9 132 0 160-11 128-32 109-38 67-6 46Z" />
      <path className="eq-ink" d="M0 51 28 76 20 104 0 125-24 101-30 73Z" />
      <ellipse className="eq-rune" cy="86" rx="44" ry="28" transform="rotate(-32 0 86)" />
      <ellipse className="eq-trim" cy="86" rx="45" ry="28" transform="rotate(32 0 86)" />
      <Rune x={0} y={86} size={1.65} />
    </g>,
  };
}

// 龙骑士 · 白龙圣使
function Seraph(): Style {
  return {
    mantle: <>
      <path className="eq-fabric" d="M100 97 161 103 238 210Q240 313 304 325L254 334 288 401 194 345 141 283 91 378 54 385 89 274Z" />
      <path className="eq-trim" d="M225 279Q261 326 285 326L248 328 276 386 238 356M96 264 67 376 97 350" />
      <path className="eq-rune" d="M175 25A43 43 0 1 0 148 99M115 12 100 27 90 61" />
    </>,
    head: <>
      <DragonBrow />
      <path d="M129 52Q76 6 86 64L99 54 147 44 139 12 159 33 203 4Q203 30 180 39L207 35 163 58Z" />
      <path d="M144 60Q198 30 213 15L200 48 177 62 192 63 155 82 139 82Z" />
      <path className="eq-shine" d="M109 35 84 9 139 43 110 47ZM148 62 203 30 191 44 165 56 188 50 150 74Z" />
      <path className="eq-trim" d="M97 46 134 47 141 27M156 44 190 19M167 54 196 40M158 69 176 62" />
      <Flare x={156} y={48} size={.72} />
    </>,
    shoulder: <>
      <path d="M113 77Q61 38 42 23L62 57 41 47 64 90 47 113 80 127 97 142 106 104Z" />
      <path className="eq-shine" d="M49 37 96 74 84 81ZM48 59 90 100 68 89Z" />
      <path d="M164 83Q240 68 282 5L276 47 302 29 283 84 302 74 295 136 275 215 207 128Z" />
      <path className="eq-facet" d="M193 90Q232 80 276 22L266 68 290 53 274 118 292 94 277 189Z" />
      {[0,1,2,3,4,5].map(i => <g key={i} transform={`translate(${194+i*5} ${90+i*6}) rotate(${i*14-41}) scale(.74 .9)`}>
        <path d="M0-12Q54-8 113-28Q70 8 12 12Z" />
        <path className="eq-shine" d="M6-9Q51-6 107-25L53-5 18 3Z" />
        <path className="eq-trim" d="M16 2Q57-1 93-17" />
      </g>)}
      <path d="M158 78 186 67 210 71 246 117 214 113 229 137 184 117 166 127Z" />
      <path className="eq-shine" d="M163 80 184 70 205 75 232 109 195 97 169 116Z" />
      <path className="eq-trim" d="M53 92 84 106 86 129 98 107M165 93 193 75 231 110" />
      <Flare x={192} y={97} size={1.21} />
    </>,
    main: <Lance tilt={-1}>
      <path d="M0-215 15-155 0-95-15-155Z" />
      <path className="eq-shine" d="M-1-208V-104L-14-155Z" />
      <Mirror axis={0}>
        <path d="M0-121 22-140 46-187 42-148 52-159 39-121 48-125 26-98 0-76Z" />
        <path className="eq-facet" d="M6-117 30-142 40-161 36-127 45-145 31-116 40-119 15-95Z" />
        <path className="eq-trim" d="M6-104 26-124 39-154M14-94 34-119" />
      </Mirror>
      <path className="eq-rune" d="M0-180V-110M-12-76 0-41 12-76" />
      <Flare x={0} y={-110} size={1.3} />
    </Lance>,
    off: <g transform="translate(219 236) rotate(-22)">
      <path d="M-5-51 0-67 5-51 5 23 32 11 16 52 0 184-13 55-31 12-6 24Z" />
      <path className="eq-shine" d="M-13 49 0 32V177Z" />
      <path className="eq-trim" d="M0 44V148M-24 21-6 46 0 63 9 42 24 21" />
      <Flare x={0} y={32} size={.75} />
    </g>,
  };
}

export function paladinStyle(variant: Variant) {
  return [undefined, Judgment, Fallen, Roseguard][variant]?.();
}
export function berserkerStyle(variant: Variant) {
  return [undefined, FrostWolf, SoulEater, Lionheart][variant]?.();
}
export function lancerStyle(variant: Variant) {
  return [undefined, Molten, Deathwing, Seraph][variant]?.();
}
