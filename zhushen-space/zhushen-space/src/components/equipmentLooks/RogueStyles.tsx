import type { ReactNode } from 'react';
import type { LookArtProps } from './types';

// The same hands, greaves and interactive slots are used across outfits.
// A replacement drawing is always mounted inside the original plate.
type Pair = LookArtProps['pair'];
interface Loadout {
  head: ReactNode;
  shoulders: ReactNode;
  cape: ReactNode;
  main: ReactNode;
  off: ReactNode;
}

function Visor({ beast = false }: { beast?: boolean }) {
  return <>
    <path d="M125 39 141 24 170 22 184 49 176 77 157 93 135 83 125 67Z" />
    <path className="eq-ink" d="M127 48 152 41 181 48 175 73 155 87 134 75Z" />
    <path className="eq-eye" d="M134 53 149 57 146 61 137 58ZM173 53 159 57 161 61 170 58Z" />
    {beast
      ? <><path d="M131 63 143 69 153 64 164 69 177 63 166 82 154 90 141 81Z" />
        <path className="eq-trim" d="M137 73 145 78 148 73 154 81 160 73 163 78 171 73" /></>
      : <path className="eq-trim" d="M135 71 154 64 174 70M141 78 154 72 165 77" />}
  </>;
}

function Jewel({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path className="eq-ink" d="M0-15 11 0 0 15-11 0Z" />
    <path className="eq-trim" d="M0-15 11 0 0 15-11 0Z" />
    <path className="eq-magic" d="M0-9 5 0 0 9-6 0Z" />
  </g>;
}

function Plumes({ x, y, angle = 0 }: { x: number; y: number; angle?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle})`}>
    {[38,17,-6].map(a => <g key={a} transform={`rotate(${a})`}>
      <path d="M0 0Q-34 5-66-25Q-44-16-29-19L-35-13Q-18-17 0-7Z" />
      <path className="eq-shine" d="M-4-3Q-35-5-56-20L-24-10Z" />
      <path className="eq-trim" d="M-8-6-30-8-48-16" />
    </g>)}
    <Jewel x={0} y={0} size={.7} />
  </g>;
}

// 游侠：兽骨重弓与猎斧、棘弩与毒箭、双月长弓与月轮。
function WildHunt(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M107 87Q60 102 36 232L68 206 27 316 71 273 71 359 119 288 168 336 207 273 255 324 241 273 292 299 264 218 288 232 224 95Z" />
      {pair(<path className="eq-trim" d="M93 131 54 202 84 173 51 286 77 255 79 332 119 264" />)}
    </>,
    shoulders: pair(<>
      <path d="M128 92 110 75 87 79 55 64 66 89 41 91 65 110 40 139 75 134 66 157 98 145 99 160 123 129Z" />
      <path className="eq-facet" d="M55 95 83 106 57 132 79 120 75 143 107 116 100 145 120 110Z" />
      <path d="M69 101 96 83 118 96 105 125 82 117Z" />
      <path className="eq-shine" d="M74 102 96 86 108 93 85 107Z" />
      <path className="eq-trim" d="M62 84 84 100 99 91 113 101M81 111 97 117 103 110" />
      <Jewel x={96} y={104} size={.64} />
    </>),
    head: <>
      <Visor beast />
      {pair(<>
        <path d="M151 30 103 5 110 42 100 68 112 63 101 108 129 87 134 92 136 51Z" />
        <path className="eq-facet" d="M110 14 115 43 127 30ZM127 49 109 96 128 77Z" />
        <path className="eq-trim" d="M110 10 120 29 112 53M118 61 109 89 127 70" />
        <path d="M120 48 125 37 142 46 136 65 128 77Z" />
      </>)}
      <path d="M112 42 132 18 154 12 176 18 196 42 170 51 153 71 136 51Z" />
      <path className="eq-facet" d="M119 42 137 32 146 49ZM189 42 171 32 162 49Z" />
      <path className="eq-magic" d="M124 42 137 40 141 45ZM184 42 171 40 167 45Z" />
      <path className="eq-shine" d="M124 30 152 17 140 34 152 58Z" />
      <Jewel x={154} y={26} size={.75} />
    </>,
    main: <>
      <path className="eq-rune" d="M68 42 107 223 69 391" />
      <path d="M50 218Q23 185 17 125L6 133 15 81 26 97 60 41 78 23 72 66 44 111Q48 157 70 211L57 238Q44 264 42 321L76 378 76 411 42 377 21 334 6 353 9 293 18 308Q16 258 50 218Z" />
      <path className="eq-facet" d="M21 111 35 110 60 198 30 168ZM21 312 23 274 52 230 33 318Z" />
      <path className="eq-shine" d="M25 122Q25 156 53 200L33 145ZM33 321 69 387 45 363 19 319Z" />
      <path d="M7 178 43 194 69 218 17 257 27 221Z" />
      <path className="eq-trim" d="M19 111 63 54 45 97M17 196 46 214 27 236M24 327 52 366" />
      <Jewel x={35} y={216} size={.85} />
    </>,
    off: <g transform="translate(204 188) rotate(19)">
      <path d="M-4-113H5V57L0 74-6 59Z" />
      <path d="M-14-100 3-112 18-94 52-111Q75-73 50-36L33-60 5-67-30-61-21-90Z" />
      <path className="eq-shine" d="M51-106Q68-78 50-43L45-61 52-79Z" />
      <path className="eq-trim" d="M22-82 41-93 36-72 50-67M-4 32H5M-5 43H5" />
      <Jewel x={4} y={-87} />
    </g>,
  };
}

function NightThorn(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M121 91 81 93 20 65 43 128 76 162 36 286 68 259 42 397 141 287 185 318 219 390 229 295 276 369 236 206 268 161 263 120 290 77 214 95Z" />
      {pair(<path className="eq-rune" d="M42 94 68 119 52 107 92 184 54 356 94 284" />)}
    </>,
    shoulders: pair(<>
      <path d="M122 98 83 57 88 88 45 78 74 111 49 116 89 150 112 132Z" />
      <path d="M126 101 68 64 92 108 68 100 102 138Z" />
      <path className="eq-shine" d="M79 76 116 103 95 104Z" />
      <path className="eq-trim" d="M84 86 106 109 96 106 103 123M58 82 81 105" />
    </>),
    head: <>
      <Visor />
      <path d="M105 109 120 33 144 7 189 16 180 23 202 104 172 76 179 52 154 35 128 57 135 83Z" />
      <path className="eq-facet" d="M151 10 175 17 181 51 155 36 117 55Z" />
      <path className="eq-trim" d="M114 74 128 40 155 29 179 42 195 77" />
      {pair(<>
        <path d="M154 45 125 36 94 16 103 43 128 61 104 60 138 77 147 69Z" />
        <path className="eq-magic" d="M116 46 143 53 146 60 134 57Z" />
        <path className="eq-shine" d="M99 23 127 39 114 40Z" />
      </>)}
      <Jewel x={154} y={44} size={.8} />
    </>,
    main: <g transform="translate(58 220) rotate(-4)">
      <path d="M-8-126 0-159 11-122 7-41 18-28 11 56 0 77-10 58-14-26Z" />
      <path d="M-1-85 36-120 68-119 127-70 94-81 115-53 74-81 38-80 6-52-43-73-30-108Z" />
      <path className="eq-shine" d="M0-81 50-116 108-80 58-98 15-71Z" />
      <path className="eq-rune" d="M114-65 5-24-37-70M-3-139V-54M4-144V-89" />
      <path className="eq-trim" d="M0-72 26-96 55-104 86-90M-8 27 8 35-8 44 5 49" />
      <Jewel x={0} y={-65} />
    </g>,
    off: <g transform="translate(204 188) rotate(29)">
      {[-10,0,10].map(i => <g key={i} transform={`rotate(${i})`}>
        <path d="M-3-80-7-109 0-131 7-109 3-79 2 69 10 60 0 103-10 60-2 69Z" />
        <path className="eq-rune" d="M0-115V-90M0 83V72" />
      </g>)}
    </g>,
  };
}

function MoonStag(pair: Pair): Loadout {
  return {
    cape: <>
      {pair(<>
        <path d="M138 70Q88 139 88 207T12 362L68 330 40 403 111 348 146 235Z" />
        <path className="eq-trim" d="M116 143Q90 309 35 339L77 319 51 388 114 325" />
        <path className="eq-rune" d="M70 343Q132 279 98 176" />
      </>)}
    </>,
    shoulders: pair(<><path d="M126 86 100 88 68 116 93 154 126 108Z" /><Plumes x={105} y={112} angle={7} /></>),
    head: <>
      <Visor />
      {pair(<>
        <path d="M133 57Q92 44 81 8L97 23 101 10 105 30 119 35 113 3 125 20 138 15 129 28 146 47Z" />
        <path className="eq-trim" d="M88 19 108 37 133 46 119 17" />
        <path d="M132 41 93 36 111 51 122 54 117 104 139 74Z" />
        <path className="eq-shine" d="M126 44 132 63 120 90Z" />
      </>)}
      <path d="M124 46 136 28 154 15 173 29 185 46 167 52 154 68 141 52Z" />
      <path className="eq-shine" d="M130 41 153 20 149 43 142 37Z" />
      <Jewel x={154} y={41} />
    </>,
    main: <>
      <path className="eq-rune" d="M91 22 116 217 94 411" />
      <path d="M89 13Q-49 111 53 218Q-51 316 97 420Q-11 308 72 218Q-5 114 89 13Z" />
      <path d="M64 26Q-15 112 48 203Q-36 123 64 26ZM65 399Q-20 286 48 237Q-2 299 65 399Z" />
      <path className="eq-shine" d="M52 54Q-9 121 52 207Q11 115 52 54ZM13 301Q25 352 66 389L31 341Z" />
      <path className="eq-trim" d="M67 36Q-10 112 57 208M61 231Q-13 319 82 404" />
      <path d="M51 216 26 176 31 206 8 218 31 231 27 256Z" />
      <Jewel x={32} y={218} />
    </>,
    off: <>
      <path d="M216 102Q278 98 290 151T244 231Q204 232 184 203Q221 224 254 187T216 102Z" />
      <path className="eq-shine" d="M240 109Q312 144 265 202Q294 156 240 109Z" />
      <path className="eq-trim" d="M204 187 258 130 267 207 204 187 246 219" />
      <circle className="eq-magic" cx="243" cy="161" r="10" />
      <Jewel x={250} y={212} size={.75} />
    </>,
  };
}

// 刺客的武器共用左右手局部坐标，翻转时保持刀柄与手指重合。
function Twin({ right, children }: { right?: boolean; children: ReactNode }) {
  return <g transform={right ? 'translate(244 238) scale(-1 1)' : 'translate(61 200)'}>
    {children}
  </g>;
}

function BloodHook({ right = false }: { right?: boolean }) {
  return <Twin right={right}>
    <g transform={right ? 'rotate(-12)' : 'rotate(5)'}>
      <path d="M-6-61H6V62H-6Z" />
      <path d="M-4-34Q-75-121 12-169L0-141 16-147Q-22-118 12-99L21-108 9-77 28-87 9-29Z" />
      <path className="eq-facet" d="M-3-59Q-34-107-7-132L-7-118 14-101 1-70 12-74Z" />
      <path className="eq-shine" d="M-9-148Q-50-101-7-54Q-30-105-9-148Z" />
      <path className="eq-rune" d="M-5-69Q-32-119 2-151M2-60 9-75 0-72" />
      <path d="M-34-8-23-37 0-48 25-39 35-7 13-21-11-20Z" />
      <path className="eq-trim" d="M-28-19-17-32 16-33 28-17M-6 33H6M-6 46H6" />
      <Jewel x={0} y={-31} size={.8} />
      <path d="M0 55 18 85 0 75-12 92-15 70Z" />
      <path className="eq-magic" d="M-2 61 5 72-6 77Z" />
    </g>
  </Twin>;
}

function Crimson(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M139 76 95 39 72 35 98 80 29 43 14 55Q72 61 57 161L74 148 26 314 71 268 37 345 105 294 158 238 205 297 239 383 241 287 285 347 244 186 274 143 251 138 291 47 243 91 254 43 175 99Z" />
      <path className="eq-facet" d="M69 57 138 92 87 228 34 304 82 130ZM234 98 272 78 230 155 261 306 206 225Z" />
      <path className="eq-rune" d="M54 62 93 101 46 270 66 242M270 79 214 131 261 299 234 254 236 338" />
      <path className="eq-trim" d="M81 44 107 84M49 324 79 267M245 61 217 101M233 213 272 318" />
    </>,
    shoulders: pair(<>
      <path d="M136 99Q96 82 54 61L72 91 36 92 65 121 42 132 83 153 119 132Z" />
      <path className="eq-facet" d="M57 104 86 121 76 133 119 106 108 135 84 143Z" />
      <path d="M132 96 77 57 91 90 56 81 107 127 117 105Z" />
      <path className="eq-shine" d="M81 61 127 94 99 89Z" />
      <path className="eq-trim" d="M67 87 109 117 113 96 86 72M59 131 82 145 91 139" />
      <Jewel x={102} y={100} size={.6} />
    </>),
    head: <g transform="rotate(-7 154 66)">
      <Visor beast />
      {pair(<>
        <path d="M145 29 115 6 113 37 82 21 96 44 122 58 110 75 137 64 134 47Z" />
        <path className="eq-shine" d="M90 27 118 43 119 19 139 32 125 53Z" />
        <path className="eq-trim" d="M92 32 128 52 122 18" />
        <path d="M119 57 133 62 143 87 109 105 116 82 109 86Z" />
      </>)}
      <path d="M118 38Q154-8 190 38L166 53 153 70 142 52Z" />
      <path className="eq-facet" d="M154 18 183 36 164 48 153 65Z" />
      <path className="eq-trim" d="M127 38 145 43 154 59 164 43 181 38" />
      <Jewel x={154} y={31} />
      <path d="M123 78 145 94 197 74 190 98 154 119 112 91Z" />
      <path className="eq-line" d="M119 91 147 103 185 88" />
    </g>,
    main: <BloodHook />,
    off: <BloodHook right />,
  };
}

function SpiderClaw({ right = false }: { right?: boolean }) {
  return <Twin right={right}>
    <path d="M-5-43H6V21H-5Z" />
    <path d="M-11 12-30 4-51 46-42 128-39 49-18 30-27 77-18 163-12 76 3 42 9 69 15 151 26 71 14 30 43 48 36 107 54 41 22 5Z" />
    <path className="eq-facet" d="M-19 142-23 75-6 36 0 43-15 76ZM14 46 20 77 16 130 9 72Z" />
    <path className="eq-rune" d="M-42 106-46 48-29 17M-18 133-19 75-6 44M14 127 19 75 10 45M22 15 47 45 41 78" />
    <path d="M-29 17-14 8 7 24 20 9 33 31 4 60-18 45Z" />
    <path className="eq-shine" d="M-25 18 4 30-14 34Z" />
    <Jewel x={0} y={34} size={1.1} />
    <path className="eq-trim" d="M-8-18Q-34-61-30-101L-20-81 4-122 14-99 30-116 9-39 2-34Z" />
    <path d="M0-24-18-51-17-77-4-65 4-94 13-69 22-79 17-56Z" />
    <path className="eq-magic" d="M0-43-7-64-1-60 5-78 7-63Z" />
  </Twin>;
}

function PoisonWeb(pair: Pair): Loadout {
  return {
    cape: pair(<>
      <path d="M135 99 74 28 16 42 4 131 26 61 68 53 95 109 31 94 3 173 42 119 81 159 15 216 10 285 38 222 102 188 72 272 73 348 93 287 144 209Z" />
      <path className="eq-trim" d="M113 89 70 41 19 49 10 105M83 128 36 107 12 151M28 222 95 168 82 286" />
      <path className="eq-rune" d="M83 58Q39 95 15 77M40 123Q34 168 62 170L71 219" />
    </>),
    shoulders: pair(<>
      <path d="M130 94 103 80 69 90 43 140 82 117 71 156 97 127 115 140Z" />
      <path className="eq-shine" d="M56 124 77 91 108 87 81 102Z" />
      <path className="eq-trim" d="M126 99 55 127M126 99 82 145M126 99 110 135M77 89Q71 114 89 114Q95 125 112 117" />
      <Jewel x={103} y={102} size={.8} />
    </>),
    head: <>
      <path d="M113 85 112 43 137 18 151 10 181 23 195 41 207 104 180 88 153 112Z" />
      <Visor />
      {pair(<>
        <path d="M148 49 115 24 118 4 101 21 110 44 86 33 100 56 123 62 103 86 116 113 118 88 139 77 144 89 154 75Z" />
        <path className="eq-ink" d="M114 32 150 54 145 74 128 63Z" />
        <path className="eq-magic" d="M121 44 143 56 141 62 131 57Z" />
        <circle className="eq-magic" cx="129" cy="37" r="3" />
        <circle className="eq-eye" cx="138" cy="43" r="2" />
        <path className="eq-trim" d="M111 17 110 31 122 57 98 46M136 68 111 88 113 99" />
      </>)}
      <Jewel x={154} y={41} /><Jewel x={154} y={69} size={.6} />
      <path className="eq-trim" d="M123 89Q151 82 183 91L154 103Z" />
    </>,
    main: <SpiderClaw />,
    off: <SpiderClaw right />,
  };
}

function WingKnife({ right = false }: { right?: boolean }) {
  return <Twin right={right}>
    <g transform={right ? 'rotate(8)' : 'rotate(13)'}>
      <path d="M-4-36H4V24H-4Z" />
      <path d="M-10 22-14 59-6 116 2 189 14 125 19 46 11 25Z" />
      <path className="eq-shine" d="M-9 26 0 38 0 166-11 72Z" />
      <path className="eq-facet" d="M17 43 11 121 3 174 7 57Z" />
      <path className="eq-trim" d="M0 46 2 147 10 57M-4-22H4" />
      <path className="eq-rune" d="M5 50V98M9 48V81" />
      <path d="M0 49-23 25-44-14-19 5-20-17 0 20 38-16 31 15 44 10 23 34Z" />
      <path className="eq-shine" d="M-35-3 0 26-17 19Z" />
      <Jewel x={1} y={27} size={.9} />
    </g>
  </Twin>;
}

function SilverOrder(pair: Pair): Loadout {
  return {
    cape: pair(<>
      <path d="M114 92Q70 69 53 9L54 46 10 24Q38 119 64 128L9 112 99 226 37 364 99 322 118 291 156 221Z" />
      <path className="eq-trim" d="M107 97 62 57Q88 134 98 143L20 40 77 135 32 127 110 223 51 344 91 301" />
      <path className="eq-rune" d="M75 84 108 103M100 251 67 322" />
    </>),
    shoulders: pair(<>
      <path d="M125 88 79 79 57 107 66 139 95 148 124 129Z" />
      <Plumes x={97} y={110} angle={18} />
      <path className="eq-trim" d="M72 126 96 136 113 119" />
    </>),
    head: <>
      <path d="M105 104Q117 88 112 64Q110 34 129 26L154 9 186 28Q195 42 204 104L161 93 153 112Z" />
      <Visor />
      <path d="M111 74Q109 26 147 15Q184 15 193 44L181 70 161 101 137 91 126 62Z" />
      <path className="eq-shine" d="M117 60Q112 35 147 19L140 48Z" />
      <path className="eq-ink" d="M124 45 181 46 169 68 148 71 130 62Z" />
      {pair(<>
        <path d="M154 57 133 49 98 11 99 43 86 35 119 70 149 66Z" />
        <path className="eq-trim" d="M104 27 122 55 143 60M118 66 126 70 133 82" />
        <path className="eq-magic" d="M126 55 150 60 143 65 131 62Z" />
      </>)}
      <path className="eq-trim" d="M134 72 154 83 174 72M143 84 154 91 166 84" />
      <Jewel x={154} y={42} />
    </>,
    main: <WingKnife />, off: <WingKnife right />,
  };
}

// 枪械师：双层炮筒、消音棱镜、仪仗枪。上举一侧在画面左手。
function Shells({ x, y, angle = 0 }: { x: number; y: number; angle?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle})`}>
    {[-13,0,13].map(i => <g key={i} transform={`translate(${i} 0)`}>
      <path d="M-5 10V-5L0-15 5-5V10Z" />
      <path className="eq-trim" d="M-5-3H5M-5 6H5" />
      <path className="eq-shine" d="M-4-3H-1V4H-4Z" />
    </g>)}
  </g>;
}

