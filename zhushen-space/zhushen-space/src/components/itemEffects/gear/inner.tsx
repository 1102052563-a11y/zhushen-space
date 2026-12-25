import { defineGear, type GearPaint } from './shared';

export const inner = defineGear([
  {
    key: 'shirt', label: '衬衫', match: /衬衫|衬衣|襯衫|襯衣|白衫|正装衫|翻领衫|翻领衬衫|\bshirts?\b|dress\s*shirt|blouse|button[\s-]*down/i,
    draw: (p: GearPaint) => <>
      <path fill={p.steel} stroke={p.gold} strokeWidth="2" d="M57 20 29 33 13 123 30 129 47 70 42 136Q80 153 118 136L113 70 130 129 147 123 131 33 103 20Z"/>
      {p.mirror(<>
        <path fill={p.body} d="M45 44 39 78 22 105 29 116 47 68 44 114 59 124 52 103 62 107 47 84Z"/>
        <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M14 112 34 118 29 132 10 126Z"/>
        <path stroke={p.ink} strokeWidth="1.8" d="M43 129 80 138V52"/>
      </>)}
      <path fill={p.ink} d="M56 20 80 49 104 20 99 13H61Z"/>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M61 13 80 43 59 57 49 24ZM99 13 80 43 101 57 111 24Z"/>
      <path fill={p.body} d="M90 67H109V83L100 90 90 83Z"/>
      <path stroke={p.ink} strokeWidth="5" strokeDasharray=".1 16" d="M80 69V125"/>
      {p.crest(80,48,.8)}{p.shine(37,38,.75)}
    </>,
  },
  {
    key: 'tee', label: '短袖T恤', match: /短袖T恤|T[\s-]*恤|T衫|体恤衫|短袖衫|短袖上衣|圆领衫|短袖|圆领短袖|汗衫|t[\s-]*shirt|\btee\b/i,
    draw: (p: GearPaint) => <>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M54 23 22 35 8 72 33 81 44 64 39 136Q80 143 121 136L116 64 127 81 152 72 138 35 106 23Q80 45 54 23Z"/>
      <path fill={p.body} d="M58 38 80 47 103 37 119 50 111 79 117 131 86 136 53 130 67 116 46 119 51 77 35 47Z"/>
      {p.mirror(<>
        <path fill={p.steel} d="M14 60 38 70 33 80 9 71ZM46 26 54 23Q64 39 80 34V46Q61 47 46 26Z"/>
        <path fill={p.gold} d="M80 71 49 58 62 77 72 81 56 78 80 106Z"/>
      </>)}
      <path fill={p.ink} d="M80 56 96 78 80 99 64 78Z"/>
      {p.crest(80,78,1.1)}{p.shine(42,42,.7)}
    </>,
  },
  {
    key: 'tank', label: '汗背心', match: /汗背心|背心|无袖衫|吊带衫|无袖内衣|吊带内衣|小背心|坎肩|马甲|tank\s*top|singlet|camisole|undershirt/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.gold} strokeWidth="2.5" d="M37 17 57 12Q58 59 80 59T103 12L123 17Q109 68 131 80L121 143Q80 152 39 143L29 80Q51 68 37 17Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M47 19 55 17Q57 60 80 60V70Q59 70 51 41Q56 73 36 86L32 79Q47 68 47 19Z"/>
        <path fill={p.steel} d="M34 93 63 106 49 127 53 109ZM40 133 80 138V145L40 141Z"/>
        <path fill={p.color} d="M51 74 77 83 80 109 61 92 72 94Z"/>
      </>)}
      {p.crest(80,86,.89)}{p.shine(50,34,.65)}
    </>,
  },
  {
    key: 'knit', label: '高领衫', match: /高领衫|高领内衫|高领毛衣|高领打底|针织衫|毛衫|毛衣|羊绒衫|保暖内衣|打底衫|长袖衫|turtleneck|sweater|pullover|knitwear/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.steel} strokeWidth="2" d="M56 27 24 41 10 92 15 137 34 138 35 96 46 72 41 136 119 136 114 72 125 96 126 138 145 137 150 92 136 41 104 27Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M57 29 25 44 20 62 43 54 80 80V48ZM32 76 15 94 23 110Z"/>
        <path fill={p.steel} d="M22 66 44 60 80 89V98L43 68 19 75ZM17 119 34 118 32 136H18Z"/>
        <path stroke={p.color} strokeWidth="2" d="M25 48 42 42 80 64M46 88 80 106"/>
      </>)}
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M54 11H106L104 37Q80 48 56 37ZM41 126H119V144H41Z"/>
      <path stroke={p.ink} strokeWidth="3" strokeDasharray="1 6" d="M59 25H102M45 135H119"/>
      {p.crest(80,64,1.04)}{p.shine(40,42,.74)}
    </>,
  },
  {
    key: 'wrap', label: '中衣', match: /中衣|里衣|里衫|亵衣|衬袍|交领内衫|交领内衣|交领中衣|襦衣|襦袢|juban/i,
    draw: (p: GearPaint) => <>
      <path fill={p.steel} stroke={p.gold} strokeWidth="2" d="M55 19 17 35 8 99 37 108 47 65 38 135 119 142 113 65 123 108 152 99 143 35 105 19Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M10 82 39 92 36 106 9 98ZM46 37 29 69 37 65 33 84 46 61Z"/>
        <path fill={p.body} d="M49 69 44 122 67 126 53 107 63 104 48 94Z"/>
      </>)}
      <path fill={p.ink} d="M55 19 80 66 105 19 98 13H62Z"/>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M62 13 90 59 81 72 49 22ZM98 13 110 22 59 94 56 136 40 134 45 92Z"/>
      <path fill={p.body} stroke={p.gold} d="M44 85 116 95 114 107 43 98ZM54 95 85 127 66 124 47 98Z"/>
      {p.crest(56,94,.91)}{p.shine(98,36,.69)}
    </>,
  },
  {
    key: 'mail', label: '锁子甲', match: /锁子甲|锁甲|锁链甲|锁链衫|链甲|链衣|链衫|环甲|环锁甲|锁子内甲|锁子衫|锁子衣|chain\s*mail|hauberk|mail\s*shirt/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.steel} strokeWidth="3" d="M53 17 19 30 9 80 38 90 42 65 36 141 72 147 80 125 88 147 124 141 118 65 122 90 151 80 141 30 107 17 80 35Z"/>
      <path stroke={p.steel} strokeWidth="5" strokeDasharray="2 9" d="M50 56H110M45 66H115M50 76H110M45 86H115M50 96H110M45 106H115M50 116H110M45 126H68M92 126H115"/>
      {p.mirror(<>
        <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M19 30 52 17 80 34V55L49 37 15 53ZM12 68 40 76 38 89 10 80ZM37 130 73 136 71 146 36 140Z"/>
        <path stroke={p.edge} strokeWidth="3" strokeDasharray="3 6" d="M20 60 36 64M22 37 50 27 80 45"/>
      </>)}{p.crest(80,44,.91)}{p.shine(48,33,.75)}
    </>,
  },
  {
    key: 'gambeson', label: '绗缝内甲', match: /绗缝内甲|绗缝甲|绗缝衣|软质内甲|护身软甲|衬甲|棉甲|布甲|软甲|软铠|软猬甲|内甲|衬垫|厚布内衬|甲衣|gambeson|padded\s*(?:armou?r|lining)|quilted\s*(?:jacket|vest)/i,
    draw: (p: GearPaint) => <>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M54 14H106L112 26 138 36 151 86 125 96 109 67 107 104 125 138 93 146 80 127 67 146 35 138 53 104 51 67 35 96 9 86 22 36 48 26Z"/>
      {p.mirror(<>
        <path fill={p.body} d="M47 29 57 38 80 44V126L63 139 43 134 59 103Z"/>
        <path stroke={p.steel} strokeWidth="2" d="M50 48 80 78 54 104 78 128M53 76 80 103 48 133M57 70 78 49M20 76 43 43M28 84 46 59"/>
        <path fill={p.gold} d="M12 74 39 84 35 95 10 85ZM54 25 80 31V39L53 32Z"/>
      </>)}
      {[52,74,96,118].map(y => <path key={y} transform={'translate(80 '+y+')'} fill={p.ink} stroke={p.gold} strokeWidth="1.5" d="M-13-4H13V4H-13Z"/>)}
      {p.crest(80,38,.87)}{p.shine(38,45,.76)}
    </>,
  },
  {
    key: 'corset', label: '束身衣', match: /束身衣|束身内衣|紧身胸衣|束胸衣|塑身衣|胸衣|corset|bustier|bodice/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.gold} strokeWidth="2" d="M27 32 46 20 80 38 114 20 133 32Q106 78 128 127L107 122 80 145 53 122 32 127Q54 78 27 32Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M30 33 47 24 68 41 64 69 42 56ZM42 67 61 80 55 113 38 120Q47 91 42 67Z"/>
        <path fill={p.steel} d="M47 22Q72 78 51 122L62 128Q77 71 47 22ZM34 46 80 71V77L39 56Z"/>
        <path stroke={p.gold} strokeWidth="2.5" d="M67 53 93 70 67 87 93 104 77 120"/>
      </>)}{p.crest(80,48,.95)}{p.shine(44,35,.76)}
    </>,
  },
  {
    key: 'bindings', label: '裹胸', match: /裹胸|抹胸|束胸布|裹身布|束胸带|胸部绷带|缠胸布|缠身绷带|绑胸|bandeau|chest\s*wrap|sarashi/i,
    draw: (p: GearPaint) => <>
      <path fill={p.body} stroke={p.gold} strokeWidth="2" d="M20 44Q80 16 140 44L129 104Q80 127 31 104Z"/>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M30 83 132 55 128 83 33 111ZM105 91Q115 111 144 119L127 125 134 139Q104 132 94 101Z"/>
      <path fill={p.steel} stroke={p.ink} strokeWidth="2" d="M18 43 139 65 133 88 23 64ZM24 72 131 98 126 115 30 94ZM27 59 143 36 140 54 22 78Z"/>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M113 93Q97 112 72 128L89 129 87 146Q110 127 119 100Z"/>
      <path stroke={p.ink} strokeDasharray="3 5" d="M32 68 132 47M33 89 97 105"/>
      {p.crest(111,96,1.16)}{p.shine(43,56,.85)}
    </>,
  },
  {
    key: 'compression', label: '紧身衣', match: /紧身衣|紧身内衣|紧身衫|压缩衣|贴身衣|速干衣|速干衫|弹力衣|作战内衬|战术内衬|纳米内衬|潜水服|连体衣|bodysuit|compression\s*shirt|base\s*layer|wetsuit/i,
    draw: (p: GearPaint) => <>
      <path fill={p.ink} stroke={p.steel} strokeWidth="2.5" d="M58 14H102L105 26 128 35 150 130 137 136 111 71 103 99 116 130 80 149 44 130 57 99 49 71 23 136 10 130 32 35 55 26Z"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M31 48 56 30 80 48V75L51 49 46 65 41 53 17 127ZM52 63 74 80 77 114 61 96ZM55 114 80 128V145L47 129Z"/>
        <path fill={p.steel} d="M59 18 80 21V35L60 26ZM17 103 33 96 25 119 15 123ZM55 74 73 102 61 97Z"/>
        <path stroke={p.color} strokeWidth="2.5" d="M51 54 80 81M59 106 80 120"/>
      </>)}{p.crest(80,56,1)}{p.shine(39,43,.73)}
    </>,
  },
]);
