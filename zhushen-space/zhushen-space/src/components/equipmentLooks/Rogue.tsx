import type { LookArtProps } from './types';
import { rogueStyle } from './RogueStyles';

// Each accessory is drawn in the grip's local coordinates. Rotate the item around
// its grip, then paint the fingers in front without covering the weapon itself.
function Grip({ x, y, angle = 0, flip = false }: { x: number; y: number; angle?: number; flip?: boolean }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${flip ? -1 : 1} 1)`}>
    <path d="M-9-16 9-14 12-2 8 11 0 16-13 8-15-3Z" />
    <path className="eq-facet" d="M-14-4-2 1-1 11 7 10 0 15-12 8Z" />
    <path d="M10-9 14-5 11 4 5 7 2 4 5-1 0-4 2-9Z" />
    <path className="eq-line" d="M-14-3-5 1 5 2M-14 2-6 6 3 7M-12 7-4 11 5 11" />
    <path className="eq-shine" d="M-10-11 1-8-2-2-12-5Z" />
  </g>;
}

function Tread({ x, y = 436, angle = 0, flip = false }: { x: number; y?: number; angle?: number; flip?: boolean }) {
  return <g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1) rotate(${angle})`}>
    <path d="M-13-116 14-119 13-72 8-36 12-29 12-9 0-5-3-9-25-1-44-1-42-10-29-18-14-36-12-58-17-91Z" />
    <path className="eq-facet" d="M13-106 0-91-1-50-9-32-4-13 11-15 9-32 6-36Z" />
    <path d="M-19-119 -3-108 18-123 14-99-2-90-17-100Z" />
    <path className="eq-shine" d="M-16-114-5-107-2-94-15-102ZM-13-91-7-80-7-44-13-37-10-54Z" />
    <path className="eq-line" d="M-14-80 13-90M-13-69 12-78M-12-58 10-66M-14-36-1-28 10-32M-23-21-7-14M-42-6-25-6-4-13 11-13" />
    <path className="eq-gold" d="M-16-103-2-96 15-108M-5-103-1-100 3-105-1-109Z" />
    <path className="eq-shine" d="M-41-9-28-16-16-14-27-9Z" />
  </g>;
}

function NightEyes() {
  return <>
    <path className="eq-ink" d="M130 51Q154 35 178 51L171 74 154 84 137 73Z" />
    <path className="eq-eye" d="M137 55 151 58 147 60 140 59ZM171 55 157 58 161 60 168 59Z" />
    <path className="eq-line" d="M136 66 154 62 172 66M143 72 154 68 166 69" />
  </>;
}