function Siege(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M75 94 101 65H188L237 92 228 191 266 280 213 321 187 300 154 318 99 295 82 325 41 261 73 203Z" />
      {pair(<>
        <path d="M87 40H99L108 75V217H63V104L86 79Z" />
        <path className="eq-trim" d="M89 47H97M89 56H99M89 65H101M75 178H97" />
        <path className="eq-rune" d="M76 242 59 261 85 290 101 275" />
      </>)}
    </>,
    shoulders: pair(<>
      <path d="M118 77 72 68 42 99 43 126 87 159 126 127Z" />
      <path d="M119 83 84 75 54 112 84 140 118 121Z" />
      <path className="eq-facet" d="M116 85 89 81 72 104 91 126 111 117Z" />
      <path className="eq-shine" d="M61 87 76 71 107 76 82 85 53 117 46 119Z" />
      <circle cx="94" cy="104" r="17" /><circle className="eq-trim" cx="94" cy="104" r="12" />
      <path className="eq-rune" d="M88 108 93 98 99 108M85 103H103" />
      <path className="eq-trim" d="M58 120 84 146 118 126M81 126 86 132M105 124 107 134" />
    </>),
    head: <>
      <path d="M112 78 109 36 134 17 171 11 195 36 187 89 159 104 132 101Z" />
      <Visor />
      <path d="M134 39 125 7 141 16 154 3 159 15 178 8 172 37Z" />
      <path d="M107 50 121 26 145 36 165 31 180 24 197 47 177 69 154 59 122 69Z" />
      <path className="eq-shine" d="M117 37 122 30 145 39 136 43Z" />
      <path className="eq-ink" d="M120 51 154 44 186 51 174 63 136 60Z" />
      <path className="eq-magic" d="M124 52 165 47 179 52 168 55 129 57Z" />
      {pair(<>
        <circle cx="123" cy="75" r="14" />
        <circle className="eq-ink" cx="123" cy="75" r="9" />
        <path className="eq-trim" d="M117 75H129M120 70H126M120 80H126" />
        <path d="M154 67 139 62 131 83 154 100Z" />
        <path className="eq-trim" d="M147 71V87M141 72V82" />
      </>)}
    </>,
    main: <g transform="translate(60 127) rotate(-8)">
      <path d="M-11-42H12V53H-13Z" />
      <path d="M-18-115H18V-83L25-70V-21L12-11H-17L-30-25V-81L-20-88Z" />
      <path d="M-23-111H24V-92H-23ZM-32-79H26V-53H-32Z" />
      <path className="eq-shine" d="M-20-108H-11V-95H-20ZM-29-75H18V-69H-29ZM-25-47H-16V-21H-20Z" />
      <path className="eq-trim" d="M-18-103H19M-23-81H19M-31-62H18M-30-33H23M-8 33H11" />
      <path className="eq-rune" d="M-11-50V-28M-3-50V-28M6-50V-28" />
      <circle cx="-2" cy="46" r="29" />
      <circle className="eq-ink" cx="-2" cy="46" r="21" /><circle className="eq-trim" cx="-2" cy="46" r="18" />
      <Shells x={-2} y={46} />
    </g>,
    off: <g transform="translate(235 239) rotate(-8)">
      <path d="M-8-28H8V38H-8ZM-28 24-18 10H22L36 31V89H-29Z" />
      <path d="M-27 79H34V138H-27Z" />
      <path className="eq-facet" d="M-17 82H17V136H-17Z" />
      <path className="eq-shine" d="M-23 84H-16V134H-23Z" />
      <path d="M-32 87H37V103H-32ZM-32 124H37V145H-32Z" />
      <path className="eq-trim" d="M-25 93H32M-30 134H34M24 106V121M16 106V121M8 106V121" />
      <circle cx="6" cy="49" r="24" /><circle className="eq-ink" cx="6" cy="49" r="18" />
      <Shells x={6} y={49} angle={-30} />
    </g>,
  };
}

