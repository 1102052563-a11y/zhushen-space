import type { LookArtProps } from './types';
import { arcaneStyle, Gem, Star } from './ArcaneStyles';

// 造型改变部件轮廓，装备槽位和状态保持不变。
function Gauntlet({ x, y, tilt = 0 }: { x: number; y: number; tilt?: number }) {
  return <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
    <path d="M-11-15 7-15 13-6 11 6 2 14-12 11-16 4-15-8Z"/>
    <path className="eq-facet" d="M-14 4 7 6 11-3 9 6 2 13-10 10Z"/>
    <path className="eq-line" d="M-14-4-3-2M-14 1-4 3M-13 6-4 8"/>
    <path d="M8-13 0-15-10-6-7-2 1-5 4 2 11 4 12-6Z"/>
    <path className="eq-shine" d="M-6-9 1-14 8-11-1-10-9-5Z"/>
  </g>;
}

function WarBoot() {
  return <>
    <path d="M106 295 124 305 144 291 133 352 121 399 126 423 75 435 65 431 71 420 100 401 105 365Z"/>
    <path d="M100 288 120 306 147 290 137 334 120 391 107 401 103 341Z"/>
    <path className="eq-shine" d="M103 295 118 310 110 390 106 359Z"/>
    <path className="eq-facet" d="M120 314 145 295 134 329 119 386 115 395Z"/>
    <path className="eq-gold" d="M104 303 120 317 142 304M106 328 118 340 133 330M105 381 113 391 123 380M66 429 79 430 123 419"/>
    <path d="M100 396 112 404 123 394 124 412 103 417 88 408Z"/>
    <path className="eq-line" d="M81 414 95 422 119 416"/>
    <Gem x={119} y={322} r={4}/>
  </>;
}

function RobeBoot() {
  return <>
    <path d="M132 362 109 366 107 402 84 421 77 434 96 436 131 426 128 405 138 375Z"/>
    <path d="M104 392 118 401 133 391 129 408 115 417 100 409Z"/>
    <path className="eq-facet" d="M117 403 131 395 128 413 95 433 125 423Z"/>
    <path className="eq-shine" d="M86 421 101 408 108 418 81 430Z"/>
    <path className="eq-gold" d="M103 400 115 410 130 399M80 430 97 431 128 422M88 417 103 424"/>
  </>;
}