function Ranger(props: LookArtProps) {
  const { plate } = props;
  const style = rogueStyle('ranger', props);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style?.cape ?? <>
        <path d="M117 88Q81 116 83 224L54 315 85 292 72 351Q97 338 111 309L133 347 167 294 195 367 208 339 246 366 231 329 265 345Q228 281 230 176L201 92Z" />
        <path className="eq-facet" d="M96 175Q112 251 79 345L148 295 199 348 184 296 238 354Q215 268 216 144Z" />
        <path className="eq-gold" d="M211 138Q208 232 253 334L224 317 235 351 205 327M91 210 65 303 91 278" />
        <g transform="translate(203 81) rotate(27)">
          {[-14,0,14].map((a,i) => <g key={a} transform={`translate(${a} ${i===1 ? -9 : 2}) rotate(${a/2})`}>
            <path d="M0 9V-54M0-27-7-34-8-54 0-48 8-54 7-34Z" />
            <path className="eq-rune" d="M0-29V-53M-6-42 0-36 6-42" />
          </g>)}
          <path d="M-24-12H24L17 64H-17Z" /><path className="eq-gold" d="M-23-6H23M-21 0H21" />
        </g>
      </>}
    </g>
    {plate('armor:lower', <>
      <path d="M109 199 192 197 210 238 193 273 208 333 179 343 154 264 140 248 119 322 87 323 102 270 94 233Z" />
      <path className="eq-facet" d="M117 223 138 246 116 313 112 286 99 303ZM157 252 201 224 192 267 203 326 189 304 181 269Z" />
      <path d="M94 262 133 273 128 289 90 278ZM168 271 197 256 200 270 173 284Z" />
      <path d="M111 197 150 216 120 265 94 244 78 258 99 207ZM150 206 193 197 222 262 198 247 188 267Z" />
      <path className="eq-line" d="M105 223 95 239 118 256 134 230M168 224 187 256 194 239 206 246" />
      <path className="eq-shine" d="M105 209 132 222 119 228 92 239Z" />
    </>)}
    {plate('armor:feet', <><Tread x={100} angle={3} /><Tread x={198} y={430} angle={3} flip /></>)}
    {plate('armor:inner', <>
      <path d="M131 64 173 65 196 103 185 162 195 195 157 222 108 201 120 152 106 101Z" />
      <path className="eq-facet" d="M171 90 187 148 184 181 138 195 163 169Z" />
      <path className="eq-line" d="M119 160Q151 176 188 153M118 173Q156 183 189 164M115 181 165 190" />
    </>)}
    {plate('armor:arms', <>
      <path d="M101 95 84 110 61 162 50 216 68 221 89 175 112 139ZM190 96 218 102 246 157 237 191 213 198 192 158Z" />
      <path d="M56 152 76 166 90 163 73 208 46 204Z" />
      <path d="M244 166 228 148 195 177 206 200 235 191Z" />
      <path className="eq-shine" d="M60 160 70 168 54 202 49 201ZM209 169 228 153 238 164Z" />
      <path className="eq-line" d="M55 167 85 177M52 178 80 189M50 190 75 200M219 159 232 186M211 167 221 190" />
    </>)}
    {plate('armor:upper', <>
      <path d="M101 92 133 78 161 89 185 80 214 99 187 158 143 174 117 151Z" />
      <path className="eq-facet" d="M114 110 163 129 197 106 184 150 143 170Z" />
      <path className="eq-shine" d="M132 92 157 106 146 124 111 117Z" />
      <path className="eq-line" d="M115 134Q130 135 145 151L188 129M121 145 143 163 184 144" />
      <path d="M192 83 205 94 121 177 111 165Z" />
      <path className="eq-gold" d="M149 131 161 118 174 132 161 145ZM161 134 167 127" />
      <path d="M112 88Q154 108 196 80L185 106 146 122 113 106Z" />
      <path className="eq-line" d="M121 98Q159 110 187 93" />
      <path className="eq-magic" d="M144 108 151 115 144 127 138 114Z" />
    </>)}
    {plate('armor:shoulder', style?.shoulders ?? <>
      <path d="M114 78 90 93 67 121 81 118 72 145 101 131 127 92ZM181 86 200 78 226 96 246 133 217 124 215 140 192 121Z" />
      <path d="M116 81 82 90 62 115 88 108 85 121 117 108 128 90ZM183 83 210 79 237 104 215 100 229 118 194 109Z" />
      <path className="eq-shine" d="M83 94 113 85 101 97 71 109ZM191 86 209 82 224 97Z" />
      <path className="eq-gold" d="M78 107 110 93 91 111M199 88 214 111 201 102" />
    </>)}
    {plate('armor:belt', <>
      <path d="M110 181 147 191 190 174 199 200 152 214 102 204Z" />
      <path d="M107 182 129 190 123 217 96 211 98 188ZM164 186 195 174 201 193 168 205Z" />
      <path className="eq-line" d="M99 194 111 203 127 199M166 193 197 181M176 183 181 199" />
      <path className="eq-gold" d="M135 198 147 187 157 198 147 211Z" />
      <circle className="eq-magic" cx="147" cy="198" r="4" />
    </>)}
    {plate('weapon:main', style?.main ?? <>
      <path className="eq-rune" d="M72 56 107 218 56 392" />
      <path d="M77 36Q71 72 45 88Q7 114 15 167L31 145Q28 181 55 214L48 234Q13 265 20 315L9 298Q11 350 43 368L58 408 56 375Q27 324 38 295Q40 264 65 242L70 219Q25 151 51 105Q83 82 77 36Z" />
      <path className="eq-shine" d="M66 77Q18 104 19 149L35 126ZM29 261Q8 327 48 363L30 322Z" />
      <path d="M55 224 19 215 4 199 34 201 52 211 36 180 67 209 78 222 56 254Z" />
      <path className="eq-gold" d="M74 58Q61 88 46 96L48 86M37 154 45 184M30 297Q28 339 50 364M16 205 41 211 57 226" />
      <path className="eq-magic" d="M27 203 44 209 47 219 34 213Z" />
    </>)}
    {plate('weapon:off1', style?.off ?? <g transform="translate(201 189) rotate(-12)">
      <path d="M-2-146H2V117H-2Z" /><path className="eq-rune" d="M0-145V116" />
      <path d="M0 149-15 108 0 118 12 108Z" />
      <path className="eq-shine" d="M-12 113 0 121V142Z" />
      <path d="M0-98-12-111-14-150 0-136 14-150 11-111Z" />
      <path className="eq-gold" d="M0-98V-143M-10-131 0-121 10-131M-10-120 0-110 10-120" />
    </g>)}
    {plate('armor:hands', <><Grip x={59} y={218} angle={12} /><Grip x={203} y={187} angle={47} flip /></>)}
    {plate('armor:head', style?.head ?? <>
      <path d="M129 48Q103 35 89 7L115 19 112 6 143 26Z" />
      <path className="eq-rune" d="M96 13 133 40 111 31M110 23 121 22" />
      <path d="M112 80 122 38Q130 18 153 16L171 13 168 21Q185 28 189 55L197 77 174 89 152 96 116 91Z" />
      <path className="eq-facet" d="M153 17 169 15 168 21Q184 30 192 74L161 86Z" />
      <NightEyes />
      <path d="M119 60 129 40 155 27 178 40 188 65 168 52 153 55 139 51Z" />
      <path className="eq-shine" d="M123 52 134 39 153 31 145 44Z" />
      <path className="eq-gold" d="M123 57 142 46 154 53 166 46 183 57M150 40 154 35 158 40 154 46Z" />
      <path className="eq-line" d="M123 65Q139 88 178 88M125 79 153 91 186 75" />
    </>)}
  </>;
}

