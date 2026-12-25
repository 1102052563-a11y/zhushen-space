import { useId, type ReactNode } from 'react';
import { detectWeapon, type RelicIdentity } from './weaponKind';
import { WeaponArt } from './WeaponArt';
import { detectGear } from './gear/catalog';

interface Props extends RelicIdentity {
  grade: number;
}

// 先识别能跨类别出现的实物，再按类别选择通用造型。材料中的「残剑碎片」仍是碎片。
function fallbackShape(category = '', name = '') {
  const text = String(name ?? '').replace(/\s/g, '');
  if (/宝箱|礼盒|补给箱|秘匣|宝匣|装备箱|盲盒/.test(text)) return 'chest';
  if (/沙漏/.test(text)) return 'hourglass';
  if (/秘典|技能书|技能卷轴|秘籍|手册|魔导书|法典|卷轴|古籍|典籍|经书|残卷/.test(text) || /功法|符箓|技能书/.test(category)) return 'book';
  if (/药水|药剂|溶液|原液|精华液|血清|恢复液|治疗液|药瓶/.test(text) || /丹药|灵药/.test(category)) return 'potion';
  if (/材料|宝石/.test(category)) return 'crystal';
  if (category === '饰品') return /吊坠|项链|护符|挂坠|徽章|胸针|之坠|坠饰|坠$/.test(text) ? 'pendant' : 'ring';
  if (/盾|圆牌/.test(text)) return 'shield';
  if (/盔|头冠|铁面|面具|头甲/.test(text)) return 'helmet';
  if (/护腕|手甲|手套|臂甲|护臂|腕甲|臂铠|拳套|拳甲/.test(text)) return 'glove';
  if (/靴|鞋|护胫|铁胫|足甲/.test(text)) return 'boot';
  if (/防具/.test(category)) return 'armor';
  if (/吊坠|项链|护符|挂坠|徽章|胸针|之坠|坠饰|坠$/.test(text)) return 'pendant';
  if (/戒指|指环|戒$|扳指/.test(text)) return 'ring';
  if (/钥匙|密钥|秘钥/.test(text)) return 'key';
  if (category === '工具') return 'hammer';
  if (/铠|装甲|战甲|护甲|胸甲|战衣|甲$/.test(text)) return 'armor';
  if (category === '载具') return 'vehicle';
  if (category === '消耗品') return 'potion';
  if (category === '重要物品') return 'key';
  return 'crystal';
}

const color = 'var(--relic-color, #99f6e4)';
const edge = 'var(--relic-edge, #dafbff)';
const ink = '#0a1425';
const pearl = '#fffff2';
const brass = '#eabe78';
const mirror = (piece: ReactNode) => <>{piece}<g transform="translate(160 0) scale(-1 1)">{piece}</g></>;

