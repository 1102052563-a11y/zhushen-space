import { defineGear, type GearPaint } from './shared';

function jewel({ stone, gold, edge, pearl }: GearPaint, x: number, y: number, scale = 1) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    <path d="M0-23C-4-14-17-4-17 7a17 17 0 0 0 34 0C17-4 4-14 0-23Z" fill={stone} stroke={gold} strokeWidth="3"/>
    <path d="M0-16-7 5 0 20 9 6Z" fill="none" stroke={edge} strokeWidth="1.4"/>
    <path d="M-12 5-2-11-8 6-3 17Z" fill={pearl}/>
  </g>;
}

export const accessory = defineGear([
  {
    key:'ring', label:'宝石戒指', match:/指环|戒指|钻戒|对戒|戒子|扳指|之环|戒(?:$|[+·( ])|\bring\b/i,
    draw:({ gold, body, ink, edge, enamel, mirror, crest, shine, grade }) => <g transform="rotate(-28 80 80)">
      <ellipse cx="80" cy="98" rx="49" ry="41" stroke={gold} strokeWidth="22"/>
      <ellipse cx="80" cy="95" rx="46" ry="37" stroke={body} strokeWidth="9"/>
      <ellipse cx="80" cy="96" rx="40" ry="35" stroke={edge} strokeWidth="1.7"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M21 101 23 58 42 34 80 47 118 34 137 58 139 101 116 70 80 67 44 70Z"/>
      {mirror(<>
        <path fill={gold} d="M28 90V52L62 50 57 64 41 61Z"/>
        <path fill={ink} d="M24 65 39 60 28 78Z"/>
        {grade>=9 && crest(39,61,.65)}
      </>)}
      {crest(80,51,2.14)}{shine(69,27)}{shine(112,130,.8)}
    </g>,
  },
  {
    key:'necklace', label:'吊坠项链', match:/吊坠|项链|项圈|项坠|颈链|挂坠|坠饰|吊饰|锁骨链|之坠|坠(?:$|[+·( ])|necklace|pendant|choker/i,
    draw:({ mirror, gold, enamel, pearl, body, crest, shine, grade }) => <>
      {mirror(<>
        <path d="M16 11Q23 69 80 79" stroke={gold} strokeWidth="7" strokeDasharray="5 1"/>
        <path d="M19 12Q26 66 80 76" stroke={pearl} strokeWidth="1.3"/>
        <path fill={gold} d="M80 81 17 53 37 91 27 88 57 119 80 130Z"/>
        <path fill={enamel} d="M77 90 27 63 43 86 56 89 50 98 66 113Z"/>
        {grade>=9 && crest(42,60,.69)}
      </>)}
      <path fill={body} stroke={gold} strokeWidth="3" d="M80 42 112 93 80 150 48 93Z"/>
      {crest(80,92,2.14)}{shine(65,71)}
    </>,
  },
  {
    key:'earrings', label:'耳坠', match:/耳饰|耳环|耳钉|耳坠|耳坠子|耳夹|耳珰|earrings?|ear studs?/i,
    draw:p => p.mirror(<g transform="rotate(10 46 80)">
      <path d="M36 34C28 4 64 3 56 28L46 48" stroke={p.gold} strokeWidth="5"/>
      <path d="M46 40Q2 91 46 146Q90 91 46 40Z" fill={p.body} stroke={p.gold} strokeWidth="4"/>
      <path d="M46 54 27 96 46 131 65 96Z" fill={p.ink} stroke={p.edge} strokeWidth="1.6"/>
      <path d="M46 56V82" stroke={p.gold} strokeWidth="3" strokeDasharray="3 3"/>
      {jewel(p,46,99,.89)}{p.crest(46,42,.95)}{p.shine(26,91,.7)}
    </g>),
  },
  {
    key:'bangle', label:'手镯', match:/手镯|手环|玉镯|镯子|腕镯|金镯|镯$|bracelet|bangle/i,
    draw:({ gold, steel, ink, enamel, color, pearl, crest, shine }) => <g transform="rotate(-30 80 80)">
      <ellipse cx="80" cy="79" rx="63" ry="40" fill="none" stroke={steel} strokeWidth="19"/>
      <ellipse cx="80" cy="79" rx="63" ry="40" fill="none" stroke={enamel} strokeWidth="13"/>
      <path d="M8 75C11 120 146 120 152 75V94C143 160 16 160 8 94Z" fill={enamel} stroke={gold} strokeWidth="3"/>
      <path d="M13 96Q80 157 147 96" stroke={ink} strokeWidth="8"/>
      <path d="M13 96Q80 157 147 96" stroke={color} strokeWidth="4" strokeDasharray="3 9"/>
      <path d="M14 64Q20 33 86 34M18 94 38 105" stroke={pearl} strokeWidth="3"/>
      {crest(79,120,1.25)}{shine(40,40,.86)}
    </g>,
  },
  {
    key:'medal', label:'勋章', match:/勋章|奖章|徽记|徽章|勋带|纹章|荣章|纪念章|胸章|medal|badge|insignia/i,
    draw:({ gold, body, edge, enamel, ink, crest, shine, mirror }) => <>
      <path d="M26 17H134L117 50 80 77 43 50Z" fill={body} stroke={gold} strokeWidth="2"/>
      {mirror(<>
        <path d="M39 17H61L89 58 80 72 65 62Z" fill={enamel}/>
        <path d="M35 20 51 48 67 59 49 21Z" fill={gold}/>
      </>)}
      <rect x="21" y="11" width="118" height="13" rx="4" fill={gold} stroke={ink} strokeWidth="2"/>
      <path d="M29 17H131" stroke={edge} strokeWidth="2"/>
      <g transform="translate(80 101)">
        {Array.from({length:8},(_,i)=><path key={i} transform={`rotate(${45*i})`} d="M-16-17-7-44 0-51 7-44 16-17Z" stroke={ink} fill={gold}/>)}
        <circle r="35" fill={body} stroke={gold} strokeWidth="4"/>
        <circle r="29" stroke={edge} strokeWidth="3" strokeDasharray="1 6"/>
        {crest(0,0,1.46)}
      </g>
      {shine(31,19,.74)}
    </>,
  },
  {
    key:'brooch', label:'蝴蝶胸针', match:/胸针|别针|领针|胸花|胸饰|襟针|领扣|brooch|lapel pin/i,
    draw:p => <>
      {p.mirror(<>
        <path d="M80 71Q44 18 8 23Q8 69 38 82Q14 98 31 134Q63 134 80 95Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
        <path d="M73 81Q54 36 16 31Q19 73 73 81ZM70 88Q26 87 37 125Q57 124 70 88Z" fill={p.enamel}/>
        <path d="M17 32 72 81 29 64 62 76ZM38 125 67 91 38 106 62 94Z" fill={p.gold}/>
        <path d="M80 72Q77 47 62 32" stroke={p.gold} strokeWidth="3"/>
        <circle r="5" cx="62" cy="32" fill={p.stone}/>
        <circle r="7" cx="32" cy="51" fill={p.stone} stroke={p.gold}/>
      </>)}
      {jewel(p,80,111,.95)}{p.crest(80,80,1.42)}{p.shine(31,51,.7)}
    </>,
  },
  {
    key:'charm', label:'玉佩护符', match:/护符|平安符|御守|玉佩|玉牌|玉坠|腰佩|佩饰|佩玉|玉璧|符牌|amulet|talisman|charm/i,
    draw:({ gold, body, enamel, edge, color, ink, mirror, crest, shine }) => <g transform="rotate(16 80 80)">
      <path d="M80 52C27 1 133 1 80 52ZM80 105V131" stroke={gold} strokeWidth="6"/>
      <path d="M80 111 64 138 70 148 77 136 80 151 87 137 96 145 95 133Z" fill={enamel} stroke={gold}/>
      <path d="M55 33H105Q105 47 119 47V101L80 122 41 101V47Q55 47 55 33Z" fill={enamel} stroke={gold} strokeWidth="4"/>
      <path d="M64 41H96L110 55V96L80 112 50 96V55Z" fill={body} stroke={edge} strokeWidth="2"/>
      {mirror(<path d="M80 48H65L56 58V68H65V60M56 82V91L80 104" stroke={color} strokeWidth="3"/>)}
      <circle cx="80" cy="46" r="5" fill={ink} stroke={gold} strokeWidth="2"/>
      {crest(80,76,1.38)}{shine(109,51,.75)}
    </g>,
  },
  {
    key:'beads', label:'念珠手串', match:/念珠|佛珠|手串|珠串|串珠|手链|珠链|beads|rosary/i,
    draw:p => <g transform="rotate(-32 80 80)">
      <circle cx="80" cy="72" r="54" stroke={p.gold} strokeWidth="6"/>
      {Array.from({length:15}, (_,i)=><g key={i} transform={`rotate(${24*i} 80 72)`}>
        <circle cx="80" cy="18" r="10" fill={i%3 ? p.stone:p.gold} stroke={p.ink} strokeWidth="1.5"/>
        {i%3===0 && <circle cx="80" cy="18" r="6" fill={p.body} stroke={p.pearl}/>}
      </g>)}
      <path d="M80 131 53 146 66 148 79 140 97 151 108 147Z" fill={p.gold}/>
      {p.crest(80,124,1.24)}{p.shine(40,37,.9)}
    </g>,
  },
  {
    key:'watch', label:'怀表', match:/怀表|手表|腕表|钟表|时计|罗盘|指南针|\bwatch\b|compass/i,
    draw:p => <g transform="rotate(18 80 80)">
      <circle cx="80" cy="22" r="14" stroke={p.gold} strokeWidth="5"/>
      <rect x="68" y="23" width="24" height="13" rx="4" fill={p.gold}/>
      <circle cx="80" cy="90" r="59" fill={p.gold} stroke={p.edge} strokeWidth="2"/>
      <circle cx="80" cy="90" r="51" fill={p.body} stroke={p.ink} strokeWidth="3"/>
      <circle cx="80" cy="90" r="32" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      {Array.from({length:12},(_,i)=><path key={i} transform={`rotate(${30*i} 80 90)`} d="M77 43H83L80 56Z" fill={i%3 ? p.pearl:p.gold}/>)}
      <path d="M50 78 80 85 97 56 88 89 93 99 77 94Z" fill={p.pearl} stroke={p.ink} strokeWidth="2"/>
      {p.crest(80,90,.7)}{p.shine(32,63)}
    </g>,
  },
  {
    key:'hairpin', label:'流苏发簪', match:/发簪|簪子|发钗|发夹|发饰|金钗|步摇|簪$|hairpin/i,
    draw:p => <>
      <path d="M14 147 89 41 103 51ZM27 151 101 56 115 62Z" fill={p.gold} stroke={p.ink} strokeWidth="2"/>
      <path d="M17 143 93 49" stroke={p.pearl} strokeWidth="1.5"/>
      <path d="M131 45V108M115 65V95" stroke={p.gold} strokeWidth="4" strokeDasharray="3 4"/>
      {jewel(p,131,119,.74)}{jewel(p,115,99,.46)}
      <g transform="translate(101 46)">
        {Array.from({length:6},(_,i)=><path key={i} transform={`rotate(${60*i+15})`} d="M0 0Q-29-26-8-38L0-33 8-38Q29-26 0 0Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>)}
        {p.crest(0,0,1.07)}{p.shine(-11,-20,.9)}
      </g>
    </>,
  },
]);
