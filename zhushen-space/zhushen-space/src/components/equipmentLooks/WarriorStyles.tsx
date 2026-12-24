import type { LookArtProps, Variant } from './types';

type Detail = Pick<LookArtProps,'pair'|'variant'>;

export function Mantle({variant,pair}:Detail) {
  return <g pointerEvents="none">
    {variant===1 && pair(<>
      <path className="eq-fabric" d="M142 76Q56 78 28 39L42 68 12 50Q24 112 68 138L98 120Z"/>
      <path className="eq-trim" d="M20 63Q39 99 82 98M42 61Q58 85 111 86"/>
      <path className="eq-fabric" d="M106 106 80 189Q52 310 18 349L54 332 36 402 82 365 79 393 121 306 154 361V112Z"/>
      <path className="eq-facet" d="M84 169Q79 295 48 382L90 315 109 194Z"/>
    </>)}
    {variant===2 && pair(<>
      <path className="eq-fabric" d="M154 58 94 66 41 16 69 98 23 77 72 234 51 294 87 257 34 397 90 355 81 421 154 326Z"/>
      <path className="eq-trim" d="M49 36 92 83 139 78M45 376 74 344 70 366 96 324"/>
      <path className="eq-facet" d="M79 239 58 284 90 242 48 384 110 317 122 180Z"/>
    </>)}
    {variant===3 && pair(<>
      <path className="eq-fabric" d="M153 70Q69 78 73 198 69 282 16 389 64 433 105 403L154 384Z"/>
      <path className="eq-trim" d="M77 196Q65 315 26 388 53 412 96 404M31 381 49 397 64 394 69 364 48 387 38 371Z"/>
      <path className="eq-facet" d="M100 150Q102 359 45 404L89 407 120 369Z"/>
      <path d="M94 125Q27 113 13 22L59 65 42 26Q83 73 127 81Z" fill="#cad7ef" stroke="var(--eq-trim)"/>
      <path className="eq-trim" d="M20 42Q54 84 96 86M26 55Q55 99 96 97M52 54 86 78"/>
    </>)}
  </g>;
}

export function Helm({variant,pair}:Detail) {
  if (variant===1) return <>
    <path className="eq-fabric" d="M148 33Q158-7 208 7L236 18 206 16Q242 26 262 62L238 49 249 71Q200 36 159 46Z"/>
    <path className="eq-rune" d="M157 24Q184-1 220 15M179 23Q216 12 245 49"/>
    <path d="M154 13 123 31 121 58 134 80 154 75 174 80 187 58 185 31Z"/>
    {pair(<>
      <path d="M154 27 136 29 105 11 119 47 142 54 154 48Z"/>
      <path className="eq-facet" d="M114 23 142 43 154 35 154 46 138 49 123 45Z"/>
      <path className="eq-ink" d="M127 48 152 54V72L143 64Z"/>
      <path className="eq-eye" d="M133 51 149 55 144 59Z"/>
      <path d="M120 36 129 54 132 67 117 87 120 62 114 52Z"/>
    </>)}
    <path d="M154 9 164 38 154 66 144 38Z"/>
    <path className="eq-magic" d="M154 15 157 36 154 49 151 36Z"/>
  </>;
  if (variant===2) return <>
    <path className="eq-ink" d="M154 17 130 25 125 53 142 75 154 83 166 75 183 53 178 25Z"/>
    {pair(<>
      <path d="M154 26 136 12 140 34Q105 33 98 4 96 44 131 51L154 59Z"/>
      <path className="eq-trim" d="M103 22Q117 46 142 41L139 24 152 36"/>
      <path className="eq-facet" d="M154 32 150 43 142 32 149 49 121 41 154 57Z"/>
      <path d="M126 45 128 68 116 91 141 71 147 82 148 64 138 62Z"/>
      <path className="eq-eye" d="M132 50 149 57 140 58Z"/>
    </>)}
    <path className="eq-trim" d="M150 66 154 83 158 66M154 41V9"/>
    <path className="eq-magic" d="M154 16 150 29 154 40 158 29Z"/>
  </>;
  return <>
    <path d="M154 19 129 27 126 46 133 68 154 78 175 68 182 46 179 27Z"/>
    {pair(<>
      <path d="M154 34 136 12 134 33 104 20Q123 44 135 47L154 45Z"/>
      <path fill="var(--eq-trim)" stroke="none" d="M154 40 139 22 140 39 117 29 137 44 154 45Z"/>
      <path className="eq-ink" d="M132 47 154 45V59L138 56Z"/>
      <path className="eq-eye" d="M135 48 150 49 145 52Z"/>
      <path className="eq-line" d="M138 59 145 69M144 60 150 72"/>
      <path d="M129 43Q107 32 95 5L104 39 99 32Q110 58 133 62Z"/>
      <path className="eq-shine" d="M101 23 127 47 126 52 110 43Z"/>
    </>)}
    <path d="M154 4 164 31 154 60 144 31Z"/>
    <path className="eq-magic" d="M154 12 159 30 154 41 149 30Z"/>
  </>;
}

