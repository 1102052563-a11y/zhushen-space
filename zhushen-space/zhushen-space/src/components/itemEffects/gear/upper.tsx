import { defineGear, type GearPaint } from './shared';

export const upper = defineGear([
  {
    key: 'cuirass', label: '板甲', match: /板甲|板铠|胸甲|胸铠|板鎧|胸鎧|重铠|重甲|骑士铠|骑士甲|全身铠|cuirass|breastplate|plate\s*(?:mail|armou?r)/i,
    draw: ({ body, steel, gold, enamel, ink, edge, mirror, crest, shine, grade }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M30 36 56 23 80 32 104 23 130 36 109 106 121 131 80 148 39 131 51 106Z"/>
      <path fill={ink} stroke={steel} strokeWidth="5" d="M51 15Q80 25 109 15L103 35 80 48 57 35Z"/>
      {mirror(<>
        <path fill={steel} stroke={ink} d="M80 52 51 26 30 48 41 81 80 97Z"/>
        <path fill={enamel} d="M80 79 49 41 43 62 59 78 47 75 80 93Z"/>
        <path fill={gold} d="M80 108 43 88 48 99 80 116ZM80 126 50 107 44 116 80 133Z"/>
        <path fill={steel} stroke={gold} strokeWidth="2" d="M58 35 41 17 19 24 8 61 35 73Z"/>
        <path fill={body} d="M13 57 27 36 51 35 35 66Z"/>
        <path fill={gold} d="M9 55 23 31 47 27 26 40Z"/>
        {grade >= 9 && <path fill={enamel} stroke={edge} d="M28 53 9 13 44 40Z"/>}
      </>)}
      <path fill={gold} d="M80 41 93 67 80 106 67 67Z"/>
      {crest(80,65,1.3)}{shine(34,29,.86)}
    </>,
  },
  {
    key: 'leather', label: '皮甲', match: /皮甲|皮铠|皮盔甲|皮质护甲|皮制护甲|皮背心|皮鎧|皮胄|leather\s*(?:jerkin|vest|armou?r)|jerkin/i,
    draw: ({ ink, body, gold, enamel, steel, mirror, crest, shine }: GearPaint) => <>
      <path fill="#4e2e24" stroke={gold} strokeWidth="2.5" d="M30 29 60 15Q80 53 100 15L130 29Q110 57 126 74L114 108 129 137 89 146 80 130 71 146 31 137 46 108 34 74Q50 57 30 29Z"/>
      {mirror(<>
        <path fill="#955839" d="M41 29 59 20 79 47V93L44 75Q52 60 41 29Z"/>
        <path fill={body} stroke={gold} d="M33 31 51 21Q66 56 48 83L32 72Q47 56 33 31Z"/>
        <path fill={enamel} d="M43 85 76 99 65 137 41 132 51 108Z"/>
        <path stroke="#fed295" strokeWidth="2" strokeDasharray="3 5" d="M58 32Q69 54 55 79L74 90M36 133 68 141"/>
      </>)}
      <path fill={ink} stroke={gold} strokeWidth="2" d="M46 103 121 23 135 33 61 107ZM43 99 117 108 118 122 41 113Z"/>
      <path fill={steel} d="M68 112 84 100 99 113 84 125Z"/>
      {crest(94,62,1.16)}{shine(105,52,.74)}
    </>,
  },
  {
    key: 'lamellar', label: '鳞甲', match: /鳞甲|鳞铠|麟甲|鱗甲|札甲|片甲|层甲|鱼鳞铠|龙鳞战甲|大铠|胴丸|lamellar|scale\s*(?:mail|armou?r)/i,
    draw: ({ body, steel, gold, enamel, color, ink, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M32 30 56 21 80 39 104 21 128 30 109 89 123 136 80 146 37 136 51 89Z"/>
      {mirror(<>
        <path fill={ink} stroke={gold} d="M43 21 20 29 9 82 41 77 47 46Z"/>
        {[0,15,30].map(y => <g transform={'translate(0 '+y+')'} key={y}>
          <path fill={enamel} stroke={gold} strokeWidth="2" d="M15 36 43 27 41 42 12 50Z"/>
          <path stroke={ink} strokeWidth="3" d="M22 38V44M32 35V41"/>
        </g>)}
        <path fill={gold} d="M44 25 57 15 80 31V47L62 35 53 56Z"/>
        <path fill={steel} stroke={ink} d="M49 97 68 100 62 139 37 133ZM43 113 64 118 61 127 40 122Z"/>
      </>)}
      {[42,56,70].map((y,i) => <g transform={'translate(0 '+y+')'} key={y}>
        {[50,65,80,95,110].map(x => <path key={x} transform={'translate('+x+' 0)'} fill={i===1 ? steel : enamel} stroke={ink} strokeWidth="1.5" d="M-8 0H8V12L0 19-8 12Z"/>)}
      </g>)}
      <path fill={ink} stroke={gold} strokeWidth="2" d="M45 87H115V102H45ZM70 98H90L99 142 80 150 61 142Z"/>
      <path fill={color} d="M80 107 88 135 80 144 72 135Z"/>
      {crest(80,94,.9)}{shine(48,26,.85)}
    </>,
  },
  {
    key: 'robe', label: '法袍', match: /法袍|巫袍|罩袍|连帽长袍|魔法师袍|法师袍|祭司袍|魔导袍|术士袍|僧袍|祭袍|兜帽长袍|巫师袍|法衣|长袍|巫师长袍|法师长袍|(?:mage|wizard|hooded)\s*robes?|\brobes?\b/i,
    draw: ({ body, enamel, gold, color, ink, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M45 36Q80 9 115 36L106 74 133 143Q80 154 27 143L54 74Z"/>
      {mirror(<>
        <path fill={enamel} stroke={gold} strokeWidth="2" d="M55 33Q23 35 22 65L8 117 43 104 53 68Z"/>
        <path fill={body} d="M11 104 37 49 42 91Z"/>
        <path fill={body} stroke={gold} strokeWidth="2" d="M51 38 81 52 75 89 49 144 24 136 55 74Z"/>
        <path fill={enamel} d="M71 60 63 93 39 131 60 77 54 51Z"/>
        <path stroke={color} strokeWidth="2" d="M77 77 63 132 71 125 74 139M14 107 42 95"/>
      </>)}
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M80 8Q108 11 111 44L80 64 49 44Q52 11 80 8Z"/>
      <path fill={ink} stroke={gold} d="M80 18Q98 25 99 44L80 56 61 44Q62 25 80 18Z"/>
      {crest(80,60,1.04)}{shine(64,24,.62)}
    </>,
  },
  {
    key: 'daoist', label: '道袍', match: /道袍|道服|道衣|仙袍|和服|浴衣|汉服|武道服|武袍|鹤氅|大袖衫|直裰|长衫|交领袍|kimono|yukata|hanfu|taoist\s*robe/i,
    draw: ({ steel, ink, enamel, gold, body, color, mirror, crest, shine }: GearPaint) => <>
      <path fill={steel} stroke={gold} strokeWidth="2" d="M51 62H109L126 139Q80 155 34 139Z"/>
      {mirror(<>
        <path fill={steel} stroke={gold} strokeWidth="2" d="M59 20 22 33 9 118Q27 134 46 106L42 73 57 58Z"/>
        <path fill={enamel} d="M23 35 10 116 21 120 33 31ZM23 115 39 71 43 105Z"/>
        <path fill={body} d="M63 76 45 139 61 143Z"/>
      </>)}
      <path fill={ink} stroke={gold} d="M54 22 65 13H95L106 22 110 73H50Z"/>
      <path fill={steel} d="M65 14 93 54 108 71H50L48 23ZM95 14 55 71H109L112 23Z"/>
      <path fill={enamel} stroke={gold} d="M54 19 65 13 89 49 82 58ZM97 13 108 22 73 73H54Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M49 63 111 65 109 80 52 79ZM104 73Q109 92 98 128L109 117 117 126Z"/>
      <path fill={color} d="M68 80H79L90 139 75 130Z"/>
      {crest(100,72,.89)}{shine(48,26,.76)}
    </>,
  },
  {
    key: 'trench', label: '风衣', match: /风衣|風衣|大衣|长外套|长款外套|长款外衣|呢子衣|军装|军服|制服外套|燕尾服|西装外套|西服外套|礼服|西服|西装|\bcoats?\b|trench\s*coat|duster|overcoat|long\s*coat|tailcoat|blazer/i,
    draw: ({ body, ink, enamel, steel, gold, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} d="M52 15 80 25 108 15 104 80 137 137 90 147 80 105 70 147 23 137 56 80Z"/>
      {mirror(<>
        <path fill={body} stroke={steel} strokeWidth="2" d="M52 21 31 30Q24 52 15 100L34 105 49 51 55 81 23 137 55 149 80 69 78 39Z"/>
        <path fill={enamel} d="M55 76 44 103 67 89 51 141 31 135Z"/>
        <path fill={gold} d="M18 87 37 92 35 98 17 93ZM28 28 51 21 47 29 29 34Z"/>
        <path fill={steel} stroke={ink} d="M55 9 80 52V67L39 34 53 30 39 23Z"/>
        <path fill={enamel} d="M53 16 74 53 54 36 63 35 44 24Z"/>
        {[58,68,88].map(y => <circle key={y} cx="69" cy={y} r="2.7" fill={gold}/>)}
      </>)}
      <path fill={ink} stroke={gold} strokeWidth="2" d="M52 72H108V83H52Z"/>
      {crest(80,77,.82)}{shine(44,23,.74)}
    </>,
  },
  {
    key: 'jacket', label: '夹克', match: /夹克|夹衫|短外套|短款外套|短上衣|皮衣|冲锋衣|机车服|牛仔外套|飞行服|卫衣|连帽衫|jacket|bomber|hoodie/i,
    draw: ({ body, steel, enamel, edge, ink, gold, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M42 32 59 17H101L118 32 113 128H47Z"/>
      {mirror(<>
        <path fill={body} stroke={steel} strokeWidth="2" d="M51 30 26 39 12 86 16 136 33 139 39 89 51 62Z"/>
        <path fill={enamel} d="M46 34 27 42 16 78 39 67ZM14 91 35 84 33 116 17 125Z"/>
        <path fill={gold} d="M16 119 34 114 34 126 16 130ZM18 75 39 65 38 71 15 81Z"/>
        <path stroke={edge} strokeWidth="2" d="M19 47 36 38M54 114 65 94"/>
      </>)}
      <path fill={body} stroke={steel} strokeWidth="2" d="M42 42 63 35 95 71 75 121H42L48 85ZM118 42 97 35 72 80 70 121H118L112 85Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M56 18 81 62 75 72 41 38 54 37 39 27ZM101 16 71 84 120 43 107 39 121 26Z"/>
      <path stroke={gold} strokeWidth="3" d="M53 83H69M73 82 70 121M108 110 91 96M52 111 61 98"/>
      {crest(97,76,.77)}{shine(53,33,.84)}
    </>,
  },
  {
    key: 'tactical', label: '战术背心', match: /战术背心|防弹背心|防弹衣|防刺服|战术马甲|防护背心|防护马甲|装具背心|作战背心|战术护甲|防刺背心|防弹马甲|bulletproof\s*vest|plate\s*carrier|tactical\s*vest|flak\s*jacket|body\s*armou?r/i,
    draw: ({ body, ink, gold, steel, enamel, edge, color, mirror, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={steel} strokeWidth="2" d="M36 21H61L68 41H92L99 21H124L121 59 138 82V129L110 140H50L22 129V82L39 59Z"/>
      {mirror(<>
        <path fill={ink} stroke={gold} strokeWidth="2" d="M38 18H59L63 52H42ZM20 88H42V134H20Z"/>
        <path fill={steel} d="M36 25H61L63 38H38ZM18 90H44V103H18Z"/>
        <path fill={enamel} d="M26 107H36V128H26ZM41 43H61V48H41Z"/>
        <path stroke={edge} strokeWidth="2" d="M40 31H54M24 96H36"/>
      </>)}
      <path fill={ink} stroke={steel} d="M46 55H114L122 79H38Z"/>
      <path fill={color} d="M46 63H70V68H46ZM90 63H114V68H90Z"/>
      {[46,70,94].map(x => <g key={x} transform={'translate('+x+' 84)'}>
        <path fill={enamel} stroke={ink} strokeWidth="2" d="M0 0H20V46H0Z"/>
        <path fill={body} stroke={gold} d="M0 0H20V16L10 21 0 16Z"/>
        <circle cx="10" cy="13" r="3" fill={gold}/>
      </g>)}
      {crest(80,64,1.02)}{shine(44,30,.69)}
    </>,
  },
  {
    key: 'exo', label: '动力装甲', match: /动力甲|动力装甲|外骨骼|机动装甲|机甲战衣|机动战甲|纳米战衣|机械战甲|作战服|战斗服|战衣|防护服|宇航服|太空服|exosuit|exoskeleton|power(?:ed)?\s*armou?r|combat\s*suit|spacesuit/i,
    draw: ({ body, steel, enamel, ink, color, edge, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={steel} strokeWidth="2" d="M49 26 60 12H100L111 26 126 69 104 102 112 135 80 148 48 135 56 102 34 69Z"/>
      {mirror(<>
        <path fill={body} stroke={edge} strokeWidth="2" d="M50 28 39 17 19 24 8 53 20 81 38 74 35 47Z"/>
        <path fill={enamel} d="M16 48 24 29 40 24 27 43 28 68 19 61Z"/>
        <path fill={steel} d="M80 44 58 30 39 42 35 70 56 90 80 71Z"/>
        <path fill={body} d="M80 58 54 40 42 52 43 66 58 78 80 71Z"/>
        <path fill={color} d="M46 54 68 65 58 70ZM80 30 64 24 69 19H80Z"/>
        {[88,105,122].map(y => <path key={y} transform={'translate(0 '+y+')'} fill={enamel} stroke={steel} d="M55-5 80 6V18L53 7Z"/>)}
      </>)}
      <circle cx="80" cy="64" r="23" fill={ink} stroke={color} strokeWidth="2.5" strokeDasharray="29 7"/>
      {crest(80,64,1.22)}{shine(24,33,.76)}
    </>,
  },
  {
    key: 'parka', label: '裘衣', match: /裘衣|裘袍|狐裘|貂裘|皮草|毛皮大衣|皮毛外套|毛领大衣|棉袄|羽绒服|冬装|防寒服|防寒衣|雪地服|parka|puffer|fur\s*coat/i,
    draw: ({ steel, body, ink, enamel, gold, pearl, mirror, crest, shine }: GearPaint) => <>
      <path fill={ink} stroke={gold} strokeWidth="2" d="M31 29 63 15H97L129 29 112 93 128 131 80 145 32 131 48 93Z"/>
      {mirror(<>
        <path fill={enamel} stroke={gold} strokeWidth="2" d="M35 36Q10 69 16 78L8 108 30 118 45 87 38 132 76 141V63Z"/>
        <path fill={body} d="M42 56 66 75 70 126 44 118 50 83 21 102Z"/>
        <path fill={steel} d="M13 96 37 105 28 125 24 119 20 124 14 116 9 118 8 108ZM35 118 78 127V146L61 141 58 146 44 136 31 137Z"/>
        <path fill={steel} stroke={gold} strokeWidth="2" d="M80 54Q50 39 58 12L39 20 34 14 24 30 11 34 19 42 10 54 33 52 28 65 58 60 53 70 80 81Z"/>
        <path fill={pearl} d="M51 21 30 35 40 34 21 45 43 42 39 54 67 59 48 41Z"/>
      </>)}
      <path stroke={gold} strokeWidth="5" d="M66 93H94M66 108H94"/>
      {crest(80,70,1.04)}{shine(48,35,.96)}
    </>,
  },
]);
