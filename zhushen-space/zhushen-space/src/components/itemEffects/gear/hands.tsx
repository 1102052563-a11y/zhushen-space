import { defineGear, type GearPaint } from './shared';

// 指节朝上，指根埋在掌片之下；指长和张角分别控制，短截时露出手套的内圈。
function fingers({ body, ink, steel, gold, edge, enamel }: GearPaint, cut = false) {
  return [[59, 18, -11], [78, 10, -3], [97, 18, 6], [115, 34, 14]].map(([x, y, angle], i) =>
    <g key={x} transform={`translate(${x} 74) rotate(${angle}) scale(${i === 3 ? .84 : 1} 1) translate(0 ${cut ? -30 + i * 2 : y - 74})`}>
      <path fill={body} stroke={steel} strokeWidth="1.7" d={`M-9 ${cut ? 37 : 80 - y}V10Q-9-1 0 0Q9 0 9 10V${cut ? 37 : 80 - y}Z`}/>
      {cut ? <>
        <ellipse cy="5" rx="9" ry="5" fill={ink} stroke={gold} strokeWidth="2.5"/>
        <path d="M-8 13Q0 17 8 13V23L0 27-8 23Z" fill={enamel}/>
      </> : <>
        <path fill={enamel} d="M-6 20V10Q-5 2 1 3L-1 17ZM-6 25 3 23 0 37-6 40Z"/>
        <path d="M-8 21 6 19M-7 42 6 40" stroke={ink} strokeWidth="3.5"/>
        <path d="M-6 22 3 21M-6 43 2 42" stroke={edge}/>
      </>}
    </g>);
}

