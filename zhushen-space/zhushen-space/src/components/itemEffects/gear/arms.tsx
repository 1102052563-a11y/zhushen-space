import { defineGear, type GearPaint } from './shared';

function collar({ body, steel, gold, edge }: GearPaint, y: number, width: number) {
  return <g transform={`translate(80 ${y}) scale(${width} 1)`}>
    <ellipse rx="48" ry="15" fill={body} stroke={gold} strokeWidth="3"/>
    <path d="M-47-1Q-38 15 0 13T47-1V10Q43 25 0 24T-47 10Z" fill={steel}/>
    <path d="M-44 3Q-18 21 26 12" stroke={edge} strokeWidth="2"/>
  </g>;
}

export const arms = defineGear([
  {
    key:'vambrace', label:'重装护臂', match: /重装护臂|护臂|臂铠|臂甲|臂鞲|臂具|vambraces?|arm\s*guards?/i,
    draw: p => <g transform="translate(-9 5) rotate(21 80 80)">
      {collar(p, 28, 1)}
      <path d="M33 30Q80 60 127 30L113 124 80 148 47 124Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      {p.mirror(<>
        <path d="M33 31 80 53V139L48 117Z" fill={p.enamel}/>
        <path d="M31 51 65 74 80 61V82L62 91 36 74ZM37 84 64 100 80 89V102L63 115 45 105Z" fill={p.steel}/>
        <path d="M42 118 80 137V149L45 130Z" fill={p.gold}/>
        <path d="M28 21 55 47 80 51V62L53 59 31 43Z" fill={p.gold} stroke={p.ink}/>
        {p.grade >= 9 && p.crest(49,73,.58)}
      </>)}
      <path d="M80 42 99 64 80 134 61 64Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M80 93V125L89 87Z" fill={p.edge}/>
      {p.crest(80,69,1.32)}{p.shine(48,41,.91)}
    </g>,
  },
  {
    key:'cuff', label:'护腕', match:/护腕|腕甲|腕铠|腕带|腕套|腕具|bracers?|wrist\s*(?:guard|band|cuff)s?/i,
    draw:p => <g transform="translate(4 4) rotate(-31 80 80)">
      <path d="M24 44H136L129 114Q80 145 31 114Z" fill={p.enamel} stroke={p.gold} strokeWidth="2.5"/>
      {collar(p,44,1.16)}
      <path d="M31 98Q80 125 129 98V114Q80 144 31 114Z" fill={p.steel} stroke={p.gold} strokeWidth="2"/>
      {p.mirror(<>
        <path d="M27 60 39 68 44 118 33 114ZM49 67 65 69 68 127 53 121Z" fill={p.body} stroke={p.gold} strokeWidth="1.4"/>
        <path d="M35 77 43 84 64 87M37 88 57 97 68 97" stroke={p.edge} strokeWidth="2"/>
      </>)}
      <path d="M51 88 80 63 109 88 80 125Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      {p.crest(80,91,1.44)}{p.shine(51,62)}
    </g>,
  },
  {
    key:'sleeve', label:'套袖', match:/套袖|袖套|护袖|臂套|袖甲|袖笼|冰袖|袖筒|arm\s*sleeves?/i,
    draw:p => <g transform="translate(8 4) rotate(-18 80 80)">
      <path d="M36 22Q80 6 124 22C146 68 109 81 116 109L103 136H57L45 111Q46 90 31 69 21 53 36 22Z" fill={p.enamel} stroke={p.edge} strokeWidth="2"/>
      <path d="M38 30Q22 65 59 84L54 50 82 122 58 121ZM118 29 100 80 122 55 89 116 113 104 118 71 132 58Z" fill={p.body}/>
      <path d="M49 77Q55 100 98 99L62 109 109 113 91 124H63Z" fill={p.steel}/>
      <path d="M52 116Q79 124 109 116L105 140Q80 150 55 140Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      {collar(p,24,.92)}
      <path d="M43 43 80 81 118 43M62 45 80 65 98 45M57 132 80 137 104 132" stroke={p.gold} strokeWidth="2.5"/>
      {p.crest(80,77,1.03)}{p.shine(64,34,.81)}
    </g>,
  },
  {
    key:'elbow', label:'护肘', match:/护肘|肘甲|肘铠|肘部|肘垫|肘套|elbow\s*(?:pads?|guards?)/i,
    draw:({body,ink,steel,enamel,gold,edge,crest,shine}) => <g transform="translate(-3 0) rotate(11 80 80)">
      <path d="M14 54 96 12 122 55 118 136 53 145 59 100 36 99Z" fill={body} stroke={steel} strokeWidth="2"/>
      <path d="M10 53 36 37 64 86 35 101ZM51 120 120 111 121 137 50 145Z" fill={enamel} stroke={gold} strokeWidth="2"/>
      <path d="M22 52 42 90M58 133 114 127" stroke={ink} strokeWidth="6" strokeDasharray="3 5"/>
      <path d="M43 47 91 13 128 28 148 64 135 99 85 116 54 98Z" fill={steel} stroke={gold} strokeWidth="2"/>
      <path d="M55 49 93 22 119 34 137 63 127 91 90 107 66 93Z" fill={body} stroke={ink} strokeWidth="2"/>
      <path d="M62 47 92 33 128 62 121 82 91 98 71 87Z" fill={enamel}/>
      <path d="M73 55 93 44 119 63M76 78 90 88 113 77" stroke={edge} strokeWidth="3"/>
      {crest(95,66,1.32)}{shine(68,39)}
    </g>,
  },
  {
    key:'wrap', label:'缠臂绷带', match:/缠臂(?:绷带|布|带)?|绑臂|护臂绷带|腕部绷带|臂部绷带|绷带护腕|绷带护臂|arm\s*wraps?/i,
    draw:p => <g transform="translate(5 1) rotate(15 80 80)">
      <path d="M69 102Q48 114 39 91T9 58L22 75 10 79Q22 80 31 113T80 130Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      {collar(p,24,.89)}
      <path d="M37 22 126 43 121 71 39 44ZM38 49 121 77 117 98 39 73ZM49 93 116 117 111 138 45 113Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M34 42 123 22 127 43 37 67ZM40 81 126 46 120 73 39 104ZM40 107 124 77 117 106 49 127Z" stroke={p.ink} strokeWidth="2" fill={p.steel}/>
      <path d="M40 50 120 31M50 91 117 64M49 115 114 91" stroke={p.edge} strokeDasharray="3 5" strokeWidth="2"/>
      <path d="M44 100 117 121 113 143 43 120Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      {p.crest(75,119,.89)}{p.shine(49,46,.82)}
    </g>,
  },
  {
    key:'armlet', label:'臂环', match:/臂环|臂镯|腕环|腕轮|臂钏|臂箍|臂圈|臂轮|臂饰|armlet/i,
    draw:({body,steel,enamel,gold,edge,mirror,crest,shine}) => <g transform="rotate(-26 80 80)">
      <ellipse cx="80" cy="75" rx="61" ry="42" stroke={gold} strokeWidth="15"/>
      <ellipse cx="80" cy="76" rx="60" ry="42" stroke={body} strokeWidth="7"/>
      {mirror(<>
        <path d="M18 66Q24 96 79 82L80 129 36 116 14 97Z" fill={enamel} stroke={gold} strokeWidth="3"/>
        <path d="M17 75Q52 59 72 79L47 74 42 90 34 85Z" fill={steel}/>
        <path d="M25 91 59 106 77 96M38 103 74 118" stroke={edge} strokeWidth="2"/>
        {crest(33,95,.61)}
      </>)}
      <path d="M80 61 106 105 80 147 54 105Z" fill={body} stroke={gold} strokeWidth="3"/>
      {crest(80,104,1.86)}{shine(58,36)}
    </g>,
  },
  {
    key:'buckler', label:'臂盾', match:/臂盾|腕盾|护臂盾|手盾|buckler|arm\s*shield/i,
    draw:({body,ink,steel,enamel,gold,edge,crest,shine}) => <g transform="translate(-3 4) rotate(31 80 80)">
      <path d="M43 20Q80 3 119 19L107 133Q80 151 52 134Z" fill={body} stroke={gold} strokeWidth="3"/>
      <path d="M41 21Q80 34 120 21L118 34Q78 48 42 34ZM50 122Q80 133 109 122L108 136Q80 149 52 136Z" fill={steel}/>
      <circle cx="80" cy="82" r="58" fill={steel} stroke={gold} strokeWidth="3"/>
      <circle cx="80" cy="82" r="49" fill={enamel} stroke={ink} strokeWidth="6"/>
      <circle cx="80" cy="82" r="54" stroke={edge} strokeDasharray="2 12" strokeWidth="3"/>
      {[0,90,180,270].map(a => <path key={a} transform={`rotate(${a} 80 82)`} d="M80 21 92 69 80 82 66 69Z" fill={body} stroke={gold} strokeWidth="2"/>)}
      {crest(80,82,1.8)}{shine(40,44)}
    </g>,
  },
  {
    key:'band', label:'臂章', match:/臂章|臂带|袖章|袖标|臂标|袖带|臂巾|arm\s*band/i,
    draw:p => <g transform="translate(4 -4) rotate(-15 80 80)">
      <path d="M23 41H137L133 102Q80 131 27 102Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      {collar(p,39,1.18)}
      <path d="M25 68Q80 91 135 68L132 90Q80 111 27 89Z" fill={p.body}/>
      <path d="M27 97Q80 118 131 97" stroke={p.edge} strokeWidth="3"/>
      <path d="M96 86 121 140 92 129 72 149 68 99Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      <path d="M61 53 109 61 117 95 90 121 57 93Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
      <path d="M68 88 87 104 106 88 98 104 89 113 79 104Z" fill={p.steel}/>
      {p.crest(87,79,1.35)}{p.shine(64,59,.87)}
    </g>,
  },
  {
    key:'watch', label:'战术腕表', match:/战术腕表|手表|腕表|腕机|腕式终端|腕载终端|智能手环|wrist\s*watch|smart\s*watch/i,
    draw:({body,ink,steel,enamel,gold,edge,color,crest,shine}) => <g transform="rotate(27 80 80)">
      <path d="M52 14H108L120 82 108 146H52L40 82Z" fill={body} stroke={steel} strokeWidth="2"/>
      <path d="M58 19H102V142H58Z" fill={enamel}/>
      <path d="M62 19V141M97 19V141" stroke={edge} strokeDasharray="2 5" strokeWidth="2"/>
      <path d="M67 27H93M67 132H93" stroke={ink} strokeWidth="7"/>
      <path d="M47 36H114L128 53V104L114 124H47L31 105V55ZM127 72H137V89H127Z" fill={steel} stroke={gold} strokeWidth="2"/>
      <circle cx="80" cy="80" r="44" fill={ink} stroke={body} strokeWidth="5"/>
      <circle cx="80" cy="80" r="35" stroke={color} strokeDasharray="3 6.16" strokeWidth="6"/>
      <path d="M80 52V80L105 89" stroke={edge} strokeWidth="5"/>
      <path d="M91 70 57 102" stroke={gold} strokeWidth="2"/>
      {crest(80,80,.67)}{shine(43,49,.93)}
    </g>,
  },
  {
    key:'prosthetic', label:'机械臂', match:/机械(?:义臂|手臂|臂|护臂)|动力臂|义肢|义臂|仿生臂|机甲臂|(?:bionic|prosthetic|robotic|mechanical)\s*arm/i,
    draw:({body,steel,ink,enamel,gold,edge,color,crest,shine}) => <g transform="translate(-3 4) rotate(9 80 80)">
      <path d="M25 31 49 13 120 58 130 81 103 135 58 135 81 85Z" fill={body} stroke={steel} strokeWidth="3"/>
      <path d="M38 56 74 95M53 45 89 80" stroke={gold} strokeWidth="7"/>
      <path d="M20 53 28 24 55 12 90 36 64 81 37 76Z" fill={steel} stroke={ink} strokeWidth="2"/>
      <path d="M21 51 45 24 76 47 57 72Z" fill={enamel}/>
      <path d="M28 55 46 32 67 48" stroke={edge} strokeWidth="3"/>
      <path d="M76 84 132 90 122 131 95 143 50 135Z" fill={steel} stroke={gold} strokeWidth="2"/>
      <path d="M80 92 123 96 109 121 63 127Z" fill={body}/>
      <path d="M91 101 83 116M103 102 95 115M114 104 107 114" stroke={color} strokeWidth="4"/>
      <circle cx="106" cy="65" r="32" fill={body} stroke={gold} strokeWidth="3"/>
      <circle cx="106" cy="65" r="24" stroke={steel} strokeWidth="7" strokeDasharray="9 6"/>
      {crest(106,65,1.21)}{shine(42,27)}
    </g>,
  },
]);