function Fang({ secondary = false }: { secondary?: boolean }) {
  return <g transform={secondary ? 'translate(244 244) scale(-1 1) rotate(11)' : 'translate(61 200) rotate(-8)'}>
    <path d="M-3-24H4L6 29 0 40-6 29Z" />
    <path d="M-10-16Q-55-42-32-132Q-32-77 7-46L18-31 11-22 23-12 1-17-25-10-14-24Z" />
    <path className="eq-shine" d="M-15-26Q-48-47-33-119Q-39-61-7-38Z" />
    <path className="eq-facet" d="M-6-37-29-81 14-33 2-25Z" />
    <path className="eq-rune" d="M-30-95Q-25-57-4-41L-4-30-12-37" />
    <path className="eq-gold" d="M-18-15 0-27 16-17M-3 28H4M0 37V55" />
    <path className="eq-magic" d="M0 46 6 55 2 69-5 56Z" />
    <path d="M-3 63 3 61 14 98 4 91 0 98Z" />
  </g>;
}

function Assassin(props: LookArtProps) {
  const { plate, pair } = props;
  const style = rogueStyle('assassin', props);
  return <>
    <g pointerEvents="none" className="eq-cloak">
      {style?.cape ?? <>
        <path d="M110 112 54 124 83 134 11 161 75 156 38 190 76 179 28 221 90 196 51 278 111 236 150 267 181 230 225 289 215 210 274 252 243 183 266 195 219 112 170 83Z" />
        <path className="eq-facet" d="M122 119 53 180 92 166 42 211 100 183 71 253 142 197 206 266 187 120Z" />
        <path className="eq-rune" d="M111 116 34 156 68 153M200 106 251 181 224 159 259 222" />
        <path d="M168 98Q201 49 242 59Q277 68 301 20Q294 57 263 69L272 76Q229 66 199 100Z" />
        <path d="M180 96Q214 58 253 76L270 90 298 87Q275 107 243 93L253 106Q207 85 200 119Z" />
        <path className="eq-rune" d="M187 89Q211 58 249 63L267 57M212 84Q236 74 267 94" />
      </>}
    </g>
    {plate('armor:lower', <>
      <path d="M115 208 188 208 224 261 200 330 168 325 181 275 150 252 108 292 98 334 61 330 68 278Z" />
      <path className="eq-facet" d="M68 278 108 251 88 283 99 321 66 329ZM149 248 162 221 194 267 186 324 167 319 179 276Z" />
      <path d="M98 248 131 265 122 277 90 260ZM166 268 212 240 218 252 178 278Z" />
      <path className="eq-line" d="M80 276 100 287 121 265M205 269 194 313M75 301 98 308" />
      <path d="M109 211 197 206 211 240 163 222 143 263 127 237 86 252Z" />
      <path className="eq-gold" d="M94 245 132 225 144 252 163 216 196 230" />
    </>)}
    {plate('armor:feet', <>
      <Tread x={60} y={433} angle={9} /><Tread x={208} angle={12} flip />
      <path d="M62 308 83 297 101 315 85 342 66 337ZM163 316 191 293 205 307 200 330 180 339Z" />
      <path className="eq-shine" d="M65 310 83 300 80 331ZM166 316 191 297 184 329Z" />
    </>)}
    {plate('armor:inner', <>
      <path d="M131 73 179 65 190 150 183 177 193 210 139 222 107 208 123 179 113 147Z" />
      <path className="eq-line" d="M118 166 185 184M114 183 189 165M115 191 190 174M128 188 163 201" />
      <path className="eq-facet" d="M169 162 185 166 182 182 192 208 164 209Z" />
    </>)}
    {plate('armor:arms', <>
      <path d="M106 100 88 111 68 144 50 171 54 206 72 200 94 162 120 135ZM191 112 216 118 245 180 254 235 238 239 211 188 183 145Z" />
      <path d="M46 142 67 156 96 148 73 189 52 195ZM202 175 235 183 250 163 258 213 245 232 225 212Z" />
      <path className="eq-shine" d="M50 152 62 161 55 186ZM239 188 248 170 252 218Z" />
      <path className="eq-line" d="M50 162 66 172 84 166M51 176 70 181 78 177M220 186 242 201 252 185M226 205 245 218 253 203" />
      <path className="eq-rune" d="M57 169 64 164 65 175M239 198 241 214 248 203" />
    </>)}
    {plate('armor:upper', <>
      <path d="M95 114 125 88 176 82 215 116 185 169 152 193 118 165Z" />
      <path className="eq-facet" d="M110 136 154 159 201 130 181 167 151 188Z" />
      <path className="eq-shine" d="M111 124 136 118 159 139 154 153 124 144Z" />
      <path className="eq-line" d="M122 157 153 173 187 155M126 164 152 180 179 166" />
      <path d="M107 117 131 100 186 157 181 170ZM108 153 186 95 199 113 118 171Z" />
      <path className="eq-gold" d="M145 139 155 124 167 136 156 151Z" />
      <path className="eq-magic" d="M149 138 155 131 161 137 156 145Z" />
    </>)}
    {plate('armor:shoulder', style?.shoulders ?? pair(<>
      <path d="M131 88 84 102 64 142 95 130 91 141 128 114Z" />
      <path d="M125 89 92 86 70 111 53 115 94 121 125 110Z" />
      <path className="eq-shine" d="M77 110 93 89 118 92 101 100Z" />
      <path className="eq-rune" d="M72 114 102 110 113 103 95 107" />
    </>))}
    {plate('armor:belt', <>
      <path d="M105 183 146 201 193 184 198 209 145 223 99 206Z" />
      <path d="M181 187 203 181 211 206 189 212ZM102 180 125 191 118 215 92 200Z" />
      <path className="eq-line" d="M98 189 117 207M106 185 121 196M186 194 197 198 205 190" />
      <path className="eq-gold" d="M129 204 144 197 161 207 147 220Z" />
      <path className="eq-magic" d="M137 204 152 207 145 214Z" />
    </>)}
    {plate('weapon:main', style?.main ?? <Fang />)}
    {plate('weapon:off1', style?.off ?? <Fang secondary />)}
    {plate('armor:hands', <><Grip x={61} y={199} angle={9} /><Grip x={244} y={237} angle={-16} flip /></>)}
    {plate('armor:head', style?.head ?? <g transform="translate(-6 9) rotate(-8 154 70)">
      <path d="M108 76Q113 24 143 13L171 18 190 46 207 91 161 110 131 97 102 90Z" />
      <path className="eq-facet" d="M147 17 174 26 204 88 175 99 152 59Z" />
      <NightEyes />
      <path d="M111 81Q112 35 149 19L182 39 197 85 178 60 152 51 132 57Z" />
      <path className="eq-shine" d="M118 60 128 35 149 25 141 44Z" />
      <path className="eq-rune" d="M122 65 149 47 175 53M148 45 156 35 144 41 146 31" />
      <path d="M112 68 143 83 193 62 199 84 178 103 145 112 108 83Z" />
      <path className="eq-line" d="M121 90 186 76M137 101 179 89" />
      <path className="eq-gold" d="M173 86 180 73 189 84 181 95Z" />
    </g>)}
  </>;
}