function GhostArm({ right = false }: { right?: boolean }) {
  return <g transform={right ? 'translate(235 239) scale(-1 -1) rotate(-12)' : 'translate(60 127) rotate(-11)'}>
    <path d="M-5 20-11-14-23-22-22-59-18-62-17-112H-9V-61L-3-57 2-24 10 10Z" />
    <path d="M-22-108H-4V-87H-22ZM-21-63H3L15-50 10-18H-10Z" />
    <path className="eq-ink" d="M-20-98H-8V-90H-20ZM-13-53H4L10-48 3-30-8-38Z" />
    <path className="eq-rune" d="M-15-82V-66M-10-49H5M-9-43H2M7-16 14 5" />
    <path className="eq-trim" d="M-16-59H0L11-49M-17-30-6-25M-20-103H-6" />
    <path d="M-20-44-33-27-32 12-26 30-23-18-10-28Z" />
  </g>;
}

function Ghost(pair: Pair): Loadout {
  return {
    cape: pair(<>
      <path d="M145 101 85 78 104 166 70 277 68 393 35 423 122 380 145 264Z" />
      <path className="eq-trim" d="M90 257 80 386 50 410 103 380" />
      <path className="eq-rune" d="M96 246 84 320 83 349 88 318 77 372" />
    </>),
    shoulders: pair(<>
      <path d="M123 85 80 47 89 90 63 119 96 134 119 116 129 139Z" />
      <path className="eq-facet" d="M119 86 89 63 115 132Z" />
      <path className="eq-rune" d="M86 58 96 91 78 112 98 120M83 115 102 98" />
      <path className="eq-shine" d="M95 95 76 106 100 88Z" />
    </>),
    head: <>
      <path d="M98 111 112 69Q110 18 158 9L183 18 191 39 188 73 214 118 166 108 148 130Z" />
      <path className="eq-facet" d="M103 108 123 70 124 42 161 15 183 22 192 89 162 123Z" />
      <path d="M120 41 143 22 177 31 187 62 176 80 157 102 129 80Z" />
      <path className="eq-ink" d="M121 45 154 37 184 45 174 67 136 63Z" />
      <path className="eq-magic" d="M125 48 180 48 169 56 138 53Z" />
      <path className="eq-trim" d="M135 69 153 63 173 69 155 96ZM145 72 155 85 164 72" />
      <path className="eq-rune" d="M114 113 125 84 151 115 186 85 198 111M169 19 184 34 191 13" />
      <path d="M186 43 193 7 201 4 194 51 182 78 177 62Z" />
      <Jewel x={175} y={49} size={.7} />
    </>,
    main: <GhostArm />, off: <GhostArm right />,
  };
}

