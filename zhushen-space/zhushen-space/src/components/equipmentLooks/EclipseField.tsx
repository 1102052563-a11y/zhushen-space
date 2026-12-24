import './EclipseField.css';

interface EclipseProps {
  grade: number;
  id: string;
}

// 所有坐标在同一张装备人形图内。左半边的锁链、月相和荆棘只绘制一次，再镜像到右侧。
export function EclipseField({ grade, id }: EclipseProps) {
  if (grade < 1) return null;
  const key = (part: string) => id + '-eclipse-' + part;
  const ink = (part: string) => 'url(#' + key(part) + ')';
  const ref = (part: string) => '#' + key(part);
  const radius = 87 + 3 * grade;
  const moonY = radius + 14;
  const ring = ink('rim');
  const blood = ink('blade');
  const mist = ink('mist');
  const shine = 'var(--eq-eclipse-shine)';
  const rose = 'var(--eq-eclipse-rose)';
  const edge = 'var(--eq-eclipse-edge)';
  const rank = 'var(--eq-rank, #ffd5c0)';

  return <g className="eq-eclipse-field" pointerEvents="none" stroke="none" fill="none" strokeLinejoin="round">
    <defs>
      <linearGradient id={key('rim')} x1=".12" y1=".02" x2=".61" y2="1">
        <stop stopColor="#fff2d5" />
        <stop offset=".18" stopColor="#ff8d9e" />
        <stop offset=".41" stopColor="#e22a64" />
        <stop offset=".78" stopColor="#69235f" />
        <stop offset="1" stopColor={rank} />
      </linearGradient>
      <linearGradient id={key('blade')} x1=".08" y1=".33" x2=".95" y2=".65">
        <stop stopColor="#17091f" />
        <stop offset=".24" stopColor="#541a47" />
        <stop offset=".3" stopColor="#30102f" />
        <stop offset=".68" stopColor="#10071b" />
        <stop offset=".93" stopColor="#4a1637" />
        <stop offset="1" stopColor="#aa223f" />
      </linearGradient>
      <radialGradient id={key('corona')}>
        <stop offset=".58" stopColor="#451049" stopOpacity=".1" />
        <stop offset=".72" stopColor="#d40645" stopOpacity=".88" />
        <stop offset=".74" stopColor="#ffaa98" stopOpacity=".8" />
        <stop offset=".8" stopColor="#ff2864" stopOpacity=".46" />
        <stop offset="1" stopColor="#981379" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={key('mist')}>
        <stop stopColor="#f65495" stopOpacity=".86" />
        <stop offset=".48" stopColor="#c91971" stopOpacity=".48" />
        <stop offset="1" stopColor="#7f2988" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={key('night')} cx=".5" cy=".55" r=".57">
        <stop offset=".2" stopColor="#08091b"/>
        <stop offset=".75" stopColor="#19091e"/>
        <stop offset=".85" stopColor="#2f0d36"/>
        <stop offset="1" stopColor="#b3234a"/>
      </radialGradient>
      <path id={key('flare')} d="M0-17Q1-1 10 0Q1 1 0 17Q-1 1-10 0Q-1-1 0-17Z" />
      {grade >= 10 && <path id={key('chain')} d="M39 114Q-23 242 30 325" strokeLinecap="round" />}
      {grade >= 13 && <path id={key('petal')} d="M0-4C-2-10-19-16-7-28Q-2-32 0-38Q8-25 10-24C15-14 3-10 0-4ZM0-29V-10" />}
      {grade >= 15 && <path id={key('lance')} d="M0 4-12-34-7-30-12-55-4-46 0-98 5-48 13-58 7-29 12-34ZM0-68 3-34 0-13-3-34Z" fillRule="evenodd" />}
      <g id={key('half')}>
        {/* 绿、蓝品质开始出现内弧、垂星。 */}
        {grade >= 2 && <g transform={`translate(154 ${moonY}) scale(${radius / 100})`}>
          <path d="M-98-15A99 99 0 0 1-20-97Q-89-72-98-15Z" fill={ring} />
          <path d="M-106 0A106 106 0 0 1-24-103M-93-12A94 94 0 0 1-38-86" stroke={edge} strokeWidth=".85" />
          {grade >= 3 && <>
            <path d="M-74-88V-51M-69-70V-37M-79-67V-53" stroke={edge} strokeWidth=".8" />
            <use href={ref('flare')} x="-74" y="-74" fill={shine} />
            <path d="M-73-43-69-49-65-43-69-36Z" fill={rank} />
          </>}
        </g>}

        {/* 紫色起先从脚边长出荆棘。金色起上方月相位于同一视线。 */}
        {grade >= 4 && <g opacity={grade < 8 ? .74 : .96}>
          <path fill={blood} stroke={edge} strokeWidth=".8"
            d="M125 441Q79 437 48 400L53 415Q32 403 22 378L21 393Q-5 362 12 301Q7 334 24 353Q14 324 31 288L31 304Q46 284 36 252Q68 294 38 344L42 325Q23 359 50 380L52 363Q68 409 125 441Z" />
          <path d="M121 439Q12 395 35 317M48 395Q9 381 10 336" stroke={rose} strokeWidth="1.2" />
          <path d="M17 365Q12 384 46 398L32 380 35 391ZM34 336 43 282 41 318Z" fill={ring} />
          <path d="M47 398Q15 395-5 417Q25 403 72 427M28 358Q40 346 65 344L45 360 52 349Z" stroke={edge} />
        </g>}
        {grade >= 5 && <g className="eq-eclipse-drift">
          <ellipse cx="59" cy="372" rx="79" ry="53" fill={mist} opacity=".58" />
          <path fill={mist} opacity=".78" d="M142 411C94 392 5 431-10 369C0 329 79 343 60 306Q113 349 38 361Q3 391 142 411Z" />
          <path stroke={edge} strokeWidth=".85" opacity=".86" d="M124 417C47 404-12 403 6 369Q10 359 38 355M-10 382Q-1 399 36 401" />
        </g>}
        {grade >= 7 && <g transform="translate(38 96)">
          <circle r="44" fill={mist} />
          <circle r="24" fill="#17071e" stroke={ring} strokeWidth="1.5" />
          <path d="M-24 0A24 24 0 0 1 14-20Q-25-15-9 22A24 24 0 0 1-24 0Z" fill={ring} />
          <path d="M-29 2A29 29 0 0 1 26-11M-18 22A29 29 0 0 0 28 5" stroke={edge} />
          {grade < 9 && <use href={ref('flare')} fill={rank} transform="translate(6 -4) scale(.58)" />}
        </g>}
        {grade >= 8 && <g>
          <path fill={blood} stroke={edge}
            d="M41 110Q-2 142 23 205L18 180Q20 200 52 227Q43 173 69 141L55 149Q71 126 68 101Q54 127 37 112Z"/>
          <path d="M23 141Q20 171 42 202L36 182 46 187 44 145 37 162Z" fill={ring} opacity=".8"/>
          <path d="M18 157Q36 168 36 100M38 114 46 144 63 120M10 166Q1 151 23 117" stroke={rose}/>
          <path d="M45 208 58 170 52 218 33 251Z" fill={blood} stroke={edge}/>
        </g>}

        {/* 史诗的锁链由同一路径镂空。勾住上方月轮，向下延伸到荆棘。 */}
        {grade >= 10 && <g>
          <use href={ref('chain')} stroke="#180b26" strokeWidth="4.2" />
          <use href={ref('chain')} stroke={edge} strokeWidth="1.4" />
          <use href={ref('chain')} stroke={ring} strokeWidth="7" strokeDasharray="7 9" />
          <use href={ref('chain')} stroke="#25102d" strokeWidth="3.5" strokeDasharray="7 9" />
          <use href={ref('chain')} className="eq-eclipse-flicker" stroke={shine} strokeWidth="1.7" strokeDasharray="1 15" />
          <path d="M12 189 6 203 4 226 1 214-7 246-3 221-15 235-6 205Z" fill={blood} stroke={edge} />
          <use href={ref('flare')} fill={rank} x="4" y="213" />
        </g>}
        {grade >= 11 && <g>
          <path fill={blood} stroke={edge} strokeWidth="1.1"
            d="M40 100Q-21 61 2 11Q2 38 17 47Q8 30 19 7Q12 56 52 61Q64 54 81 26Q75 49 59 64L79 61 61 84Z" />
          <path fill={ring} d="M2 32Q5 76 37 84L23 66Q8 58 2 32ZM23 41Q31 54 45 64L60 60 43 70Z"/>
          <path stroke={shine} d="M-4 24Q-5 53 17 70M17 21Q18 43 38 56M53 60 74 37" />
          <path fill={blood} stroke={edge} d="M5 61-14 44-8 73 14 94 4 95 22 109 38 80 23 75Z"/>
          <path stroke={rose} d="M-10 53 2 71-5 67 10 86M54 77Q63 41 119 13" />
        </g>}
        {grade >= 12 && <g>
          <path fill={blood} stroke={edge} strokeWidth=".9"
            d="M48 122Q10 165 49 243L18 219Q16 264 72 292L53 288 90 333 71 276 86 284 63 230 79 246Q50 167 82 121Z" />
          <path d="M36 163Q37 208 62 248L51 216 67 234Q42 186 71 138L49 157Z" fill={ring}/>
          <path d="M24 233 51 261 43 246 68 277M43 191 55 214 50 174 68 141M36 270 60 292 23 283Z" stroke={rose} strokeWidth="1.2" />
          <path d="M32 192Q32 132 63 121M45 289Q15 264 15 236" stroke={shine} opacity=".7" />
          <path d="M33 254 50 272 65 293 41 277 55 299Z" fill={ring}/>
        </g>}

        {/* 起源开出六瓣血蔷薇，永恒把外环拉成第二重弦月。 */}
        {grade >= 13 && <g transform="translate(30 332) rotate(-9)">
          <circle r="51" fill={mist} />
          <circle r="29" stroke={edge} strokeDasharray="21 4 2 3" />
          <g className="eq-eclipse-flower" stroke={ring} fill={blood}>
            {[0,60,120,180,240,300].map(a => <use key={a} transform={'rotate('+a+')'} href={ref('petal')} />)}
          </g>
          <path d="M0-19 6-10 19-6 11 6 11 16 0 12-13 17-11 4-18-9-5-10Z" fill="#2d072d" stroke={rose} />
          <circle r="9" stroke={shine} fill={rose} />
          <use href={ref('flare')} fill={rank} />
        </g>}
        {grade >= 14 && <g>
          <path fill={blood} stroke={edge} d="M-6 129Q-26 290 97 395L60 375 72 396Q-39 300-6 129Z" />
          <path fill={ring} d="M-12 175Q-17 276 43 351Q-20 293-12 175Z" />
          <path stroke={shine} d="M-10 125Q-38 263 31 344M0 289 3 313-9 301Q1 366 59 393"/>
          <path stroke={edge} fill={blood} d="M-17 246-6 282-1 289 9 305-13 291ZM-10 349Q30 412 123 420L96 401 144 429Q23 429-10 349Z" />
          <path d="M6 375Q34 411 99 419M-14 273-10 289-3 290" stroke={rose} strokeWidth="1.8" />
          <use href={ref('flare')} x="46" y="397" fill={shine} />
        </g>}

        {grade >= 15 && <g>
          <g transform="translate(42 93)" fill={blood} stroke={ring} strokeWidth=".85">
            {[-32,-8,16,38,62].map((angle,i) => <use key={angle} href={ref('lance')}
              transform={`rotate(${angle}) scale(${[.71,.9,.94,.86,.74][i]})`} />)}
          </g>
          <path d="M-11 67Q57 94 99 25L92 62 116 49 81 95 41 103Z" stroke={rose} fill={blood} />
          <path d="M4 76Q40 83 86 61L76 78 97 70 64 91Z" fill={ring} />
          <path d="M18 55 35 3 66 49 97 26 92 61M66 19 85 59 125 28" stroke={edge} strokeWidth=".85"/>
          <use href={ref('flare')} fill={rank} transform="translate(66 32) scale(1.32)" />
          <use href={ref('flare')} fill={shine} transform="translate(40 22) scale(.87)" />
          <path d="M-4 352Q-9 389 33 416L20 396Q63 445 122 439L101 427 154 437V450Q42 445-4 403L13 408Q0 394-4 352Z" fill={blood} stroke={edge}/>
          <path d="M12 405Q52 434 147 444" stroke={shine} />
          <use href={ref('flare')} x="62" y="430" fill={rank} />
        </g>}

        {/* 传说级月相睁眼。眼睑独立缩放，外壳与悬链保持静止。 */}
        {grade >= 9 && <g transform="translate(38 96) rotate(10)">
          <path d="M-45-28Q-22-8-17-20L-13-11Q2-10 20-17L15-11 41-20 27 1 18 6Q-2 24-19 6L-30 3-23 0Z" stroke={ring} strokeWidth="1.5" fill={blood} />
          <path d="M-37-16Q4 40 34-10L22 18 9 19 0 42-11 18-27 12Z" stroke={edge} fill={blood} />
          <g className="eq-eclipse-gaze">
            <ellipse rx="45" ry="18" fill={mist} />
            <path d="M-28-7Q1-14 26-4Q1 22-28-7Z" fill="#150517" stroke={shine} />
            <path d="M-21-4Q0-14 21-4Q0 15-21-4Z" fill={rose} />
            <circle r="9" cy="-2" fill="#ffb2a8" />
            <path d="M0-11Q7-3 0 9Q-7-3 0-11Z" fill="#100014" />
            <circle cx="-4" cy="-5" r="2.5" fill="white" />
          </g>
          <path d="M-18 10-3 16 0 32 4 16 18 10M-16-14 0-25 16-14" stroke={shine} />
          <path d="M0-33 6-22 0-15-6-22ZM-4 47 0 32 4 47 0 55Z" fill={rank} />
        </g>}
      </g>
    </defs>

    <g opacity={Math.min(.99,.41 + grade * .065)}>
      <circle cx="154" cy={moonY} r={radius*1.34} fill={ink('corona')} className="eq-eclipse-pulse" />
      <circle cx="154" cy={moonY} r={radius} stroke={ring} strokeWidth={grade >= 9 ? 3.2 : 1.8} fill={ink('night')} />
      {grade >= 6 && <g transform={`translate(154 ${moonY})`}>
        <circle r={radius+7} stroke={edge} strokeWidth="6" strokeDasharray="1 6" />
        <circle r={radius+10} stroke={ring} strokeWidth="1.3" strokeDasharray="33 4 2 4 8 32" className="eq-eclipse-wheel" />
        <circle r={radius-4} stroke={rose} strokeDasharray="13 2 5 5" />
      </g>}
    </g>
    {grade >= 5 && <ellipse cx="154" cy="421" rx="163" ry="37" fill={mist} opacity={grade >= 11 ? .85 : .5} />}
    <use href={ref('half')} />
    <use href={ref('half')} transform="translate(308 0) scale(-1 1)" />
    {grade >= 15 && <g transform="translate(154 435)">
      <path d="M-58 0-17-5 0-22 17-5 58 0 17 6 0 20-17 6Z" stroke={ring} fill={blood} />
      <path d="M-48 0H48M0-15 10 0 0 15-10 0Z" stroke={shine} fill={rose}/>
      <use href={ref('flare')} fill={rank} />
    </g>}
  </g>;
}
