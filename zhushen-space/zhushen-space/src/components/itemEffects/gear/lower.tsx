import { defineGear, type GearPaint } from './shared';

// 统一从腰头下缘（y=31）起线，让两条裤腿在裆部合拢，装饰随品级着色。
function waistband({ ink, gold, steel, crest }: GearPaint, y = 0) {
  return <g transform={'translate(0 '+y+')'}>
    <path fill={ink} stroke={gold} strokeWidth="2" d="M44 15Q80 19 116 15L119 31Q80 38 41 31Z"/>
    <path fill={steel} d="M50 14H58V35H48ZM102 14H110L112 35H102Z"/>
    {crest(80,25,.83)}
  </g>;
}

export const lower = defineGear([
  {
    key: 'trousers', label: '长裤', match: /长裤|牛仔裤|直筒裤|西裤|西装裤|皮裤|布裤|休闲裤|长褲|長褲|牛仔长裤|直筒长裤|jeans|slacks|\b(?:trousers|pants)\b|dress\s*pants|straight\s*trousers/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.body} stroke={p.steel} strokeWidth="2.5" d="M80 22H45L35 65 28 143 62 148 70 98 80 65Z"/>
        <path fill={p.enamel} d="M45 36 50 55 37 116 35 95 41 50Z"/>
        <path fill={p.ink} d="M73 59 47 87 60 84 44 140 57 140Z"/>
        <path fill={p.steel} d="M29 130 64 136 62 147 28 142Z"/>
        <path stroke={p.gold} strokeWidth="2.5" d="M39 58Q60 54 63 34M33 133 61 138"/>
        <path stroke={p.edge} strokeWidth="1.7" d="M39 88 55 91M36 99 48 94"/>
      </>)}
      <path stroke={p.gold} strokeWidth="2" d="M87 29V53L80 59"/>
      {waistband(p)}{p.shine(54,36,.74)}
    </>,
  },
  {
    key: 'cargo', label: '战术裤', match: /战术裤|战术长裤|作战裤|作战长裤|战斗裤|战裤|工装裤|工装长裤|军裤|迷彩裤|多袋裤|登山裤|冲锋裤|战地裤|(?:combat|cargo|tactical|army)\s*(?:pants|trousers)/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.body} stroke={p.steel} strokeWidth="2" d="M80 21H44L26 74 32 93 23 121 30 145 60 148 71 117 66 93 80 69Z"/>
        <path fill={p.ink} stroke={p.gold} d="M36 42 74 54 71 64 33 53ZM27 118 65 124 62 135 27 128Z"/>
        <path fill={p.enamel} stroke={p.steel} strokeWidth="2" d="M22 51 52 57 45 89 15 84Z"/>
        <path fill={p.ink} stroke={p.gold} d="M22 50 53 56 51 67 34 72 19 61Z"/>
        <circle cx="35" cy="63" r="3" fill={p.gold}/>
        <path fill={p.steel} stroke={p.ink} d="M40 90 63 86 70 101 60 118 37 112 33 98Z"/>
        <path fill={p.body} d="M42 95 59 92 64 99 57 112 42 108Z"/>
        <path stroke={p.color} strokeWidth="3" d="M44 103 58 101M34 136 52 140"/>
      </>)}{waistband(p)}{p.shine(39,90,.6)}
    </>,
  },
  {
    key: 'greaves', label: '腿甲', match: /腿甲|腿铠|护腿|护膝|胫甲|护胫|铁胫|膝甲|腿部装甲|铠裤|甲裤|裤甲|装甲裤|greaves?|cuisses?|leg\s*(?:guards?|armou?r)|knee\s*pads?/i,
    draw: ({ body, ink, steel, enamel, gold, edge, crest, mirror, shine }: GearPaint) => <>
      {mirror(<>
        <path fill={body} stroke={gold} strokeWidth="2" d="M24 25 65 12 76 45 67 79 62 133 40 149 25 128 32 79Z"/>
        <path fill={steel} d="M25 26 64 15 75 44 50 65 31 52ZM33 91 50 101 63 94 55 131 41 146Z"/>
        <path fill={enamel} d="M33 32 61 24 60 46 49 57 38 47ZM39 100 53 107 42 135Z"/>
        <path fill={ink} stroke={gold} strokeWidth="2.5" d="M17 53 48 65 74 50 68 86 47 104 28 87Z"/>
        <path fill={steel} d="M20 59 45 78 38 87ZM72 56 49 76 58 85Z"/>
        <path stroke={edge} strokeWidth="2" d="M33 39 45 49 62 33M33 111 36 128"/>
        {crest(48,78,1.22)}
      </>)}{shine(36,32,.85)}
    </>,
  },
  {
    key: 'tassets', label: '战裙', match: /战裙|战甲裙|裙甲|甲裙|裙铠|铠裙|护裙|鳞裙|护裆|腿裙|甲胄裙|重装裙|tassets?|faulds?|battle\s*skirt|armou?r(?:ed)?\s*skirt/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.body} stroke={p.gold} strokeWidth="2" d="M80 32H43L12 106 29 127 80 137Z"/>
        {[0,22,44].map(offset => <g key={offset} transform={'translate('+(-offset*.37)+' '+offset+')'}>
          <path fill={p.steel} stroke={p.ink} strokeWidth="2" d="M39 39H84L67 65 45 82 24 67Z"/>
          <path fill={p.enamel} d="M42 44H73L45 74 31 65Z"/>
          <path fill={p.gold} d="M30 62 44 67 60 57 45 73Z"/>
        </g>)}
      </>)}
      <path fill={p.body} stroke={p.gold} strokeWidth="2.5" d="M60 35H100L109 123 80 150 51 123Z"/>
      <path fill={p.enamel} d="M68 49H92L99 118 80 140 61 118Z"/>
      <path fill={p.gold} d="M80 56 89 109 80 126 71 109Z"/>
      {waistband(p,7)}{p.crest(80,78,1.16)}{p.shine(50,42,.67)}
    </>,
  },
  {
    key: 'pleats', label: '百褶裙', match: /百褶裙|短裙|迷你裙|格裙|水手裙|制服裙|褶裙|蓬蓬裙|伞裙|半身裙|裙裤|超短裙|mini\s*skirt|pleated\s*skirt|short\s*skirt/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.gold} strokeWidth="2" d="M45 35H115L150 111 132 127 111 125 100 134H60L49 125 28 127 10 111Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M58 45 27 123 14 111 47 45ZM68 43 48 122 31 120ZM77 46 59 130 52 123Z"/>
        <path fill={p.steel} d="M59 45 35 106 47 110 69 45ZM80 46 72 121 62 120Z"/>
        <path fill={p.gold} d="M17 95 31 108 47 107 62 115 80 116V122L61 121 46 113 30 114 14 101Z"/>
      </>)}
      {waistband(p,12)}
      <path fill={p.ink} stroke={p.gold} strokeWidth="2" d="M102 47 78 37 75 61 101 54 126 63 123 36Z"/>
      {p.crest(101,49,.94)}{p.shine(39,91,.68)}
    </>,
  },
  {
    key: 'gown', label: '长裙', match: /长裙|长纱裙|裙摆|长摆裙|罗裙|襦裙|裙裳|裙装|马面裙|鱼尾裙|礼裙|纱裙|曳地裙|丝裙|长筒裙|曳地长裙|裙子|\bskirts?\b|(?:maxi|long|silk)\s*skirt|petticoat/i,
    draw: (p: GearPaint) => <>
      <path fill={p.steel} stroke={p.gold} strokeWidth="2" d="M47 19H113Q114 87 149 131L120 145 96 141 77 150 49 142 30 144 11 131Q46 87 47 19Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M44 31 71 24Q59 98 30 140L14 130Q41 87 44 31Z"/>
        <path fill={p.body} d="M67 27 78 33 61 142 46 139Q68 87 67 27Z"/>
        <path fill={p.gold} d="M18 119 32 130 47 126 64 132 80 134V139L64 137 46 132 32 135 15 124Z"/>
        <path fill={p.ink} d="M55 68 42 105 33 115Z"/>
      </>)}
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M44 17Q84 34 116 16L115 31 58 48 32 103 45 93 50 107 65 49 45 33Z"/>
      {p.crest(63,40,1.05)}{p.shine(89,95,.76)}
    </>,
  },
  {
    key: 'shorts', label: '短裤', match: /短裤|热裤|五分裤|中裤|沙滩裤|短褲|shorts\b|bermudas?/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M80 33H43L24 57 9 118 67 132 80 93Z"/>
        <path fill={p.body} d="M80 46H43L33 85 16 112 66 123 80 91Z"/>
        <path fill={p.steel} d="M13 101 71 115 67 128 10 116ZM31 53 48 47 38 73 21 85Z"/>
        <path stroke={p.gold} strokeWidth="3" d="M25 88Q51 80 57 51M18 110 63 121"/>
        <path fill={p.ink} d="M76 64 47 98 66 90 62 106Z"/>
      </>)}
      {waistband(p,16)}
      <path stroke={p.gold} strokeWidth="3" d="M80 46 68 73M80 46 94 66"/>
      {p.shine(53,54,.79)}
    </>,
  },
  {
    key: 'leggings', label: '紧身裤', match: /紧身裤|紧身长裤|打底裤|连裤袜|长筒袜|丝袜|束腿裤|瑜伽裤|压缩裤|紧身衣裤|leggings|tights|pantyhose|stockings/i,
    draw: (p: GearPaint) => <>
      <path fill={p.ink} stroke={p.edge} strokeWidth="2" d="M47 12H113Q126 35 117 66L107 101Q113 113 105 147H90L85 101 80 62 75 101 70 147H55Q47 113 53 101L43 66Q34 35 47 12Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M42 38 64 49 74 84 62 73 69 95 47 64ZM54 104 68 116 59 137Z"/>
        <path fill={p.steel} d="M46 16 80 21V38L42 27ZM47 72 70 98 58 93 69 107 54 100Z"/>
        <path stroke={p.gold} strokeWidth="3" d="M42 31 80 42M56 139H70"/>
      </>)}
      {p.crest(80,34,.91)}{p.shine(45,45,.65)}
    </>,
  },
  {
    key: 'bloomers', label: '灯笼裤', match: /灯笼裤|哈伦裤|马裤|功夫裤|练功裤|束脚裤|猎装裤|武道裤|运动裤|束口裤|bloomers|harem\s*pants|joggers|breeches/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M80 22H46Q-16 85 30 109L27 116 36 122 38 146H65L66 121 75 108 70 99 80 74Z"/>
        <path fill={p.body} d="M54 32Q4 95 45 113L30 90Q30 66 54 32ZM78 42 55 94 67 84 54 118 77 73Z"/>
        <path fill={p.steel} d="M52 57Q37 91 49 107L46 85Z"/>
        <path fill={p.ink} stroke={p.gold} strokeWidth="2" d="M33 116 67 119 64 146H38Z"/>
        <path stroke={p.color} strokeWidth="3" d="M37 123 65 134M38 132 63 141"/>
      </>)}{waistband(p)}{p.shine(40,54,.86)}
    </>,
  },
  {
    key: 'hakama', label: '袴裤', match: /袴裤|武士袴|剑道袴|袴裙|袴衫|马乘袴|行灯袴|和服袴|阔腿裤|宽腿裤|裙袴|hakama|wide[\s-]*leg\s*(?:pants|trousers)/i,
    draw: (p: GearPaint) => <>
      {p.mirror(<>
        <path fill={p.body} stroke={p.gold} strokeWidth="2" d="M80 24H43L12 133 63 147 80 105Z"/>
        <path fill={p.enamel} d="M51 33 18 130 30 134ZM68 33 49 139 61 141 73 34Z"/>
        <path fill={p.steel} d="M56 33 34 133 43 136Z"/>
        <path stroke={p.gold} strokeWidth="2" d="M20 121 58 133 69 117"/>
      </>)}
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M41 15 117 18 120 34H40ZM82 32 56 71 73 64 80 41 93 69 108 75Z"/>
      <path fill={p.ink} stroke={p.gold} strokeWidth="2" d="M80 30 48 23 53 44 80 36 107 44 112 23Z"/>
      {p.crest(80,33,.9)}{p.shine(46,42,.7)}
    </>,
  },
]);
