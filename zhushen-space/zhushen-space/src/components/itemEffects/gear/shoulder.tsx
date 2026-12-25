import { defineGear, type GearPaint } from './shared';

export const shoulder = defineGear([
  {
    key: 'pauldron', label: '肩甲', match: /肩甲|肩铠|肩胄|肩盾|护肩|肩护|肩部装甲|肩鎧|pauldrons?|spaulders?|shoulder\s*(?:plate|guard|armou?r)/i,
    draw: ({ body, steel, enamel, ink, edge, gold, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M58 52 135 85 140 123 115 115 81 145 47 116Z"/>
      <path fill={enamel} stroke={steel} strokeWidth="2" d="M57 76 131 68 142 104 119 96 80 121 43 99Z"/>
      <path fill={gold} d="M40 90 80 111 117 88 134 89 116 96 80 121 42 100ZM51 111 82 134 111 114 81 142Z"/>
      <path fill={steel} stroke={gold} strokeWidth="2" d="M12 62Q53 13 92 22 134 27 148 86L121 80 80 106 37 81 22 87Z"/>
      <path fill={body} d="M24 60Q63 22 94 28 124 34 141 78L114 68 80 95 36 70 24 75Z"/>
      <path fill={enamel} d="M38 58Q70 29 96 34 117 44 122 56L105 53 76 77Z"/>
      <path fill={gold} stroke={ink} d="M11 43 32 55 64 53 80 63 106 47 135 48 112 60 80 91 62 71 32 69Z"/>
      <path stroke={edge} strokeWidth="2" d="M46 45Q69 24 101 32M12 64 23 81M80 104 119 79 138 82"/>
      {crest(79,69,1.43)}{shine(57,37,.98)}
    </>,
  },
  {
    key: 'spiked', label: '尖刺肩甲', match: /(?:尖刺|带刺|骨刺|骨质|锥刺|尖角|犄角|兽骨|兽牙|狼牙|恶魔|魔角|利刺|荆棘|獠牙|龙角|兽角|尖钉|铆钉|尖锥)(?:护肩|肩甲|肩铠|肩饰)|骨肩甲|刺肩甲|(?:spiked?|horned|bone)\s*(?:pauldron|shoulder)/i,
    draw: ({ body, steel, gold, ink, enamel, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M17 59 63 37 124 54 147 99 129 94 146 126 105 111 71 141 31 123 45 106 16 101 27 82Z"/>
      <path fill={steel} d="M52 100 65 110 43 122ZM75 107 84 121 70 148 64 118ZM85 97 114 104 122 134 98 117ZM124 83 148 116 123 104Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="1.8" d="M18 72 38 55 77 44 114 47 144 88 118 83 72 116 40 87 20 94Z"/>
      <path fill={body} d="M23 76 70 60 108 57 134 81 110 76 75 101 47 81 24 84Z"/>
      <path fill={steel} stroke={ink} strokeWidth="1.5" d="M38 71 9 19 61 52 57 69ZM65 59 56 9 92 47 86 65ZM98 53 124 14 118 65ZM122 70 150 49 137 80Z"/>
      <path fill={gold} d="M13 24 48 62 39 67ZM59 16 80 53 68 56ZM118 27 109 55 101 52ZM44 80 77 93 114 76 75 112Z"/>
      <path stroke={edge} strokeWidth="2" d="M34 71 58 73 63 61M69 61 87 64 96 49M97 55 119 70"/>
      {crest(77,90,1.25)}{shine(37,49,.8)}
    </>,
  },
  {
    key: 'wing', label: '羽翼护肩', match: /(?:羽翼|羽毛|羽织|羽翎|飞羽|天使|白羽|金羽|黑羽|翼|羽)(?:肩甲|护肩|肩饰|披肩)|肩翼|翼肩|肩羽|肩部羽翼|(?:winged|feather(?:ed)?)\s*(?:pauldron|shoulder|mantle)/i,
    draw: ({ body, gold, steel, enamel, pearl, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M12 84 47 54 87 57 117 99 92 94 101 120 68 106 72 144 24 119Z"/>
      <path fill={enamel} d="M18 90 48 78 92 77 105 93 85 87 89 108 57 97 58 133 28 112Z"/>
      <path fill={steel} stroke={gold} strokeWidth="2" d="M45 85C79 26 114 65 149 10Q151 47 113 65L146 53Q132 81 100 85L134 87Q104 107 57 97Z"/>
      <path fill={enamel} d="M54 82Q83 57 120 50L99 63Q122 60 142 32 124 70 75 76L118 72 94 84 112 88 63 91Z"/>
      <path fill={pearl} d="M65 68Q85 49 117 46L89 57ZM135 40 148 18 145 37ZM103 80 135 62 120 77Z"/>
      <path fill={gold} d="M19 69 43 80 75 61 64 79 101 78 59 95 41 128Z"/>
      <path fill={body} stroke={edge} d="M21 84 47 72 73 82 58 104 43 117Z"/>
      <path stroke={edge} strokeWidth="2" d="M26 113 66 141M110 58Q140 45 146 29"/>
      {crest(47,89,1.46)}{shine(100,50,.95)}
    </>,
  },
  {
    key: 'lamellar', label: '层叠肩甲', match: /(?:层叠|层片|鳞片|鳞甲|鳞|龙鳞|鱼鳞|叠片|武士|将军|札甲|札|大铠|锁子|锁链|链甲)(?:护肩|肩甲|肩铠)|肩札甲|大袖甲|(?:samurai|lamellar|scale)\s*(?:pauldron|shoulder)/i,
    draw: ({ body, steel, gold, enamel, edge, ink, crest, shine }: GearPaint) => <g transform="translate(0 3) rotate(12 80 80)">
      <path fill={body} stroke={steel} strokeWidth="2" d="M34 22Q75 14 123 27L130 134Q82 151 23 136Z"/>
      {[0,1,2,3].map(i => <g key={i} transform={'translate(0 ' + (106-i*22) + ')'}>
        <path fill={enamel} stroke={gold} strokeWidth="2" d="M31 1Q77 11 123 0L131 26Q87 44 23 26Z"/>
        <path fill={body} stroke={ink} d="M34 7Q77 17 120 6L125 23Q86 35 29 23Z"/>
        <path stroke={gold} strokeWidth="3" d="M41 9 52 24M53 13 42 22M68 12 78 27 89 12M101 12 112 22M112 10 101 24"/>
        <path stroke={edge} strokeWidth="1.6" d="M32 25Q85 38 121 25"/>
      </g>)}
      <path fill={gold} stroke={ink} d="M40 16 62 11 79 22 100 9 119 17 132 48Q78 65 23 48Z"/>
      <path fill={steel} d="M43 19 79 30 108 16 126 44Q78 60 30 44Z"/>
      <path fill={body} d="M45 25 79 37 109 22 119 41Q79 54 37 42Z"/>
      {crest(79,38,1.25)}{shine(46,21,.74)}
    </g>,
  },
  {
    key: 'fur', label: '毛皮披肩', match: /(?:毛皮|皮毛|裘皮|狼皮|狐皮|兽皮|皮草|雪狐|狐裘|狼毛|毛绒|狼裘|绒毛|兽毛|毛领|皮裘|白狐|狐毛|貂皮)(?:披肩|肩甲|护肩|斗篷|披风|围脖)|毛披肩|毛领|围领|裘肩|(?:fur|wolf|pelt)\s*(?:mantle|cape|collar|wrap)/i,
    draw: ({ body, gold, steel, enamel, ink, pearl, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M11 100 18 68 52 33H108L142 68 149 100 122 115 118 131 80 116 42 131 38 115Z"/>
      <ellipse cx="80" cy="59" rx="41" ry="28" fill={ink} stroke={steel} strokeWidth="2"/>
      {mirror(<>
        <path fill={enamel} d="M17 93 45 63 80 88V111L47 124 50 106Z"/>
        <path stroke={gold} strokeWidth="3" d="M23 101 40 112 43 125 80 111"/>
        <path fill={steel} stroke={gold} strokeWidth="1.7" d="M80 86Q42 73 51 52 56 40 80 42V23L68 26 53 21 47 29 28 31 31 38 10 59 20 59 9 92 29 81 27 105 38 94 57 118 54 99 78 111Z"/>
        <path fill={pearl} d="M72 30 51 37 36 53 42 40 23 52 33 43 31 40 50 36 56 27ZM19 76 39 58 37 73 31 66ZM43 71 52 77 58 92 47 86Z"/>
        <path fill={body} d="M28 91 36 72 39 83 42 76 49 93 43 86ZM58 79 72 97 62 94 68 100 52 92Z"/>
        <path stroke={edge} strokeWidth="1.5" d="M22 61 14 83 32 72M36 93 51 110"/>
      </>)}
      {crest(80,99,1.26)}{shine(39,42,.94)}
    </>,
  },
  {
    key: 'powered', label: '机械肩甲', match: /(?:机械|动力|机动|装甲|外骨骼|机甲|合金|力场|科技|战术|能量)(?:肩甲|护肩|肩铠)|机械肩|肩部装置|肩部模块|肩炮|(?:powered|mecha?|tactical|mechanical)\s*(?:pauldron|shoulder)/i,
    draw: ({ body, steel, gold, enamel, color, ink, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={steel} strokeWidth="2" d="M12 83 27 33 88 18 130 42 148 94 120 112 95 112 80 140 45 125 43 102Z"/>
      <path fill={steel} stroke={ink} strokeWidth="2" d="M13 63 27 24 87 14 106 33 85 48 47 48 34 79ZM93 52 124 32 140 44 149 90 119 79 110 105 84 106Z"/>
      <path fill={enamel} stroke={ink} strokeWidth="2" d="M20 54 32 31 82 21 91 31 66 41 37 42 30 62ZM98 51 123 41 131 48 105 66Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M11 65 42 66 61 94 53 108 10 88Z"/>
      <path fill={ink} d="M114 69 133 55 140 79ZM56 106 90 109 74 135 53 122Z"/>
      <path stroke={color} strokeWidth="4" d="M17 74 36 80M17 82 36 88M59 113 76 117M56 120 72 124M119 92 129 95"/>
      <circle cx="72" cy="77" r="29" fill={body} stroke={gold} strokeWidth="4" strokeDasharray="36 4 5 4"/>
      <circle cx="72" cy="77" r="21" fill={ink} stroke={edge} strokeWidth="3"/>
      {crest(72,77,1.2)}{shine(34,31,.88)}
    </>,
  },
  {
    key: 'mantle', label: '短披肩', match: /短披肩|短斗篷|短披风|小披肩|披肩|肩衣|披帛|云肩|肩巾|肩披|肩带|披领|披挂|mantle|shawl|capelet|poncho/i,
    draw: ({ body, gold, steel, enamel, ink, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M46 22Q80 10 114 22L109 80H51Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M47 34Q17 41 9 102L36 98 57 120 80 136 103 120 124 98 151 102Q143 41 113 34L80 68Z"/>
      {mirror(<>
        <path fill={enamel} d="M45 43 72 71 41 95 17 96Q28 53 45 43ZM59 70 80 88V126L49 105Z"/>
        <path fill={gold} d="M44 55 26 91 32 73 21 96 11 98ZM43 87 53 102 80 115V123L47 105Z"/>
        <path fill={steel} stroke={gold} d="M46 20 80 59V80L39 52Z"/>
        <path fill={body} d="M49 29 79 62V72L46 49Z"/>
        <path stroke={edge} strokeWidth="2" d="M13 95 36 89 53 101 80 88"/>
        <path stroke={gold} strokeWidth="3" strokeDasharray="2 6" d="M19 91 45 81 69 101"/>
      </>)}
      <path fill={gold} d="M80 88 88 105 80 136 72 105Z"/>
      {crest(80,72,1.35)}{shine(35,53,.83)}
    </>,
  },
  {
    key: 'cape', label: '披风', match: /(?:连帽|兜帽|长款|长|带帽|斗笠)?(?:披风|斗篷|斗蓬|披風|大氅|披袍)|风氅|披氅|(?:hooded\s*)?(?:cloak|\bcape\b)/i,
    draw: ({ body, gold, enamel, color, ink, steel, edge, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M12 124Q33 86 37 43L80 35 96 99 131 139Q96 129 56 145Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M43 16Q70 6 94 16L92 45Q94 69 119 87L151 118Q125 108 107 123L116 140Q88 128 75 145L65 114 58 146 33 116 9 126Q38 85 31 54L47 43Z"/>
      <path fill={enamel} d="M39 55 65 60Q36 102 58 136L30 110 19 118Q44 82 39 55ZM73 58 91 51Q96 85 139 112L114 112Q87 99 73 58ZM69 71Q66 99 94 127L78 135Z"/>
      <path fill={gold} d="M40 88 23 118 36 108 54 129 34 113 14 122ZM70 114 78 138 95 129 111 136 99 122 84 127ZM86 70Q104 107 132 109L112 107Z"/>
      <path fill={ink} stroke={steel} strokeWidth="1.6" d="M46 19Q70 12 91 19L78 44 62 49Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="1.7" d="M32 37 44 27 68 46 94 28 103 48 62 68Z"/>
      <path stroke={edge} strokeWidth="2" d="M37 41 59 56M82 80Q90 104 101 109M42 65Q45 80 38 91"/>
      <path fill={color} d="M51 53 67 68 77 57 63 82Z"/>
      {crest(64,55,1.15)}{shine(92,34,.77)}
    </>,
  },
  {
    key: 'scarf', label: '围巾', match: /围巾|长巾|围脖|领巾|丝巾|围肩|围领巾|围兜|颈巾|scarf|scarves|muffler|neckerchief/i,
    draw: ({ body, gold, steel, enamel, edge, ink, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M31 51C32 4 146 12 126 62L105 85 38 80Z"/>
      <path fill={ink} stroke={steel} strokeWidth="2" d="M40 47Q66 22 111 38L118 54 96 67 65 68Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M79 64C61 98 12 81 10 133L31 118 39 126C43 97 92 119 98 69Z"/>
      <path fill={body} d="M17 120Q23 99 55 94L83 83Q71 100 39 103Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M106 55Q76 99 80 149L97 138 118 147C98 101 152 106 151 70Z"/>
      <path fill={enamel} d="M114 65Q84 111 87 139L106 131Q101 115 114 103L103 109Q144 84 144 75Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M27 35Q93 73 128 38L137 60Q76 112 29 68Z"/>
      <path fill={body} d="M32 44 61 56 110 58 71 68 90 72 60 76 32 60 59 65Z"/>
      <path stroke={edge} strokeWidth="2" d="M34 62 62 72M88 125 107 117M87 132 107 124M17 114 38 108M50 32Q80 16 112 30"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M85 42 111 33 130 60 107 86 84 76Z"/>
      {crest(105,59,1.24)}{shine(46,50,.79)}
    </>,
  },
  {
    key: 'epaulette', label: '肩章', match: /肩章|军衔|肩标|肩徽|流苏肩|礼仪肩|礼服肩|肩穗|肩牌|肩饰|绶带|epaulett?e?s?|shoulder\s*boards?/i,
    draw: ({ body, steel, gold, enamel, ink, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M76 57 127 69 145 116Q125 146 74 143L49 98Z"/>
      {[0,1,2,3,4,5,6,7,8].map(i => <g key={i} transform={'translate(' + (60+i*9) + ' ' + (135-((i-3)**2)*.6) + ') rotate(' + (8-i*3) + ')'}>
        <path stroke={gold} strokeWidth="5.7" d="M0 0V-44"/>
        <path stroke={edge} strokeWidth="1.5" strokeDasharray="1 3" d="M-1-3V-42"/>
        <path fill={gold} stroke={ink} d="M0-11 5 4H-5Z"/>
      </g>)}
      <path fill={body} stroke={gold} strokeWidth="4" d="M12 44 43 14 97 36Q143 36 143 74C139 116 61 119 54 82Z"/>
      <path fill={enamel} stroke={steel} strokeWidth="2" d="M18 46 46 20 94 42 59 78Z"/>
      <path fill={gold} d="M29 56 44 24 51 28 37 61ZM45 66 59 31 66 34 53 71Z"/>
      <ellipse cx="97" cy="71" rx="41" ry="32" fill={enamel} stroke={gold} strokeWidth="6"/>
      <ellipse cx="97" cy="71" rx="33" ry="25" fill={ink} stroke={edge} strokeWidth="2" strokeDasharray="3 4"/>
      {crest(97,71,1.71)}{crest(32,40,.64)}{shine(71,44,.79)}
    </>,
  },
]);