function Mage({ plate, pair, variant }: LookArtProps) {
  const style = arcaneStyle('mage', variant, pair);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style.cape ?? <>
        <path d="M112 102C66 137 128 230 46 354L76 338 53 390 115 374 159 413 238 377 281 384C202 267 244 133 191 93Z"/>
        <path className="eq-line" d="M118 156Q100 279 69 364L113 338M201 137Q214 290 257 369L210 355"/>
      </>}
    </g>
    {plate('armor:feet', pair(<RobeBoot/>))}
    {plate('armor:lower', <>
      <path d="M121 182Q105 299 69 389L126 394 161 407 189 388 249 378Q196 276 186 185Z"/>
      <path className="eq-facet" d="M152 192 96 379 141 352 158 400 205 341 239 374 184 204Z"/>
      <path d="M124 185Q139 279 97 367L133 350 155 401 177 365 199 381Q176 252 184 185Z"/>
      <path className="eq-line" d="M140 236 128 333 115 348M167 223 182 348 175 340M155 386V242"/>
      <path d="M124 182Q105 292 59 378L88 390Q135 357 158 199ZM184 187Q210 322 265 364L220 386Q169 312 165 204Z"/>
      <path className="eq-shine" d="M131 200Q112 295 69 373L88 384Q122 315 143 200ZM174 211Q199 316 242 368L218 375Q182 308 174 211Z"/>
      <path className="eq-gold" d="M144 199Q112 308 81 376L67 373M177 202Q201 323 224 376L252 364M110 343 132 333 155 379 177 341 192 361"/>
      <path className="eq-rune" d="M117 302 106 325 102 312 117 302 114 319 91 350 89 364M199 311 212 332 212 314 199 311 204 332 225 356"/>
      <Star x={155} y={318} size={1.4}/>
      <Gem x={155} y={357}/>
      {style.train}
    </>)}
    {plate('armor:inner', <>
      <path d="M137 74 107 106 124 161 118 191 153 210 189 189 183 157 201 103 175 75Z"/>
      <path className="eq-facet" d="M156 123 184 115 172 191 149 185Z"/>
      <path className="eq-gold" d="M138 138 163 183M140 153 171 169M140 170 172 151M150 184 171 139"/>
    </>)}
    {plate('armor:arms', <>
      <path d="M108 106 78 131Q83 168 41 166L49 199Q54 249 59 284L75 260 79 294Q106 225 119 139Z"/>
      <path className="eq-shine" d="M93 124Q97 172 58 176L71 218 83 179Z"/>
      <path className="eq-facet" d="M72 188 61 269 77 250 79 286 104 188 87 213Z"/>
      <path d="M49 156 83 174 64 211 44 192Z"/>
      <path className="eq-gold" d="M49 160 76 177 61 205M66 196 62 260 93 216 83 218 102 163"/>
      <path d="M202 113 222 141 226 178 250 155 265 177 248 218 256 273 231 238 216 261 195 199 182 144Z"/>
      <path className="eq-facet" d="M216 198 239 213 250 176 245 211 253 260 231 234 218 254Z"/>
      <path className="eq-shine" d="M201 141 219 177 214 197 193 143Z"/>
      <path d="M240 160 263 183 247 209 222 184Z"/>
      <path className="eq-gold" d="M239 168 258 184 247 203M199 163 210 205 209 193 221 242 230 227 250 255"/>
    </>)}
    {plate('armor:upper', <>
      <path d="M113 90 152 104 191 89 212 121 180 169 184 194 165 181 156 126 134 195 119 190 124 162 96 119Z"/>
      <path d="M109 94 98 71 154 101 213 74 201 111 170 132 154 159 128 134Z"/>
      <path className="eq-shine" d="M108 81 151 104 151 145 137 119 111 102Z"/>
      <path className="eq-facet" d="M156 108 204 82 191 110 168 126 154 155Z"/>
      <path className="eq-gold" d="M109 85 154 112 203 84M109 104 135 123 154 150 174 125 201 101"/>
      <Gem x={154} y={124} r={11}/>
    </>)}
    {plate('armor:shoulder', style.shoulder ?? pair(<>
      <path d="M112 89Q92 88 79 114L65 124 86 135 112 128 121 114Z"/>
      <path d="M111 86 118 102 102 120 75 113 92 95Z"/>
      <path className="eq-shine" d="M107 89 91 103 80 113 108 108 115 101Z"/>
      <path className="eq-gold" d="M73 123 89 130 108 122 119 110M95 126V147"/>
      <Gem x={95} y={148} r={4}/>
    </>))}
    {plate('armor:belt', <>
      <path d="M116 176 157 191 190 173 196 195 158 210 113 197Z"/>
      <path className="eq-gold" d="M117 183 158 199 193 181M184 200Q157 252 121 198M188 200Q177 247 139 229"/>
      <path d="M155 182 174 195 158 218 136 198Z"/>
      <Gem x={156} y={199} r={10}/>
    </>)}
    {plate('armor:head', style.head ?? <>
      <path d="M124 49Q115 78 134 108L140 96 153 103 166 93 177 103 186 82 182 44Z"/>
      <path className="eq-ink" d="M132 63Q135 92 154 98 177 88 176 60Z"/>
      <path className="eq-eye" d="M138 76 150 79 145 81ZM170 74 158 79 164 80Z"/>
      <path d="M94 62Q106 53 121 34 145 7 178 15L209 7 190 17 182 32 167 37 190 56 198 66Z"/>
      <path className="eq-facet" d="M148 15 185 14 168 23 157 35 188 56 134 64 158 46 146 34 154 23Z"/>
      <path className="eq-shine" d="M117 46 137 24 157 18 143 34 156 45Z"/>
      <path d="M108 49Q156 55 181 42L191 55Q154 70 96 64Z"/>
      <path className="eq-gold" d="M108 50Q152 60 182 44M121 39 134 28 141 31 152 21 161 22M209 7 212 32"/>
      <Star x={212} y={34} size={.72}/>
      <path d="M56 59Q103 56 134 59 183 58 244 42 230 63 188 71 102 82 56 59Z"/>
      <path className="eq-shine" d="M58 59Q167 67 242 43 197 68 105 67Z"/>
      <path className="eq-gold" d="M66 62Q144 82 235 49"/>
      <Gem x={145} y={59} r={8}/>
    </>)}
    {plate('weapon:main', style.main ?? <g transform="translate(50 177) rotate(-6)">
      <path d="M-3-66-5-89 1-83 5-90 3-55 4 180 0 239-4 204Z"/>
      <path className="eq-gold" d="M0-72V212M-6 19 7 23-5 30 7 35M-4 160 5 165-5 170 5 175"/>
      <path d="M18-123Q-31-111 4-82L19-94Q14-77 0-65-34-84-26-109-16-135 18-123Z"/>
      <path className="eq-shine" d="M16-123Q-29-114-12-82-42-123 16-123Z"/>
      <path className="eq-gold" d="M-17-88-17-56M-22-98-23-65"/>
      <Gem x={-17} y={-53} r={4}/>
      <Star x={6} y={-103} size={1.2}/>
      <Gem x={0} y={-69} r={7}/>
      <Gem x={0} y={197} r={5}/>
    </g>)}
    {plate('armor:hands', <>
      <Gauntlet x={50} y={177} tilt={-8}/>
      <Gauntlet x={246} y={164} tilt={32}/>
    </>)}
    {plate('weapon:off1', style.off ?? <g transform="translate(260 137) rotate(-11)">
      <path d="M-42-29-12-27 0-18 24-29 41-26 30 10 5 19-6 20-34 10Z"/>
      <path d="M-34-34Q-13-34 0-20 10-32 34-34L29 4Q10 5 1 15-13 5-29 4Z"/>
      <path className="eq-shine" d="M-34-33Q-14-33-1-20L0 13Q-15 4-28 3Z"/>
      <path className="eq-gold" d="M0-19V13M-29-25-6-16M-26-17-7-9M-24-10-6-3M-22-3-10 1M12-6 21-20 25-8Z"/>
      <path className="eq-rune" d="M-18-47Q0-37 28-50M-3-62 3-42 12-67 17-46"/>
      <Gem x={0} y={17} r={4}/>
    </g>)}
  </>;
}