function Regalia(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M123 87 75 118 80 207Q88 269 9 347L41 342 19 378Q106 348 137 263L180 278Q246 386 286 390L250 328 299 352Q221 259 217 111Z" />
      {pair(<>
        <path className="eq-trim" d="M92 209Q85 287 24 340L52 332 33 366Q97 329 110 291" />
        <path className="eq-rune" d="M49 349Q91 311 100 264" />
      </>)}
    </>,
    shoulders: pair(<>
      <path d="M122 85 91 77 62 98 65 125 99 138 121 118Z" />
      <path d="M119 89Q90 73 59 101L66 116 109 108Z" />
      <path className="eq-shine" d="M63 101Q78 86 108 86L94 98Z" />
      {[74,82,90,98].map(x => <path key={x} className="eq-trim" strokeWidth="3" d={`M${x} 115l-4 ${x/4}`} />)}
      <Jewel x={101} y={99} size={.74} />
    </>),
    head: <>
      <Visor />
      <path d="M119 52 105 24 124 10 197 10 185 37 197 47 165 54Z" />
      <path className="eq-facet" d="M109 23 171 15 138 34 179 38 129 41Z" />
      <path d="M101 44 131 39 196 33 218 45 179 51 128 53Z" />
      <path className="eq-trim" d="M118 32 187 26M115 45 178 47 205 42" />
      <path d="M174 36Q207-9 265 25L240 21 247 36 226 32 241 54 212 40 217 56Z" />
      <path className="eq-rune" d="M178 36Q214 13 242 21M198 29 209 36 202 23" />
      <Jewel x={177} y={31} />
      <path d="M118 52 124 88 143 98 130 64ZM183 49 177 75 205 86 190 60Z" />
    </>,
    main: <g transform="translate(60 127) rotate(-11)">
      <path d="M-7-103 0-126 7-103 6-69 10-56 7-17 11 33 0 71-14 43-8-16-14-51-8-64Z" />
      <path className="eq-shine" d="M-4-95H1V-62H-4ZM-11 39-4 50 0 66-2 30Z" />
      <path className="eq-trim" d="M-8-88H8M-8-82H8M-8-76H8M0-70V-42M-10 30 7 47" />
      <path d="M-4-45-28-78-23-40-11-23 4-18 21-30 32-69Z" />
      <path className="eq-trim" d="M-22-60-13-41-3-33 15-42 23-55" />
      <Jewel x={0} y={-39} />
    </g>,
    off: <g transform="translate(235 239) rotate(-15)">
      <path d="M-6-27H6V29Q14 101 1 170Q-12 146-9 23Z" />
      <path className="eq-shine" d="M-6 31 2 35 0 154Q-9 135-6 31Z" />
      <path d="M-10 6Q-67 29-8 58L-1 48 31 37 12 16 0 29-16 46Q-34 30-7 19Z" />
      <path className="eq-trim" d="M2 49V136M-7 16Q-48 32-15 47M13 26 24 34 7 40" />
      <Jewel x={0} y={37} size={.8} />
    </g>,
  };
}

