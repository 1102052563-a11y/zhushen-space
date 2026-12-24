import type { LookArtProps } from './types';
import { berserkerStyle, lancerStyle, paladinStyle } from './VanguardStyles';

// All three silhouettes share the same registration line at the soles.
// Drawing in local coordinates keeps the metal plates and their hit areas together.
function Jewel({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  return <g transform={`translate(${x} ${y}) scale(${size})`}>
    <path className="eq-ink" d="M0-13 9 0 0 13-9 0Z" />
    <path className="eq-gold" d="M0-13 9 0 0 13-9 0Z" />
    <path className="eq-magic" d="M0-8 5 0 0 8-5 0Z" />
    <path className="eq-shine" d="M0-8V2L-5 0Z" />
  </g>;
}

function Gauntlet({ x, y, turn = 0 }: { x: number; y: number; turn?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <path d="M-12-15 9-15 15-5 14 9 6 15-10 13-16 3-15-9Z" />
    <path className="eq-facet" d="M-15-5-7 3 6 4 15-4 14 9 6 15-9 13-16 3Z" />
    <path d="M-13-11-2-17 10-12 8-3 1 3-11 1Z" />
    <path className="eq-shine" d="M-13-11-2-17 3-6-11 1Z" />
    <path className="eq-line" d="M-13 5-6 9 8 9M-7 5-5 13M0 5 1 14M6 5 6 14" />
  </g>;
}

function Paladin({ plate, pair, variant }: LookArtProps) {
  const style = paladinStyle(variant);
  return <>
    {style ? <g pointerEvents="none">{style.mantle}</g> : <>
      <g pointerEvents="none" fill="none">
        <circle className="eq-rune" cx="154" cy="61" r="47" strokeWidth="2" />
        <circle className="eq-gold" cx="154" cy="61" r="53" strokeDasharray="2 3 12 3" />
        {pair(<path className="eq-gold" d="M154 6 144 15 154 12M145 21 154 1M141 20 136 8M93 61H71M104 31 94 26" />)}
      </g>
      <g className="eq-cloak" pointerEvents="none">
        {pair(<>
          <path d="M118 81 154 85V386L133 408 97 377 48 402Q85 280 88 141Z" />
          <path className="eq-shine" d="M101 147Q99 290 61 390L81 364 121 208Z" />
          <path className="eq-gold" d="M65 367 56 392 97 368 136 401 154 379M62 387 97 284" />
        </>)}
      </g>
    </>}
    {plate('armor:feet', pair(<>
      <path d="M102 305 132 314 122 378 123 424 77 436 60 432 66 415 94 399 99 342Z" />
      <path d="M97 304 114 315 135 302 130 349 115 395 104 409 94 396Z" />
      <path className="eq-shine" d="M101 318 113 326 105 405 96 395Z" />
      <path className="eq-facet" d="M113 326 132 312 127 349 112 391Z" />
      <path className="eq-gold" d="M99 324 113 334 130 320M96 363 109 376 124 361M98 397 106 396 120 365" />
      <path d="M66 416 92 398 111 410 121 405 123 423 76 433 60 430Z" />
      <path className="eq-line" d="M68 415 80 426 109 418M78 410 89 420M88 404 99 414" />
    </>))}
    {plate('armor:lower', <>
      {pair(<>
        <path d="M117 200 154 217 154 243 133 312 96 308 101 253Z" />
        <path d="M114 205 139 221 122 268 93 279 96 239Z" />
        <path className="eq-facet" d="M104 244 135 227 122 267 94 276Z" />
        <path className="eq-line" d="M104 224 132 235M99 236 129 247M97 248 123 259" />
        <path d="M108 277 129 282 137 305 117 331 93 311 94 291Z" />
        <path className="eq-shine" d="M109 280 118 326 96 310 97 292Z" />
        <path className="eq-gold" d="M98 296 114 312 130 294M114 312 117 322" />
      </>)}
      <path d="M127 200H181L176 328 154 369 132 328Z" />
      <path className="eq-facet" d="M154 361V212H178L173 328Z" />
      {pair(<path className="eq-gold" d="M134 222 139 323 154 355M154 326 143 308 143 285 154 302M154 310 146 304 154 319" />)}
      <path className="eq-bright" d="M154 236 159 254 171 250 168 261 157 260 154 305 151 260 140 261 137 250 149 254Z" />
    </>)}
    {plate('armor:inner', <>
      <path d="M134 71 112 110 119 191 154 214 189 191 196 110 174 71Z" />
      {pair(<>
        <path className="eq-facet" d="M115 126 135 160 146 193 120 190Z" />
        <path className="eq-line" d="M115 143 154 169M117 153 154 178M118 166 154 188M119 176 154 197" />
      </>)}
    </>)}
    {plate('armor:arms', pair(<>
      <path d="M80 113 105 126 94 173 76 219 49 214 61 166Z" />
      <path d="M65 147 86 158 96 151 91 174 76 184 55 174Z" />
      <path d="M57 158 75 174 97 166 85 191 77 215 47 209Z" />
      <path className="eq-shine" d="M59 164 71 177 55 208 49 206Z" />
      <path className="eq-line" d="M55 181 70 190 88 181M53 191 67 201 82 197M48 202 78 209" />
      <path className="eq-gold" d="M62 151 76 164 95 155M50 211 77 217" />
    </>))}
    {plate('armor:upper', <>
      <path d="M103 90 130 75 154 89 178 75 205 90 194 143 154 169 114 143Z" />
      {pair(<>
        <path d="M116 82 111 64 141 81 154 98V115L120 100Z" />
        <path className="eq-gold" d="M114 70 144 90 154 105" />
        <path d="M104 102 120 94Q144 99 154 119V153L122 141 106 128Z" />
        <path className="eq-shine" d="M110 104 122 97 146 110 149 122 129 116 106 122Z" />
        <path className="eq-facet" d="M110 125Q132 123 154 146V153L122 139Z" />
        <path className="eq-gold" d="M112 111Q142 117 154 141M114 134 131 147 154 157M127 101 146 117 150 134" />
        <path className="eq-bright" d="M120 121 139 127 154 121 149 139 130 139 141 136 126 132 142 133Z" />
      </>)}
      <Jewel x={154} y={128} size={1.35} />
    </>)}
    {plate('armor:shoulder', style?.shoulder ?? pair(<>
      <path d="M73 102 108 91 114 129 102 152 60 138Z" />
      <path className="eq-facet" d="M63 132 109 118 104 149 61 136Z" />
      <path className="eq-gold" d="M64 132 91 141 109 133M103 140 104 125 111 115" />
      <path d="M53 122 70 92 85 77 107 79 121 108 110 135 81 118Z" />
      <path className="eq-shine" d="M60 116 86 80 105 82 116 104 99 99 84 100Z" />
      <path d="M103 118Q73 119 47 63L53 93 66 110 56 104 66 119 95 132Z" />
      <path className="eq-gold" d="M53 80 65 101 92 121M74 90 87 84 104 86 115 104" />
      <Jewel x={98} y={112} />
    </>))}
    {plate('armor:belt', <>
      <path d="M113 178 154 194 195 178 201 208 154 227 107 208Z" />
      {pair(<>
        <path d="M107 191 127 188 136 212 116 216Z" />
        <path className="eq-gold" d="M116 183 154 200M114 203 154 221M120 194 124 210" />
      </>)}
      <path d="M154 182 176 202 154 231 132 202Z" />
      <Jewel x={154} y={204} size={1.36} />
    </>)}
    {plate('weapon:main', style?.main ?? <g transform="translate(61 224) rotate(10)">
      <path d="M-4-25-9-32 0-45 9-32 4-25 5 46H-5Z" />
      <path d="M-12 32 12 32 10 130 6 176 0 213-6 176-10 130Z" />
      <path className="eq-shine" d="M-10 38 0 56 0 205-6 166Z" />
      <path className="eq-rune" d="M0 53V185M-6 65 0 76 6 65M-6 82 0 95 6 82" />
      <path d="M-32 13-12 24 0 17 12 24 32 13 27 31 12 33 0 54-12 33-27 31Z" />
      <path className="eq-gold" d="M-29 21-11 28 0 43 11 28 29 21M-5-18H5M-5 17H5" />
      <Jewel x={0} y={31} size={.86} />
    </g>)}
    {plate('armor:hands', pair(<Gauntlet x={62} y={223} turn={12} />))}
    {plate('weapon:off1', style?.off ?? <g transform="translate(244 227) rotate(-8)">
      <path d="M0-66Q20-49 57-46L54 5Q52 62 0 114-52 62-54 5L-57-46Q-20-49 0-66Z" />
      <path className="eq-facet" d="M0-57 48-40 45 15Q39 62 0 104Z" />
      <path className="eq-shine" d="M-49-40 0-57V-18L-42 37Z" />
      {pairShield()}
      <path className="eq-bright" d="M0-55 8-19 37-30 30-8 12-5 0 89-12-5-30-8-37-30-8-19Z" />
      <path className="eq-gold" d="M0-40V70M-24-16H24" />
      <Jewel x={0} y={-9} size={1.55} />
    </g>)}
    {plate('armor:head', style?.head ?? <>
      <path d="M154 22 176 33 179 55 171 79 154 91 137 79 129 55 132 33Z" />
      {pair(<>
        <path d="M154 23Q128 22 130 55L154 61Z" />
        <path className="eq-shine" d="M151 26Q134 28 133 49L145 45Z" />
        <path d="M135 69 114 54 104 28 121 42 103 18 100 3 142 43Z" />
        <path className="eq-shine" d="M103 9 138 44 133 48 108 21Z" />
        <path className="eq-gold" d="M109 22 134 52M112 40 135 60M137 40 132 53 137 72" />
        <path className="eq-shadow" d="M133 49 154 56V66L136 57Z" />
        <path className="eq-eye" d="M138 53 150 58 146 60Z" />
        <path className="eq-line" d="M139 61 143 75M145 65 149 81" />
      </>)}
      <path d="M154 12 148 47 154 83 160 47Z" />
      <Jewel x={154} y={41} size={.64} />
    </>)}
  </>;
}

function pairShield() {
  return [1, -1].map(side => <g key={side} transform={`scale(${side} 1)`}>
    <path className="eq-gold" d="M0-59Q25-43 51-41L47 9Q43 60 0 106M0-53 44-36 40 10 33 43 14 75" />
    <path className="eq-gold" d="M28 47Q10 22 29 8Q37 27 24 27L27 21M24 57 14 44 13 16" />
    <path className="eq-shine" d="M37-17Q29 8 11 21L19 2Z" />
  </g>);
}

function Berserker({ plate, pair, variant }: LookArtProps) {
  const style = berserkerStyle(variant);
  return <>
    {style ? <g pointerEvents="none">{style.mantle}</g> : <>
      <g className="eq-cloak" pointerEvents="none">
        {pair(<path d="M86 109Q121 227 69 340L86 336 84 369 115 344 132 377 154 329V92Z" />)}
      </g>
    </>}
    {plate('armor:feet', pair(<>
      <path d="M87 308 129 322 115 409 119 430 80 436 45 433 49 420 75 398Z" />
      <path d="M74 322 95 340 130 324 122 353 105 399 71 387Z" />
      <path className="eq-facet" d="M96 346 125 330 109 386 88 374Z" />
      <path className="eq-shine" d="M80 337 95 347 83 381 75 383Z" />
      <path className="eq-line" d="M73 349 91 362 120 346M73 365 91 377 114 361M80 391 107 403" />
      <path d="M69 387 113 400 119 413 90 417 66 406 54 418 86 432 47 430 44 419Z" />
      <path className="eq-line" d="M51 418 67 423 86 418 100 423 118 419" />
      <path className="eq-rune" d="M83 343 86 356 82 369" />
    </>))}
    {plate('armor:lower', <>
      {pair(<>
        <path d="M101 227 154 242V263L134 301 120 334 72 309 83 263Z" />
        <path d="M102 206 135 221 117 278 71 290 82 244Z" />
        <path className="eq-shine" d="M103 214 124 220 98 241 78 280 87 243Z" />
        <path className="eq-line" d="M84 242 128 236M78 259 121 250M76 274 116 263" />
        <path d="M77 286 103 280 132 296 122 329 91 346 64 320Z" />
        <path className="eq-facet" d="M102 286 124 298 118 324 93 339Z" />
        <path className="eq-shine" d="M80 291 100 285 90 336 68 318Z" />
        <path className="eq-rune" d="M76 305 91 314 105 297 104 316 120 307" />
      </>)}
      <path d="M115 217 186 222 201 273 187 265 181 304 171 297 141 352 140 325 128 334 127 298 111 311 119 267 109 278Z" />
      <path className="eq-facet" d="M142 258 153 288 176 239 170 282 182 266 143 336 140 301 119 302Z" />
      <path className="eq-line" d="M128 246 118 284M175 264 153 313 156 301 140 325M148 261 136 293 130 276" />
    </>)}
    {plate('armor:inner', <>
      <path d="M96 123H212L194 195 205 215 154 241 103 215 114 195Z" />
      {pair(<>
        <path d="M112 155 154 168 145 214 110 205Z" />
        <path className="eq-facet" d="M153 182 141 170 141 213 150 217Z" />
        <path className="eq-line" d="M114 173 135 182 151 177M112 187 136 195 149 192M111 196 137 208 148 203" />
      </>)}
    </>)}
    {plate('armor:arms', pair(<>
      <path d="M65 125 105 127 100 164 89 193 73 233 39 218 40 188 47 165Z" />
      <path className="eq-shine" d="M67 133 87 146 70 161 47 181Z" />
      <path className="eq-facet" d="M93 141 82 176 59 184 86 201 101 163Z" />
      <path className="eq-rune" d="M59 142 78 150 70 169 61 155 58 168 73 179 94 166" />
      <path d="M34 168 72 181 98 170 87 197 75 234 42 221 38 192 22 175 43 179Z" />
      <path className="eq-line" d="M39 183 67 192 90 184M41 194 65 204 86 195M42 205 62 215 78 212" />
      <path className="eq-shine" d="M40 176 59 184 52 223 43 219Z" />
      <path d="M33 185 52 191 50 201 27 206 38 196Z" />
    </>))}
    {plate('armor:upper', <>
      <path d="M89 99 154 78 219 99 211 151 190 171 154 180 118 171 97 151Z" />
      {pair(<>
        <path d="M102 110 150 119 154 154 133 161 100 150Z" />
        <path className="eq-shine" d="M104 118 144 123 150 142 119 130 102 136Z" />
        <path className="eq-facet" d="M102 139 121 144 151 141 152 152 132 159 102 148Z" />
        <path className="eq-line" d="M124 125 127 142M130 129 134 145M104 155 132 167 154 160" />
      </>)}
      <path d="M91 105 106 93 202 157 194 175Z" />
      <path className="eq-facet" d="M94 106 104 96 197 158 193 172Z" />
      <path className="eq-gold" d="M101 102 192 167M123 107 113 119M189 149 179 160" />
      <Jewel x={155} y={143} size={1.25} />
    </>)}
    {plate('armor:shoulder', style?.shoulder ?? pair(<>
      <path d="M37 109 2 77 22 117 18 143 66 160 104 134 119 93 72 79Z" />
      <path className="eq-facet" d="M23 119 60 137 108 111 102 134 67 158 20 142Z" />
      <path d="M22 114 47 85 37 62 68 76 72 44 94 73 116 66 144 111 112 139 108 121 95 143 86 126 60 151 63 132 35 142 43 124Z" />
      <path className="eq-shine" d="M47 85 72 91 45 116 26 113ZM71 54 94 83 89 112Z" />
      <path className="eq-facet" d="M40 139 76 104 67 132 93 105 95 125 118 87 139 110 115 132 110 115 95 137 89 121 63 147 66 128Z" />
      <path d="M56 93 40 54 74 87 76 104 63 107Z" />
      <path className="eq-rune" d="M30 119 48 104M69 119 85 91 80 117M100 96 105 120 115 100" />
    </>))}
    {plate('armor:belt', <>
      <path d="M103 192 154 207 205 192 212 226 154 248 96 226Z" />
      {pair(<>
        <path className="eq-facet" d="M107 198 154 213V240L101 223Z" />
        <path d="M103 197 118 202 117 231 101 225Z" />
        <path className="eq-line" d="M117 211 147 222M117 223 149 233" />
        <path d="M131 211 106 179 117 211 132 230 146 227Z" />
      </>)}
      <path d="M130 211 138 197 154 193 170 197 178 211 172 227 166 228 164 246H144L142 228 136 227Z" />
      {pair(<>
        <path className="eq-ink" d="M134 210 152 216 145 225 137 221Z" />
        <path className="eq-rune" d="M140 217 147 219" />
        <path className="eq-line" d="M145 236H154M149 234V246M154 223 150 231H154" />
      </>)}
    </>)}
    {plate('weapon:main', style?.main ?? <g transform="translate(58 237) rotate(1)">
      <path d="M-6-85 0-100 6-85V167L0 189-6 167Z" />
      <path className="eq-line" d="M-6-70 6-64M-6-60 6-54M-6-50 6-44M-6 25 6 31M-6 35 6 41M-6 45 6 51" />
      {[1,-1].map(side => <g key={side} transform={`scale(${side} 1)`}>
        <path d="M2 85 21 75 24 59 37 34 39 68Q69 109 39 160L46 180 21 166 11 146 12 128 0 124Z" />
        <path className="eq-shine" d="M36 47 37 69Q64 111 37 158L43 176 26 156Q47 113 27 87Z" />
        <path className="eq-facet" d="M5 95 33 81 41 127 31 148 13 122 7 124Z" />
        <path className="eq-rune" d="M11 100 29 90 34 109 27 100 21 110 30 128 11 118" />
        <path className="eq-line" d="M35 65Q55 109 31 160L22 147" />
      </g>)}
      <path d="M0 63 18 103 11 132 0 151-11 132-18 103Z" />
      <Jewel x={0} y={106} size={1.6} />
    </g>)}
    {plate('weapon:off1', style?.off ?? <>
      <path d="M239 210 258 195 282 220 269 269 245 259Z" />
      <g fill="none" strokeWidth="5">
        {[[261,256,14],[271,270,-42],[283,287,-11],[284,306,16],[273,325,32],[259,337,56]].map(([x,y,a]) =>
          <ellipse key={x} transform={`translate(${x} ${y}) rotate(${a})`} cx="0" cy="0" rx="7" ry="14" />)}
        <path d="M248 345Q235 342 230 356M249 349Q247 363 236 362" />
      </g>
      <path d="M263 256 279 231 287 244 294 220 299 264 275 277 249 270Z" />
      <path className="eq-rune" d="M273 261 287 247 292 263 278 269Z" />
    </>)}
    {plate('armor:hands', pair(<g transform="translate(58 237) scale(1.26)"><Gauntlet x={0} y={0} turn={15} /></g>))}
    {plate('armor:head', style?.head ?? <>
      <path d="M154 31 182 43 187 71 179 107 154 124 129 107 121 71 126 43Z" />
      {pair(<>
        <path d="M154 26 131 38 121 56 113 46 116 69 129 81 154 72Z" />
        <path className="eq-shine" d="M151 32 133 40 122 63 137 56Z" />
        <path d="M129 48Q95 51 89 6L77 23 83 55 101 72 128 77 141 60Z" />
        <path className="eq-facet" d="M80 20Q85 67 136 58L126 74 104 69 86 55Z" />
        <path className="eq-shine" d="M87 15Q96 46 125 51L105 54 90 42Z" />
        <path className="eq-line" d="M93 25 80 38M101 37 85 51M109 44 94 63M120 49 111 71" />
        <path className="eq-shadow" d="M127 71 154 78 145 96 132 89Z" />
        <path className="eq-eye" d="M130 76 148 81 144 85 136 82Z" />
        <path d="M125 86 144 101 150 119 131 111Z" />
        <path className="eq-bright" d="M135 99 139 120 144 105Z" />
        <path className="eq-line" d="M145 96 154 87M154 99 139 84" />
      </>)}
      <path d="M154 21 143 56 153 97 165 56Z" />
      <Jewel x={154} y={56} />
    </>)}
  </>;
}

function Lancer({ plate, variant }: LookArtProps) {
  const style = lancerStyle(variant);
  return <>
    {style ? <g pointerEvents="none">{style.mantle}</g> : <>
      <g className="eq-cloak" pointerEvents="none">
        <path d="M111 108 199 102 238 234 276 344 223 308 267 388 188 335 143 280 79 366 92 269Z" />
        <path className="eq-facet" d="M144 132 211 274 232 348 154 295 104 321Z" />
        <path className="eq-rune" d="M210 211 259 317 236 303M224 324 246 364 220 344" />
      </g>
    </>}
    {plate('armor:feet', <>
      <path d="M85 301 122 312 115 355 124 404 121 428 74 436 52 427 93 402 82 352Z" />
      <path d="M78 306 106 327 136 302 114 361 108 397 97 390Z" />
      <path className="eq-shine" d="M84 321 104 335 102 388Z" />
      <path className="eq-facet" d="M104 335 128 314 108 374Z" />
      <path d="M71 415 89 400 102 410 123 400 127 421 97 415 79 427 53 426 39 420Z" />
      <path d="M158 309 198 287 202 337 224 397 254 414 271 413 260 429 210 436 198 407 188 374Z" />
      <path d="M164 312 182 322 205 292 201 337 218 383 210 406 196 378Z" />
      <path className="eq-facet" d="M182 331 202 303 196 340 211 387 207 396 193 349Z" />
      <path className="eq-shine" d="M171 323 181 328 207 393 194 370Z" />
      <path className="eq-line" d="M88 346 106 359 114 345M91 359 103 373 113 361M173 342 193 351 202 334M181 356 197 364 206 351M206 391 223 407 240 408 233 420 262 425M198 408 225 428" />
      <path className="eq-rune" d="M90 335 96 361M178 331 190 359" />
    </>)}
    {plate('armor:lower', <>
      <path d="M102 207 177 199 201 277 197 309 165 322 138 263 121 318 87 306 84 262Z" />
      <path className="eq-facet" d="M142 220 164 311 139 250 119 298 125 249 99 235Z" />
      <path d="M78 267 101 276 126 267 121 300 101 329 81 308Z" />
      <path d="M148 274 179 282 204 256 198 300 181 329 159 310Z" />
      <path className="eq-shine" d="M81 273 98 282 101 320 86 299ZM153 281 175 289 180 319 164 305Z" />
      <path className="eq-line" d="M81 285 99 297 125 282M84 296 100 307 121 295M154 286 181 301 201 278M158 299 180 311 199 294" />
      <path d="M108 192 179 196 209 225 227 272 197 254 202 274 166 247 170 266 144 250 118 306 112 258 85 273Z" />
      <path className="eq-facet" d="M146 222 177 250 168 235 211 263 185 232 211 230 217 261 195 249 198 265 162 238 166 258 141 242 119 298Z" />
      <path className="eq-gold" d="M112 222 91 266 118 246 117 271 143 231 165 246M160 222 186 238 178 220 209 236" />
      <path className="eq-shine" d="M120 211 149 221 119 263Z" />
    </>)}
    {plate('armor:inner', <>
      <path d="M122 76 164 76 189 125 171 188 178 200 132 223 101 188 97 128Z" />
      <path className="eq-facet" d="M135 164 182 137 173 184 131 201Z" />
      <path className="eq-line" d="M97 134 127 169 184 142M99 151 127 180 181 153M100 166 130 192 177 167M105 179 130 204 175 180" />
    </>)}
    {plate('armor:arms', <>
      <path d="M82 102 106 111 94 164 67 217 43 212 65 160Z" />
      <path d="M53 154 75 168 104 154 84 191 70 217 39 204Z" />
      <path d="M171 97 213 105 229 165 228 223 205 234 185 170Z" />
      <path d="M184 151 205 167 235 138 228 185 236 218 198 229Z" />
      <path className="eq-shine" d="M56 160 69 172 46 204 42 202ZM191 164 201 176 214 221 201 223Z" />
      <path className="eq-line" d="M51 172 65 184 89 172M46 185 60 195 82 185M194 175 211 187 230 166M197 189 215 201 232 182M198 205 216 215 233 201" />
      <path className="eq-rune" d="M54 201 63 188M218 205 227 196" />
    </>)}
    {plate('armor:upper', <>
      <path d="M98 93 129 77 165 73 199 104 181 144 127 172 94 143 87 117Z" />
      <path d="M91 105 108 95 129 112 171 85 187 110 165 130 128 151 108 133Z" />
      <path className="eq-shine" d="M91 108 111 99 125 113 126 137 107 121ZM134 113 166 92 184 105 156 110 132 131Z" />
      <path className="eq-facet" d="M127 154 187 111 178 144 129 168Z" />
      <path className="eq-line" d="M92 126 128 150 178 128M98 139 127 161 181 138" />
      <path d="M126 123 143 109 175 100 155 117 169 112 137 141 124 160 118 138 100 116Z" />
      <path className="eq-gold" d="M107 122 125 138 157 119M110 100 130 111 156 94" />
      <Jewel x={127} y={132} />
    </>)}
    {plate('armor:shoulder', style?.shoulder ?? <>
      <path d="M73 94 91 69 115 79 105 120 93 141 78 119 51 140Z" />
      <path d="M69 103 55 58 83 78 91 106 98 115 96 127Z" />
      <path className="eq-shine" d="M57 62 79 81 78 100Z" />
      <path className="eq-line" d="M59 126 68 100 82 108 61 132M82 84 91 91 106 84" />
      <path d="M166 102 182 65 242 22 227 63 257 45 226 93 208 116 229 149 197 134Z" />
      <path d="M172 104 218 56 284 15 262 54 299 28 274 91 298 67 262 159 294 125 253 209 282 178 245 257 233 184 213 148Z" />
      <path className="eq-facet" d="M201 99 281 26 247 83 292 47 253 123 287 90 246 181 276 154 249 203 228 141Z" />
      <path className="eq-shine" d="M193 99 222 59 279 23 227 77 210 106ZM218 102 295 34 242 106 292 73 245 142Z" />
      <path d="M177 103 221 72 263 66 224 95 253 93 211 118 237 134 205 129Z" />
      <path className="eq-rune" d="M203 88 231 57 266 35M219 131 239 155 278 110M234 162 245 194 270 164M246 237 264 206" />
      <path d="M159 81 202 66 222 96 229 138 199 119 183 132 168 108Z" />
      <path className="eq-line" d="M161 92 197 74 220 114 197 94 181 122M172 100 199 85" />
      <Jewel x={191} y={97} size={1.12} />
    </>)}
    {plate('armor:belt', <>
      <path d="M99 180 129 196 178 171 189 198 133 223 96 206Z" />
      <path d="M107 186 118 193 112 212 98 209ZM150 188 173 177 182 195 156 207Z" />
      <path className="eq-gold" d="M107 204 136 216 181 193M154 195 173 187" />
      <Jewel x={132} y={206} size={1.25} />
    </>)}
    {!style && <g pointerEvents="none">
      <path d="M35 136Q58 159 93 123T142 89Q84 84 69 121L72 107Q55 132 35 130Z" fill="var(--eq-flare)" />
      <path d="M34 128Q61 103 49 78T64 12Q36 34 39 63L34 50Q30 79 43 92T30 123Z" fill="var(--eq-aura)" />
    </g>}
    {plate('weapon:main', style?.main ?? <g transform="translate(55 219) rotate(-7)">
      <path d="M-5-133H5V184L10 196 0 231-10 196-5 184Z" />
      <path className="eq-gold" d="M0-111V-22M0 27V183M-7 194 0 216 7 194" />
      <path d="M0-215 15-138 27-164 22-117 8-83 0-65-8-83-22-117-27-164-15-138Z" />
      <path className="eq-shine" d="M0-210V-101L-12-139Z" />
      <path className="eq-facet" d="M0-186 14-132 24-150 19-120 3-88Z" />
      <path d="M0-155 10-94 26-112 12-66 0-54-12-66-26-112-10-94Z" />
      <path className="eq-rune" d="M0-187V-72M-21-144-15-109-8-99M21-144 15-109 8-99M-13-72 0-60 13-72" />
      <Jewel x={0} y={-88} size={1.16} />
      <path className="eq-line" d="M-5-50 5-45M-5-39 5-34M-5 43 5 48M-5 54 5 59" />
    </g>)}
    {plate('weapon:off1', style?.off ?? <>
      <path d="M206 221 238 208 257 237 253 265 285 341 251 306 238 278 255 323 215 276 214 253Z" />
      <path className="eq-shine" d="M242 229 253 248 250 264 275 325 244 276Z" />
      <path className="eq-facet" d="M225 242 241 252 251 293 228 262Z" />
      <path className="eq-rune" d="M237 223 247 246 238 264 257 280 266 308" />
    </>)}
    {plate('armor:hands', <><Gauntlet x={54} y={218} turn={-7} /><Gauntlet x={219} y={234} turn={-25} /></>)}
    {plate('armor:head', style?.head ?? <>
      <path d="M125 29 159 21 178 43 166 80 133 101 110 70Z" />
      <path d="M97 59 117 51 126 30 153 17 178 32 151 55 116 68Z" />
      <path d="M114 51 88 26 102 48 112 56ZM121 44 105 5 125 23 132 39Z" />
      <path className="eq-shine" d="M106 59 140 37 167 32 145 49Z" />
      <path d="M137 48 161 31 205 7 182 39 209 31 162 64 191 53 166 80 147 90Z" />
      <path className="eq-facet" d="M147 52 181 36 201 15 177 42 186 40 153 66 181 59 160 78Z" />
      <path className="eq-gold" d="M149 51 168 38 190 22M129 34 151 23" />
      <path className="eq-shadow" d="M111 61 153 47 137 72 112 75Z" />
      <path className="eq-eye" d="M117 65 140 56 133 65Z" />
      <path d="M109 71 133 68 158 50 150 82 126 98 111 86Z" />
      <path className="eq-line" d="M114 77 142 70 124 90M117 84 145 76" />
      <path className="eq-bright" d="M115 75 115 84 122 73 125 81 132 71Z" />
      <Jewel x={157} y={53} size={.73} />
    </>)}
  </>;
}

export function Vanguard(props: LookArtProps) {
  if (props.look === 'paladin') return <Paladin {...props} />;
  if (props.look === 'berserker') return <Berserker {...props} />;
  return <Lancer {...props} />;
}