function Spellblade({ plate, pair, variant }: LookArtProps) {
  const style = arcaneStyle('spellblade', variant, pair);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style.cape ?? <>
        <path d="M183 80Q234 83 239 56T304 30L273 45 300 41Q286 53 262 59C228 67 269 97 183 119L221 95Z"/>
        <path d="M172 91Q202 99 249 75T300 95Q276 80 257 107L258 95Q229 119 200 121L236 104Z"/>
        <path className="eq-rune" d="M194 87Q237 83 246 59T294 33M223 101Q282 66 293 89"/>
        <path d="M187 94C239 168 181 253 291 351L244 337 257 363 216 333 184 386 146 268Z"/>
        <path className="eq-gold" d="M199 136Q203 278 277 342L236 328 245 350 212 326"/>
      </>}
    </g>
    {plate('armor:lower', <>
      {pair(<>
        <path d="M154 190 115 185 94 246 105 335 132 336 154 249Z"/>
        <path d="M106 238 147 258 129 305 113 294Z"/>
        <path className="eq-shine" d="M113 259 132 265 115 286Z"/>
        <path className="eq-line" d="M107 258 134 283M109 270 131 291"/>
      </>)}
      <path d="M109 185 89 221 78 287 125 270 168 200Z"/>
      <path className="eq-facet" d="M85 274 119 214 156 205 119 266Z"/>
      <path d="M136 197 199 183 217 252 243 302 206 298 218 323 174 294Z"/>
      <path className="eq-shine" d="M163 209 191 197 220 285 195 253 205 283Z"/>
      <path className="eq-gold" d="M111 204 89 269 117 255M146 208 178 291 210 313 195 285 234 297 219 271"/>
      <path className="eq-rune" d="M176 228 192 265 181 258 191 282M107 231 102 251 117 240Z"/>
      {style.train}
    </>)}
    {plate('armor:feet', pair(<WarBoot/>))}
    {plate('armor:inner', <>
      <path d="M131 65 94 94 113 157 120 193 189 200 192 156 209 94 173 65Z"/>
      <path className="eq-facet" d="M115 146 187 173 188 195 123 191Z"/>
      <path className="eq-line" d="M114 153 162 171 192 155M118 166 162 183 190 169"/>
    </>)}
    {plate('armor:arms', <>
      <path d="M92 108 74 130 56 181 50 226 73 243 93 177 112 139Z"/>
      <path d="M56 155 71 174 93 161 87 204 70 234 46 218Z"/>
      <path className="eq-shine" d="M56 160 67 178 51 216Z"/>
      <path className="eq-gold" d="M53 192 64 202 87 181M50 207 65 218 82 203"/>
      <path d="M193 118 218 113 238 176 257 198 239 227 207 187Z"/>
      <path d="M212 153 222 171 243 157 235 181 261 193 242 226 207 187Z"/>
      <path className="eq-shine" d="M213 162 221 182 238 170 222 194 210 186Z"/>
      <path className="eq-line" d="M225 204 240 184M234 215 251 193"/>
      <Gem x={68} y={186}/><Gem x={228} y={188}/>
    </>)}
    {plate('armor:upper', <>
      <path d="M126 77 148 101 179 76 208 93 202 138 166 166 107 139 89 98Z"/>
      <path d="M104 105 150 117 197 83 205 107 159 145 108 130Z"/>
      <path className="eq-shine" d="M112 110 151 120 200 90 197 107 149 134Z"/>
      <path d="M192 87 155 109 128 90 100 102 162 122 203 101Z"/>
      <path className="eq-gold" d="M104 129 162 155 200 124M118 117 140 124 161 139 184 119"/>
      <Gem x={162} y={139} r={10}/>
    </>)}
    {plate('armor:belt', <>
      <path d="M111 171 149 183 199 171 203 193 148 207 108 196Z"/>
      <path className="eq-gold" d="M113 178 152 191 197 176M110 187 153 200 202 185M187 199 204 233 221 217"/>
      <path d="M142 184 172 180 165 204 147 210 131 196Z"/>
      <Gem x={151} y={195} r={9}/>
    </>)}
    {plate('armor:shoulder', style.shoulder ?? <>
      <path d="M110 79 73 91 62 128 99 137 121 109Z"/>
      <path d="M115 73 76 87 59 67 65 99 51 116 90 115 103 130 123 109Z"/>
      <path className="eq-shine" d="M64 77 75 92 115 75 88 103 56 114 69 99Z"/>
      <path d="M90 108 83 68 114 91 104 112Z"/>
      <path className="eq-gold" d="M67 122 96 126 106 135M90 83 100 110 112 105"/>
      <path d="M184 86 213 90 220 114 195 127 174 103Z"/>
      <path className="eq-line" d="M188 95 197 116 219 104"/>
    </>)}
    {plate('armor:head', style.head ?? <>
      <path d="M119 50 139 16 170 14 191 41 181 70 151 96 126 74Z"/>
      <path className="eq-ink" d="M124 39 152 56 185 33 167 65 145 76 125 62Z"/>
      <path className="eq-eye" d="M128 47 148 56 140 57ZM156 56 176 45 166 56Z"/>
      <path d="M124 38 111 12 142 33 154 6 161 35 190 12 176 45 151 62Z"/>
      <path className="eq-shine" d="M116 18 141 37 153 12 149 54Z"/>
      <path d="M130 61 150 66 176 58 169 80 202 68 184 99 156 109 125 96 106 70Z"/>
      <path className="eq-gold" d="M119 30 149 56 183 23M118 81 145 93 182 80M128 92 155 102 181 96"/>
      <Gem x={152} y={37} r={7}/>
    </>)}
    {plate('weapon:main', style.main ?? <g transform="translate(60 240) rotate(12)">
      <path d="M-3-42-10-51 0-60 10-51 4-42 4 30H-4Z"/>
      <path d="M-16 26-19 69-11 61-9 157 0 194 15 146 21 33 11 17Z"/>
      <path className="eq-shine" d="M-17 65-15 30 1 26 0 190-7 149-9 53Z"/>
      <path className="eq-rune" strokeWidth="2" d="M1 36 6 65-4 90 3 122 1 163M7 87 5 101 3 98"/>
      <path d="M-34-1-12 14 0 4 12 14 34-1 28 27 10 30 0 53-13 27-30 20Z"/>
      <path className="eq-gold" d="M-30 5-20 19-8 23 0 42 8 24 24 21 30 7"/>
      <Gem x={0} y={23} r={10}/>
    </g>)}
    {plate('armor:hands', <>
      <Gauntlet x={59} y={239} tilt={17}/>
      <path d="M232 214 244 196 250 198 247 181 253 187 258 196 269 189 278 173 280 191 270 203 290 194 282 208 262 219 245 224Z"/>
      <path className="eq-gold" d="M244 216 262 210 279 197M244 213 252 200 262 202"/>
    </>)}
    {plate('weapon:off1', style.off ?? <g transform="translate(262 147)">
      <circle r="38" fillOpacity=".74" strokeWidth="2"/>
      <circle className="eq-rune" r="34" strokeDasharray="2 3 8 2" strokeWidth="3"/>
      <path className="eq-gold" d="M0-33 29 16H-29ZM0 33-29-16H29Z"/>
      <circle r="17"/>
      <Star x={0} y={0} size={1.3}/>
    </g>)}
  </>;
}