function Gunner(props: LookArtProps) {
  const { plate } = props;
  const style = rogueStyle('gunner', props);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style?.cape ?? <>
        <path d="M100 106 198 86 212 209Q231 311 289 378L242 361 251 382 201 365 181 398 152 287 121 380 84 409 86 373 30 393Q71 299 100 106Z" />
        <path className="eq-facet" d="M65 357 106 148 194 139 250 368 196 316 153 367 116 338 69 384Z" />
        <path className="eq-gold" d="M93 218Q74 345 39 383L91 363 89 393 125 343M224 282 245 349 277 371Q248 337 232 300" />
        <path className="eq-rune" d="M77 334 64 364 85 343M211 300 222 344 234 345" />
      </>}
    </g>
    {plate('armor:lower', <>
      <path d="M112 197 195 189 205 262 196 333 170 336 162 269 151 244 124 292 103 343 77 329 88 273Z" />
      <path className="eq-facet" d="M91 288 130 235 96 326 80 327ZM166 255 185 270 189 333 174 327Z" />
      <path d="M97 249 89 265 125 281 136 270ZM162 262 204 248 207 265 168 276Z" />
      <path className="eq-line" d="M90 283 117 291M169 288 197 280M172 300 196 291" />
      <path d="M98 208 115 228 59 350 65 303ZM181 210 204 201 248 352 202 310Z" />
      <path className="eq-shine" d="M68 301 93 230 76 306 64 338ZM190 228 237 336 206 305Z" />
    </>)}
    {plate('armor:feet', <><Tread x={79} angle={8} /><Tread x={190} y={430} angle={5} flip /></>)}
    {plate('armor:inner', <>
      <path d="M132 66 174 65 190 94 187 150 194 191 161 218 115 192 126 153 105 91Z" />
      <path className="eq-line" d="M120 165 188 174M117 175 178 184M164 122 149 192" />
      <path className="eq-facet" d="M147 97 155 126 142 167 151 183 165 167 159 128 169 92Z" />
      {[127,142,157,172].map(y => <circle key={y} className="eq-bright" cx="159" cy={y} r="2" />)}
    </>)}
    {plate('armor:arms', <>
      <path d="M95 99 69 177 71 196 91 206 115 153 117 125ZM195 106 225 111 243 176 244 239 226 242 201 179Z" />
      <path d="M54 137 78 130 100 178 105 193 87 211 70 200 59 169Z" />
      <path className="eq-facet" d="M78 142 98 178 103 191 80 206 90 187ZM209 168 231 188 231 227 215 214Z" />
      <path d="M50 134 79 125 85 149 56 158ZM214 209 251 201 249 228 222 237Z" />
      <path className="eq-gold" d="M54 143 81 135M55 151 83 143M219 218 249 211M220 225 247 218" />
      <path className="eq-line" d="M63 177 83 163M70 192 98 174M213 173 242 159M216 186 243 174" />
    </>)}
    {plate('armor:upper', <>
      <path d="M113 86 129 71 153 116 180 72 206 96 198 211 171 185 159 143 140 180 104 212 110 143 92 103Z" />
      <path d="M96 64 132 78 153 151 101 111 114 105ZM176 77 211 61 193 101 210 105 163 156Z" />
      <path className="eq-shine" d="M100 69 127 80 146 141 118 101ZM208 69 191 98 175 125 182 83Z" />
      <path className="eq-line" d="M115 131 143 153 125 183M191 133 177 160 191 190" />
      <path d="M119 100 133 89 202 168 190 182Z" />
      <g transform="translate(129 104) rotate(-42)">
        {[0,15,30,45,60,75].map(y => <g key={y} transform={`translate(0 ${y})`}>
          <path d="M-11-4H9L16 0 9 4H-11Z" />
          <path className="eq-gold" d="M-7-4V4M6-4V4" />
        </g>)}
      </g>
    </>)}
    {plate('armor:shoulder', style?.shoulders ?? <>
      <path d="M104 80 82 85 72 112 101 126 118 98ZM203 77 229 89 239 119 205 133 192 117Z" />
      <path d="M106 78 81 85 68 102 109 105ZM200 73 229 86 241 103 192 115Z" />
      <path className="eq-shine" d="M78 98 102 84 102 98ZM201 79 225 89 236 99 205 94Z" />
      <path className="eq-gold" d="M80 110 100 117M209 118 237 111M205 90 214 84 222 94 215 102Z" />
    </>)}
    {plate('armor:belt', <>
      <path d="M108 174 144 193 196 177 207 207 171 220 97 198Z" />
      <path d="M102 183 132 196 126 217 92 201ZM180 182 208 179 214 204 185 213Z" />
      <path className="eq-gold" d="M98 193 110 204 128 203M188 196 203 190M138 190 172 197 168 215 133 209Z" />
      <path className="eq-magic" d="M153 194 159 204 150 211 144 200Z" />
    </>)}
    {plate('weapon:main', style?.main ?? <g transform="translate(60 129) rotate(-17)">
      <path d="M-6-112H6V-55H-6Z" />
      <path d="M-11-109H11V-92H-11ZM-10-86H10V-79H-10Z" />
      <path d="M-10-70H9L15-45 29-48 26-27 14-24 14-5 20 12 6 49 17 87H-8L-20 46-10 6-16-10Z" />
      <path className="eq-facet" d="M-14-57 0-61 1 8-12 35-8 0Z" />
      <path className="eq-shine" d="M3-64 8-64 11-21 5-15ZM0 18 14 13 1 44 11 81 4 79Z" />
      <path className="eq-gold" d="M-10-103H10M-13-48H14M-17-23H14M-10 66H10M-8 79H15" />
      <path className="eq-rune" d="M-6-58V-28M2-58V-28M-10-16 3-20" />
      <circle cx="14" cy="5" r="11" /><circle className="eq-magic" cx="14" cy="5" r="5" />
    </g>)}
    {plate('weapon:off1', style?.off ?? <g transform="translate(238 240) rotate(-18)">
      <path d="M-12-10 15-8 21 14 18 25H34V44H27V100H12V51H3L-8 32 7 24Z" />
      <path d="M9 38H30L32 67H12ZM8 93H31V105H8Z" />
      <path className="eq-shine" d="M15 44H21V90H15Z" />
      <path className="eq-line" d="M15 46H30M24 49V64M13 98H29" />
      <circle cx="16" cy="27" r="15" />
      <circle className="eq-gold" cx="16" cy="27" r="10" />
      <circle className="eq-magic" cx="16" cy="27" r="4" />
    </g>)}
    {plate('armor:hands', <><Grip x={60} y={127} angle={155} /><Grip x={235} y={239} angle={-22} flip /></>)}
    {plate('armor:head', style?.head ?? <g transform="rotate(5 154 50)">
      <path d="M125 39 177 35 181 62 166 86 149 90 127 72Z" />
      <NightEyes />
      <path d="M87 34 118 41 125 11 147 15 178 8 188 37 225 31 201 49 159 54 111 48Z" />
      <path className="eq-facet" d="M147 16 176 12 180 36 140 43Z" />
      <path d="M119 29 151 34 184 26 187 38 157 45 116 39Z" />
      <path className="eq-gold" d="M95 38Q149 58 213 37M121 33 152 39 183 31" />
      <circle cx="170" cy="35" r="11" /><circle className="eq-magic" cx="170" cy="35" r="6" />
      <path className="eq-line" d="M133 66 138 81 155 85M157 68 172 62" />
      <path d="M125 65 146 78 181 64 184 88 153 107 126 92Z" />
      <path className="eq-facet" d="M126 71 151 96 179 77 152 86Z" />
    </g>)}
  </>;
}

