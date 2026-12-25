import { defineGear, type GearPaint } from './shared';

// 腰带内圈与近侧带身分开，便于插入垂饰或调整带宽。
function loop({body, steel, gold, ink, enamel, edge}: GearPaint) {
  return <>
    <path d="M11 58C11 10 149 10 149 58L144 95 125 78 129 62Q80 42 31 62L34 81 16 96Z" fill={body} stroke={steel} strokeWidth="2"/>
    <path d="M13 52Q80 9 147 52" stroke={gold} strokeWidth="3"/>
    <path d="M11 55C20 87 140 87 149 55L145 101C126 134 34 134 15 101Z" fill={enamel} stroke={gold} strokeWidth="2.5"/>
    <path d="M14 65C42 95 118 95 146 65L144 93C112 121 48 121 16 93Z" fill={ink} opacity=".78"/>
    <path d="M17 97C43 125 117 125 143 97" stroke={edge} strokeWidth="2"/>
  </>;
}

export const belt = defineGear([
  {
    key:'leather', label:'皮带', match:/皮(?:革|制|质)?腰带|皮带|革带|皮束带|leather\s*belt/i,
    draw:p => <g transform="translate(2 4) rotate(-13 80 80)">
      {loop(p)}
      {p.mirror(<>
        <path d="M31 68 42 73 45 118 32 113Z" fill={p.steel} stroke={p.gold} strokeWidth="2"/>
        <path d="M36 74 39 111" stroke={p.body} strokeWidth="4"/>
        <path d="M23 83 25 88M48 94 49 98" stroke={p.gold} strokeWidth="4"/>
      </>)}
      <path fill={p.body} stroke={p.gold} strokeWidth="7" d="M58 77 105 82 101 128 55 124Z"/>
      <path stroke={p.edge} strokeWidth="2" d="M59 81 100 85M61 120 98 124"/>
      <path d="M91 93 128 81 141 88 129 100 94 112Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      <path d="M54 100H87" stroke={p.gold} strokeWidth="6"/>
      {p.crest(89,102,.87)}{p.shine(58,79,1.04)}
    </g>,
  },
  {
    key:'utility', label:'战术腰带', match:/战术腰带|战术腰封|工具腰带|多功能腰带|储物腰带|腰包|腰囊|武装带|(?:utility|tactical|tool)\s*belt|belt\s*pouch/i,
    draw:p => <g>
      {loop(p)}
      {p.mirror(<>
        <path d="M17 52 44 62 39 111 13 104Z" fill={p.body} stroke={p.steel} strokeWidth="2"/>
        <path d="M18 56 37 63 34 81 16 76Z" fill={p.gold}/>
        <path d="M43 67 68 72 64 138 26 130 25 91Z" fill={p.body} stroke={p.steel} strokeWidth="2"/>
        <path d="M33 79 65 84 62 130 31 123Z" fill={p.enamel}/>
        <path d="M31 71 68 77 67 98 48 107 29 94Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
        <path d="M46 82 55 84 50 117 41 115Z" fill={p.steel}/>
        <circle cx="48" cy="99" r="4" fill={p.ink}/>
      </>)}
      <path d="M64 82H96V122H64Z" fill={p.ink} stroke={p.steel} strokeWidth="4"/>
      {p.crest(80,102,.96)}{p.shine(61,81,.77)}
    </g>,
  },
  {
    key:'jade', label:'玉带', match:/玉腰带|玉带|玉石腰带|镶玉腰带|玉腰封|玉佩腰带|jade\s*(?:girdle|belt)/i,
    draw:p => <g transform="translate(0 -9)">
      {loop(p)}
      {p.mirror(<>
        {[0,1,2].map(i => <g key={i} transform={`translate(${23+17*i} ${84+8*i}) skewY(${30-i*10})`}>
          <rect x="-7" y="-21" width="14" height="42" rx="4" fill={p.stone} stroke={p.gold} strokeWidth="2"/>
          <path d="M0-15 5 0 0 15-5 0Z" fill={p.enamel} stroke={p.edge}/>
        </g>)}
        <path d="M55 123 52 132 43 152 58 146 64 155 62 133Z" fill={p.enamel} stroke={p.gold}/>
        <circle cx="56" cy="129" r="6" fill={p.stone} stroke={p.gold} strokeWidth="2"/>
      </>)}
      <path d="M63 74 80 65 97 74 99 122 80 133 61 122Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
      <path d="M67 79 80 70 93 79V117L80 126 67 117Z" fill={p.stone}/>
      {p.crest(80,98,1.19)}{p.shine(36,72,.84)}
    </g>,
  },
  {
    key:'sash', label:'束腰绸带', match:/束腰绸带|绸带|丝带腰带|布腰带|缎带|束腰带|腰绳|腰绫|腰巾|腰绸|腰缎|腰绦|腰索|腰带结|sash|obi\s*belt/i,
    draw:({body,ink,steel,gold,edge,enamel,crest,shine}) => <g transform="translate(3 -5) rotate(-7 80 80)">
      <path d="M11 39Q82 67 145 28L137 78Q81 119 16 80Z" fill={enamel} stroke={gold} strokeWidth="2"/>
      <path d="M12 49Q53 73 111 55L30 77 90 86 21 81ZM138 47 100 77 139 65Z" fill={body}/>
      <path d="M17 72Q85 96 144 40" stroke={edge} strokeWidth="2"/>
      <path d="M88 77Q51 135 13 118L36 133 31 144Q78 140 104 83L113 141 127 124 143 126 109 66Z" fill={enamel} stroke={gold} strokeWidth="2"/>
      <path d="M93 82Q52 123 40 121L65 120ZM104 81 120 119 128 115Z" fill={steel}/>
      <path d="M90 70C50-10 11 100 91 81 169 129 158 26 90 70Z" fill={enamel} stroke={gold} strokeWidth="3"/>
      <path d="M82 74Q34 39 52 75ZM104 79Q145 62 133 88Z" fill={ink}/>
      {crest(96,76,1.36)}{shine(59,48)}
    </g>,
  },
  {
    key:'fauld', label:'腰甲', match:/腰甲|腰铠|腰部装甲|护腰|重甲腰带|金属腰带|板甲腰带|装甲腰带|fauld|waist\s*(?:armor|guard)/i,
    draw:({body,ink,enamel,gold,steel,edge,mirror,crest,shine}) => <>
      <path d="M23 33Q80 50 137 33L141 83 80 112 19 83Z" fill={body} stroke={gold} strokeWidth="3"/>
      {mirror(<>
        <path d="M31 65 78 83 65 142 8 115Z" fill={steel} stroke={gold} strokeWidth="2"/>
        <path d="M30 79 68 94 62 132 15 111Z" fill={body}/>
        <path d="M27 89 63 104M23 99 61 116" stroke={edge} strokeWidth="2"/>
        <path d="M12 40 78 54V105L11 78 24 66Z" fill={enamel} stroke={gold} strokeWidth="3"/>
        <path d="M19 45 68 67 39 64 22 76 70 93 26 67Z" fill={steel}/>
        <path d="M18 29 70 49 62 56 35 51Z" fill={gold}/>
      </>)}
      <path d="M80 21 114 62 99 115 80 149 61 115 46 62Z" fill={ink} stroke={gold} strokeWidth="3"/>
      <path d="M80 33 103 63 80 131 57 63Z" fill={enamel}/>
      {crest(80,71,1.67)}{shine(46,54,.76)}
    </>,
  },
  {
    key:'corset', label:'束腰封', match:/束腰封|腰封|束腰|宽腰带|束身带|束腹带|corset\s*belt|girdle|waist\s*cincher/i,
    draw:({body,steel,ink,gold,enamel,edge,mirror,crest,shine}) => <g transform="rotate(8 80 80)">
      <path d="M20 27Q80 48 140 27 117 75 144 122L80 147 16 122Q42 75 20 27Z" fill={enamel} stroke={gold} strokeWidth="3"/>
      <path d="M52 40H108L99 136 80 144 61 136Z" fill={ink}/>
      {mirror(<>
        <path d="M25 33Q48 85 22 119L45 125Q57 81 42 38Z" fill={body}/>
        <path d="M35 34Q54 78 34 122M53 38 63 135" stroke={steel} strokeWidth="3"/>
        {[0,1,2,3,4].map(i => <circle key={i} cx={62+i} cy={57+i*16} r="4.3" fill={steel} stroke={gold}/>)}
        <path d="M63 58 96 73 63 89 94 105 66 121" stroke={gold} strokeWidth="3"/>
        <path d="M25 112 56 125" stroke={edge} strokeWidth="2"/>
      </>)}
      {crest(80,45,1.04)}{shine(60,87,.7)}
    </g>,
  },
  {
    key:'chain', label:'腰链', match:/腰链|腰链带|链条腰带|锁链腰带|金链腰带|腰锁|chain\s*belt|waist\s*chain/i,
    draw:({body,stone,gold,steel,edge,mirror,crest,shine}) => <>
      <ellipse cx="80" cy="57" rx="66" ry="33" fill="none" stroke={steel} strokeWidth="9" strokeDasharray="12 2"/>
      {mirror(<>
        <path d="M14 56Q28 134 80 80" stroke={gold} strokeWidth="8" strokeDasharray="10 2"/>
        <path d="M15 61Q29 157 80 92" stroke={edge} strokeWidth="4" strokeDasharray="4 3"/>
        <path d="M28 84 41 115 34 132 24 119Z" fill={stone} stroke={gold} strokeWidth="2"/>
        {crest(22,65,.68)}
      </>)}
      <path d="M80 98 94 127 80 149 66 127Z" fill={stone} stroke={gold} strokeWidth="3"/>
      <path d="M80 111V141L71 126Z" fill={edge}/>
      <path d="M80 48 113 74 80 118 47 74Z" fill={body} stroke={gold} strokeWidth="3"/>
      {crest(80,81,1.78)}{shine(44,87,.83)}
    </>,
  },
  {
    key:'holster', label:'枪套腰带', match:/枪套腰带|枪带|枪腰带|腰挂枪套|枪套皮带|牛仔腰带|腰挂鞘|(?:gun|holster)\s*belt/i,
    draw:p => <g transform="translate(0 -12) rotate(5 80 80)">
      {loop(p)}
      <path d="M26 67 68 84 58 147 36 159 20 143Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
      <path d="M33 84 61 96 53 142 36 151 26 141Z" fill={p.enamel}/>
      <path d="M39 97 50 60 30 52 42 33 76 51 60 95Z" fill={p.steel} stroke={p.ink} strokeWidth="2"/>
      <path d="M40 36 66 47 56 61 33 51Z" fill={p.body}/>
      <path d="M26 72 69 85 63 121 26 113Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M29 89 63 100" stroke={p.steel} strokeWidth="5"/>
      <path d="M73 81H109V127H73Z" fill={p.body} stroke={p.gold} strokeWidth="4"/>
      <path d="M110 95 135 83" stroke={p.edge} strokeDasharray="3 4" strokeWidth="5"/>
      {p.crest(91,104,1.14)}{p.crest(45,98,.71)}{p.shine(53,47,.92)}
    </g>,
  },
  {
    key:'ammo', label:'弹药带', match:/弹药带|弹药腰带|子弹带|子弹腰带|弹匣腰带|弹夹腰带|弹链腰带|(?:ammo|bullet|ammunition)\s*belt|bandolier/i,
    draw:p => <g transform="translate(2 4) rotate(-19 80 80)">
      {loop(p)}
      {p.mirror(<>
        {[0,1,2].map(i => <g key={i} transform={`translate(${24+16*i} ${78+9*i}) rotate(${-9+i*3})`}>
          <path d="M-6 30V-17L-4-21Q-4-40 0-42 4-40 4-21L6-17V30Z" fill={p.gold} stroke={p.ink} strokeWidth="1.8"/>
          <path d="M-4-22 0-40 4-22ZM-6 28H6V33H-6Z" fill={p.steel}/>
          <path d="M-8-11H8V15H-8Z" fill={p.body} stroke={p.steel} strokeWidth="1.3"/>
          <path d="M-6-6H6M-6 9H6" stroke={p.edge} strokeWidth="1.5"/>
        </g>)}
      </>)}
      <path d="M62 75H98V125H62Z" fill={p.body} stroke={p.steel} strokeWidth="3"/>
      {p.crest(80,99,1.18)}{p.shine(40,65)}
    </g>,
  },
  {
    key:'champion', label:'冠军腰带', match:/冠军腰带|拳王腰带|金腰带|王者腰带|冠军带|champion(?:ship)?\s*belt/i,
    draw:({body,ink,enamel,gold,steel,edge,mirror,crest,shine}) => <>
      <path d="M10 47 80 35 150 47V113L80 125 10 113Z" fill={body} stroke={gold} strokeWidth="3"/>
      {mirror(<>
        <path d="M16 54 49 48V110L16 106Z" fill={gold}/>
        <path d="M21 61H36V98H21Z" fill={ink}/>
        {crest(27,80,.77)}
      </>)}
      <path d="M80 18 121 39 134 83 120 118 80 142 40 118 26 83 39 39Z" fill={gold} stroke={steel} strokeWidth="2"/>
      <circle cx="80" cy="80" r="46" fill={body} stroke={ink} strokeWidth="3"/>
      <circle cx="80" cy="80" r="40" fill={enamel} stroke={gold} strokeDasharray="2 5" strokeWidth="4"/>
      <path d="M80 31 91 66 122 67 98 90 106 118 80 103 54 118 62 90 38 67 69 66Z" fill={gold} stroke={edge} strokeWidth="2"/>
      {crest(80,81,1.45)}{shine(50,42,1.03)}
    </>,
  },
]);