/** 共用淬钢、珐琅、金箔与宝石材质。id 在同屏列表、放大预览以及抽屉中均彼此独立。 */
export function RelicArt({ grade, ...item }: Props) {
  const {category, name} = item;
  const gear = detectGear(item);
  const weapon = gear ? undefined : detectWeapon(item);
  const shape = weapon ?? fallbackShape(category, name);
  const id = 'relic-' + useId().replace(/:/g, '');
  const paint = (key: string) => 'url(#' + id + key + ')';
  const steel = paint('steel'), enamel = paint('enamel'), gold = paint('gold');
  const stone = paint('stone'), body = paint('body');
  const legendary = grade >= 9, immortal = grade >= 12, genesis = grade >= 15;
  const crest = (x: number, y: number, scale = 1) =>
    <use href={'#' + id + 'seal'} transform={`translate(${x} ${y}) scale(${scale})`}/>;
  const shine = (x: number, y: number, scale = 1) =>
    <use href={'#' + id + 'shine'} transform={`translate(${x} ${y}) scale(${scale})`}/>;
  function draw() {
    if (gear) return gear.style.draw({
      steel, enamel, gold, stone, body, ink, edge, color, pearl, grade, crest, shine, mirror,
    });
    switch (shape) {
      case 'sword':
        return <g transform="translate(45 115) rotate(45)">
          {/* 剑柄由金属棱框、皮绳和尾锤构成，剑身两面采用相反的光向。 */}
          <path fill={ink} stroke={gold} strokeWidth="1.6" d="M-6-10H6V30L0 42-6 30Z"/>
          <path stroke={color} fill="none" strokeWidth="2" d="M-5 0 5 6-5 10 5 15-5 19 5 24-5 27"/>
          <path fill={gold} d="M-6 24 0 28 6 24 9 32 0 45-9 32Z"/>
          <path fill={enamel} d="M0 29 6 32 0 40-6 32Z"/>
          <path fill={steel} stroke={edge} strokeWidth="1.2" d="M0-148 14-107 13-51 19-40 13-14 0-6-13-14-19-40-13-51-14-107Z"/>
          <path fill={pearl} d="M0-148-11-105-10-53-17-41-13-18-19-40-13-51-14-107Z"/>
          <path fill={body} d="M0-147 13-106 12-50 17-39 10-16 0-12Z"/>
          <path fill={enamel} d="M0-134 8-94 7-55 13-41 0-18-13-41-7-55-8-94Z"/>
          <path fill={edge} d="M0-132-1-62-7-44 0-23 2-63Z"/>
          <path fill={pearl} opacity=".75" d="M-12-82 12-105 12-98-12-71ZM-12-66 12-93 12-90-12-62Z"/>
          <path fill={gold} d="M-19-58-7-43 0-68 7-43 19-58 13-25 0-9-13-25Z"/>
          <path fill={ink} d="M0-61 7-36 15-47 10-27 0-15-10-27-15-47-7-36Z"/>
          <path fill={color} d="M0-53 4-34 0-25-4-34Z"/>
          {legendary && <path d="M0-113 4-94 0-78-4-94ZM0-92V-52" stroke={edge} strokeWidth="1.4" fill="none"/>}
          {immortal && <path fill={gold} d="M-55-46-33-31-14-28-2-16-36-20ZM55-46 33-31 14-28 2-16 36-20Z"/>}
          {genesis && <path fill={edge} d="M-20-109-16-62-25-81ZM20-109 16-62 25-81ZM-30-75-19-58-30-63ZM30-75 19-58 30-63Z"/>}
          <path fill={gold} stroke={ink} d="M-52-32-22-22 0-29 22-22 52-32 42-11 24-6 33 4 12-3 0 7-12-3-33 4-24-6-42-11Z"/>
          <path fill={body} d="M-47-27-30-18-9-18-2-11-23-11-34-14ZM47-27 30-18 9-18 2-11 23-11 34-14Z"/>
          <path fill={pearl} d="M-50-30-36-14-23-8-42-12ZM50-30 36-14 23-8 42-12Z"/>
          {crest(0,-14,1.18)}
          {shine(-12,-103,.74)}{immortal && shine(37,-14,.84)}
        </g>;
      case 'staff':
        return <g transform="translate(87 65) rotate(37) scale(.87)">
          <path fill={body} stroke={gold} strokeWidth="1.4" d="M-7 18H7L4 91 7 98 0 127-7 98-4 91Z"/>
          <path fill={enamel} d="M-2 22H3L0 115Z"/>
          <path fill={gold} d="M0-56Q-33-32-33-10-28 9 0 21 25 8 32-13L24-39Q59-13 30 15L10 30 0 61-10 30-31 16Q-64-26 0-56Z"/>
          <path stroke={edge} strokeWidth="2" fill="none" d="M-11-50Q-60-17-25 13L0 29 28 11M0 67V96"/>
          <path fill={body} stroke={gold} d="M-43-29-13 0 0 28 14 0 42-25 29 6 0 41-30 8Z"/>
          <path fill={stone} stroke={edge} d="M0-48 18-15 0 12-18-15Z"/>
          <path d="M0-46 8-15 0 10-7-16Z" fill={pearl} opacity=".7"/>
          {legendary && <ellipse rx="28" ry="10" cy="-17" stroke={gold} fill="none" transform="rotate(-27 0 -17)" strokeWidth="2"/>}
          {genesis && <path d="M-27-30-37-54-13-42ZM27-30 37-54 13-42Z" fill={gold}/>}
          {crest(0,24,.86)}{shine(-8,-29)}
        </g>;
      case 'bow':
        return <g transform="translate(12 14) scale(.85) rotate(42 80 80)">
          <path d="M-10 101 80 126 170 101" stroke={pearl} strokeWidth="1.4" fill="none"/>
          {mirror(<>
            <path fill={enamel} stroke={gold} strokeWidth="2" d="M-11 106Q-6 85 5 90C18 23 47 67 80 53V67C43 81 17 47 10 101L0 96Z"/>
            <path fill={gold} d="M6 91Q8 30 47 38L39 45 72 56 59 76 55 59Q20 41 6 91Z"/>
            <path fill={body} d="M15 64Q32 44 55 61L39 45Q20 43 15 64Z"/>
            <path fill={pearl} d="M21 51Q36 42 43 41L36 49Z"/>
            <path stroke={edge} strokeWidth="1.5" d="M14 81Q25 56 50 66" fill="none"/>
            {legendary && <path fill={gold} d="M43 44 19 21 47 33 40 21 67 55Z"/>}
            {immortal && crest(32,49,.46)}
          </>)}
          <path fill={steel} d="M78-10H82V131H78Z"/>
          <path fill={enamel} stroke={gold} strokeWidth="1.2" d="M80-13 96 22 80 15 64 22ZM80 107 90 125 90 143 80 133 70 143 70 125Z"/>
          <path fill={pearl} d="M80-12V15L68 19Z"/>
          {crest(80,60,.95)}{shine(77,3,.63)}
        </g>;
      case 'lance':
        return <g transform="translate(79 81) rotate(45)">
          <path fill={body} stroke={gold} d="M-5-28H5V72L0 94-5 72Z"/>
          <path fill={enamel} d="M-2 0H2V76H-2Z"/>
          <path fill={steel} stroke={edge} d="M0-99 14-47 10-27 0-16-10-27-14-47Z"/>
          <path fill={body} d="M0-98 14-47 0-19Z"/>
          <path fill={gold} d="M-32-60Q-22-27-9-41L0-8 9-41Q22-27 32-60 34-13 0 0-34-13-32-60Z"/>
          <path fill={enamel} d="M-8-9C-66-16-28 56-50 46-47 58-32 52-25 34L-26 58-13 37Z"/>
          <path d="M-9-5Q-35 10-35 44M0-75V-33" fill="none" stroke={edge} strokeWidth="2"/>
          {crest(0,-17)}{shine(2,-72,.67)}
        </g>;
      case 'gun':
        return <g transform="translate(20 6) scale(.90) rotate(-34 80 80)">
          <path fill={ink} stroke={steel} strokeWidth="2" d="M-4 44H91L99 50H161V70H102L88 79H67L65 93H42L30 122H-3L14 78H-4Z"/>
          <path fill={body} d="M85 52H161V65H85ZM21 71 47 78 29 116H5Z"/>
          <path fill={steel} d="M89 51H155V55H89ZM92 64H155V68H92ZM144 45H164V69H144Z"/>
          <path fill={enamel} stroke={gold} d="M-3 43H97L107 52H114L106 73H79L70 85H48L35 74H-3Z"/>
          <path fill={body} d="M4 47H87L74 62H24L19 70H4ZM82 56H102L96 67H79Z"/>
          <path fill={gold} d="M22 50H76L72 54H19ZM11 116 27 80 34 85 24 111Z"/>
          <path d="M42 94H68L72 81M53 76Q50 85 59 88" stroke={gold} strokeWidth="3" fill="none"/>
          <path fill={steel} d="M26 44 32 34H77L90 44Z"/>
          <path fill={body} stroke={gold} d="M21 23H45L50 26H78L103 19V41L78 35H50L45 39H21Z"/>
          <path d="M26 26H43M108 59H140M51 30H74M81 25V36" stroke={edge} strokeWidth="2.5"/>
          {legendary && <path fill={color} d="M110 43 119 33H142L139 43ZM109 74H141L136 81H110Z"/>}
          {crest(52,66,.9)}{shine(107,48,.8)}
        </g>;
      case 'armor':
        return <>
          <path fill={body} stroke={gold} strokeWidth="2" d="M30 38 57 25 80 39 105 24 130 38 114 113 121 132 80 149 39 132 46 113Z"/>
          {mirror(<>
            <path fill={enamel} stroke={steel} strokeWidth="1.7" d="M80 58 54 27 27 43 38 84 62 99 80 86Z"/>
            <path fill={steel} d="M80 59 59 35 38 69 58 85 80 77Z"/>
            <path fill={body} d="M41 69 63 73 80 61V78L58 87Z"/>
            <path fill={gold} d="M30 69 45 91 80 103 80 119 47 101Z"/>
            <path fill={enamel} d="M46 104 80 118V133L43 116Z"/>
            <path fill={steel} stroke={gold} d="M59 32 39 21 15 29 5 67 46 72Z"/>
            <path fill={body} d="M17 34 39 28 50 32 32 38 13 56Z"/>
            <path fill={enamel} d="M7 61 32 41 51 39 42 69Z"/>
            <path stroke={gold} strokeWidth="2" fill="none" d="M14 61 33 45 45 44M42 126 80 141"/>
            {legendary && <path fill={gold} d="M10 52 7 12 23 34 36 10 39 24 21 44Z"/>}
            {immortal && crest(30,56,.56)}
          </>)}
          <path fill={ink} stroke={gold} strokeWidth="2.6" d="M48 17Q80 27 112 17L102 39 80 58 58 39Z"/>
          <path fill={steel} d="M52 20 80 37 108 20 80 48Z"/>
          {crest(80,71,1.46)}{shine(56,24)}
        </>;
      case 'helmet':
        return <>
          <path fill={body} stroke={steel} strokeWidth="2" d="M80 14C9 19 23 77 29 114L48 134 80 150 113 133 131 112C141 54 139 22 80 14Z"/>
          {mirror(<>
            <path fill={enamel} stroke={gold} d="M80 20Q28 23 29 72L80 89Z"/>
            <path fill={steel} d="M69 24Q42 29 31 58L56 35Z"/>
            <path fill={ink} d="M25 70 80 82V111L43 96Z"/>
            <path fill={color} d="M31 74 74 87 53 88Z"/>
            <path fill={steel} stroke={gold} d="M27 74 49 97 80 104V149L43 128Z"/>
            <path fill={body} d="M39 96 71 108 73 139 51 124Z"/>
            <path stroke={brass} d="M50 105 55 124M59 109 63 130M67 111 70 135"/>
            <path fill={gold} d="M42 71Q20 61 8 19L12 68 41 99Z"/>
            {legendary && <path fill={enamel} stroke={edge} d="M39 52 20 10 54 54 68 69Z"/>}
          </>)}
          <path fill={gold} d="M80 3 98 48 80 121 62 48Z"/>
          <path fill={body} d="M80 9 91 42 80 93 69 42Z"/>
          {crest(80,56,1.43)}{shine(48,38)}
        </>;
      case 'glove':
        return <g transform="translate(7 10) scale(.94) rotate(23 80 80)">
          <path fill={ink} stroke={gold} strokeWidth="2" d="M34 59 32 29 48 20 55 27 65 11 77 10 87 20 95 15 103 17 107 32 116 26 126 37 119 84 103 113 104 145H46L51 105 13 75 18 54Z"/>
          {[31,55,79,103].map((x,n) => <g key={x} transform={`translate(${x} ${[26,12,18,30][n]}) rotate(${n*5-6})`}>
            <path fill={steel} stroke={ink} d="M0 47V4L10-3 19 1V49Z"/>
            <path fill={body} d="M1 14 17 10 18 16 3 21ZM2 34 18 26 18 32 2 39Z"/>
            <path fill={enamel} d="M3 4 11 0 18 5 5 10Z"/>
          </g>)}
          <path fill={steel} stroke={ink} d="M46 62 23 44 11 62 20 78 47 93Z"/>
          <path fill={enamel} stroke={gold} strokeWidth="1.7" d="M34 60 77 41 123 54 110 96 84 118 49 105Z"/>
          <path fill={body} d="M43 65 77 51 113 60 79 98Z"/>
          <path fill={steel} d="M40 91 77 105 115 89 110 142 40 146Z"/>
          <path fill={body} d="M48 105 76 119 111 98 107 133 44 137Z"/>
          <path fill="none" stroke={gold} strokeWidth="3" d="M48 118 77 128 108 114M44 140 109 138"/>
          {crest(78,74,1.45)}{shine(56,24)}
        </g>;
      case 'boot':
        return <g transform="translate(8 10) scale(.95) rotate(12 80 80)">
          <path fill={body} stroke={edge} d="M52 19 124 8 112 92 132 116 129 132 89 135 85 129 44 145H15L10 130 26 116 54 96 63 77Z"/>
          <path fill={steel} stroke={ink} d="M41 10 92 28 131 8 112 87 70 124 52 83Z"/>
          <path fill={enamel} d="M50 23 88 40 123 18 102 81 72 113 61 76Z"/>
          <path fill={body} d="M88 40 117 24 103 71 77 103Z"/>
          <path fill={gold} d="M55 43 85 56 114 41 111 50 85 67 56 53ZM60 69 83 78 107 62 105 70 82 88 59 80Z"/>
          <path fill={steel} stroke={gold} d="M12 130 28 110 48 99 72 123 40 136 12 138ZM85 119 112 94 131 116 129 128 89 129Z"/>
          {legendary && <path fill={gold} d="M98 94 144 43 133 74 143 68 120 94Z"/>}
          {crest(85,58,1.15)}{shine(46,100,.8)}
        </g>;
      case 'shield':
        return <g transform="translate(8 10) scale(.95) rotate(12 80 80)">
          <path d="M80 9 113 26 146 30 135 96 111 130 80 152 49 130 25 96 14 30 47 26Z" fill={gold} stroke={edge}/>
          <path d="M80 19 110 34 135 37 127 90 105 124 80 141 55 124 33 90 25 37 50 34Z" fill={enamel}/>
          <path d="M80 19 110 34 135 37 127 90 105 124 80 141Z" fill={body}/>
          {mirror(<>
            <path fill={steel} d="M80 34 32 40 52 72 35 60 46 89 80 124 61 76 80 88Z"/>
            <path fill={ink} d="M40 46 69 54 67 66Z"/>
            <path fill={gold} d="M33 39 63 50 51 41Z"/>
          </>)}
          {crest(80,74,2.03)}{shine(32,31)}
        </g>;
      case 'ring':
        return <g transform="translate(10 8) scale(.9) rotate(-29 80 80)">
          <ellipse cx="80" cy="99" rx="49" ry="41" stroke={gold} strokeWidth="20" fill="none"/>
          <ellipse cx="80" cy="95" rx="46" ry="37" stroke={body} strokeWidth="7" fill="none"/>
          <ellipse cx="80" cy="96" rx="40" ry="35" stroke={edge} strokeWidth="1.7" fill="none"/>
          <path fill={enamel} stroke={gold} d="M21 101 23 58 42 34 80 47 118 34 137 58 139 101 116 70 80 67 44 70Z"/>
          {mirror(<>
            <path fill={gold} d="M28 90V52L62 50 57 64 41 61Z"/>
            <path fill={pearl} d="M28 60 51 54 37 54Z"/>
            {legendary && crest(38,72,.7)}
          </>)}
          {crest(80,46,2.65)}{shine(70,20,1.18)}{shine(117,129,.9)}
        </g>;
      case 'pendant':
        return <>
          {mirror(<>
            <path d="M16 11Q23 69 80 79" stroke={gold} strokeWidth="7" fill="none" strokeDasharray="5 1"/>
            <path d="M18 12Q26 66 80 76" stroke={pearl} strokeWidth="1.3" fill="none"/>
            <path fill={gold} d="M80 81 22 55 37 91 27 88 57 119 80 130Z"/>
            <path fill={enamel} d="M77 90 31 66 43 86 56 89 50 98 66 113Z"/>
            {legendary && crest(42,60,.75)}
          </>)}
          <path fill={body} stroke={gold} d="M80 42 112 93 80 151 48 93Z"/>
          {crest(80,92,2.48)}{shine(65,71)}
        </>;
      case 'potion':
        return <g transform="rotate(18 80 80)">
          <path fill={body} stroke={gold} d="M61 10 80 4 99 10 94 35H66Z"/>
          <path fill={steel} d="M48 25H112V40L99 44 100 55C162 80 132 149 80 149C28 149-2 80 60 55L61 44 48 40Z"/>
          <path fill={ink} d="M68 43H92V61C153 81 120 143 80 143C40 143 7 81 68 61Z"/>
          <path fill={stone} d="M32 112Q54 99 75 88T124 78C141 128 66 175 32 112Z"/>
          <path d="M33 111Q54 99 75 88T124 78" stroke={edge} strokeWidth="2.5" fill="none"/>
          <path d="M40 109Q32 84 60 70M56 31H69M56 130Q73 142 101 132" stroke={pearl} strokeWidth="4" strokeLinecap="round" fill="none" opacity=".82"/>
          <path fill={gold} d="M60 36 100 35V48L80 64 60 48Z"/>
          <circle cx="79" cy="115" r="5" fill="none" stroke={edge} strokeWidth="2"/>
          <circle cx="101" cy="97" r="3" fill={pearl}/>
          <circle cx="60" cy="105" r="1.8" fill={pearl}/>
          {legendary && <path fill="none" stroke={gold} strokeWidth="3" strokeDasharray="3 2" d="M30 86Q70 142 132 94"/>}
          {crest(80,51)}{shine(36,93,1.05)}
        </g>;
      case 'book':
        return <g transform="translate(5 9) scale(.92) rotate(15 80 80)">
          <path fill={body} stroke={gold} strokeWidth="2" d="M27 28H141V140H30L17 132V24L30 13Z"/>
          <path fill={steel} d="M30 114H136L133 124 137 132H29L22 124Z"/>
          <path stroke={ink} fill="none" opacity=".62" d="M29 121H134M38 125H134M27 129H134"/>
          <path fill={enamel} stroke={gold} strokeWidth="2" d="M18 124V25Q17 12 33 12H140V115H34Q22 116 18 124Z"/>
          <path fill={body} d="M32 12H39V115H32ZM46 20H132V106H46Z"/>
          <path fill={gold} d="M18 26 38 24V30L18 32ZM18 88 38 86V92L18 94ZM114 12H140V38ZM140 90V115H112ZM67 126H86V150L76 143 67 150Z"/>
          <path fill="none" stroke={gold} strokeWidth="1.4" d="M89 21 127 64 89 106 51 64ZM89 34 116 64 89 93 62 64Z"/>
          {legendary && <circle cx="89" cy="64" r="32" stroke={edge} strokeWidth="3.5" strokeDasharray="1 4" fill="none"/>}
          {crest(89,64,1.94)}{shine(119,28)}
        </g>;
      case 'chest':
        return <>
          <path fill={body} stroke={brass} strokeWidth="2" d="M9 60 40 38 151 57 148 125 120 145 10 131Z"/>
          <path fill={enamel} d="M12 56 117 65 118 140 13 128Z"/>
          <path fill={steel} d="M9 58Q6 24 37 15L132 24Q157 31 151 74L117 89 9 76Z"/>
          <path fill={body} d="M22 70Q19 21 45 22L118 31Q103 46 105 81Z"/>
          <path fill={enamel} d="M25 44Q32 21 45 22L118 31 108 47Z"/>
          <path fill={ink} d="M123 79Q119 33 134 33 151 38 147 69Z"/>
          <path fill={gold} d="M9 72 119 84 151 67V78L122 95V145L111 144V95L23 85V134L12 132V83L9 82ZM46 16 59 18Q44 31 44 77L32 76Q31 35 46 16ZM93 20 105 22Q89 35 90 82L78 81Q77 35 93 20Z"/>
          <path fill={body} d="M31 95 102 104V132L31 123Z"/>
          <path fill="none" stroke={brass} strokeWidth="2" d="M35 101 95 109V124L36 118ZM130 99 143 88V119L130 129Z"/>
          <path d="M14 78 117 90 149 73" stroke={edge} fill="none" strokeWidth="3"/>
          {legendary && <path fill={gold} d="M30 95 44 106 33 113ZM104 104 89 115 101 123Z"/>}
          {crest(65,89,1.55)}{shine(119,89,1.2)}
        </>;
      case 'hourglass':
        return <g transform="rotate(-12 80 80)">
          <path fill={body} stroke={steel} strokeWidth="2" d="M35 25H125Q119 67 84 80 119 94 125 135H35Q41 94 76 80 41 67 35 25Z"/>
          <path fill={stone} d="M45 44H115Q109 61 80 77 52 61 45 44ZM41 132 80 101 119 132Z"/>
          <path d="M80 71V111M47 48H112" stroke={edge} strokeWidth="2.5"/>
          {mirror(<>
            <path fill={gold} d="M29 14H80V30H37L31 73 37 113V130H80V145H21L32 103 25 80Z"/>
            <path fill={pearl} d="M29 17H80V19H29ZM44 137H80V140H44Z"/>
            <path fill="none" stroke={edge} d="M46 49 67 69M46 118Q47 98 70 87"/>
          </>)}
          {crest(30,80,.78)}{crest(130,80,.78)}
          {shine(66,46,.9)}
        </g>;
      case 'hammer':
        return <g transform="translate(86 65) rotate(36) scale(.9)">
          <path fill={body} stroke={gold} strokeWidth="2.8" d="M-6 21H6L8 96 0 114-9 96Z"/>
          <path d="M-7 32 7 41-7 51 6 61-7 71 6 81" fill="none" stroke={color} strokeWidth="3"/>
          <path fill={steel} stroke={gold} d="M-55-22-37-31 34-31 58-19 52 23 28 32-42 28-58 18Z"/>
          <path fill={enamel} stroke={ink} d="M-27-29 32-29 44 0 29 31-26 29-38 0Z"/>
          <path fill={body} d="M-32 0-25-18 22-18 36 0 24 18-22 18Z"/>
          <path d="M-51-15-54 10M51-13 48 15" stroke={pearl} strokeWidth="3"/>
          {crest(1,0,1.71)}{shine(-47,-20)}
        </g>;
      case 'vehicle':
        return <g transform="translate(25 2) scale(.92) rotate(29 80 80)">
          {mirror(<>
            <path fill={body} stroke={steel} d="M78 29 55 55 28 76 11 134 60 110 70 130Z"/>
            <path fill={enamel} stroke={gold} d="M64 57 51 69 27 81 17 116 59 87Z"/>
            <path fill={steel} d="M44 52 53 86 44 133 34 90Z"/>
            <path fill={color} d="M45 106 51 122 44 146 38 122Z"/>
            <path fill={gold} d="M36 123 16 132 33 108Z"/>
          </>)}
          <path fill={steel} stroke={ink} d="M80 1 104 79 95 125 65 125 56 79Z"/>
          <path fill={body} d="M80 17 98 74 80 112 62 74Z"/>
          <path fill={stone} d="M80 31 91 62 80 83 69 62ZM67 125H93L80 155Z"/>
          {crest(80,99)}{shine(76,51)}
        </g>;
      case 'key':
        return <g transform="translate(109 61) rotate(45) scale(.9)">
          <path fill={gold} stroke={ink} d="M-8 24H8V86H30V98H19V104H31V114H7V128H-8Z"/>
          <path fill={enamel} d="M-5 32H4V120H-5Z"/>
          <circle r="34" stroke={gold} strokeWidth="10" fill="none"/>
          <path fill={gold} d="M0-48 12-13 47 0 12 14 0 48-13 13-47 0-13-12Z"/>
          {crest(0,0,1.94)}{shine(-28,-25)}
        </g>;
      case 'crystal':
        return <>
          {mirror(<>
            <path fill={body} stroke={edge} d="M80 115 28 48 12 68 25 120 80 147Z"/>
            <path fill={enamel} d="M27 52 20 73 57 125 61 96Z"/>
            <path fill={pearl} opacity=".74" d="M24 59 47 85 22 77 14 68Z"/>
            <path fill={steel} d="M47 110 24 101 8 114 65 146Z"/>
          </>)}
          <path fill={enamel} stroke={edge} strokeWidth="2" d="M80 9 119 46 108 113 78 149 44 105 40 51Z"/>
          <path fill={body} d="M80 9 118 46 95 51 79 148Z"/>
          <path fill={pearl} opacity=".73" d="M80 9 60 54 42 52ZM80 11 115 46 94 48Z"/>
          <path fill={stone} d="M81 12 95 52 80 145 59 56Z"/>
          <path fill={pearl} opacity=".58" d="M43 53 61 58 78 141 47 103ZM52 74 100 56 93 65 55 84Z"/>
          <path d="M80 10 61 55 41 52M119 46 96 52 79 144" fill="none" stroke={edge} strokeWidth="1.4"/>
          {legendary && crest(80,93,1.23)}
          {shine(58,53,1.25)}
        </>;
      default:
        return <WeaponArt kind={shape} grade={grade} steel={steel} enamel={enamel} gold={gold}
          stone={stone} body={body} crest={crest} shine={shine}/>;
    }
  }

  return <svg viewBox="0 0 160 160" className="relic-art" data-weapon={weapon}
    data-gear={gear && gear.part + ':' + gear.style.key} aria-hidden="true" fill="none" strokeLinejoin="round" strokeLinecap="round">
    <defs>
      <linearGradient id={id+'steel'} x1=".15" y1="0" x2=".78" y2=".85">
        <stop stopColor="#344567"/><stop offset=".24" stopColor="#c7d6ef"/>
        <stop offset=".44" stopColor={pearl}/><stop offset=".48" stopColor="#8899b7"/>
        <stop offset=".78" stopColor="#364462"/><stop offset="1" stopColor="#91a3c1"/>
      </linearGradient>
      <linearGradient id={id+'body'} x1="0" y1=".2" x2=".92" y2=".72">
        <stop stopColor="#253348"/><stop offset=".36" stopColor="#536279"/>
        <stop offset=".41" stopColor="#313e5a"/><stop offset=".71" stopColor="#0d1528"/>
        <stop offset="1" stopColor="#485069"/>
      </linearGradient>
      <linearGradient id={id+'gold'} x1=".08" y1=".08" x2=".89" y2=".76">
        <stop stopColor="#a56a35"/><stop offset=".22" stopColor="#f8d78f"/>
        <stop offset=".32" stopColor="#ffffd9"/><stop offset=".39" stopColor={brass}/>
        <stop offset=".72" stopColor="#a56030"/><stop offset=".9" stopColor="#ffe6ad"/>
        <stop offset="1" stopColor="#915633"/>
      </linearGradient>
      <linearGradient id={id+'enamel'} x1=".12" y1=".05" x2=".81" y2=".85">
        <stop stopColor={ink}/><stop offset=".28" stopColor={color}/><stop offset=".42" stopColor={edge}/>
        <stop offset=".48" stopColor={color}/><stop offset=".85" stopColor={ink}/><stop offset="1" stopColor={color}/>
      </linearGradient>
      <radialGradient id={id+'stone'} cx=".33" cy=".21" r=".88">
        <stop stopColor="#fff"/><stop offset=".23" stopColor={edge}/><stop offset=".48" stopColor={color}/>
        <stop offset=".83" stopColor={ink}/><stop offset="1" stopColor={color}/>
      </radialGradient>
      <g id={id+'shine'}>
        <path fill={edge} d="M0-16 2-2 14 0 2 2 0 16-2 2-14 0-2-2Z"/>
        <path fill="#fff" d="M-6-6 0-2 6-6 2 0 6 6 0 2-6 6-2 0Z"/>
      </g>
      <g id={id+'seal'}>
        {genesis && <path fill={gold} d="M0-22 3-10 15-14 10-3 22 0 10 3 14 15 3 10 0 22-3 10-14 15-10 3-22 0-10-3-14-15-3-10Z"/>}
        {immortal && <circle r="14" stroke={gold} strokeWidth="2.1" strokeDasharray="15 2 3 2" fill={ink}/>}
        <path d="M0-15 13-3 11 6 0 15-11 6-13-3Z" fill={gold} stroke={ink} strokeWidth=".9"/>
        <path d="M0-12 10-2 7 6 0 11-7 6-10-2Z" fill={body}/>
        <path d="M0-9 7-1 0 9-7-1Z" fill={stone} stroke={edge} strokeWidth=".8"/>
        {legendary && <path d="M-7-1 0-8V0L-1 7ZM0 0 7-1 2 4Z" fill={pearl} opacity=".65"/>}
        {immortal && <path fill={edge} d="M-11 0-15 3-18 0-15-3ZM11 0 15 3 18 0 15-3Z"/>}
        {genesis && shine(0,-8,.72)}
      </g>
    </defs>
    {draw()}
  </svg>;
}
