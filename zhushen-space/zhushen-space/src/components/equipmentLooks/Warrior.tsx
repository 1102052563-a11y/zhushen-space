import { Arms, Helm, Mantle, Pauldron } from './WarriorStyles';
import type { LookArtProps } from './types';

export function Warrior(props: LookArtProps) {
  const { variant, plate, pair } = props;
  const blade = (key: string, length: number) => plate(key, <g transform="translate(64 241) rotate(17)">
    <path d="M-3-33-6-40 0-47 6-40 3-33 4 13H-4Z" />
    <path d={`M-10 22-6 30-4 ${length-22} 0 ${length} 5 ${length-22} 9 22Z`} />
    <path className="eq-shine" d={`M-8 22-5 30-4 ${length-22} 0 ${length} 1 25Z`} />
    <path className="eq-line" d={`M1 23v${length-38}`} />
    <path d="M-25 25-17 13-6 12 0 7 5 12 18 11 25 3 21 18 7 21 0 30-7 22-17 20Z" />
    <path className="eq-shine" d="M-18 16-6 13 0 9 7 13 18 13 5 17 0 23-6 17Z" />
  </g>);
  return <>
    {variant!==0 ? <Mantle {...props}/> : <g className="eq-cloak" pointerEvents="none">
      <path d="M106 94Q115 164 43 368L74 350 61 394 113 343 136 367 167 322 213 369 231 349 251 382 276 389Q225 225 220 94Z" />
      {pair(<>
        <path className="eq-line" d="M114 133Q117 213 60 352L83 332M118 209 76 370 106 312" />
        <path className="eq-facet" d="M100 122 79 329 118 217Z" />
        <path className="eq-gold" d="M93 210Q87 250 54 350L83 336 70 377 115 332M79 333l3-6 2 5-6 5Z"/>
      </>)}
    </g>}
    {plate('armor:lower', pair(<>
      <path d="M115 198 100 236 99 273 101 307 98 325 126 327 146 257 154 249V198Z" />
      <path d="M111 215 103 239 105 272 114 292 128 281 143 241Z" />
      <path className="eq-facet" d="M105 245 114 276 130 269 114 288 105 271Z" />
      <path className="eq-line" d="M112 252 126 260 138 247M109 263 122 273 132 266" />
      <path d="M101 284 94 299 99 319 113 326 131 310 129 293 112 302Z" />
      <path className="eq-shine" d="M96 300 101 289 111 303 113 321 99 316Z" />
      <path d="M114 195 93 245 115 259 141 219 145 202Z" />
      <path className="eq-line" d="M97 241 114 251 134 219M104 234 115 241 128 218" />
    </>))}
    {plate('armor:feet', pair(<>
      <path d="M98 310 92 327 95 364 92 400 74 414 66 426V435L81 437 120 427 118 401 128 345 126 319 112 328Z" />
      <path d="M93 320 113 333 130 316 126 359 114 399 103 406 93 395 95 366Z" />
      <path className="eq-shine" d="M96 328 111 335 103 398 96 393Z" />
      <path className="eq-facet" d="M115 335 127 324 122 357 110 395Z" />
      <path d="M67 426 80 411 94 402 110 412 116 408 120 427 81 437 66 434Z" />
      <path className="eq-line" d="M94 344 110 353 126 339M95 354 109 363 123 350M80 412 91 421 108 414M66 430 83 432 119 422" />
    </>))}
    {plate('armor:inner', <>
      <path d="M133 60 129 81 97 111 118 178 114 205 154 216 194 205 190 178 211 111 179 81 175 60Z" />
      <path className="eq-line" d="M130 79 154 93 178 79M116 159 154 175 192 159M117 168 154 184 191 168M116 178 154 194 192 178" />
      <path className="eq-facet" d="M154 172 193 152 190 191 154 204Z" />
    </>)}
    {plate('armor:arms', pair(<>
      <path d="M86 110 80 133 72 164 67 179 59 210 61 225 78 226 93 191 102 172 111 126Z" />
      <path d="M77 143 92 151 104 146 102 167 87 171 72 160Z" />
      <path d="M74 157 88 167 103 162 98 178 86 186 68 176Z" />
      <path d="M68 166 85 179 98 175 83 209 77 226 57 220Z" />
      <path className="eq-shine" d="M69 171 79 181 64 219 59 216Z" />
      <path className="eq-line" d="M64 186 82 196 92 189M61 199 78 207 85 205M59 212 79 220" />
    </>))}
    {plate('armor:upper', <>
      <path d="M111 82 135 77 154 90 173 77 197 82 213 111 193 151 154 172 115 151 95 111Z"/>
      {pair(<>
        <path d="M95 93 125 84 154 110V143L132 139 109 127Z" />
        <path className="eq-shine" d="M101 97 124 87 150 109 135 115 109 112Z" />
        <path className="eq-facet" d="M110 125 139 127 151 116 151 140 132 137Z" />
        <path className="eq-line" d="M114 132 135 145 154 150M116 142 137 154 154 160" />
        <path d="M110 86 113 69 131 75 154 93 154 107 129 92Z" />
      </>)}
      <path d="M154 96 166 113 154 140 142 113Z" />
      <path className="eq-magic" d="M154 103 159 113 154 126 149 113Z" />
    </>)}
    {plate('armor:shoulder', pair(<>
      {variant!==0 ? <Pauldron variant={variant}/> : <>
      <path d="M81 103 105 97 117 129 100 144 74 137Z" />
      <path d="M99 81 82 90 71 122 104 132 120 116 115 101Z" />
      <path d="M107 78 85 81 68 109 92 113 110 125 124 103Z" />
      <path className="eq-shine" d="M106 80 86 84 73 105 95 96 119 104Z" />
      <path className="eq-line" d="M74 107 96 103 119 110M82 119 103 127 114 119" />
      <path className="eq-gold" d="M72 108 87 85 104 82 121 103M83 97 97 88 107 94 109 103"/>
      <path d="M95 90 101 100 95 110 89 100Z" />
      <path className="eq-magic" d="M95 95 98 100 95 105 92 100Z"/>
      </>}
    </>))}
    {plate('armor:belt', <>
      <path d="M111 183 154 192 197 183 201 207 154 218 107 207Z" />
      {pair(<>
        <path d="M116 186 129 189 124 216 105 212 107 192Z"/>
        <path className="eq-line" d="M108 197 117 204 127 199M129 201 154 207" />
      </>)}
      <path d="M154 184 169 199 154 217 139 199Z"/>
      <path className="eq-bright" d="M154 191 161 199 154 208 147 199Z"/>
    </>)}
    {variant!==0 ? <Arms {...props}/> : <>
    {blade('weapon:main', 176)}
    <g transform="translate(308 0) scale(-1 1)">{blade('weapon:off1', 113)}</g>
    </>}
    {plate('armor:hands', pair(<>
      <path d="M58 215 78 223 75 234 78 241 71 251 62 255 48 246 48 231Z" />
      <path d="M60 225 74 229 70 243 58 240 51 235Z"/>
      <path className="eq-line" d="M52 240 66 248 72 245M51 244 62 251" />
      <path className="eq-shine" d="M61 227 69 230 58 238 53 235Z"/>
    </>))}
    {plate('armor:head', variant!==0 ? <Helm {...props}/> : <>
      <path d="M154 13 135 22 129 39 133 62 145 74 154 79 163 74 175 62 179 39 173 22Z" />
      {pair(<>
        <path d="M154 12 139 19 129 34 128 50 137 44 154 49Z" />
        <path className="eq-shine" d="M137 24 148 18 142 33 131 40Z" />
        <path d="M129 38 122 26 126 50 139 63 138 46Z"/>
        <path className="eq-shadow" d="M135 43 154 48 154 57 139 51Z" />
        <path className="eq-eye" d="M137 45 151 50 149 52 140 49Z" />
        <path className="eq-line" d="M142 56 145 67M147 59 150 72"/>
      </>)}
      {pair(<>
        <path d="M133 34 112 14 119 41 132 57 139 44Z"/>
        <path className="eq-gold" d="M116 23 134 42M120 34 133 48"/>
        <path className="eq-shine" d="M118 23 121 40 133 47Z"/>
      </>)}
      <path d="M154 9 148 32 154 61 160 32Z" />
      <path className="eq-bright" d="M154 13 151 32 154 45Z" />
    </>)}
  </>;
}
