import { defineGear, type GearPaint } from './shared';

function wheel(p: GearPaint, x: number, y: number, r: number) {
  return <g transform={`translate(${x} ${y}) scale(${r/24})`}>
    <circle r="24" fill={p.ink} stroke={p.steel} strokeWidth="2"/>
    <circle r="21" stroke={p.body} strokeWidth="4" strokeDasharray="5 3"/>
    <circle r="16" stroke={p.gold} strokeWidth="2" fill={p.enamel}/>
    {Array.from({length:5},(_,n)=><path key={n} transform={`rotate(${n*72})`} d="M0 2-4-15 5-15Z" fill={p.body}/>)}
    <circle r="5" fill={p.stone} stroke={p.edge}/>
  </g>;
}

export const vehicle = defineGear([
  {
    key:'steed', label:'战马', match:/坐骑马|战马|骏马|天马|骑乘马|白马|马匹|赤兔|战驹|良驹|独角兽|马王|龙马|马(?:$|[+·( ])|steed|horse|unicorn/i,
    draw:p => <>
      <path fill={p.enamel} stroke={p.gold} strokeWidth="2" d="M68 28Q120 6 143 53L130 51 152 92 135 85 147 121 128 111 136 138 72 119Z"/>
      <path fill={p.body} stroke={p.steel} strokeWidth="3" d="M41 40 38 13 60 30 83 9 80 32Q124 43 123 117L137 138 47 151Q75 117 67 88L31 113 12 105 11 88 39 53Z"/>
      <path fill={p.steel} d="M43 42 41 20 57 38 76 17 68 46 49 77 14 89 36 63ZM85 53 107 76 121 130 69 137 74 104Z"/>
      <path fill={p.enamel} stroke={p.ink} strokeWidth="2" d="M80 36 58 57 40 53 21 84 50 69 63 74ZM72 124 84 71 111 111 114 125Z"/>
      <path fill={p.ink} d="M35 59 52 52 47 63 38 68ZM15 97 23 91 19 101Z"/>
      <path fill={p.edge} d="M38 60 48 56 43 62Z"/>
      <path d="M25 81 43 102 81 59 63 35M39 102Q59 141 96 94" stroke={p.gold} strokeWidth="5"/>
      <path d="M88 32 121 43 141 78M98 58 127 77 137 103" stroke={p.edge} strokeWidth="2"/>
      {p.crest(79,65,1.02)}{p.shine(100,99,.82)}
    </>,
  },
  {
    key:'dragon', label:'飞龙', match:/飞龙|翼龙|巨龙|龙兽|骨龙|黑龙|苍龙|龙骑|龙(?:$|[+·( ])|dragon|wyvern/i,
    draw:p => <>
      <path d="M66 66Q107 67 118 94C144 142 52 124 48 150Q130 155 144 124Q156 86 108 53L149 24 85 40Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M66 87Q68 64 74 40L114 7 151 16 124 32Q122 52 142 57Q119 64 130 88L101 72Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      <path d="M81 82 113 16 87 74 124 32 91 79 126 60 96 87Z" fill={p.body}/>
      <path d="M57 55 87 29 77 59 112 48 96 73 119 78 87 98 71 88 41 110 12 102 9 88 34 73 40 56 29 33Z" fill={p.steel} stroke={p.ink} strokeWidth="2"/>
      <path d="M38 68 65 58 50 77 22 91 62 85 71 67 102 58 84 80 103 82 79 95 55 88 41 99 16 97Z" fill={p.body}/>
      <path fill={p.color} d="M38 72 56 65 46 74ZM26 88 16 95 16 90Z"/>
      <path d="M18 103 24 116 29 106 35 115 40 104M79 97 112 100 92 108 120 114" fill={p.pearl}/>
      <path d="M53 121Q17 130 9 148L49 137 71 116Z" fill={p.enamel}/>
      {p.crest(76,80,.88)}{p.shine(107,25)}
    </>,
  },
  {
    key:'wolf', label:'座狼', match:/座狼|战狼|巨狼|狼王|魔狼|狼骑|狼|猎犬|战兽|坐骑兽|猛虎|黑豹|麒麟|wolf|hound|beast/i,
    draw:p => <>
      <path d="M80 35 108 39 145 11 136 67 152 98 135 96 142 118 118 109 118 133 102 127 80 151 58 127 42 133 42 109 18 118 25 96 8 98 24 67 15 11 52 39Z" fill={p.body} stroke={p.steel} strokeWidth="3"/>
      {p.mirror(<>
        <path fill={p.enamel} d="M21 21 52 47 30 65ZM30 70 57 47 80 64 60 95 27 89 41 82Z"/>
        <path fill={p.ink} d="M29 66 66 80 70 100 46 90Z"/>
        <path fill={p.edge} d="M37 74 62 84 64 90 51 86Z"/>
        <path fill={p.steel} d="M16 94 32 86 57 95 80 74V134L69 126 51 132 58 116 33 105 39 98Z"/>
        <path fill={p.pearl} d="M47 110 69 98 60 122Z"/>
        <path fill={p.gold} d="M22 40 30 66 61 42 80 39 80 55 56 52 34 68 20 57Z"/>
      </>)}
      <path d="M65 111 80 104 95 111 80 125Z" fill={p.ink} stroke={p.gold} strokeWidth="2"/>
      {p.crest(80,53,1.27)}{p.shine(39,57,.73)}
    </>,
  },
  {
    key:'bike', label:'摩托车', match:/摩托|机车|重机骑|单车|自行车|motorcycle|bike/i,
    draw:p => <g transform="translate(7 4) scale(.94) rotate(-11 80 80)">
      {wheel(p,34,100,26)}{wheel(p,124,100,26)}
      <path d="M34 100 72 70 80 107 34 100M124 100 101 39H82" stroke={p.steel} strokeWidth="8"/>
      <path d="M117 92 104 54M26 107 73 113" stroke={p.gold} strokeWidth="4"/>
      <path d="M7 51 47 57 64 64 81 51 93 50 108 65 91 97 79 112 60 110 51 78 22 72Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M56 70 80 55 105 63 72 90ZM11 56 51 65 34 70Z" fill={p.enamel}/>
      <path d="M91 30 116 39 133 62 99 72 107 56Z" fill={p.steel} stroke={p.ink} strokeWidth="2"/>
      <path d="M110 53 128 60 112 65Z" fill={p.color} stroke={p.gold} strokeWidth="3"/>
      <path d="M14 76 64 96 61 104 12 89Z" fill={p.steel} stroke={p.ink} strokeWidth="2"/>
      {p.crest(72,93,1)}{p.shine(116,57)}
    </g>,
  },
  {
    key:'car', label:'越野车', match:/越野车|跑车|汽车|轿车|吉普|越野|轿跑|皮卡|卡车|赛车|运输车|房车|\bcar\b|truck|jeep|suv/i,
    draw:p => <>
      <path d="M8 110V71L29 62 50 32H115L132 65 151 73V110L142 118H15Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M13 75 40 66 125 65 146 74 132 95 15 94Z" fill={p.enamel}/>
      <path d="M33 63 52 37H113L126 63Z" fill={p.steel}/>
      <path d="M40 60 55 42H82V60ZM89 42H110L119 60H89Z" fill={p.ink}/>
      <path d="M45 59 61 42H71L54 59ZM90 43H103L90 55Z" fill={p.edge} opacity=".65"/>
      <path d="M10 81 28 78 31 87H10ZM129 79 149 76V87H133Z" fill={p.pearl}/>
      <path d="M42 67 50 105H97L112 67M64 103H91" stroke={p.gold} strokeWidth="3"/>
      {wheel(p,36,110,22)}{wheel(p,124,110,22)}{p.crest(81,84,.95)}{p.shine(142,80,.91)}
    </>,
  },
  {
    key:'tank', label:'装甲战车', match:/坦克|装甲车|战车|履带车|自行火炮|\btank\b|panzer/i,
    draw:p => <>
      <path d="M22 85H132A21 21 0 0 1 132 127H31L11 114Q0 99 22 85Z" fill={p.ink} stroke={p.steel} strokeWidth="5" strokeDasharray="7 2"/>
      {[32,64,96,128].map(x=><g key={x}>{wheel(p,x,106,15)}</g>)}
      <path d="M21 66 103 67 149 87 144 97H10V84Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
      <path d="M21 73H108L134 85 16 89Z" fill={p.enamel}/>
      <path d="M93 48 138 30 138 25 150 22 154 37 141 41 139 38 97 60Z" fill={p.steel} stroke={p.gold}/>
      <path d="M47 41V25H68V44M28 57 45 35H91L111 55V68H28Z" fill={p.body} stroke={p.steel} strokeWidth="3"/>
      <path d="M43 52 51 41 87 42 93 51Z" fill={p.enamel}/>
      {p.crest(66,58,1.12)}{p.shine(120,42,.83)}
    </>,
  },
  {
    key:'mech', label:'重型机甲', match:/机甲|外骨骼|机动装甲|高机动兵装|机器人|机械战士|mech|robot/i,
    draw:p => <>
      {p.mirror(<>
        <path d="M29 32V8H42L51 36 80 28V101L66 111 60 146H25L31 114 43 103 41 83 27 82 23 103 10 96 7 69 16 61 9 46Z" fill={p.body} stroke={p.steel} strokeWidth="2"/>
        <path d="M10 42 35 26 57 40 48 62 10 56ZM36 103 61 95 68 117 60 142 32 138Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
        <path d="M12 47 34 33 50 45 31 42ZM19 57 44 62 39 82 8 77ZM30 129 62 133 59 147H19Z" fill={p.steel}/>
        <path d="M16 62 36 67M14 69 32 74M40 111 58 104 54 123Z" stroke={p.ink} strokeWidth="4"/>
      </>)}
      <path d="M63 15 80 10 97 15 94 42H66Z" fill={p.steel} stroke={p.ink} strokeWidth="2"/>
      <path d="M63 23H97L80 35Z" fill={p.enamel} stroke={p.ink} strokeWidth="3"/>
      <path d="M46 39 80 46 114 39 103 76 80 91 57 76Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
      {p.crest(80,62,1.41)}{p.shine(34,34,.94)}
    </>,
  },
  {
    key:'ship', label:'远航飞舟', match:/飞舟|方舟|战舰|飞船|飞艇|飞梭|帆船|航船|浮空艇|舰|船|舟|艇|airship|\bship\b|boat/i,
    draw:p => <g transform="rotate(-9 80 80)">
      <path d="M24 114 47 143 44 119 78 148 90 126 115 134 140 95Z" fill={p.enamel} stroke={p.gold} strokeWidth="2"/>
      <path d="M74 99V10M111 94V34M35 104V44" stroke={p.gold} strokeWidth="5"/>
      <path d="M74 9 40 17 74 25Z" fill={p.enamel}/>
      <path d="M71 25Q33 51 46 87L73 77ZM79 17V82L104 77Q108 41 79 17ZM115 36V81L140 69Z" fill={p.steel} stroke={p.gold} strokeWidth="2"/>
      <path d="M66 38Q46 63 50 77L66 69ZM84 32 85 77 99 72Z" fill={p.enamel}/>
      <path d="M9 77 39 89H103L153 66 119 111 83 122 27 110Z" fill={p.body} stroke={p.gold} strokeWidth="3"/>
      <path d="M18 87 52 101H98L137 82 115 105 87 113 34 104Z" fill={p.enamel}/>
      <path d="M39 96H105" stroke={p.pearl} strokeWidth="3" strokeDasharray="3 8"/>
      {p.crest(80,102,1.28)}{p.shine(115,80,.86)}
    </g>,
  },
  {
    key:'jet', label:'战斗机', match:/飞行器|战机|飞机|战斗机|飞行机|轰炸机|穿梭机|歼击机|无人机|飞翼|星梭|jet|fighter|aircraft/i,
    draw:p => <g transform="translate(19 8) scale(.89) rotate(26 80 80)">
      {p.mirror(<>
        <path fill={p.body} stroke={p.steel} strokeWidth="2" d="M78 29 55 55 28 76 11 134 60 110 70 130Z"/>
        <path fill={p.enamel} stroke={p.gold} d="M64 57 51 69 27 81 17 116 59 87Z"/>
        <path fill={p.steel} d="M44 52 53 86 44 133 34 90Z"/>
        <path fill={p.color} d="M45 106 51 122 44 146 38 122Z"/>
        <path fill={p.gold} d="M36 123 16 132 33 108Z"/>
      </>)}
      <path fill={p.steel} stroke={p.ink} d="M80 3 104 79 95 125 65 125 56 79Z"/>
      <path fill={p.body} d="M80 17 98 74 80 112 62 74Z"/>
      <path fill={p.stone} d="M80 31 91 62 80 83 69 62ZM67 125H93L80 155Z"/>
      {p.crest(80,99)}{p.shine(76,51)}
    </g>,
  },
  {
    key:'board', label:'悬浮滑板', match:/滑板|滑翔板|浮空板|悬浮板|飞板|飞剑|御剑|飞毯|魔毯|遁光|hoverboard|skateboard|carpet/i,
    draw:p => <g transform="rotate(45 80 80)">
      <path d="M47 103 54 156 64 111 80 169 94 111 106 156 114 103Z" fill={p.enamel}/>
      <path d="M49 30 80-6 111 30 119 98 102 137H58L41 98Z" fill={p.steel} stroke={p.gold} strokeWidth="3"/>
      <path d="M80 0 103 33 99 66 114 99 96 132H64L46 99 61 66 57 33Z" fill={p.body}/>
      {p.mirror(<>
        <path d="M79 8 64 35 73 63 59 101 73 124H80Z" fill={p.enamel}/>
        <path d="M53 65 44 30 31 83 44 109Z" fill={p.body} stroke={p.gold} strokeWidth="2"/>
        <path d="M45 55 37 80 44 92Z" fill={p.edge}/>
      </>)}
      <path d="M64 39H96M62 46H98M60 100H100M60 108H100" stroke={p.steel} strokeWidth="5"/>
      {p.crest(80,72,1.18)}{p.shine(80,14)}
    </g>,
  },
]);