function Oracle({ plate, pair, variant }: LookArtProps) {
  const style = arcaneStyle('oracle', variant, pair);
  return <>
    <g pointerEvents="none" className="eq-cloak">
      {style.cape ?? <>
        {pair(<>
          <path d="M130 91C76 124 54 59 29 18Q10 75 70 112L28 76Q22 107 69 133L40 120Q48 155 98 158Z"/>
          <path className="eq-shine" d="M29 21Q31 64 75 111 27 81 29 21M32 87Q55 116 74 125 48 117 32 87Z"/>
          <path className="eq-gold" d="M31 31Q36 74 87 110M34 88Q57 118 80 124M48 128Q63 144 82 144"/>
          <path d="M116 139Q104 342 33 373L86 362 54 398Q126 378 137 316Z"/>
          <path className="eq-rune" d="M109 287Q79 362 54 367M119 304Q92 361 70 388"/>
        </>)}
      </>}
    </g>
    {plate('armor:feet', pair(<RobeBoot/>))}
    {plate('armor:lower', <>
      <path d="M122 181C138 253 96 311 76 381L111 376 154 412 197 376 232 381C212 311 170 253 186 181Z"/>
      {pair(<>
        <path className="eq-facet" d="M126 201Q153 266 82 377L110 366 127 369 144 271 142 220Z"/>
        <path d="M117 188Q118 253 79 321L93 337 80 376 114 350 128 356 148 210Z"/>
        <path className="eq-shine" d="M123 201Q135 257 91 329L101 335 132 255 136 206Z"/>
        <path d="M128 201 136 292 121 375 132 403 141 377 148 212Z"/>
        <path className="eq-gold" d="M112 246 98 311 112 299 101 336M136 226 142 297 130 377 132 393M109 369 154 402"/>
        <Gem x={102} y={315} r={5}/>
      </>)}
      <path className="eq-gold" d="M154 213V374M142 344H166M140 314 154 332 168 314"/>
      <Star x={154} y={279} size={1.7}/>
      {style.train}
    </>)}
    {plate('armor:inner', <>
      <path d="M128 76 111 101 122 192 154 221 186 192 197 101 180 76Z"/>
      {pair(<>
        <path className="eq-shine" d="M121 115 153 99V214L125 188Z"/>
        <path className="eq-gold" d="M127 146 154 172M125 160 154 182M137 152 147 135"/>
      </>)}
      <Gem x={154} y={144} r={10}/>
    </>)}
    {plate('armor:arms', pair(<>
      <path d="M95 109 78 129 72 166 47 175 51 205 73 226 54 269 97 239 112 200 113 132Z"/>
      <path className="eq-facet" d="M70 174 93 184 90 201 96 230 60 262 78 218Z"/>
      <path className="eq-shine" d="M80 150 96 125 95 162 103 191 99 210 78 168Z"/>
      <path d="M66 162 89 189 68 219 46 204 40 177Z"/>
      <path className="eq-gold" d="M65 169 84 189 63 214M95 143 105 204 73 246 78 226"/>
      <Gem x={67} y={191}/>
    </>))}
    {plate('armor:upper', <>
      <path d="M131 80 154 127 177 80 202 101 186 186 164 165 169 132 154 118 139 132 144 165 122 186 106 101Z"/>
      {pair(<>
        <path d="M127 72 154 109V129L119 115 102 84Z"/>
        <path className="eq-shine" d="M119 85 151 109 137 113 106 86Z"/>
        <path className="eq-gold" d="M113 100 152 119M128 123 122 154 128 169 136 158 131 132"/>
      </>)}
      <Star x={154} y={112} size={1.25}/>
    </>)}
    {plate('armor:shoulder', style.shoulder ?? pair(<>
      <path d="M117 90 96 100 66 96 74 124 108 143 120 111Z"/>
      <path d="M122 95 99 97 77 91 53 59 57 102 94 127 68 119 88 142 110 135Z"/>
      <path className="eq-shine" d="M56 69 81 101 116 99 95 115 61 99Z"/>
      <path className="eq-gold" d="M57 82 69 102 99 116 114 109M84 126 93 136 110 130"/>
      <path className="eq-rune" d="M82 138V162M91 143V155"/>
      <Gem x={102} y={108} r={6}/>
    </>))}
    {plate('armor:belt', <>
      <path d="M116 177 154 190 192 177 196 198 154 212 112 198Z"/>
      {pair(<>
        <path d="M114 182 132 189 146 183 154 202 131 200Z"/>
        <path className="eq-gold" d="M117 197Q116 233 154 207M118 195Q104 225 107 244"/>
        <Gem x={107} y={246} r={4}/>
      </>)}
      <Gem x={154} y={199} r={13}/>
    </>)}
    {plate('armor:head', style.head ?? <>
      <path d="M124 52Q99 63 120 86L113 102 132 99 147 87H161L176 99 196 102 188 86Q209 63 184 52Z"/>
      <path className="eq-ink" d="M129 51 154 43 179 51 170 82 154 94 138 82Z"/>
      {pair(<>
        <path d="M154 65 125 54 108 16 131 37 137 15 154 39Z"/>
        <path className="eq-shine" d="M112 23 139 47 154 58 128 51Z"/>
        <path className="eq-gold" d="M123 42 154 58M126 55 122 77 129 90M139 77 150 84"/>
        <path className="eq-eye" d="M134 63 151 66 144 69Z"/>
      </>)}
      <path d="M154 6 165 37 154 72 143 37Z"/>
      <Gem x={154} y={40} r={10}/>
    </>)}
    {plate('weapon:main', style.main ?? <g transform="translate(42 187)">
      <path d="M-5-109H5L3 198 0 237-4 191Z"/>
      <path className="eq-gold" d="M0-89V210M-7 20 0 37 7 20M-7-20 0-37 7-20"/>
      <path d="M0-144 13-121 33-122 27-102 13-90 0-67-13-90-27-102-33-122-13-121Z"/>
      <circle cy="-110" r="21" className="eq-ink"/>
      <circle cy="-110" r="19" className="eq-gold"/>
      <Star x={0} y={-110} size={1.6}/>
      <Gem x={0} y={-72} r={6}/>
      <Gem x={0} y={177} r={5}/>
    </g>)}
    {plate('weapon:off1', style.off ?? <g transform="translate(267 262)">
      <path className="eq-gold" d="M-19-27-6-72 17-27M0 29V66M-14 20V48M14 20V48"/>
      <path d="M0-53 28-22 22-20 18 23 0 45-18 23-22-20-28-22Z"/>
      <path className="eq-ink" d="M0-31 15-17 12 20 0 28-12 20-15-17Z"/>
      <path className="eq-gold" d="M-23-23 0-38 23-23M-18 17 0 33 18 17"/>
      <Star x={0} y={-3} size={1.3}/>
      <Gem x={0} y={66} r={5}/>
    </g>)}
    {plate('armor:hands', pair(<Gauntlet x={44} y={187} tilt={-15}/>))}
  </>;
}