export function Pauldron({variant}:{variant: Variant}) {
  if (variant===1) return <>
    <path d="M128 99 105 66 62 73 45 108 61 105 49 132 74 116 64 146 100 137Z"/>
    <path className="eq-facet" d="M50 111 94 85 109 94 96 125 54 133 90 105Z"/>
    <path className="eq-trim" d="M46 108 89 81 117 100 105 115M58 114 89 95 104 103 68 122"/>
    <path className="eq-magic" d="M74 98 90 90 98 96Z"/>
  </>;
  if (variant===2) return <>
    <path d="M120 93 104 59 96 86 49 42 63 95 32 83 72 123 118 109Z"/>
    <path className="eq-facet" d="M51 46 80 97 66 91 81 112 112 107Z"/>
    <path className="eq-trim" d="M52 55 90 100 100 86 111 104M48 93 78 114 99 112"/>
    <path className="eq-eye" d="M63 84 77 95 74 100Z"/>
  </>;
  return <>
    <path d="M124 103 107 71 68 67 41 103 61 100 55 117 97 118Z" />
    <path className="eq-shine" d="M110 78 70 73 52 98 84 87Z"/>
    <path className="eq-trim" d="M63 106 89 97 114 104 93 112 69 111M85 84 92 75 99 84 92 95Z"/>
    <path className="eq-magic" d="M92 78 96 84 92 91 88 84Z"/>
  </>;
}

export function Arms({variant,plate}:LookArtProps) {
  if (variant===1) return <>
    {plate('weapon:main', <g transform="translate(63 237) rotate(11)">
      <path d="M0-53 7-43 4 19 37 39 30 55 23 47 18 79 12 74 17 133 0 195-26 161-19 81-24 84-17 54-32 64-40 32-5 19-6-44Z"/>
      <path className="eq-facet" d="M1 33 12 62 9 135 0 183-16 157-15 73Z"/>
      <path className="eq-shine" d="M-12 62-21 159-2 184-10 152Z"/>
      <path className="eq-rune" d="M2 49-7 112 3 98 0 163"/>
      <path d="M-37 27-7 14 0 27 16 18 42 24 23 39 0 48-22 40Z"/>
      <path className="eq-magic" d="M0 19 9 32 0 44-9 32Z"/>
    </g>)}
    {plate('weapon:off1', <g transform="translate(245 239) rotate(-13)">
      <path d="M-5-50 0-58 5-50 5 44 16 48Q24 38 25 18 60 56 16 122L13 87-6 71-20 83-12 46-5 42Z"/>
      <path className="eq-shine" d="M26 25Q53 64 18 114L22 92Q40 63 26 25Z"/>
      <path className="eq-trim" d="M24 43 19 57-11 51-6 63 21 81"/>
    </g>)}
  </>;
  if (variant===2) return <>
    {plate('weapon:main',<g transform="translate(63 239) rotate(13)">
      <path d="M-4-51 0-69 5-52 4 16 36 6 14 41 26 35 9 68 23 62 4 103 17 97-8 146 0 143-14 185-23 121-16 58-32 15-4 21Z"/>
      <path className="eq-ink" d="M-14 46 11 41-1 66 11 64-6 93 4 89-14 133Z"/>
      <path className="eq-rune" d="M-9 57-4 51-8 76-3 72-11 107"/>
      <path className="eq-trim" d="M-28 20-9 34 2 36 27 15M-18 59-20 112-14 174"/>
    </g>)}
    {plate('weapon:off1',<g transform="translate(246 236)">
      <path d="M-4-35 3-35 5 50-4 53Z"/>
      <path d="M-5 46Q-53 83-50 161-22 99 0 106L-7 123 37 88 18 91 43 68 9 74 31 35 6 48Z"/>
      <path className="eq-facet" d="M-45 144Q-31 65-3 61L18 78-9 95Z"/>
      <path className="eq-rune" d="M-35 118-10 83 12 73-1 85"/>
      <path className="eq-trim" d="M-5 54-1 70 17 53"/>
    </g>)}
  </>;
  return <>
    {plate('weapon:main',<g transform="translate(63 238) rotate(11)">
      <path d="M0-59 7-43 3-31 3 32 14 54 5 132 0 190-8 132-14 54-3 32-3-31-7-43Z"/>
      <path className="eq-shine" d="M0 41-11 56-1 173Z"/>
      <path d="M0 19Q19 26 40 10L29 36 14 39 0 64-14 39-29 36-41 10Q-23 25 0 19Z"/>
      <path className="eq-trim" d="M-32 23-25 33-9 37 0 52 9 37 25 33 32 23M0 55V166"/>
      <path className="eq-magic" d="M0 16 9 28 0 42-9 28Z"/>
    </g>)}
    {plate('weapon:off1',<g transform="translate(248 285) rotate(-8)">
      <ellipse rx="54" ry="67"/>
      <ellipse className="eq-facet" rx="47" ry="60"/>
      {Array.from({length:12},(_,i)=><path key={i} transform={'rotate('+i*30+')'} d="M0-41 7-19 0-9-7-19Z"/>)}
      <ellipse className="eq-trim" rx="50" ry="63"/>
      <path d="M0-55 11-11 42 0 11 11 0 55-11 11-42 0-11-11Z"/>
      <path className="eq-magic" d="M0-19 13 0 0 19-13 0Z"/>
    </g>)}
  </>;
}
