import type { ReactNode } from 'react';
import type { LookArtProps } from './types';

// 每种外观替换整块头饰、双手法器和肩甲。沿用职业自己的骨架，披风在底层，裙摆纹章在腿甲内。
export interface ArcaneStyle {
  head: ReactNode;
  shoulder: ReactNode;
  main: ReactNode;
  off: ReactNode;
  cape: ReactNode;
  train: ReactNode;
}
type Pair = LookArtProps['pair'];

export function Gem({ x, y, r = 6 }: { x: number; y: number; r?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${r / 6})`}>
    <path className="eq-ink" d="M0-11 8 0 0 11-8 0Z"/>
    <path className="eq-magic" d="M0-8 5 0 0 8-5 0Z"/>
    <path className="eq-shine" d="M0-7V6L-4 0Z"/>
  </g>;
}

export function Star({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <path transform={`translate(${x} ${y}) scale(${size})`} className="eq-magic"
    d="M0-17Q1-1 10 0 1 1 0 17-1 1-10 0-1-1 0-17Z"/>;
}


function Mask({ long = false }: { long?: boolean }) {
  return <>
    <path d="M123 44 132 23 154 16 177 27 185 47 179 78 154 96 129 78Z"/>
    <path className="eq-ink" d="M128 49L154 55 180 49 172 76 154 91 136 76Z"/>
    <path className="eq-eye" d="M133 55 150 62 143 64 136 60ZM175 55 158 62 165 64 172 60Z"/>
    <path className="eq-trim" d="M132 68 144 73 154 88 164 73 176 68"/>
    {long && <path d="M134 67 154 77 174 67 163 86 154 103 145 86Z"/>}
  </>;
}

function Flame() {
  return <>
    <path d="M-3-45Q-1-20-16-9L-21-27C-32 1-36 23 0 35 20 26 41 11 15-26L12-5Q17-30-3-45Z"/>
    <path className="eq-magic" d="M3-21C-4-2-17-1-15 8Q-16 23 0 27 16 21 16 5L7 9Z"/>
    <path fill="var(--eq-flare)" stroke="none" d="M0-1Q-14 14 0 23 8 20 4 10Z"/>
  </>;
}

function Lotus() {
  return <>
    <path d="M0 21Q-26 22-36-1L-19 4-26-21-8-8 0-36 8-8 26-21 19 4 36-1Q26 22 0 21Z"/>
    <path className="eq-shine" d="M-31 2Q-4 9 0 18-17 20-31 2M25-17 13 7 5 11Z"/>
    <path className="eq-trim" d="M-26-21-11 8 0 17 11 8 26-21M-19 3 0 17 19 3"/>
    <Gem x={0} y={-2} r={10}/>
  </>;
}

// 深色底布压住肢体之间的空隙，纯装饰不截取点击。
function Drape({ outline, trim }: { outline: string; trim: string }) {
  return <>
    <path className="eq-fabric" d={outline}/>
    <path className="eq-trim" d={trim}/>
  </>;
}

function Pyromancer(pair: Pair): ArcaneStyle {
  return {
    head: <>
      {pair(<path className="eq-fabric" d="M154 31Q98 29 115 70L88 101 128 94 114 120 154 99Z"/>)}
      <Mask/>
      {pair(<>
        <path d="M154 62Q109 55 100 14L121 33 136 8 154 28Z"/>
        <path className="eq-shine" d="M105 21 130 42 137 15 148 30 139 52Z"/>
        <path className="eq-trim" d="M111 31 141 50 137 21 154 39"/>
        <path d="M127 54 119 38 108 64 127 88 132 62Z"/>
      </>)}
      <g transform="translate(154 36) scale(.7)"><Flame/></g>
    </>,
    shoulder: pair(<>
      <path d="M119 85 87 81 61 55 66 92 50 81 73 123 95 140 118 114Z"/>
      <path className="eq-facet" d="M65 94 90 105 111 90 95 135Z"/>
      <path className="eq-trim" d="M68 69 77 96 107 114 89 119 65 100"/>
      <Gem x={99} y={101} r={7}/>
    </>),
    cape: pair(<Drape outline="M154 97 94 116Q113 213 47 265L67 249 30 360 92 308 77 398 154 353Z"
      trim="M88 215 75 263 84 248 43 337 111 287 98 349"/>),
    train: pair(<>
      <path d="M121 216Q135 297 83 329L111 317 76 369 140 323 136 344 154 317 143 248Z"/>
      <path className="eq-rune" d="M124 262Q127 314 111 335L135 295 142 316"/>
    </>),
    main: <g transform="translate(50 177) rotate(6)">
      <path d="M-4-91H4L6 152 0 226-7 160Z"/>
      <path d="M0-59-30-90-29-125-11-90 0-136 11-90 30-125 30-90Z"/>
      <g transform="translate(0 -112) scale(.68)"><Flame/></g>
      <path className="eq-trim" d="M-24-105-20-87 0-67 20-87 25-105M0-54V172M-9 126 0 118 9 126 0 150Z"/>
      <Gem x={0} y={-62} r={8}/>
    </g>,
    off: <g transform="translate(254 116)">
      <path d="M-41-26-28 14 0 44 31 12 40-24 21-7 0 9-20-4Z"/>
      <Flame/>
      <path className="eq-trim" d="M-31-2-23 17 0 34 23 17 31-2"/>
      <path className="eq-magic" d="M-23-44-28-57-31-42-26-36ZM22-24 23-40 32-28 28-19Z"/>
    </g>,
  };
}

function Abyss(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <path d="M85 85Q118 62 115 34L155 7 194 39Q185 64 217 83L193 79 209 102 163 89 148 95 97 103 110 81Z"/>
      <path className="eq-ink" d="M124 73Q121 38 154 30 186 40 181 72L154 97Z"/>
      <path className="eq-trim" d="M106 84 133 32 155 17 180 37 200 85M115 74 97 71M192 75 210 71"/>
      <path d="M123 52 154 63 185 52 176 75 154 106 132 74Z"/>
      <path className="eq-facet" d="M154 63 185 52 176 75 154 106Z"/>
      <path className="eq-eye" d="M132 62 151 68 138 68ZM176 62 158 68 170 68Z"/>
      <Gem x={154} y={42} r={9}/>
    </>,
    shoulder: pair(<>
      <path d="M108 83 73 70 84 95 55 110 67 111 49 144 86 126 76 158 110 131Z"/>
      <path className="eq-trim" d="M79 81 100 105 63 131M108 101 86 144"/>
      <path d="M86 93 116 96 106 125 83 121 68 108Z"/>
      <Gem x={94} y={108} r={8}/>
    </>),
    cape: pair(<Drape outline="M154 87 92 99Q53 183 92 238T28 394L96 350 63 415 140 369Z"
      trim="M90 137Q71 162 94 229T45 377L110 338"/>),
    train: <Drape outline="M115 191 151 222 188 195 166 257 188 307 150 406 146 326 102 353 136 270Z"
      trim="M133 228 152 254 172 231M153 262 163 304 150 343 140 302Z"/>,
    main: <g transform="translate(50 177)">
      <path d="M-15-98Q12-45 5 10L-13 208-27 232-21 185-5 14Q-15-47-30-84Z"/>
      <path d="M15-51C-41-41-59-108-8-129L25-142 4-118C-34-98-28-62 26-73L43-86 32-55Z"/>
      <path className="eq-shine" d="M-4-129Q-61-92-12-59-61-111-4-129Z"/>
      <path className="eq-trim" d="M-17-43-5-6-18 185M26-66V-17M33-69V-31"/>
      <Gem x={26} y={-15} r={4}/><Gem x={7} y={-93} r={13}/>
    </g>,
    off: <g transform="translate(252 114) rotate(9)">
      <path d="M-25-47-25-24Q-55 2-16 24L-10 45 10 45 18 21Q54 5 25-23L24-46 10-28H-11Z"/>
      <path className="eq-ink" d="M-26-12-4-2-11 9-24 4ZM26-12 4-2 11 9 24 4ZM-6 19 0 8 6 19Z"/>
      <path className="eq-rune" d="M-22-7-9 0M22-7 9 0M-10 26-6 40M0 26V44M9 26 6 40"/>
      <Gem x={0} y={-17}/>
    </g>,
  };
}

function Prism() {
  return <>
    <path d="M0-43 19-12 11 18 0 36-11 18-19-12Z"/>
    <path className="eq-facet" d="M-19-12-4-5 0 35 12 15 18-12 4-5 0-41Z"/>
    <path className="eq-shine" d="M0-42-4-5-19-12ZM3-4 17-12 11 18 0 35Z"/>
    <path className="eq-rune" d="M0-38V30M-17-10 0-3 17-10"/>
  </>;
}

function IceQueen(pair: Pair): ArcaneStyle {
  return {
    head: <>
      {pair(<path className="eq-fabric" d="M154 23Q117 14 112 68T82 155L126 117 140 98Z"/>)}
      <Mask/>
      {pair(<>
        <path d="M154 61 114 45 103 13 129 33 133 9 154 29Z"/>
        <path className="eq-shine" d="M107 18 134 37 143 54 116 42Z"/>
        <path className="eq-trim" d="M116 35 154 55M123 48V90"/>
        <Gem x={123} y={88} r={4}/>
      </>)}
      <g transform="translate(154 36) scale(.76)"><Prism/></g>
    </>,
    shoulder: pair(<>
      <path d="M115 88 87 68 90 87 57 71 77 108 54 114 106 138Z"/>
      <g transform="translate(94 99) rotate(-35) scale(.9)"><Prism/></g>
      <path className="eq-trim" d="M63 80 91 112 110 121M67 114 101 133"/>
    </>),
    cape: pair(<Drape outline="M154 81 88 104 97 215 26 299 70 285 27 379 107 346 96 401 154 357Z"
      trim="M100 155 94 235 47 291 84 275 48 356 113 333"/>),
    train: pair(<>
      <path d="M117 192 154 218 138 318 100 384 111 293Z"/>
      <path className="eq-shine" d="M120 199 139 228 128 293 104 370Z"/>
      <path className="eq-trim" d="M117 226 130 259 118 305 117 226"/>
      <Gem x={123} y={267}/>
    </>),
    main: <g transform="translate(50 177) rotate(-5)">
      <path d="M0-85 7-56 3 214 0 236-5 201-8-52Z"/>
      <path d="M0-34-32-80-19-78-30-121 0-98 33-121 17-78 29-85Z"/>
      <g transform="translate(0 -104) scale(1.1)"><Prism/></g>
      <path className="eq-trim" d="M-23-108 0-56 23-108M0 24V180"/>
      <Gem x={0} y={-53} r={6}/>
    </g>,
    off: <g transform="translate(259 112)">
      {[0,60,120,180,240,300].map(a => <g key={a} transform={`rotate(${a}) translate(0 -25) scale(.52)`}><Prism/></g>)}
      <Gem x={0} y={0} r={10}/>
    </g>,
  };
}

function Tempest(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <path d="M118 39 106 15 170 23Q211 4 266 22L215 27 234 36 174 36Z"/>
      <Mask long/>
      <path d="M105 23 133 35 154 11 172 36 202 21 176 55 154 61 124 52Z"/>
      <path className="eq-shine" d="M108 25 141 42 153 15 144 51 125 49Z"/>
      <path className="eq-magic" d="M157 12 140 44H153L149 66 170 34H158Z"/>
    </>,
    shoulder: <>
      <path d="M116 86 94 65 90 79 44 58 63 101 39 94 67 141 115 130Z"/>
      <path className="eq-shine" d="M48 63 87 85 112 95 75 97Z"/>
      <path className="eq-trim" d="M55 72 83 104 53 100 81 124 104 120"/>
      <path d="M186 83 218 88 238 121 202 139 182 111Z"/>
      <Gem x={207} y={113} r={10}/>
    </>,
    cape: pair(<Drape outline="M154 92 98 109 114 239 39 385 91 355 72 407 151 299Z"
      trim="M120 219 65 359 108 329 93 369"/>),
    train: <path className="eq-fabric" d="M119 184 156 205 188 184 167 246 173 258 140 303 137 264 123 268 143 225Z"/>,
    main: <g transform="translate(60 240) rotate(11)">
      <path d="M-6-52H6V36H-6Z"/>
      <path d="M-24 23-27 99-12 77-15 141 5 120-4 194 27 102 13 113 29 22Z"/>
      <path className="eq-facet" d="M25 29 16 91-5 129 4 68Z"/>
      <path className="eq-magic" d="M0 27-17 86-4 74-9 124 13 91 6 95 19 37Z"/>
      <path d="M-43-5-14 9 1 1 15 12 48-7 24 29 0 48-22 29Z"/>
      <path className="eq-trim" d="M-35 3 0 29 38 2M-4-42 5-32-4-23"/>
      <Gem x={0} y={24} r={10}/>
    </g>,
    off: <g transform="translate(263 127)">
      <path d="M-9-55-37-5-10 2-31 45 13 18 35-28 14-25 30-61Z"/>
      <path className="eq-magic" d="M3-47-23 1H-3L-17 45 30-13 7-15 22-51Z"/>
      <path className="eq-trim" d="M-19-59-42-5-36 13M34-20 21 24 0 47"/>
    </g>,
  };
}

function SoulReaper(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <Mask long/>
      {pair(<>
        <path d="M154 62Q88 56 99 9L127 37 128 15 154 35Z"/>
        <path className="eq-facet" d="M101 16 121 41 142 54 127 53Z"/>
        <path d="M129 42 127 65 143 80 121 91 104 75Z"/>
        <path className="eq-rune" d="M105 27 126 49 150 57M129 70 117 79"/>
      </>)}
      <Gem x={154} y={43} r={8}/>
    </>,
    shoulder: pair(<>
      <path d="M123 86 93 88 58 57 72 105 44 97 79 136 103 151 92 133 115 112Z"/>
      <path className="eq-facet" d="M66 73 92 100 113 90 92 129Z"/>
      <path className="eq-rune" d="M69 80 95 108 111 102M59 106 96 138"/>
    </>),
    cape: pair(<Drape outline="M154 106 92 116 84 226Q88 312 23 359L87 341 37 410 134 346 142 251Z"
      trim="M94 196Q112 315 59 340L130 315 68 381"/>),
    train: pair(<path className="eq-fabric" d="M123 192 154 216 140 289 78 327 100 291 77 298Z"/>),
    main: <g transform="translate(60 240)">
      <path d="M-4-62H6V45H-4Z"/>
      <path d="M-21 14Q-79 109-27 181L4 196Q-32 161-13 129L11 146 2 109 19 98 18 48 35 62 11 13Z"/>
      <path className="eq-shine" d="M-24 23Q-51 98-32 162-64 111-24 23Z"/>
      <path className="eq-rune" d="M0 37-22 84-9 78-32 111-18 107-27 143"/>
      <path d="M-51-14-11 17 0 5 12 19 32-16 21 40 0 53-29 34Z"/>
      <Gem x={0} y={27} r={11}/>
    </g>,
    off: <g transform="translate(259 135)">
      <path d="M30-57Q-43-48-21-4L-41-23Q-48 32-3 42L28 35Q-11 25-6 2L20 10-2-22Z"/>
      <circle cx="5" cy="-4" r="26" className="eq-ink"/>
      <path className="eq-trim" d="M-20-4 6-19 31-5 6 12Z"/>
      <Gem x={6} y={-4} r={9}/>
    </g>,
  };
}

function Dawn(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <Mask long/>
      {pair(<>
        <path d="M154 64 120 56 89 12 118 28 114 11 144 28 154 9Z"/>
        <path className="eq-shine" d="M98 20 126 37 120 18 148 48 127 50Z"/>
        <path className="eq-trim" d="M102 28 130 50 150 56M129 62 121 87 141 75"/>
      </>)}
      <Star x={154} y={38} size={1.8}/>
    </>,
    shoulder: pair(<>
      <path d="M114 86 90 79 67 93 49 75 57 108 89 147 118 118Z"/>
      <path d="M89 83 111 90 109 121 92 136 65 105Z"/>
      <path className="eq-trim" d="M57 89 92 131 105 115 104 95 88 88 74 104Z"/>
      <Star x={91} y={105} size={1.1}/>
    </>),
    cape: pair(<Drape outline="M154 81Q73 46 22 79L70 80 8 145 65 133 24 193 115 146 142 105Z"
      trim="M46 73 89 77 31 133 90 111 51 163 113 123"/>),
    train: <Drape outline="M121 186 154 199 191 186 165 264 177 297 154 352 131 297 143 264Z"
      trim="M144 219 154 241 166 219M154 239V330M137 288 154 301 170 288"/>,
    main: <g transform="translate(60 240) rotate(9)">
      <path d="M-5-59H5V28H-5Z"/>
      <path d="M-17 19-25 57-15 144 0 201 16 145 25 57 17 19Z"/>
      <path className="eq-shine" d="M0 31 0 194-13 142-22 56Z"/>
      <path className="eq-trim" d="M-17 57 0 111 17 57M0 37V177"/>
      <path d="M-47-13-16 10 0-4 16 10 47-13 37 15 45 12 24 32 0 54-24 32-45 12-37 15Z"/>
      <Star x={0} y={20} size={1.8}/>
    </g>,
    off: <g transform="translate(260 126)">
      <path d="M0-56 18-38 40-42 37 5 0 62-37 5-40-42-18-38Z"/>
      <path className="eq-facet" d="M0-49 33-32 32 3 0 55Z"/>
      <path className="eq-trim" d="M0-46 21-30 34-33 30 4 0 47-30 4-34-33-21-30ZM-26-16H26M-20-9H20"/>
      <Star x={0} y={-5} size={2.3}/>
    </g>,
  };
}

function RedLotus(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <Mask/>
      {pair(<>
        <path d="M154 61Q112 55 91 26L125 32 121 14 154 32Z"/>
        <path className="eq-fabric" d="M124 40Q89 61 117 93L92 103Q136 106 124 74Z"/>
        <path className="eq-trim" d="M102 31 144 51M122 55 108 71 118 88"/>
      </>)}
      <g transform="translate(154 41)"><Lotus/></g>
    </>,
    shoulder: pair(<>
      <path d="M117 83 82 68 83 85 50 90 88 141 111 129Z"/>
      <g transform="translate(91 113) rotate(-35)"><Lotus/></g>
    </>),
    cape: pair(<Drape outline="M154 103Q95 71 91 48 68 74 91 159T22 301L52 298 19 357 111 320 151 229Z"
      trim="M91 59Q84 80 101 153T43 293L70 286 45 338 95 319"/>),
    train: <>
      {pair(<path d="M123 197Q154 268 88 324L74 365Q140 327 154 278L154 202Z"/>)}
      <path className="eq-trim" d="M129 224Q154 282 85 348M179 224Q154 282 223 348"/>
      <g transform="translate(154 319) scale(.9)"><Lotus/></g>
    </>,
    main: <g transform="translate(42 187) rotate(-4)">
      <path d="M-4-98H4L6 159 0 227-6 165Z"/>
      <path d="M0-57-31-97-22-115 0-98 23-115 29-99Z"/>
      <g transform="translate(0 -121) scale(.85)"><Flame/></g>
      <g transform="translate(0 -94) scale(.85)"><Lotus/></g>
      <path className="eq-trim" d="M-19-85V-25M-26-93V-42M0 25V196"/>
      <Gem x={-19} y={-23} r={5}/><Gem x={-26} y={-42} r={4}/>
    </g>,
    off: <g transform="translate(265 281)">
      <path className="eq-trim" d="M-6-91-35-14M-6-91 35-14M0 16V82M13 21V63M-13 21V63"/>
      <path d="M-34-18Q-31-56 0-49 32-56 34-18L19 16 0 27-19 16Z"/>
      <path className="eq-facet" d="M-29-19Q-24-55-2-42L16-28Z"/>
      <g transform="translate(0 -8)"><Lotus/></g>
      <path className="eq-rune" d="M-8-47Q-29-53-15-65T-22-81M3-47Q18-50 12-59T20-79"/>
      <Gem x={0} y={78} r={6}/>
    </g>,
  };
}

function Raven(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <path d="M107 87 115 50 100 34 128 35 149 8 176 29 199 27 187 47 203 92 168 81 151 91Z"/>
      <path className="eq-ink" d="M122 57Q146 32 177 43L185 78 157 93 126 83Z"/>
      <path d="M121 40 159 55 188 36 177 70 155 69 130 73Z"/>
      <path d="M144 67 158 52 169 64 165 106 150 80Z"/>
      <path className="eq-facet" d="M145 66 158 52 164 100Z"/>
      <path className="eq-eye" d="M128 50 150 59 141 63 131 61ZM181 49 164 60 173 61Z"/>
      <path className="eq-trim" d="M121 35 148 18 182 39M130 76 116 83 124 67M181 68 195 85"/>
    </>,
    shoulder: pair(<>
      <path d="M119 90 85 81 58 72 68 91 45 84 73 132 96 153 102 133 118 124Z"/>
      <path className="eq-facet" d="M54 92 105 124 93 145Z"/>
      <path d="M76 89 113 91 96 120 66 110Z"/>
      <path className="eq-trim" d="M70 96 103 97 87 112M67 119 100 149"/>
      <Gem x={88} y={105} r={5}/>
    </>),
    cape: pair(<>
      <Drape outline="M154 95Q73 51 72 9L56 66 26 20 26 91 7 78 36 154 96 195 137 252Z"
        trim="M69 36Q74 75 111 90L65 71 34 46 53 101 18 93 47 148"/>
      <Drape outline="M154 126 77 197 13 337 41 314 21 385 62 356 43 407 131 341Z"
        trim="M96 229 32 315 65 291 35 362 88 311 62 385"/>
    </>),
    train: pair(<>
      <path className="eq-fabric" d="M119 195 154 208 149 294 124 367 123 334 88 349 127 258Z"/>
      <path className="eq-trim" d="M125 208 140 242 128 319 111 330 128 291"/>
      <Gem x={136} y={251}/>
    </>),
    main: <g transform="translate(43 187)">
      <path d="M-4-114H4L6 146 0 238-6 155Z"/>
      <path d="M-10-91-33-143-16-136-2-109 7-134 20-141 37-129 51-120 26-119 15-88 28-71 4-80-12-51-6-79-33-93Z"/>
      <path className="eq-facet" d="M-25-135 1-95 24-114 15-91 2-83Z"/>
      <path className="eq-rune" d="M15-131 26-129 16-127ZM-23-122-6-98-21-101"/>
      <path className="eq-trim" d="M-21-90V-43M-26-92V-68M0 30V195"/>
      <Gem x={-21} y={-40} r={5}/>
    </g>,
    off: <g transform="translate(266 268)">
      <path className="eq-trim" d="M-1-80-6-45M-17 30V79M17 30V59"/>
      <path d="M-6-53-18-42-18-30Q-30-24-29 6L-38 24H38L29 6Q30-27 15-31L12-43Z"/>
      <path className="eq-shine" d="M-15-23-24 14-13 19-9-28Z"/>
      <path className="eq-trim" d="M-23-18Q-3-29 23-18M-33 16H32M-34 22Q0 40 34 22"/>
      <ellipse cy="24" rx="36" ry="7" className="eq-ink"/>
      <Gem x={0} y={-2} r={8}/>
      <Gem x={0} y={32} r={7}/>
    </g>,
  };
}

function Glass(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <circle cx="154" cy="47" r="42" className="eq-fabric"/>
      <circle cx="154" cy="47" r="39" className="eq-rune" strokeDasharray="6 4"/>
      <path d="M122 40Q121 30 154 19 186 25 186 40L177 74 154 94 131 74Z"/>
      <path className="eq-ink" d="M130 45 154 56 178 45 173 65 154 80 135 65Z"/>
      <path className="eq-eye" d="M134 56 150 61 140 62ZM174 56 158 61 168 62Z"/>
      <path d="M83 49 154 13 225 49 205 57 154 48 103 57Z"/>
      <path className="eq-shine" d="M92 47 154 16V39Z"/>
      <path className="eq-trim" d="M90 49 154 43 218 49M105 53V92M203 53V92"/>
      <Gem x={154} y={40} r={7}/>
      <Gem x={105} y={91} r={4}/><Gem x={203} y={91} r={4}/>
    </>,
    shoulder: pair(<>
      <path d="M116 90Q74 71 57 128L102 119 113 141Z"/>
      <path className="eq-trim" d="M65 120Q91 94 115 117M81 125V151M70 126V144"/>
      <Gem x={93} y={103} r={9}/>
    </>),
    cape: pair(<Drape outline="M154 70C120 28 34 119 82 222Q119 311 21 369C147 347 81 203 111 146L148 100Z"
      trim="M154 79C126 38 52 127 90 215Q121 307 40 361"/>),
    train: pair(<>
      <path d="M120 187 140 195 153 295 132 385 114 339 130 282Z"/>
      <path className="eq-trim" d="M129 207 141 295 130 351"/>
      <g transform="translate(133 314) scale(.44)"><Prism/></g>
    </>),
    main: <g transform="translate(42 187)">
      <path d="M-4-63H4L5 180 0 234-6 179Z"/>
      <path d="M0-51Q-63-89 0-149 63-89 0-51ZM0-72Q32-98 0-135-32-98 0-72Z" fillRule="evenodd"/>
      {[-26,26].map(x => <g key={x}>
        <ellipse className="eq-trim" cx={x} cy="-78" rx="11" ry="18"/>
        <ellipse className="eq-trim" cx={x} cy="-62" rx="8" ry="16"/>
      </g>)}
      <path className="eq-trim" d="M0-58V198"/>
      <Gem x={0} y={-104} r={12}/>
    </g>,
    off: <g transform="translate(261 127)">
      <circle r="35" className="eq-ink"/>
      <circle r="34" strokeWidth="4" fillOpacity=".65"/>
      <circle r="27" className="eq-trim" strokeDasharray="1 5" strokeWidth="4"/>
      <g transform="translate(0 -4) scale(.7)"><Prism/></g>
      <path className="eq-rune" d="M-25-14Q-6-29 22-15M-26 14Q4 28 24 13"/>
    </g>,
  };
}

function Dragon(pair: Pair): ArcaneStyle {
  return {
    head: <>
      {pair(<path d="M154 51 87 8 98 37 78 30 119 72 144 82Z"/>)}
      <Mask long/>
      {pair(<>
        <path d="M106 17 143 31 154 8V54L132 49Z"/>
        <path className="eq-shine" d="M90 13 123 39 115 43 99 31Z"/>
        <path className="eq-trim" d="M94 42 123 60 118 79 142 69M116 26 144 47"/>
      </>)}
      <Gem x={154} y={36} r={10}/>
    </>,
    shoulder: pair(<>
      <path d="M116 86 72 83 85 102 60 106 85 141 87 128 107 143 120 105Z"/>
      <path d="M110 89 92 96 84 113 103 127 114 109Z"/>
      <path className="eq-trim" d="M68 111 88 121 100 136"/>
      <Gem x={102} y={109}/>
    </>),
    cape: pair(<Drape outline="M154 104Q48 117 11 223L8 362Q69 286 98 344L142 244Z"
      trim="M110 131Q28 190 13 337L39 296 72 278 98 293M92 166 41 252 38 296"/>),
    train: pair(<>
      <path d="M122 180 153 213 141 302 103 382 116 321 87 342 126 260Z"/>
      <path className="eq-trim" d="M128 215 146 243 121 283 139 275 129 306 111 309"/>
      <path className="eq-rune" d="M133 241 123 262 136 253"/>
    </>),
    main: <>
      <path d="M35 134Q-4 98 11 48L10 20 29 35 57 14 51 44 82 58 71 68 82 91 46 83 36 68 30 92 24 78 19 113Z"/>
      <path className="eq-facet" d="M13 41 31 47 57 63 76 59 67 71 78 86 48 78 37 63 26 67Z"/>
      <path className="eq-shine" d="M13 26 29 40 53 20 39 51Z"/>
      <path className="eq-magic" d="M35 53 58 61 49 64Z"/>
      <path className="eq-trim" d="M41 71 69 76 76 71M10 71 24 70M11 89 21 87M16 103 24 104"/>
    </>,
    off: <>
      <path d="M281 130Q318 68 290 42L297 12 275 26 248 10 263 32 231 52 217 86 249 72 267 82 266 61 284 80Z"/>
      <path className="eq-shine" d="M251 15 271 38 237 52 265 32Z"/>
      <path className="eq-ink" d="M241 56 279 42 256 66Z"/>
      <path className="eq-magic" d="M245 57 266 49 256 59Z"/>
      <path className="eq-trim" d="M220 82 237 68 246 67 254 60M279 66 297 56M285 83 297 70M285 99 297 90"/>
      <path className="eq-rune" d="M243 70Q216 79 238 103M249 77Q234 90 245 100"/>
    </>,
  };
}

function Ghost({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <path d="M-6 55Q-25 39-23 8C-37-12-14-36 7-24Q34-15 24 15L11 13 2 25-12 22 0 39-12 32Z"/>
    <path className="eq-shine" d="M-22-7Q-19-28 2-23L17-11-12-14-17-4Z"/>
    <path className="eq-ink" d="M-16-8 0 0-12 11ZM26-6 18 9 9 3Z"/>
    <path className="eq-magic" d="M-12-3-3 1-10 5ZM22-2 18 5 15 2Z"/>
    <path className="eq-trim" d="M-3 13-1 22M3 12 4 21M8 11 9 17"/>
  </g>;
}

function Revenant(pair: Pair): ArcaneStyle {
  return {
    head: <>
      <path className="eq-fabric" d="M94 93Q109 48 123 35L115 11 176 22 193 48 200 95 153 84Z"/>
      <path d="M117 24 138 39 154 26 171 39 191 24 181 77 169 83 165 99 143 99 139 83 127 77Z"/>
      <path className="eq-ink" d="M127 48 149 59 141 74 128 64ZM181 48 159 59 167 74 180 64ZM154 62 162 80H146Z"/>
      <path className="eq-eye" d="M130 55 145 61 140 65ZM178 55 163 61 168 65Z"/>
      <path className="eq-trim" d="M123 33 151 52M185 33 157 52M146 85V96M154 84V98M162 85V96"/>
    </>,
    shoulder: pair(<>
      <path d="M105 92 74 64 78 93 56 77 68 112 54 113 100 153 117 97Z"/>
      <path className="eq-facet" d="M89 139 74 106 103 110 91 97 114 102 99 146Z"/>
      <path className="eq-trim" d="M70 91 85 112 85 85 107 111 102 126 69 114"/>
    </>),
    cape: pair(<Drape outline="M154 124 96 122 69 229 33 277 48 276 10 335 59 302 23 377 50 363 30 416 149 328Z"
      trim="M92 183 57 262 73 255 43 312 91 285 50 366 79 353"/>),
    train: <Drape outline="M109 194 154 216 199 194 169 283 178 347 152 312 143 392 119 269Z"
      trim="M119 217 148 255 185 223M128 239 154 274 177 244M136 266 154 290 172 268"/>,
    main: <>
      <Ghost x={38} y={86}/>
      <Ghost x={69} y={34} scale={.55}/>
      <path className="eq-rune" d="M22 119Q-6 72 27 51L36 34 40 54M7 62Q27 34 15 16"/>
    </>,
    off: <g transform="translate(273 73)">
      <path d="M0-65-23-36-31-15-22 32 0 59 22 32 29-15 21-36Z"/>
      <path className="eq-ink" d="M-18-21H18L16 28 0 40-16 28Z"/>
      <path className="eq-trim" d="M-26-25H26M-21 33H21M-19-24 0-52 19-24"/>
      <g transform="scale(.55)"><Flame/></g>
      <Gem x={0} y={-39} r={5}/>
    </g>,
  };
}

function Grove(pair: Pair): ArcaneStyle {
  return {
    head: <>
      {pair(<path d="M145 68 101 34 97 12 114 32 131 29 119 44 145 38Z"/>)}
      <Mask/>
      {pair(<>
        <path d="M129 40Q95 53 96 101L116 84 108 117Q148 101 126 66Z"/>
        <path className="eq-trim" d="M104 88 120 58 119 82 115 99"/>
        <g transform="translate(128 46) rotate(-56) scale(.63)"><Lotus/></g>
      </>)}
      <g transform="translate(154 32) scale(.83)"><Lotus/></g>
    </>,
    shoulder: pair(<>
      <path d="M112 86Q65 77 51 142L77 126 65 153 92 137 88 155Q130 118 112 86Z"/>
      <path className="eq-shine" d="M107 89Q68 96 59 133L90 112 100 135Z"/>
      <path className="eq-trim" d="M75 118 102 95 80 139 113 102"/>
    </>),
    cape: pair(<Drape outline="M154 147Q22 106 9 251L54 225Q6 282 19 341L62 319Q37 364 60 396Q127 329 154 147Z"
      trim="M77 155Q22 195 18 236L68 211 45 289 83 256 59 358 111 289"/>),
    train: pair(<>
      <path d="M126 189Q88 262 81 381L125 325 119 372Q168 284 144 204Z"/>
      <path className="eq-trim" d="M139 220 118 303 94 349M139 244 138 308 125 333"/>
      <g transform="translate(118 282) rotate(-28) scale(.58)"><Lotus/></g>
    </>),
    main: <g transform="translate(45 77) rotate(-10)">
      <path d="M0-10C-66-88-40 13-23 8Q-44 29-18 46L0 27 18 46Q44 29 23 8C40 13 66-88 0-10Z"/>
      <path className="eq-facet" d="M-33-22-6-6 0 15-25-3ZM33-22 6-6 0 15 25-3Z"/>
      <path className="eq-trim" d="M-32-31-20-8-8-1-24 17-18 36-3 17M32-31 20-8 8-1 24 17 18 36 3 17M-14-37 0-15 14-37"/>
      <Gem x={0} y={7} r={11}/>
    </g>,
    off: <>
      <path d="M271 131Q295 94 282 78 307 54 302 14L266 46 253 28 238 54 216 70 245 72Q279 78 271 131Z"/>
      <path d="M254 67Q241 32 220 19 264 24 272 54L291 35 267 74Z"/>
      <path className="eq-facet" d="M225 23Q255 28 268 63L254 51Z"/>
      <path className="eq-trim" d="M245 37 256 57 269 67M280 63 296 38M285 89 292 70"/>
      <path className="eq-eye" d="M236 63 244 57 249 62Z"/>
      <Gem x={272} y={78} r={5}/>
    </>,
  };
}

const collections = {
  mage: [Pyromancer, Abyss, IceQueen],
  spellblade: [Tempest, SoulReaper, Dawn],
  oracle: [RedLotus, Raven, Glass],
  summoner: [Dragon, Revenant, Grove],
} as const;

export function arcaneStyle(look: keyof typeof collections, variant: LookArtProps['variant'], pair: Pair): Partial<ArcaneStyle> {
  return variant ? collections[look][variant - 1](pair) : {};
}