function Summoner({ plate, pair, variant }: LookArtProps) {
  const style = arcaneStyle('summoner', variant, pair);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style.cape ?? <>
        <path d="M111 84Q83 124 84 220L53 300 72 284 25 352 76 340 59 358 154 395 249 358 230 337 278 352 244 307 261 310 224 220Q225 132 194 84Z"/>
        {pair(<>
          <path className="eq-gold" d="M99 160Q101 277 48 338L84 319 75 352M83 290 67 304"/>
          <path className="eq-rune" d="M86 263Q89 313 46 362T51 394L37 383"/>
        </>)}
      </>}
    </g>
    {plate('armor:feet', pair(<RobeBoot/>))}
    {plate('armor:lower', <>
      <path d="M116 178 99 364 108 395 130 387 154 262 178 387 200 395 209 364 192 178Z"/>
      {pair(<>
        <path className="eq-line" d="M101 345 138 352 110 369 132 375M112 358 130 365"/>
        <path d="M117 183Q93 273 62 367L113 328 93 374 143 341 154 198Z"/>
        <path className="eq-facet" d="M129 239 89 335 123 312 107 357 138 336Z"/>
        <path className="eq-shine" d="M116 203 128 231 81 341 84 312Z"/>
        <path className="eq-gold" d="M114 235 77 345 120 315 105 356 135 339M99 294 112 278 107 299 97 307Z"/>
      </>)}
      <path d="M132 191 179 191 169 263 185 326 158 399 122 320 138 271Z"/>
      <path className="eq-facet" d="M155 218V378L180 325 165 264 174 220Z"/>
      <path className="eq-gold" d="M140 224 148 273 134 321 157 383 177 326 161 268 173 224M129 314 156 341 182 315"/>
      <path className="eq-rune" d="M155 236 146 264 155 286 163 264ZM147 290 138 311 156 297 174 311 166 290"/>
      <Gem x={156} y={319} r={10}/>
      {style.train}
    </>)}
    {plate('armor:inner', <>
      <path d="M129 78 99 117 123 157 116 199 192 199 185 157 209 117 179 78Z"/>
      <path className="eq-facet" d="M123 136 186 149 164 189 137 168Z"/>
      {pair(<path className="eq-gold" d="M126 147 144 158 154 178M119 167 131 180 147 185"/>)}
    </>)}
    {plate('armor:arms', pair(<>
      <path d="M98 123 69 145 58 185 38 150 21 160 42 216 30 266 58 245 53 284 91 226 111 139Z"/>
      <path className="eq-facet" d="M58 202 88 176 86 222 59 269 64 235 35 258Z"/>
      <path className="eq-shine" d="M93 140 78 198 60 213 71 157Z"/>
      <path d="M30 144 61 179 62 207 36 195 15 160Z"/>
      <path className="eq-gold" d="M22 164 37 183 53 187M94 197 62 256 68 226 39 250"/>
      <Gem x={41} y={176}/>
    </>))}
    {plate('armor:upper', <>
      <path d="M103 92 141 75 171 75 205 92 188 149 173 166 153 143 131 162 112 145Z"/>
      {pair(<>
        <path d="M154 108 124 82 97 102 120 130 126 114 138 149 141 124 154 138Z"/>
        <path className="eq-shine" d="M108 99 123 88 152 110 132 112 116 105 120 120Z"/>
        <path className="eq-gold" d="M114 125Q118 174 154 148M107 117Q111 153 154 161"/>
      </>)}
      <path d="M131 105 154 116 177 105 164 139 154 157 144 139Z"/>
      <Gem x={154} y={130} r={11}/>
    </>)}
    {plate('armor:shoulder', style.shoulder ?? pair(<>
      <path d="M111 91 81 99 57 145 82 131 78 160 112 124Z"/>
      <path d="M114 79 87 88 63 75 71 101 57 123 86 115 81 130 115 111 123 93Z"/>
      <path className="eq-shine" d="M71 84 86 92 111 83 118 91 81 106 65 116 79 100Z"/>
      <path className="eq-gold" d="M68 82 85 99 118 86M69 130 87 123 87 144 93 127"/>
      <Gem x={96} y={106} r={7}/>
    </>))}
    {plate('armor:belt', <>
      <path d="M118 176 154 189 190 176 201 204 154 218 107 204Z"/>
      {pair(<>
        <path className="eq-gold" d="M119 186 154 198M113 196 154 206M115 204Q95 217 108 250L113 237M110 201Q106 231 151 216"/>
        <Gem x={126} y={195} r={5}/>
        <Gem x={108} y={245} r={5}/>
      </>)}
      <path d="M139 180 154 188 169 180 172 202 154 222 136 202Z"/>
      <Gem x={154} y={202} r={10}/>
    </>)}
    {plate('armor:head', style.head ?? <>
      <path d="M114 62Q107 24 154 22 201 24 194 62L209 77 183 74 198 93 175 88 179 105 154 91 129 105 133 88 110 93 125 74 99 77Z"/>
      {pair(<>
        <path d="M134 64C91 65 77 29 115 6Q97 43 145 39L136 18 154 29V83Z"/>
        <path className="eq-shine" d="M109 13Q79 55 137 52L134 60C104 57 81 37 109 13Z"/>
        <path className="eq-gold" d="M102 19 112 25M95 29 113 33M96 42 122 39M108 55 127 40"/>
      </>)}
      <path d="M124 39 154 52 184 39 178 76 164 83 154 103 144 83 130 76Z"/>
      {pair(<>
        <path className="eq-ink" d="M124 54 151 65 148 75 130 69Z"/>
        <path className="eq-eye" d="M131 60 150 67 141 68Z"/>
        <path className="eq-gold" d="M133 74 148 81 154 98M138 51 150 60"/>
      </>)}
      <Gem x={154} y={46} r={9}/>
    </>)}
    {plate('armor:hands', pair(<>
      <path d="M17 159 9 144 10 121 18 136 25 142 28 123 32 138 43 126 36 149 44 156 29 168Z"/>
      <path className="eq-gold" d="M15 138 23 149 34 146M18 150 27 158 36 155"/>
    </>))}
    {plate('weapon:main', style.main ?? <>
      <path d="M24 129C1 104 16 73 41 64L53 32 58 55 83 42 75 69 66 80 56 79 45 95 22 88Q15 101 24 129Z"/>
      <path className="eq-shine" d="M24 82Q39 63 57 63L76 47 64 71 43 68Z"/>
      <path className="eq-ink" d="M29 83 45 71 63 77 48 81 45 92Z"/>
      <path className="eq-magic" d="M36 82 49 76 44 82Z"/>
      <path className="eq-rune" d="M21 120Q-3 91 27 67L27 48 33 58 44 37M34 117Q52 110 54 93L39 101"/>
      <Star x={27} y={115} size={.8}/>
    </>)}
    {plate('weapon:off1', style.off ?? <>
      <path d="M282 127C312 96 299 26 246 45L232 30 233 54 220 67 245 83 250 98 263 85 259 61Q293 58 282 127Z"/>
      <path className="eq-shine" d="M288 105Q311 35 248 50L236 41 245 56Q300 39 288 105Z"/>
      <path className="eq-ink" d="M239 56 252 62 256 78 246 77Z"/>
      <path className="eq-magic" d="M244 62 251 67 253 74 247 72Z"/>
      <path className="eq-gold" d="M266 43 263 58M282 47 274 61M293 60 282 70M298 75 286 83"/>
      <path className="eq-rune" d="M249 98 264 114 273 97 260 107M266 33Q313 36 300 94"/>
      <Gem x={281} y={115} r={7}/>
    </>)}
  </>;
}

export function Arcane(props: LookArtProps) {
  switch (props.look) {
    case 'mage': return <Mage {...props}/>;
    case 'spellblade': return <Spellblade {...props}/>;
    case 'oracle': return <Oracle {...props}/>;
    case 'summoner': return <Summoner {...props}/>;
    default: return null;
  }
}