export const hands = defineGear([
  {
    key: 'leather', label: '皮手套', match: /皮(?:革|质)?手套|鹿皮护手|leather\s*gloves?/i,
    draw: (p: GearPaint) => {
      const { body, ink, enamel, edge, steel, gold, crest, shine } = p;
      return <g transform="translate(4 2) rotate(10 80 80)">
        {fingers(p)}
        <path fill={body} stroke={steel} strokeWidth="2" d="M51 67Q48 87 41 80L27 64Q15 57 14 72C19 87 32 105 51 116L53 132H108L110 110Q126 84 124 69L101 66 92 61 81 65 70 61Z"/>
        <path fill={enamel} d="M18 68 43 88 48 106 28 87ZM52 72 77 86 82 106 61 92ZM120 71 112 95 89 108 96 87Z"/>
        <path d="M48 79Q49 100 66 111M55 65 80 80 112 66M60 71 79 90 102 75" stroke={gold} strokeWidth="1.8"/>
        <path fill={ink} stroke={gold} strokeWidth="2" d="M46 112Q76 120 112 108L114 139Q79 149 45 141Z"/>
        <path fill={enamel} d="M48 117Q78 125 111 113V130L48 137Z"/>
        <path d="M49 139 109 134" stroke={edge} strokeDasharray="3 4" strokeWidth="2"/>
        {crest(79,126,1.04)}{shine(48,119,.62)}
      </g>;
    },
  },
  {
    key: 'fingerless', label: '露指手套', match: /(?:露指|半指|断指|无指|截指|短指|半掌|战术|格斗)(?:式|型|皮)?(?:手套|护手|拳套)|fingerless|tactical\s*gloves?/i,
    draw: (p: GearPaint) => {
      const { body, ink, enamel, edge, steel, gold, color, crest, shine } = p;
      return <g transform="translate(1 -23) rotate(-13 92 80) scale(1.1)">
        {fingers(p, true)}
        <path fill={ink} stroke={steel} strokeWidth="2" d="M51 73 46 81 28 66 13 79 33 104 56 120 59 142H112V121L123 96V76L97 69 71 67Z"/>
        <path fill={body} d="M50 79 81 88 119 76 113 105 99 116H65L39 97 26 80 33 76Z"/>
        <path fill={enamel} d="M46 90 72 102 83 117 60 111ZM97 104 116 88 110 106 91 117Z"/>
        <ellipse cx="21" cy="73" rx="11" ry="5" transform="rotate(-40 21 73)" fill={ink} stroke={gold} strokeWidth="2"/>
        {[59, 78, 97, 115].map((x, i) => <g key={x} transform={`translate(${x} ${75 + i * 2})`}>
          <path fill={steel} stroke={ink} d="M-9-6-4-10H5L9-5V6L0 11-9 6Z"/>
          <path fill={ink} d="M-5-4H5V4L0 7-5 4Z"/><path stroke={color} strokeWidth="3" d="M-2-1H2"/>
        </g>)}
        <path fill={body} stroke={steel} strokeWidth="2" d="M53 116H114V139H53Z"/>
        <path fill={enamel} stroke={ink} strokeWidth="2" d="M55 119H99L108 128 99 136H55Z"/>
        <path d="M61 124H76M61 129H70" stroke={edge} strokeWidth="2"/>
        {crest(95,128,.73)}{shine(56,72,.61)}
      </g>;
    },
  },
  {
    key: 'plate', label: '板甲护手', match: /(?:板甲|重甲|铠甲|骑士|金属|精钢|机械|机械动力|铁|钢|锁子|鳞甲|装甲)(?:手套|护手|拳套)|手甲|手铠|拳甲|拳铠|gauntlets?/i,
    draw: ({ body, ink, enamel, steel, gold, edge, crest, shine }: GearPaint) => <g transform="translate(3 1) rotate(18 80 80)">
      <path fill={body} stroke={gold} strokeWidth="2" d="M36 54 46 27 102 21 131 46 121 73 109 93 56 101 30 79Z"/>
      {[36, 61, 86, 111].map((x, i) => <g key={x} transform={`translate(${x} ${[39,29,27,35][i]}) rotate(${(i-1)*5})`}>
        <path fill={steel} stroke={ink} strokeWidth="2" d="M-10 35-12 0-3-11H7L13-1 11 36Z"/>
        <path fill={body} d="M-10 0 3 5 11-1 10 30H-9Z"/>
        <path fill={enamel} d="M-10 9 0 14 10 9V19L0 24-10 19Z"/>
        <path stroke={gold} strokeWidth="2" d="M-9 9 0 13 11 8M-9 21 0 26 10 21"/>
      </g>)}
      <path fill={steel} stroke={ink} strokeWidth="2" d="M40 56 64 48 86 50 102 45 129 53 119 79 104 94 76 107 42 84Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M51 57 80 65 120 52 113 74 81 98 52 79Z"/>
      <path fill={body} d="M118 58 96 79 80 96 85 65Z"/>
      <path fill={steel} stroke={ink} strokeWidth="2" d="M46 92 26 80 23 53 40 43 65 57 57 72 45 68 55 83Z"/>
      <path fill={enamel} d="M25 56 41 49 42 77 53 85 43 87 30 76Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M46 88 78 102 113 84 135 129 78 149 27 130Z"/>
      <path fill={steel} d="M43 98 78 114 115 94 123 111 78 132 35 115Z"/>
      <path d="M32 126 78 144 129 124M41 104 78 121 116 100" stroke={edge} strokeWidth="2"/>
      {crest(81,71,1.17)}{crest(78,126,.72)}{shine(64,26,.78)}
    </g>,
  },
  {
    key: 'boxing', label: '拳击手套', match: /拳击(?:手套|拳套)?|搏击手套|拳王手套|拳套|boxing\s*gloves?/i,
    draw: ({ body, ink, enamel, steel, gold, pearl, color, crest, shine }: GearPaint) => <g transform="translate(5 1) rotate(-16 80 80)">
      <path fill={enamel} stroke={steel} strokeWidth="2.5" d="M46 114Q18 91 19 70 19 49 38 56 37 19 76 13C119 7 144 25 138 61Q135 87 111 109L107 139H47Z"/>
      <path fill={body} d="M45 112 30 89Q56 108 59 76C72 101 126 67 136 43Q139 81 111 108L110 121Z"/>
      <path fill={pearl} opacity=".67" d="M50 49Q47 22 87 19 64 26 60 43ZM23 72Q22 59 33 60Z"/>
      <path d="M40 56Q39 81 58 80M58 67Q65 92 42 103" stroke={ink} strokeWidth="3"/>
      <path fill={gold} d="M65 55 95 70 126 43 98 80Z"/>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M43 102Q78 110 115 102V141Q76 148 43 141Z"/>
      <path fill={steel} d="M47 109Q78 117 111 109V136Q73 141 47 136Z"/>
      <path fill={color} stroke={ink} strokeWidth="2" d="M51 115 80 119 107 115V131L80 135 51 131Z"/>
      {crest(79,125,.93)}{shine(60,28,.89)}
    </g>,
  },
  {
    key: 'archer', label: '射箭手套', match: /(?:弓手|弓箭手|射箭|拉弓|控弦|射手|猎弓|弓道|三指)(?:用)?(?:手套|护手|护指)|护指套|arch(?:er|ery)[’'s ]*glove/i,
    draw: ({ body, ink, enamel, gold, steel, edge, crest, shine }: GearPaint) => <g transform="translate(4 1) rotate(12 80 80)">
      {[-1, 0, 1].map(i => <g key={i} transform={`translate(80 111) rotate(${i * 21}) translate(0 ${i ? -90 : -101})`}>
        <path fill={body} stroke={gold} strokeWidth="2" d="M-8 103-14 19Q-15 0 0 0T14 19L8 103Z"/>
        <path fill={enamel} d="M-10 28V14Q-8 4 0 4 10 6 10 14V28L0 38Z"/>
        <path stroke={edge} strokeWidth="1.5" d="M-5 10V21L0 28 5 21M-7 54V71"/>
        <path fill={steel} d="M-13 34 0 42 13 34V44L0 52-13 44Z"/>
        <path fill={ink} d="M-3 53 0 57 5 52 0 83Z"/>
      </g>)}
      <path fill={enamel} stroke={gold} strokeWidth="2.5" d="M30 84 80 101 130 84 111 126H47Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M37 111Q80 122 123 111L126 137Q80 151 34 137Z"/>
      <path d="M40 131Q80 142 120 131" stroke={edge} strokeDasharray="4 4" strokeWidth="2"/>
      <path fill={gold} d="M51 100 80 114 108 100 80 137Z"/>
      {crest(80,117,1.34)}{shine(79,46,.66)}
    </g>,
  },
  {
    key: 'mitten', label: '连指手套', match: /(?:连指|并指|保暖|防寒|绒毛|绒线|羊毛|毛绒|棉|雪地|滑雪|针织|毛线)手套|mittens?/i,
    draw: ({ body, enamel, steel, gold, edge, pearl, crest, shine }: GearPaint) => <g transform="translate(0 -2) rotate(24 80 80)">
      <path fill={enamel} stroke={edge} strokeWidth="2" d="M53 120C48 102 2 85 16 60Q30 44 48 75V48C48 1 119-5 125 43Q131 82 108 126Z"/>
      <path fill={body} d="M49 77Q53 103 18 70 15 84 54 118L108 126Q130 86 124 43 114 82 78 101Z"/>
      <path d="M57 45 70 35 84 45 98 35 113 45M56 54 70 44 84 54 98 44 116 54M53 94 67 84 81 94 95 84 109 94" stroke={pearl} strokeWidth="3"/>
      <path fill={gold} d="M83 46 89 65 109 71 89 77 83 99 76 77 57 71 76 65Z"/>
      <path fill={steel} stroke={pearl} strokeWidth="2" d="M42 116Q37 102 52 105 55 98 67 106 79 99 87 106 101 102 103 107 121 100 118 116 126 130 117 133 118 146 103 142 93 151 83 143 72 149 64 142 49 149 46 138 35 137 42 125Z"/>
      <path d="M53 121 58 136M68 113 72 139M87 118V137M109 113 103 137" stroke={body} strokeWidth="3"/>
      {crest(83,71,.87)}{shine(61,24,.64)}
    </g>,
  },
  {
    key: 'talon', label: '爪刃手套', match: /(?:爪刃|利爪|兽爪|鹰爪|龙爪|狼爪|爪|刃|尖刺)(?:手套|护手|拳套)|爪套|claw(?:ed)?\s*(?:glove|gauntlet)/i,
    draw: ({ body, steel, ink, gold, enamel, edge, crest, shine }) => <g transform="translate(-5 -1) rotate(25 80 80)">
      <path d="M42 62 120 64 109 133 63 143 31 95Z" fill={body} stroke={gold} strokeWidth="2"/>
      {[-2,-1,0,1,2].map(i => <g key={i} transform={`translate(80 112) rotate(${i*19}) translate(0 ${-102+Math.abs(i)*6})`}>
        <path d="M-10 74-11 48Q-9 24 10 0L5 40 12 60 6 77Z" fill={steel} stroke={ink} strokeWidth="2"/>
        <path d="M-8 44Q-4 28 8 6L-1 43Z" fill={edge}/>
        <path d="M0 70 0 44 10 2 6 41 11 53Z" fill={body}/>
        <path d="M-11 42 1 51 9 44 13 71 0 83-13 66Z" fill={enamel} stroke={gold} strokeWidth="2"/>
        <path d="M-9 50 0 61 9 55 1 74Z" fill={ink}/>
      </g>)}
      <path fill={steel} d="M30 75 78 100 132 76 112 117 120 137 80 150 39 138 48 117Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M37 82 80 103 124 82 106 111 114 135 81 146 45 135 53 111Z"/>
      <path d="M46 104 80 125 111 104M48 130 80 140 109 131" stroke={edge} strokeWidth="2.4"/>
      {crest(80,109,1.38)}{shine(84,30,.82)}
    </g>,
  },
  {
    key: 'wrap', label: '缠手绷带', match: /缠手(?:布|带|绷带)?|绑手带|拳带|拳击绷带|护手绷带|手部绷带|拳缠布|hand\s*wraps?/i,
    draw: ({ body, steel, ink, gold, enamel, edge, crest, shine }) => <g transform="translate(6 -3) rotate(-24 80 80)">
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M73 105Q65 112 38 104L8 95 18 114 8 125Q62 141 90 110Z"/>
      <path fill={body} stroke={steel} strokeWidth="2" d="M41 83 34 44Q32 23 55 29 66 8 81 19 95 7 107 24 124 20 129 40L125 78 106 100 110 134H51L56 106Z"/>
      <path d="M56 29 62 59M82 19 86 56M107 24 110 58" stroke={ink} strokeWidth="4"/>
      <path d="M40 40 51 35M64 30 74 27M89 27 99 24M113 31 120 30" stroke={edge} strokeWidth="4"/>
      <path fill={steel} stroke={ink} strokeWidth="2" d="M36 40 129 52 130 67 37 55ZM42 60 129 35 131 48 42 74ZM49 68 122 77 115 94 42 80Z"/>
      <path fill={enamel} stroke={ink} strokeWidth="2" d="M56 98 23 72Q14 54 32 47L70 44Q76 60 48 63L80 86Z"/>
      <path fill={steel} stroke={ink} strokeWidth="2" d="M23 53 40 78 27 78 19 65ZM25 78 46 58 59 68 39 89ZM39 89 92 52 115 57 55 104ZM53 104 125 67 113 91 56 118ZM52 114 109 97V112L51 130ZM51 121 111 116V134L54 140Z"/>
      <path d="M49 78 104 112" stroke={gold} strokeWidth="7"/>
      <path d="M56 130 105 126" stroke={body} strokeDasharray="5 4" strokeWidth="2"/>
      {crest(78,96,.94)}{shine(80,47,.68)}
    </g>,
  },
  {
    key: 'opera', label: '长礼服手套', match: /(?:蕾丝|丝绸|丝质|长筒|长款|礼服|晚宴|白丝|黑丝|天鹅绒|丝绒|花边|长|长礼服)手套|opera\s*gloves?|lace\s*gloves?/i,
    draw: (p: GearPaint) => {
      const { body, enamel, edge, gold, pearl, crest, shine } = p;
      return <g transform="translate(5 -3) rotate(36 80 80)">
        <g transform="translate(31 -1) scale(.61 .68)">{fingers(p)}</g>
        <path d="M62 45Q60 62 53 51L40 41Q30 38 35 51L60 84Q69 107 43 142Q80 154 117 142 91 104 98 79L107 46 82 40Z" fill={enamel} stroke={edge} strokeWidth="2"/>
        <path d="M106 49 85 84 96 134 111 138Q88 99 98 76ZM63 92 66 119 54 138 46 140Z" fill={body}/>
        <path d="M70 58 80 85 89 56M66 112 80 87 101 114 80 134Z" stroke={gold} strokeWidth="2"/>
        {[47,64,81,98,115].map((x,i) => <g key={x} transform={`translate(${x} ${134 - 2*(i-2)**2})`}>
          <path d="M0-9Q-16-6-9 8L0 18 9 8Q16-6 0-9Z" fill={body} stroke={pearl} strokeWidth="2"/>
          <path d="M0-5-4 4 0 11 4 4Z" fill={edge}/>
        </g>)}
        {crest(80,86,.82)}{shine(58,51,.58)}
      </g>;
    },
  },
  {
    key: 'knuckles', label: '指虎', match: /指虎|拳刺|拳扣|铁莲花|brass\s*knuckles|knuckle\s*dusters?/i,
    draw: ({ body, steel, ink, gold, enamel, edge, crest, shine }) => <g transform="translate(7 3) rotate(-27 80 80)">
      <path d="M29 80Q28 94 57 104L36 117 50 131H111L124 117 103 104Q132 94 131 80L112 76Q116 104 80 101 44 104 48 76Z" fill={steel} stroke={gold} strokeWidth="3"/>
      <path d="M38 91Q79 65 122 90L128 81 113 75 97 74 79 67 61 74 50 77 35 81Z" fill={body} stroke={gold} strokeWidth="2"/>
      {[29,63,97,131].map((x,i) => <g key={x} transform={`translate(${x} ${i===0 || i===3 ? 64 : 55})`}>
        <path d="M-17-8-4-32 4-32 17-8Z" fill={steel} stroke={ink}/>
        <circle r="16" stroke={gold} strokeWidth="10"/>
        <circle r="15" stroke={body} strokeWidth="5"/>
        <path d="M-14-4A14 14 0 0 1 7-13" stroke={edge} strokeWidth="2"/>
        <path d="M0-29-5-20 0-15 5-20Z" fill={enamel}/>
      </g>)}
      <path d="M41 117 79 106 119 117 109 128H51Z" fill={body} stroke={gold} strokeWidth="2"/>
      <path d="M49 119H111" stroke={edge} strokeDasharray="6 4" strokeWidth="3"/>
      {crest(80,118,1.02)}{shine(47,50,.75)}
    </g>,
  },
]);
