import { defineGear, type GearPaint } from './shared';

// 侧面鞋底。鞋跟及前掌平行分层，鞋弓处留空。
function sole({ ink, gold, steel, edge }: GearPaint) {
  return <>
    <path fill={ink} stroke={gold} strokeWidth="2" d="M23 118 70 116 145 123 144 133Q119 144 85 141L67 130H58L56 139H24Z"/>
    <path fill={steel} d="M25 122 67 120Q97 138 143 125V131Q108 145 84 136L65 126H25Z"/>
    <path stroke={edge} strokeWidth="1.5" d="M30 134H53M88 139 89 135M99 140V136M110 139 109 135M121 138 120 134M132 136 131 132"/>
  </>;
}

export const feet = defineGear([
  {
    key: 'sabaton', label: '战靴', match: /战靴|铠靴|甲靴|重靴|钢靴|铁靴|铁鞋|骑士靴|铠鞋|足甲|足铠|脚甲|铠足|军靴|sabaton|(?:combat|armou?red|plate|war)\s*boots?/i,
    draw: (p: GearPaint) => {
      const { body, steel, gold, enamel, edge, ink, crest, shine } = p;
      return <>
        {sole(p)}
        <path fill={body} stroke={steel} strokeWidth="2" d="M19 22 90 31 76 82 105 104 139 112 147 124Q104 141 66 119L22 122 33 85Z"/>
        <path fill={steel} stroke={gold} d="M13 18 65 10 94 25 83 54 65 78 33 61Z"/>
        <path fill={enamel} d="M23 23 63 16 84 28 67 39 63 67 41 54Z"/>
        <path fill={body} d="M29 27 58 20 48 43 69 32 58 57Z"/>
        <path fill={steel} d="M28 59 64 81 80 61 74 84 61 96 34 75ZM31 92 65 107 67 118 25 119Z"/>
        <path fill={enamel} stroke={gold} d="M58 95 81 79 92 90 76 111 96 94 113 102 96 128 68 118Z"/>
        <path fill={steel} stroke={ink} d="M97 127 113 103 138 108 149 123 118 130Z"/>
        <path stroke={gold} strokeWidth="3" d="M24 108 48 113M121 108 114 129M131 110 127 127"/>
        <path stroke={edge} strokeWidth="2" d="M28 25 43 49M72 36 84 29M104 123 113 110 132 112"/>
        {crest(52,89,1.17)}{shine(40,16,.68)}
      </>;
    },
  },
  {
    key: 'riding', label: '长筒靴', match: /长筒靴|长靴|马靴|高筒靴|骑靴|骑士长靴|高靴|皮靴|过膝靴|及膝靴|牛仔靴|(?:riding|tall|leather|knee.high)\s*boots?/i,
    draw: (p: GearPaint) => {
      const { body, gold, enamel, steel, edge, ink, crest, shine } = p;
      return <g transform="translate(4 1)">
        {sole(p)}
        <path fill={body} stroke={gold} strokeWidth="2" d="M21 20 83 15Q66 67 74 89L106 111Q145 108 145 124 107 139 70 119L24 121Q21 108 33 89Z"/>
        <path fill={enamel} d="M33 37 48 41 54 84 43 97 61 117 30 117 40 90ZM63 101 82 108 95 117 132 116 114 124 86 121Z"/>
        <path fill={body} stroke={gold} strokeWidth="2" d="M14 14 90 10 80 39 51 50 25 40Z"/>
        <path fill={enamel} d="M19 17 84 14 79 26 53 39 26 29Z"/>
        <path fill={gold} d="M30 80 73 69 74 79 31 88ZM28 95 76 84 81 93 25 105Z"/>
        <path stroke={steel} strokeWidth="2" d="M63 47 61 67M99 111Q92 116 97 126M69 117Q65 107 74 98"/>
        <path fill={ink} stroke={edge} d="M42 80 56 76 57 83 43 87ZM38 94 53 90 55 99 40 103Z"/>
        {crest(53,39,.79)}{shine(74,15,.59)}
      </g>;
    },
  },
  {
    key: 'sneaker', label: '运动鞋', match: /运动鞋|跑鞋|球鞋|板鞋|球靴|跑步鞋|休闲鞋|帆布鞋|篮球鞋|训练鞋|登山鞋|sneakers?|trainers?|(?:sport|running|tennis)\s*shoes?/i,
    draw: ({ body, steel, enamel, gold, ink, edge, pearl, crest, shine }: GearPaint) => <g transform="translate(4 4) scale(.95) rotate(-18 80 80)">
      <path fill={body} stroke={steel} strokeWidth="2" d="M12 86 17 38 30 37 44 57 57 59 70 42 110 84 137 94Q150 101 146 116L112 123 55 107 13 104Z"/>
      <path fill={steel} stroke={gold} d="M9 91 59 96Q115 119 148 103L148 118Q119 133 88 122L52 111 10 111Z"/>
      <path fill={ink} d="M14 98 52 101 73 109 33 104H14ZM70 112Q103 126 141 113L132 120 95 122Z"/>
      <path fill={enamel} d="M16 79 18 43 36 65 28 78 63 68 53 86 38 92 41 82 16 89ZM57 92 74 73 88 81 77 91 104 86 115 100 92 102Z"/>
      <path fill={gold} d="M18 55 56 66 47 73 23 67 14 69ZM72 96 100 89 112 94 132 94 116 103 100 95Z"/>
      <path fill={steel} d="M115 105Q117 93 130 94L146 102Z"/>
      <path stroke={pearl} strokeWidth="4" d="M59 65 76 54M70 69 83 62M79 76 90 69M89 82 97 76"/>
      <path stroke={edge} strokeWidth="2" d="M13 107 25 108M50 108 91 121M103 122 142 115"/>
      {crest(42,76,.86)}{shine(109,99,.69)}
    </g>,
  },
  {
    key: 'formal', label: '皮鞋', match: /皮鞋|正装鞋|绅士鞋|礼鞋|牛津鞋|乐福鞋|单鞋|小礼靴|德比鞋|短靴|loafers?|oxfords?|(?:dress|leather)\s*shoes?/i,
    draw: (p: GearPaint) => {
      const { body, gold, steel, enamel, ink, edge, crest, shine } = p;
      return <g transform="rotate(-23 80 80) translate(-3 -28)">
        {sole(p)}
        <path fill={body} stroke={gold} strokeWidth="2" d="M23 121Q14 98 21 80L56 75 76 64 88 81Q90 94 125 99 144 101 145 124 106 137 67 119Z"/>
        <path fill={ink} stroke={steel} strokeWidth="2" d="M21 81Q39 69 68 74L54 91Q33 91 21 81Z"/>
        <path fill={steel} d="M22 89 30 93 31 111 53 116 26 116ZM102 104Q126 95 137 113L121 109Z"/>
        <path fill={enamel} stroke={gold} strokeWidth="1.5" d="M44 91 74 66 86 83 72 106 60 101 58 118 43 115Z"/>
        <path stroke={edge} strokeWidth="2" d="M52 95 70 76M93 96Q81 106 82 121M103 127Q111 115 124 117"/>
        <path stroke={gold} strokeWidth="4" d="M122 101Q107 102 98 127"/>
        <path stroke={gold} strokeWidth="2" strokeDasharray="2 4" d="M26 112H42M119 97Q100 99 93 126"/>
        {crest(63,92,.83)}{shine(119,102,.82)}
      </g>;
    },
  },
  {
    key: 'sandal', label: '凉鞋', match: /凉鞋|凉靴|木屐|草鞋|草履|拖鞋|草屐|凉拖|鞋履绑带|罗马鞋|人字拖|sandals?|flip.flops?|geta\b/i,
    draw: ({ body, gold, steel, edge, enamel, ink, crest, shine }: GearPaint) => <g transform="rotate(32 80 80)">
      <path fill={body} stroke={gold} strokeWidth="2" d="M43 32Q47 8 84 8T119 38C120 76 105 77 110 112Q115 151 81 151 47 149 52 115C59 79 37 73 43 32Z"/>
      <path fill={ink} stroke={steel} strokeWidth="1.6" d="M50 33Q57 14 84 14T112 38C115 60 99 90 104 116Q106 144 81 144 55 144 59 116C65 77 43 62 50 33Z"/>
      <path fill={body} d="M53 34Q62 16 82 18T109 39L97 86 65 89ZM63 122Q62 141 81 141 96 141 101 124Z"/>
      <path fill={enamel} stroke={gold} strokeWidth="2" d="M41 41Q73 27 120 37L117 57Q74 49 41 64ZM52 114 100 56 115 63 66 126ZM47 66 61 59 112 108 99 124Z"/>
      <path stroke={edge} strokeWidth="2" d="M48 45Q74 35 115 41M59 65 103 112M57 115 108 63"/>
      <path fill={gold} d="M53 115Q80 109 111 115L109 128Q78 117 53 128Z"/>
      {crest(82,88,.95)}{crest(73,45,.65)}{shine(53,44,.72)}
    </g>,
  },
  {
    key: 'heel', label: '高跟鞋', match: /高跟鞋|高跟靴|细跟鞋|水晶鞋|尖头鞋|高跟|细高跟|宫廷鞋|stilettos?|high.heels?|pumps?\b/i,
    draw: ({ body, steel, gold, enamel, stone, ink, edge, crest, shine }: GearPaint) => <>
      <path fill={gold} stroke={ink} strokeWidth="1.5" d="M24 61 59 78Q34 80 34 137H24L29 80ZM74 107 147 119 139 130 99 139Q77 139 74 107Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M25 29C52 31 65 98 96 107L122 95 149 116Q136 130 100 131C69 124 76 72 22 73Q12 51 25 29Z"/>
      <path fill={enamel} d="M25 33Q61 58 80 110L55 78 23 65ZM86 116 116 101 142 114 106 125Z"/>
      <path fill={steel} d="M26 37Q39 39 56 76L36 57ZM127 101 144 114 117 109Z"/>
      <path fill={gold} d="M40 44Q58 44 82 19L85 28Q62 55 41 53Z"/>
      <path fill={stone} stroke={edge} d="M120 104 106 83 91 91 99 102ZM121 104 133 82 145 86 139 98Z"/>
      <path stroke={edge} strokeWidth="2" d="M27 79 29 111M69 93Q84 121 94 122"/>
      {crest(118,103,.86)}{shine(32,44,.81)}
    </>,
  },
  {
    key: 'snow', label: '雪地靴', match: /雪地靴|毛皮靴|毛靴|雪靴|雪地鞋|棉靴|棉鞋|绒靴|皮毛靴|防寒靴|冬靴|保暖靴|(?:snow|fur|winter)\s*boots?/i,
    draw: (p: GearPaint) => {
      const { body, steel, gold, enamel, pearl, edge, crest, shine } = p;
      return <>
        {sole(p)}
        <path fill={enamel} stroke={gold} strokeWidth="2" d="M21 37 87 39 81 84Q95 91 132 98 149 105 146 125 97 135 62 120L22 121Q14 95 27 84Z"/>
        <path fill={body} d="M29 46 72 57 62 91 26 106 34 76ZM60 104 88 90 119 103Q90 100 72 120Z"/>
        <path fill={steel} stroke={gold} strokeWidth="1.8" d="M17 17 42 20 48 13 71 18 90 14 99 33 94 38 96 51 86 49 77 60 64 52 45 62 35 52 14 58 17 44 10 32Z"/>
        <path fill={pearl} d="M18 23 37 28 54 22 64 26 83 21 79 31 66 40 68 33 43 46 48 34 25 45 30 35Z"/>
        <path fill={body} stroke={steel} strokeWidth="2" d="M21 104Q61 98 79 111L102 112Q120 91 140 105L146 124 96 128 63 118 21 120Z"/>
        <path stroke={gold} strokeWidth="4" d="M48 61 73 74 47 87 70 99M74 61 47 75 74 86 53 98"/>
        <path stroke={edge} strokeWidth="2" strokeDasharray="3 5" d="M29 111 61 109 83 118 105 121 134 113"/>
        {crest(85,81,.86)}{shine(22,31,.72)}
      </>;
    },
  },
  {
    key: 'wing', label: '羽翼靴', match: /羽翼靴|羽翼鞋|翼靴|飞靴|风靴|飞鞋|飞行靴|风行靴|疾风(?:之)?靴|羽靴|踏云(?:靴|履)|飞羽(?:鞋|靴)|神行靴|飞行鞋|(?:winged|flying)\s*(?:boots?|shoes?|sandals?)/i,
    draw: ({ body, steel, gold, enamel, pearl, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={gold} strokeWidth="2" d="M52 34 112 15 95 79Q107 100 142 103L150 119Q130 136 86 124L55 117 37 128 27 108 62 80Z"/>
      <path fill={enamel} d="M59 41 106 20 91 58 67 68ZM73 83 93 78Q97 98 134 108L104 120 76 111Z"/>
      <path fill={gold} d="M60 52 105 33 102 44 62 63ZM32 111 62 105Q126 136 150 112L148 124Q124 146 62 116L37 125Z"/>
      <path fill={steel} stroke={gold} strokeWidth="2" d="M77 93Q74 56 10 17L16 47 30 63 12 54 25 78 42 87 17 84Q37 110 77 93Z"/>
      <path fill={enamel} d="M68 87Q47 48 16 30L36 58 27 56ZM66 91 24 64 42 83 36 82Z"/>
      <path fill={pearl} d="M15 26 45 47 21 36ZM22 90 53 91 38 95Z"/>
      <path stroke={edge} strokeWidth="2" d="M82 93 96 87M92 102 105 94M102 111 117 101M62 42 95 27"/>
      {crest(71,91,1.17)}{shine(30,33,.84)}
    </>,
  },
  {
    key: 'powered', label: '动力靴', match: /动力靴|机械靴|机甲靴|推进靴|喷射靴|磁力靴|悬浮靴|外骨骼靴|科技靴|战术靴|机械足|义足|机械鞋|(?:power(?:ed)?|jet|magnetic|tactical|mech)\s*boots?/i,
    draw: ({ body, steel, gold, enamel, ink, color, edge, crest, shine }: GearPaint) => <>
      <path fill={body} stroke={steel} strokeWidth="2" d="M31 23 99 15 92 78 141 97 151 115 141 130 100 133 83 124 29 132 20 112 43 83Z"/>
      <path fill={steel} stroke={ink} d="M31 17 50 24 106 11 109 36 95 46 90 69 70 76 45 59ZM82 87 98 78 130 94 141 97 151 115 127 119 100 112Z"/>
      <path fill={enamel} stroke={ink} strokeWidth="2" d="M44 26 62 32 102 21 97 39 72 42 58 65ZM98 85 117 94 106 108 91 99Z"/>
      <path fill={body} stroke={gold} strokeWidth="2" d="M13 57 36 55 51 101 43 113 21 114 9 75Z"/>
      <path fill={enamel} d="M15 73 33 66 43 99 26 101ZM22 119 40 118 37 148 30 135 26 146Z"/>
      <path fill={ink} stroke={steel} d="M34 107 87 109 121 119 148 115 146 128 108 135 79 125H32Z"/>
      <path stroke={color} strokeWidth="4" d="M49 115H81L108 125 137 122M76 53 89 49M75 61 86 58"/>
      <path stroke={edge} strokeWidth="2" d="M117 102 129 104 135 111M28 119 33 134M49 35 56 50"/>
      <circle cx="65" cy="86" r="22" fill={ink} stroke={steel} strokeWidth="5"/>
      {crest(65,86,1.32)}{shine(92,19,.84)}
    </>,
  },
  {
    key: 'silk', label: '布鞋', match: /布鞋|布靴|绣花鞋|绣鞋|丝履|布履|云履|锦履|绣履|僧鞋|软鞋|舞鞋|便鞋|翘头履|足袋|(?:silk|cloth|embroidered)\s*shoes?|slippers?|tabi\b/i,
    draw: ({ body, gold, steel, enamel, ink, edge, pearl, crest, shine }: GearPaint) => <g transform="rotate(-22 80 80)">
      <path fill={body} stroke={gold} strokeWidth="2" d="M15 54Q26 43 62 48C91 51 118 94 146 64 155 115 108 124 74 114L12 97Q7 73 15 54Z"/>
      <path fill={ink} stroke={gold} strokeWidth="3" d="M18 55Q53 40 82 63L66 83Q27 77 18 55Z"/>
      <path fill={enamel} d="M20 64Q51 94 80 85L93 69Q124 88 144 70L130 91 98 107 61 99 34 78 27 85Z"/>
      <path fill={steel} stroke={gold} strokeWidth="1.5" d="M11 87Q45 92 85 104 135 111 146 68 153 112 107 118L65 111 11 97Z"/>
      <path fill={gold} d="M70 55 86 62 61 87 49 83ZM26 71Q31 97 60 95 47 80 38 86L44 89Q33 90 26 71Z"/>
      <path stroke={edge} strokeWidth="1.5" strokeDasharray="2 4" d="M20 93 84 111Q124 121 141 86"/>
      <path fill={pearl} d="M96 96Q111 74 130 84 105 82 106 94L114 87 113 96Z"/>
      {crest(82,84,1.03)}{shine(136,82,.78)}
    </g>,
  },
]);