// 浪人：鬼面大铠、八咫鸦与鹤羽。主手与副手保持原先的握持点。
function Asura(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M127 80 82 80 58 147 76 232 36 318 58 295 44 381 89 358 137 261 179 267 266 382 249 326 292 365 241 221 248 131 212 93Z" />
      {pair(<>
        <path d="M110 86Q48 92 40 10L33 42 15 31Q23 98 80 124Z" />
        <path className="eq-trim" d="M25 47Q39 94 98 100M80 215 63 271 81 251 55 351 98 310" />
        <path className="eq-rune" d="M37 48Q63 94 90 91M54 265 65 250 63 292" />
      </>)}
    </>,
    shoulders: pair(<>
      <path d="M125 92 97 73 70 83 39 131 102 154 114 135Z" />
      <path d="M120 86 108 63 102 73 80 46 81 72 34 52 51 81 27 72 47 102 108 117Z" />
      <path className="eq-shine" d="M49 66 86 82 86 63 110 86 61 93Z" />
      <path className="eq-facet" d="M57 89 100 87 115 99 99 109 51 96Z" />
      <path className="eq-trim" d="M48 106 103 128M43 118 102 141M61 110 50 131M84 119 76 142M44 82 90 99" />
      <Jewel x={96} y={95} size={.78} />
    </>),
    head: <>
      <path d="M104 93 111 25 154 9 191 21 202 86 166 105 140 93Z" />
      <Visor beast />
      {pair(<>
        <path d="M147 40Q87 47 84 4Q71 63 137 59L149 64Z" />
        <path className="eq-shine" d="M85 22Q90 43 132 46L120 52Q96 51 85 22Z" />
        <path d="M109 44 109 23 138 19 154 42 154 58 128 55 100 72Z" />
        <path className="eq-facet" d="M120 26 142 37 154 54 127 48Z" />
        <path className="eq-eye" d="M129 52 149 55 145 62 139 60Z" />
        <path d="M135 64 125 55 118 82 103 92 127 99 151 82 147 76 133 87Z" />
        <path className="eq-trim" d="M128 75 115 91 127 92 139 84M118 36 142 41" />
      </>)}
      <path d="M153 38 142 22 153 4 165 22Z" />
      <Jewel x={154} y={30} />
      <path className="eq-magic" d="M142 78 154 81 165 77 154 88Z" />
    </>,
    main: <>
      <path d="M80 153 89 157 51 243 36 238Z" />
      <path d="M34 239 64 249 48 285 61 271 37 325 54 313Q21 367 13 417Q-7 356 34 239Z" />
      <path className="eq-facet" d="M58 254 39 282 48 285 20 348 33 324 48 318Q17 370 13 404L13 350Z" />
      <path className="eq-shine" d="M39 254Q13 339 11 384Q4 353 30 254Z" />
      <path className="eq-rune" d="M45 271 28 311 39 298 23 343 30 336 14 384" />
      <path d="M15 207 45 228 86 229 64 253 34 249 14 263 22 242Z" />
      <Jewel x={47} y={238} size={.85} />
      <path className="eq-trim" d="M70 171 80 176M66 182 76 187" />
    </>,
    off: <>
      <path d="M125 169 139 149 198 198 232 227 269 302 296 380 268 349 225 281 193 223Z" />
      <path d="M198 204 204 228 229 280 256 312 272 361 292 365 258 284 248 244 225 216 222 197Z" />
      <path className="eq-shine" d="M201 212 220 243 230 278 243 284 226 262Z" />
      <path className="eq-trim" d="M138 155 131 165M148 163 139 173M162 175 152 184M213 212 241 251 222 237 255 296M266 321 280 352" />
      <Jewel x={239} y={264} />
    </>,
  };
}

