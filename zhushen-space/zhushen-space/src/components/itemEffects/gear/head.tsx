import { defineGear, type GearPaint } from './shared';

export const head = defineGear([
  {
    key: 'helm', label: '骑士盔', match: /骑士盔|头盔|战盔|钢盔|铁盔|重盔|全盔|头甲|头铠|头部护甲|\bhelm(?:et)?\b/i,
    draw: ({ body, steel, gold, enamel, color, ink, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={steel} strokeWidth="2" d="M80 14Q24 18 29 79L37 122 80 149 123 122 131 79Q136 18 80 14Z"/>
      {mirror(<>
        <path fill={steel} d="M80 16Q33 21 31 63L54 41 80 29V67L34 52 24 71 80 85Z"/>
        <path fill={enamel} d="M72 34 49 44 42 56 72 66Z"/>
        <path fill={ink} d="M25 71 80 84V117L45 106Z"/>
        <path fill={color} d="M36 78 70 87 65 93 47 89Z"/>
        <path fill={steel} stroke={gold} strokeWidth="1.6" d="M34 92 58 101 80 92V149L38 122Z"/>
        <path fill={body} d="M43 100 60 107 75 102V138L46 120Z"/>
        <path stroke={edge} strokeWidth="2" d="M51 108 53 120M59 111 61 125M68 110V129"/>
        <path fill={gold} stroke={ink} d="M42 78Q11 65 13 17L34 49 45 55 37 61 50 67Z"/>
        <path fill={enamel} d="M18 36 30 53 31 64Q24 57 18 36Z"/>
      </>)}
      <path fill={gold} d="M80 8 93 31 80 103 67 31Z"/>
      <path fill={body} d="M80 16 88 33 80 76 72 33Z"/>
      {crest(80,62,.99)}{shine(43,34,.83)}
    </>,
  },
  {
    key: 'crown', label: '王冠', match: /王冠|头冠|皇冠|宝冠|神冠|发冠|凤冠|冠冕|冕冠|月冠|之冠|后冠|头环|冠饰|发箍|额冠|crown|diadem|tiara|circlet/i,
    draw: ({ gold, body, enamel, stone, ink, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="3" d="M18 64Q80 38 142 64L127 120Q80 143 33 120Z"/>
      {mirror(<>
        <path fill={gold} stroke={ink} d="M81 19 56 73 37 30 43 75 12 48 29 108 80 119Z"/>
        <path fill={enamel} d="M80 36 60 89 45 62 52 90 23 69 32 99 80 111Z"/>
        <path fill={gold} d="M80 78 44 53 67 93 36 88 80 111Z"/>
        <path fill={stone} stroke={edge} d="M37 22 45 34 39 46 31 35ZM14 37 22 46 18 58 9 48Z"/>
      </>)}
      <path fill={gold} stroke={ink} d="M80 11 94 32 80 72 66 32ZM27 99Q80 120 133 99L128 126Q80 145 32 126Z"/>
      <path fill={stone} stroke={edge} d="M80 20 88 34 80 56 72 34Z"/>
      <path fill={body} d="M32 106Q80 124 128 106L124 121Q80 138 36 121Z"/>
      <path stroke={gold} strokeDasharray="1 7" strokeWidth="4" d="M38 114Q80 130 122 114"/>
      {crest(80,95,1.67)}{crest(46,117,.56)}{crest(114,117,.56)}{shine(40,31,.91)}
    </>,
  },
  {
    key: 'witch', label: '巫师帽', match: /巫师帽|女巫帽|魔女帽|法师帽|魔法帽|尖顶帽|尖帽|巫帽|(?:witch|wizard|mage)(?:'s)?\s*hat/i,
    draw: ({ body, gold, enamel, edge, ink, color, grade, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M9 122C7 99 131 66 151 91Q163 129 98 130C57 131 22 149 9 122Z"/>
      <path fill={ink} d="M15 124Q55 108 139 105C116 139 60 119 15 124Z"/>
      <path fill={body} stroke={gold} strokeWidth="1.8" d="M30 114Q52 83 56 55L66 59 73 30 117 12 138 39 116 31 97 51 119 97Q89 122 30 114Z"/>
      <path fill={enamel} d="M55 79 65 63 76 65 79 35 116 16 89 37 78 69 91 73 58 86Z"/>
      <path fill={gold} d="M114 19 123 24 108 28 94 42ZM83 49 87 58 96 60 86 63 83 72 80 63 71 60 80 58Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M47 87Q83 92 109 75L118 93Q98 115 35 109Z"/>
      <path fill={gold} d="M10 112Q24 128 79 109T151 90L146 100Q119 96 81 115T10 112Z"/>
      <path stroke={edge} strokeWidth="1.6" d="M41 101Q64 104 82 99M17 112 37 100M75 31 103 20"/>
      {grade >= 9 && <path fill={color} d="M134 34Q122 59 147 55 127 75 123 53 121 40 134 34Z"/>}
      {crest(84,95,.98)}{shine(111,24,.72)}
    </>,
  },
  {
    key: 'straw', label: '斗笠', match: /斗笠|竹笠|箬笠|蓑笠|草帽|草笠|渔笠|帷帽|(?:straw|conical|rice)\s*hat|\bkasa\b/i,
    draw: ({ body, gold, enamel, ink, edge, color, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M8 88Q80 45 152 88C136 119 24 119 8 88Z"/>
      <path fill={ink} d="M13 90Q80 80 147 90C126 110 34 110 13 90Z"/>
      <path stroke={gold} strokeWidth="3" d="M47 88Q88 171 113 87M68 129Q83 147 92 127"/>
      <path fill={enamel} stroke={edge} d="M116 83 125 93 123 112 136 141 122 133 120 146 114 116Z"/>
      <path fill={gold} stroke={body} strokeWidth="2" d="M8 88 60 36 72 20H88L100 36 152 88Q80 102 8 88Z"/>
      {mirror(<>
        <path stroke={ink} strokeWidth="2" opacity=".69" d="M72 33 21 89M75 35 43 93M79 35 64 94"/>
        <path fill={body} opacity=".6" d="M71 29 61 46 34 90 42 92ZM78 33 65 93H77Z"/>
      </>)}
      <path stroke={body} strokeWidth="2" d="M53 45Q80 53 107 45M38 60Q80 70 122 60M21 77Q80 88 139 77"/>
      <path fill={enamel} stroke={gold} d="M8 85Q80 95 152 85V92Q80 105 8 92ZM61 35 72 17H88L99 35Q80 43 61 35Z"/>
      <path stroke={color} strokeWidth="1.6" strokeDasharray="3 4" d="M25 84Q80 91 135 84"/>
      {crest(80,33,.68)}{crest(119,101,.61)}{shine(49,53,.95)}
    </>,
  },
  {
    key: 'hood', label: '兜帽', match: /兜帽|头罩|风帽|兜头帽|兜巾|头套|\bhood\b|cowl|balaclava/i,
    draw: ({ body, gold, steel, enamel, edge, ink, color, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={steel} strokeWidth="2" d="M80 10Q39 19 29 71L23 113 12 134 60 124 80 141 100 124 148 134 137 113 131 71Q121 19 80 10Z"/>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M80 34Q23 65 51 119L80 136 109 119Q137 65 80 34Z"/>
      {mirror(<>
        <path fill={enamel} d="M80 12Q46 33 37 64L32 93Q52 40 80 35Z"/>
        <path fill={color} d="M80 42Q49 58 45 85L50 65 66 62 80 52Z"/>
        <path fill={body} d="M80 44 60 56 80 70Z"/>
        <path fill={edge} d="M54 75 73 81Q63 88 54 75Z"/>
        <path fill={enamel} d="M36 94 29 120 16 130 54 116Z"/>
        <path stroke={gold} strokeWidth="2" d="M31 90Q26 50 63 27M35 98 25 123 49 114"/>
      </>)}
      <path fill={body} stroke={gold} strokeWidth="2" d="M40 96 80 111 120 96 113 125 81 150 47 124Z"/>
      <path fill={enamel} d="M47 104 80 125 112 105 103 121 80 140 61 125 76 128Z"/>
      {crest(80,47,.82)}{shine(43,55,.7)}
    </>,
  },
  {
    key: 'mask', label: '面具', match: /面具|面罩|面甲|面纱|面饰|假面|铁面|鬼面|狐面|脸谱|半面|覆面|面巾|口罩|\bmask\b/i,
    draw: ({ steel, gold, enamel, pearl, ink, color, mirror, crest, shine }: GearPaint) => <>
      {mirror(<>
        <path fill={steel} stroke={gold} strokeWidth="2" d="M80 36 56 39 19 12 26 64 17 80 33 107 58 121 71 143 80 147Z"/>
        <path fill={enamel} d="M26 24 54 43 35 62ZM20 80 42 108 58 113 40 111ZM37 60 68 48 63 67 53 59Z"/>
        <path fill={pearl} d="M80 39 68 45 71 67 59 76 71 87 52 93 59 106 80 126Z"/>
        <path fill={ink} d="M29 68Q52 68 71 91 37 93 29 68Z"/>
        <path fill={color} d="M39 74 63 87Q46 86 39 74Z"/>
        <path fill={enamel} d="M33 86 66 97 51 99 72 125 47 104 52 103Z"/>
        <path stroke={gold} strokeWidth="2" d="M41 68 57 65 69 77M60 126 74 137H80"/>
      </>)}
      <path fill={ink} d="M69 120Q80 115 91 120L80 129Z"/>
      {crest(80,55,.9)}{shine(39,48,.82)}
    </>,
  },
  {
    key: 'goggles', label: '护目镜', match: /护目镜|战术目镜|眼罩|夜视仪|眼镜|目镜|风镜|墨镜|智能镜|护目|goggles?|eyepatch|\b(?:sun|eye)?glasses|monocle|\bvisor/i,
    draw: ({ body, ink, gold, steel, stone, edge, pearl, mirror, crest, shine }: GearPaint) => <g transform="translate(2 2) scale(.975) rotate(-14 80 80)">
      <path fill={body} stroke={steel} strokeWidth="2" d="M10 90Q16 28 80 28T150 90L137 103Q129 52 80 52T23 103Z"/>
      <path stroke={gold} strokeDasharray="4 4" strokeWidth="2" d="M19 73Q31 35 80 35T141 73"/>
      <path fill={gold} stroke={ink} strokeWidth="2" d="M10 73H150V105H119V98Q80 72 41 98V105H10Z"/>
      {mirror(<>
        <circle fill={body} stroke={gold} strokeWidth="3" cx="48" cy="87" r="32"/>
        <circle fill={ink} stroke={steel} strokeWidth="4" cx="48" cy="87" r="26"/>
        <circle fill={stone} stroke={edge} cx="48" cy="87" r="21"/>
        <circle stroke={gold} strokeWidth="3" strokeDasharray="3 20" cx="48" cy="87" r="29"/>
        <path fill={pearl} opacity=".7" d="M28 88 52 68 60 72 31 96ZM35 101 63 76 65 80 39 103Z"/>
        <path stroke={edge} strokeWidth="1.5" d="M47 103Q60 103 64 89"/>
      </>)}
      {crest(80,91,.63)}{shine(36,75,1)}{shine(109,69,.64)}
    </g>,
  },
  {
    key: 'tophat', label: '礼帽', match: /礼帽|高帽|高筒帽|圆顶帽|绅士帽|毡帽|牛仔帽|宽檐帽|爵士帽|软呢帽|top\s*hat|fedora|bowler|cowboy\s*hat/i,
    draw: ({ body, gold, steel, enamel, edge, ink, crest, shine }: GearPaint) => <g transform="rotate(-12 80 80)">
      <path fill={body} stroke={gold} strokeWidth="2" d="M11 99Q80 79 149 99L147 115Q80 147 13 115Z"/>
      <path fill={ink} d="M15 112Q80 98 145 112 80 141 15 112Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M32 28Q80 11 128 28L117 104Q80 119 43 104Z"/>
      <path fill={steel} opacity=".78" d="M39 34 57 37 56 101 48 99ZM64 38H68L64 94Z"/>
      <ellipse cx="80" cy="29" rx="48" ry="10" fill={body} stroke={gold} strokeWidth="2"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M40 82Q80 94 120 82L117 106Q80 124 43 106Z"/>
      <path fill={gold} d="M8 93Q80 131 152 93L148 111Q80 141 12 111Z"/>
      <path fill={steel} stroke={edge} d="M104 97Q116 71 123 58L125 71 131 47 148 33 144 56 136 61 143 60Q132 82 104 97Z"/>
      <path stroke={gold} strokeWidth="2.5" d="M102 100 143 43"/>
      {crest(103,97,1.03)}{shine(44,32,.74)}
    </g>,
  },
  {
    key: 'band', label: '头巾', match: /头巾|头带|发带|抹额|护额|额带|束发带|头箍|发卡|headband|bandanna|bandana/i,
    draw: ({ body, ink, enamel, gold, steel, edge, crest, shine }: GearPaint) => <g transform="rotate(-13 80 80)">
      <path fill={enamel} stroke={gold} strokeWidth="1.8" d="M119 64Q118 100 147 115L135 114 143 131Q105 111 112 74ZM117 78Q88 97 90 148L103 134 111 140Q106 107 130 86Z"/>
      <path stroke={edge} strokeWidth="1.6" d="M119 88 128 108 136 119M115 95Q104 104 97 131"/>
      <ellipse cx="71" cy="65" rx="61" ry="34" fill={body} stroke={gold} strokeWidth="2"/>
      <ellipse cx="71" cy="60" rx="56" ry="15" fill={ink} stroke={steel} strokeWidth="1.5"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M10 60Q52 89 134 55L130 83Q44 122 13 91Z"/>
      <path fill={body} d="M12 71Q38 89 96 75L77 82 118 74Q40 109 12 71Z"/>
      <path fill={steel} stroke={gold} strokeWidth="2" d="M26 63Q48 72 83 65V103Q51 110 26 100Z"/>
      <path fill={body} d="M31 70Q52 76 78 71V98Q53 104 31 95Z"/>
      <path fill={gold} d="M116 60 130 48 142 60 136 82 120 81Z"/>
      {crest(55,86,1.12)}{crest(129,66,.64)}{shine(28,65,.88)}
    </g>,
  },
  {
    key: 'cap', label: '军帽', match: /军帽|大檐帽|水手帽|船长帽|贝雷帽|棒球帽|鸭舌帽|制服帽|警帽|作训帽|战术帽|\bcap\b|beret/i,
    draw: ({ body, enamel, ink, steel, gold, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M80 24Q106 22 144 47 164 64 126 85L119 105H41L34 85Q-4 64 16 47 54 22 80 24Z"/>
      <path fill={enamel} d="M14 54Q63 17 104 33L80 32 101 38Q54 34 27 71Z"/>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M30 76Q80 49 130 76L126 105H34Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M34 103Q80 76 126 103 120 135 80 136T34 103Z"/>
      <path fill={steel} d="M40 106Q80 91 120 106 87 100 56 119Z"/>
      {mirror(<>
        <path fill={gold} d="M80 83Q55 83 37 87L38 96Q53 89 80 90ZM80 71 40 51 56 67 47 65 62 76Z"/>
        <circle cx="37" cy="89" r="5" fill={steel} stroke={edge}/>
        <path stroke={gold} strokeWidth="2" d="M43 112Q52 129 80 130"/>
      </>)}
      {crest(80,61,1.3)}{shine(54,35,.78)}
    </>,
  },
]);