function Ronin(props: LookArtProps) {
  const { plate } = props;
  const style = rogueStyle('ronin', props);
  return <>
    <g className="eq-cloak" pointerEvents="none">
      {style?.cape ?? <>
        <path d="M130 71Q52 100 14 44L23 81 9 79Q60 121 115 98ZM177 80Q251 76 287 10L292 34 304 19Q287 92 187 101Z" />
        <path d="M183 86Q226 51 277 72L295 101 282 92 282 102Q245 74 190 115Z" />
        <path className="eq-rune" d="M22 62Q57 104 117 84M201 82Q267 72 293 30M228 78 264 79" />
        <path d="M95 125 51 241 97 218 72 343 143 268 212 337 198 222 251 258 202 117Z" />
        <path className="eq-facet" d="M96 171 64 238 96 205 84 289 160 242 210 279 194 154Z" />
      </>}
    </g>
    {plate('armor:feet', <>
      <Tread x={102} angle={3} />
      <Tread x={199} y={430} angle={6} flip />
      <path className="eq-gold" d="M90 395 111 386M91 384 113 395M202 387 186 381M190 389 206 378" />
    </>)}
    {plate('armor:lower', <>
      <path d="M109 202 194 195Q233 244 248 350L226 362 210 354 184 368 162 352 156 278 132 378 113 366 96 380 60 355Q67 289 109 202Z" />
      <path className="eq-facet" d="M122 218 67 355 91 362 100 350ZM139 232 107 373 128 361ZM166 216 176 353 185 365 201 356ZM194 221 228 356 239 348Z" />
      <path className="eq-shine" d="M128 218 109 348 93 368ZM187 215 201 342 223 355Z" />
      <path className="eq-line" d="M121 218 77 321M133 226 113 360M146 234 128 345M165 236 181 345M193 239 220 338M201 236 233 321" />
      <path className="eq-gold" d="M62 342 95 365 114 352 134 362M163 338 185 352 212 337 225 348 245 337" />
      <path className="eq-rune" d="M73 338 83 340 92 329 93 341 104 343 94 347 94 355 86 348 79 350 81 344Z" />
    </>)}
    {plate('armor:inner', <>
      <path d="M125 68 180 70 200 125 184 192 121 219 99 173Z" />
      <path className="eq-facet" d="M129 90 184 142 142 205 120 193 152 143Z" />
      <path className="eq-line" d="M113 170 138 183 175 169M120 183 137 192 179 181" />
    </>)}
    {plate('armor:arms', <>
      <path d="M95 106Q47 128 36 209L56 256 60 226 101 242 120 132ZM208 95Q251 135 262 201L246 240 231 228 191 235 181 134Z" />
      <path className="eq-facet" d="M88 135 37 204 57 248 57 215 91 191 75 185ZM193 176 221 124 241 172 223 162 245 219 200 205Z" />
      <path d="M71 161 45 216 68 226 98 178ZM212 139 246 171 237 203 199 225 175 192Z" />
      <path className="eq-line" d="M62 181 85 195M56 192 80 206M50 203 75 215M215 157 238 176M207 170 229 191M200 184 219 202" />
      <path className="eq-gold" d="M52 211 74 218M192 181 212 218M208 148 240 176" />
    </>)}
    {plate('armor:upper', <>
      <path d="M91 100 126 79 154 115 182 76 219 106 199 181 169 199 152 175 124 164 110 197Z" />
      <path className="eq-facet" d="M98 123 133 145 178 110 214 110 171 162 186 178 150 174 124 163 110 180Z" />
      <path d="M116 90 134 79 185 150 177 166ZM176 81 198 87 128 177 108 174Z" />
      <path className="eq-shine" d="M180 92 192 88 130 168 118 171ZM124 93 134 88 151 122Z" />
      <path className="eq-gold" d="M185 91 119 173M123 91 147 122" />
      <path className="eq-line" d="M161 152 191 164 202 145M101 114 107 149 127 154" />
      <path d="M115 85 173 77 194 94 160 121 120 105Z" />
      <path className="eq-rune" d="M122 95 159 109 184 97" />
    </>)}
    {plate('armor:shoulder', style?.shoulders ?? <>
      <path d="M119 82 81 94 59 142 84 159 106 143ZM193 83 222 90 246 139 205 151 195 134Z" />
      <path d="M118 78 77 87 67 116 73 125 112 119ZM198 73 225 86 238 113 196 119Z" />
      <path className="eq-shine" d="M78 91 109 83 101 99 76 111ZM203 79 221 91 228 103 200 98Z" />
      <path className="eq-line" d="M71 107 114 100M65 132 84 144 107 132M197 94 229 99M200 133 241 125" />
      <path className="eq-gold" d="M85 91 80 119M98 86 95 120M210 84 212 116M218 88 226 112" />
    </>)}
    {plate('armor:belt', <>
      <path d="M103 178 149 193 194 174 204 207 158 224 103 206Z" />
      <path d="M132 201 98 186 102 211 132 206 144 215 147 196Z" />
      <path className="eq-line" d="M109 183 193 205M108 202 196 183M147 215 191 198" />
      <path className="eq-gold" d="M132 202Q113 219 120 236L107 258M138 205 133 239 139 251" />
      <path className="eq-magic" d="M106 249 112 255 103 276 98 272ZM138 246 145 266 136 265 134 252Z" />
    </>)}
    {plate('weapon:main', style?.main ?? <>
      <path d="M72 168 83 172 60 238 48 236Z" />
      <path className="eq-line" d="M69 178 77 186 66 191 75 196M54 223 63 231" />
      <path d="M47 243Q18 322 17 407L9 419Q5 327 39 236Z" />
      <path className="eq-shine" d="M43 241Q10 330 13 406L10 412Q6 324 40 241Z" />
      <path className="eq-rune" d="M46 243Q16 332 17 407" />
      <path d="M26 220Q46 227 69 242L68 251Q40 245 24 226Z" />
      <path className="eq-gold" d="M29 225 65 246M49 224 65 229" />
    </>)}
    {plate('weapon:off1', style?.off ?? <>
      <path d="M158 162Q226 221 292 361L285 366Q219 231 148 172Z" />
      <path className="eq-facet" d="M195 210Q246 266 289 364L285 366Q224 241 193 216Z" />
      <path d="M142 185 134 180 163 143 173 150Z" />
      <path className="eq-gold" d="M157 162 147 173M166 172 158 183M197 202 185 214M281 341 275 345M287 351 280 355" />
      <path className="eq-line" d="M208 225Q241 270 266 318" />
      <path className="eq-magic" d="M280 356 288 353 293 362 285 367Z" />
    </>)}
    {plate('armor:hands', <><Grip x={56} y={222} angle={20} /><Grip x={184} y={195} angle={92} flip /></>)}
    {plate('armor:head', style?.head ?? <>
      <path d="M121 42 182 29 185 77 160 98 127 82Z" />
      <NightEyes />
      <path d="M111 54 132 57 129 86 115 105 123 79 112 89ZM171 51 186 45 207 99 184 83 180 99Z" />
      <path d="M96 70Q156 91 198 54L189 83 144 111 111 93Z" />
      <path className="eq-line" d="M106 80Q149 96 193 68M119 94 160 88" />
      <path d="M69 57Q98 47 147 10Q179 29 239 42L205 50 164 54 112 59Z" />
      <path className="eq-facet" d="M148 12 154 54 234 42 181 28Z" />
      <path className="eq-shine" d="M90 52 145 16 130 48Z" />
      <path className="eq-line" d="M104 54 145 16 120 53M136 51 148 14 161 48M178 48 152 16 197 44M211 44 162 23" />
      <path className="eq-gold" d="M84 54 222 42M131 22 153 22 166 20M199 49Q188 85 158 91" />
      <path className="eq-rune" d="M206 49V81M210 54 213 77" />
      <path className="eq-magic" d="M205 77 211 83 207 99 202 87Z" />
    </>)}
  </>;
}

export function Rogue(props: LookArtProps) {
  switch (props.look) {
    case 'ranger': return <Ranger {...props} />;
    case 'assassin': return <Assassin {...props} />;
    case 'gunner': return <Gunner {...props} />;
    case 'ronin': return <Ronin {...props} />;
    default: return null;
  }
}