function Tengu(pair: Pair): Loadout {
  return {
    cape: pair(<>
      <path d="M140 105Q57 73 6 9L18 56 5 49 28 103 9 93 27 143 7 130 35 202 19 192 45 249 30 293 67 265 39 366 64 347 53 402 143 288Z" />
      <path className="eq-facet" d="M18 38 69 86 50 85 97 155 87 229 63 329 76 222 21 114 61 136Z" />
      <path className="eq-trim" d="M14 29 99 130M13 62 81 141M19 112 66 165M17 155 65 210M55 316 90 252 64 376 111 312" />
      <path className="eq-rune" d="M35 74 66 97 50 80 111 112M44 210 66 240" />
    </>),
    shoulders: pair(<>
      <path d="M121 101 110 81 72 63 79 79 38 57 60 101 48 103 74 137 97 141Z" />
      <path className="eq-shine" d="M44 65 95 98 63 95Z" />
      <path className="eq-trim" d="M51 79 97 111 81 88 108 100M63 111 90 130" />
      <Jewel x={101} y={108} size={.77} />
    </>),
    head: <>
      <path d="M110 110 123 52 117 22 146 29 184 28 188 63 217 123 200 111 201 141 165 98 139 96Z" />
      <path d="M134 31 128 8 161 4 171 32Z" />
      <path className="eq-trim" d="M136 10 142 29M149 7 154 29M158 8 165 27" />
      <Visor />
      <path d="M141 39 100 21 117 49 86 39 126 72 146 71 178 56 205 21 171 32Z" />
      <path className="eq-facet" d="M99 46 145 59 121 39 142 46 179 35 161 59 125 68Z" />
      <path className="eq-magic" d="M120 51 138 54 133 61 127 58ZM149 56 176 44 164 56 148 62Z" />
      <path d="M133 56Q97 76 101 99L146 85 157 70Z" />
      <path className="eq-shine" d="M107 92 131 63 140 71Z" />
      <path className="eq-trim" d="M106 95 138 78 150 81M175 41 190 32 179 47" />
      <Jewel x={141} y={38} size={.65} />
    </>,
    main: <>
      <path d="M76 151 89 158 53 231 38 244Z" />
      <path d="M36 231 60 246Q71 302 15 390L7 394Q34 338 30 298L16 320 20 270Z" />
      <path className="eq-facet" d="M47 248Q67 289 28 350L39 295 27 299Z" />
      <path className="eq-shine" d="M39 245 21 303 29 263Z" />
      <path className="eq-rune" d="M37 263 34 278 44 271Q58 290 19 372" />
      <path d="M7 219 34 233 67 238 84 231 70 251 46 252 25 242Z" />
      <path className="eq-trim" d="M69 169 81 177M65 179 77 187" />
      <Jewel x={45} y={242} size={.75} />
    </>,
    off: <>
      <path d="M144 160 151 151 209 203 206 220Z" />
      <path d="M191 205 270 179 261 192 295 190 276 211 300 219 271 231 291 253 256 251 259 279 235 261 225 277Z" />
      <path className="eq-facet" d="M198 205 282 196 215 215 279 217 218 227 246 253 225 249Z" />
      <path className="eq-trim" d="M198 208 262 185M198 210 279 201M199 212 286 219M200 214 279 249M202 216 253 270M204 216 227 265" />
      <path className="eq-rune" d="M259 192Q235 222 253 260" />
      <Jewel x={208} y={211} />
    </>,
  };
}

function Crane(pair: Pair): Loadout {
  return {
    cape: <>
      <path d="M77 96Q52 142 20 192Q67 186 85 170L27 280 63 261 26 361 117 308 158 242 217 348 263 363 244 312 299 349Q251 285 242 214L298 237Q272 133 201 84Z" />
      {pair(<>
        <path className="eq-trim" d="M87 101 34 179 76 163M87 195 51 277 77 247 51 327 104 292" />
        <path className="eq-rune" d="M85 190 47 256M58 306 86 268" />
      </>)}
      <path d="M171 96Q242 49 292 72Q221 63 206 136Z" />
      <path className="eq-trim" d="M193 96Q219 75 271 68" />
    </>,
    shoulders: pair(<>
      <path d="M124 90 93 87Q44 107 35 169L81 143 70 161 100 144Z" />
      <path d="M118 86Q63 72 28 104L61 106 39 124 78 116 64 141 105 121Z" />
      <path className="eq-shine" d="M40 100Q78 80 113 88L79 97Z" />
      <path className="eq-trim" d="M44 102 96 94 62 114 91 106 77 126M53 151 75 132" />
      <Jewel x={105} y={105} size={.8} />
    </>),
    head: <>
      <path d="M153 50Q172 4 248 7L230 22 265 27 237 39 267 50 213 47 195 60Z" />
      <path className="eq-trim" d="M177 34Q210 13 230 14L218 23 245 31 216 32 240 41 198 37" />
      <path d="M148 14 169 8 190 11 194 29 178 44 155 40Z" />
      <Visor />
      <path d="M107 122Q123 87 112 60Q114 15 148 17Q181 11 192 51L204 112 175 86 175 51 158 32 141 49 115 59 131 92Z" />
      <path className="eq-shine" d="M117 50Q121 16 158 21L133 40Z" />
      <path className="eq-trim" d="M117 48 143 25 166 24 184 41M124 59 126 95 117 108M178 63 194 99" />
      <path d="M150 18 136 6 116 10 141 22 111 22 146 34 180 23 177 12Z" />
      <Jewel x={153} y={20} size={.75} />
      <path d="M124 77Q170 98 188 64L198 85 154 112 114 93Z" />
      <path className="eq-trim" d="M119 85 148 99 187 79" />
    </>,
    main: <>
      <path d="M70 156 80 158 52 239Q14 309 25 426L14 406Q2 304 41 229Z" />
      <path className="eq-shine" d="M42 240Q8 341 21 415Q-4 325 42 240Z" />
      <path className="eq-rune" d="M51 243Q9 338 25 426" />
      <path className="eq-trim" d="M63 175 74 192 59 193 71 176 65 169M55 204 67 204" />
      <path d="M48 233Q28 210 10 202L20 222 7 224 28 240 19 246 42 248Q69 264 96 238L72 241 83 228Z" />
      <path className="eq-trim" d="M17 214 36 234 24 230 47 246 77 243" />
      <Jewel x={47} y={239} size={.7} />
    </>,
    off: <>
      <path d="M115 170 124 158 195 197Q264 228 303 320L295 329Q246 241 184 208Z" />
      <path className="eq-facet" d="M199 204Q274 252 296 325Q243 235 193 212Z" />
      <path className="eq-trim" d="M124 161 118 169M131 164 126 176M140 170 134 180M239 229 230 238M243 234 234 244M299 313 292 319" />
      <path d="M203 204Q218 196 248 202L221 212 264 217 224 223 244 246 213 229 197 245Z" />
      <path className="eq-trim" d="M213 217 239 206M224 218 243 218M207 220 220 229" />
      <Jewel x={209} y={214} />
      <path className="eq-rune" d="M213 222Q218 299 287 285L260 277 271 297" />
    </>,
  };
}

const styles = {
  ranger: [WildHunt, NightThorn, MoonStag],
  assassin: [Crimson, PoisonWeb, SilverOrder],
  gunner: [Siege, Ghost, Regalia],
  ronin: [Asura, Tengu, Crane],
} as const;

export function rogueStyle(job: keyof typeof styles, { variant, pair }: LookArtProps) {
  return variant ? styles[job][variant - 1]?.(pair) : undefined;
}
