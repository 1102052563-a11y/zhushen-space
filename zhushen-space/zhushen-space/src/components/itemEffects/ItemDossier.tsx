import { useId, type ReactNode } from 'react';
import { GearNumbers } from '../AbilityNumbers';
import { asText, type InventoryItem } from '../../store/itemStore';
import { enhancedCombat } from '../../systems/enhanceEngine';
import { SLOT_DEFS } from '../../systems/equipSlots';

const paths = {
  quantity: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7 5l9 5v4',
  slot: 'M12 2 3 6l1 8q1 5 8 8 7-3 8-8l1-8ZM12 7l3 5-3 4-3-4Z',
  id: 'M9 3 6 21M18 3l-3 18M3 9h18M2 15h18',
  down: 'M5 9l7 7 7-7',
  photo: 'M3 4h18v16H3zM4 17l5-6 5 5 3-3 4 4M16 7a1.5 1.5 0 1 0 .01 3A1.5 1.5 0 0 0 16 7Z',
  stars: 'M10 3c0 6-3 9-8 9 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-9ZM19 2v6m-3-3h6m-3 11v4m-2-2h4',
  remove: 'M3 6h18M9 6V3h6v3M5 7l1 14h12l1-14M10 10v7m4-7v7',
  effect: 'M12 1 15 9 23 12 15 15 12 23 9 15 1 12 9 9ZM12 8l2 4-2 4-2-4ZM4 4l2 2m12 12 2 2m0-16-2 2M6 18l-2 2',
  gem: 'M3 8l4-5h10l4 5-9 13ZM3 8h18M8 8l4-5 4 5-4 13Z',
  bonus: 'M12 1 22 7v10l-10 6-10-6V7ZM12 6l5 3v6l-5 3-5-3V9ZM12 1v5m0 12v5M2 7l5 2m10 6 5 2m0-10-5 2M7 15l-5 2',
  origin: 'M12 22c-4-5-8-9-8-13a8 8 0 1 1 16 0c0 4-4 8-8 13ZM12 6a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z',
  mark: 'M4 4h12l4 4v12H4zM8 9h6M8 13h8M8 17h5',
  forge: 'M4 6l8-4 8 4v12l-8 4-8-4ZM4 6l8 6 8-6M12 12v10',
  score: 'M12 2 15 9 22 9 16 14 18 21 12 17 6 21 8 14 2 9 9 9Z',
  hit: 'M3 3l4 1 11 12-2 2L4 7ZM21 3l-4 1-3 4 2 2 4-3ZM3 21l7-7m-7-1 8 8m2 0 8-8m-4 4 4 4',
  durability: 'M4 17a9 9 0 1 1 16 0ZM12 14l5-6M6 11l2 1M12 5v2',
};
export function DetailGlyph({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" className="item-glyph" width="17" height="17" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

/** 只标注原文中的数值，保留符号、单位与换行，不解析或重算效果。 */
export function EffectLine({ text }: { text:string }) {
  return <span className="item-effect-line">{text.split(/([+＋−-]?\d+(?:\.\d+)?(?:[%％]|[ \t]*(?:秒钟?|分钟|小时|天|回合|层|次|点|米|级|倍))?)/g)
    .map((part,i)=>i%2 ? <strong key={i}>{part}</strong> : part)}</span>;
}

// 数值前的金属徽记。防具用盾面，武器用剑脊，其他物品用切面宝石。
function CombatSeal({ kind }: { kind: 'shield'|'blade'|'gem' }) {
  const uid = useId();
  const fill = 'url(#'+uid+')';
  return <svg aria-hidden="true" className="item-combat-seal" viewBox="0 0 80 80" fill="none" stroke="var(--is-edge)">
    <defs>
      <linearGradient id={uid} x1=".13" x2=".83" y1="0" y2=".97">
        <stop stopColor="#fffce3"/><stop offset=".27" stopColor="var(--is-edge)"/><stop offset=".46" stopColor="var(--is-tone)"/>
        <stop offset=".57" stopColor="#fffad4"/><stop offset=".8" stopColor="var(--is-edge)"/><stop offset="1" stopColor="var(--is-tone)"/>
      </linearGradient>
    </defs>
    <circle cx="40" cy="40" r="31" strokeOpacity=".38" strokeWidth=".8"/>
    <circle cx="40" cy="40" r="27" strokeDasharray="1 4.3" strokeOpacity=".59" strokeWidth="2"/>
    <path d="M40 4 76 40 40 76 4 40Z" strokeWidth=".8" opacity=".62"/>
    <path d="M40 1 43 9 40 13 37 9ZM40 79 43 71 40 67 37 71ZM1 40 9 37 13 40 9 43ZM79 40 71 37 67 40 71 43Z" fill={fill} stroke="none"/>
    {kind==='shield' ? <>
      <path d="M40 16Q51 23 61 23L58 42Q56 54 40 65 24 54 22 42L19 23Q29 23 40 16Z" fill={fill}/>
      <path d="M40 20 57 26 54 43Q53 50 40 60 27 50 26 43L23 26Z" fill="#242039" stroke="#3d2739"/>
      <path d="M40 21V59Q28 50 27 42L24 27Z" fill="var(--is-tone)" opacity=".39" stroke="none"/>
      <path d="M40 24 45 34 54 30 49 40 45 42 40 54 35 42 31 40 26 30 35 34Z" fill={fill} stroke="none"/>
      <path d="M40 31 44 38 40 46 36 38Z" fill="#311f36"/><path d="M40 32V44L37 38Z" fill="var(--is-tone)" stroke="none"/>
    </> : kind==='blade' ? <g transform="rotate(39 40 40)">
      <path d="M40 8 46 22 43 50H37L34 22Z" fill={fill}/><path d="M40 12 45 22 42 50H40Z" fill="#624158" stroke="none"/>
      <path d="M24 43 40 49 56 43 52 50 44 54 42 65 45 69 40 74 35 69 38 65 36 54 28 50Z" fill={fill}/>
      <path d="m40 45 5 6-5 6-5-6Z" fill="#232538"/>
    </g> : <>
      <path d="M40 14 60 36 40 65 20 36Z" fill={fill}/><path d="M40 20 52 36 40 59 28 36Z" fill="#241933"/>
      <path d="M40 20 52 36H40L28 36 40 59Z" fill="var(--is-tone)"/>
    </>}
  </svg>;
}

// 右边的留白随展示系列更换刻纹，不叠到数值上。
function Crest() {
  return <svg className="item-crest" aria-hidden="true" viewBox="0 0 150 84" fill="none" stroke="currentColor" strokeWidth=".85">
    <path d="M1 42H148M94 0V84" opacity=".45"/>
    <circle cx="94" cy="42" r="39" opacity=".55"/><circle cx="94" cy="42" r="44" strokeDasharray="1 5" strokeWidth="3"/>
    <path d="M94 0 135 42 94 84 53 42Z" opacity=".64"/>
    <g className="sigil-astral">
      <circle cx="94" cy="42" r="16"/><ellipse cx="94" cy="42" rx="62" ry="13" transform="rotate(-26 94 42)"/>
      <ellipse cx="94" cy="42" rx="53" ry="18" transform="rotate(29 94 42)"/>
      <path d="M94 12 99 37 124 42 99 47 94 72 89 47 64 42 89 37Z" fill="currentColor"/>
      <circle cx="54" cy="50" r="3" fill="currentColor"/>
    </g>
    <g className="sigil-crystal">
      {[1,-1].map(sign=><g key={sign} transform={'translate(94 42) scale('+sign+' 1)'}>
        <path d="M0-33 12-7 0 31ZM0 23 12-7 46-26 26 3ZM0 27 26 3 39-1 29 11Z"/>
        <path d="M0-31 6-7 0 20ZM12-7 45-25 18-2ZM8 20 39-1 25 12Z" fill="currentColor"/>
        <path d="M0 9 12-7 11-20 20-13 33-38 31-18M3 17 46-26M11 26 32 17 27 24Z"/>
      </g>)}
    </g>
    <g className="sigil-dragon">
      <path d="M79 78C45 53 78 34 50 21Q77 27 75 46 95 30 81 1 125 24 110 49L130 21Q138 68 104 78L107 59 96 67 92 37 78 57Z"/>
      <path d="M91 13Q106 43 82 48L100 27ZM124 50 111 72 122 61Z" fill="currentColor"/>
    </g>
    <g className="sigil-eclipse">
      <path d="M109 13A32 32 0 1 0 124 57 31 31 0 0 1 109 13Z" fill="currentColor"/>
      <path d="M89 13A33 33 0 0 0 122 64M106 18 110 34 126 38 110 42 106 58 102 42 86 38 102 34Z"/>
    </g>
    <path d="M37 13 39 20 45 22 39 24 37 31 35 24 29 22 35 20Z M18 53l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z M135 57l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="var(--is-edge)"/>
  </svg>;
}

type ItemFacts = Partial<Record<'origin'|'subType'|'combatStat'|'durability'|'score'|'killCount'|'category'|'numeric',unknown>>;

function CombatFigure({ item, level }: { item: ItemFacts; level: number }) {
  const original = asText(item.combatStat).trim();
  if (!original) return null;
  const upgraded = enhancedCombat(original,level);
  const text = upgraded?.enhanced ?? original;
  // 仅拆分短的单项数值。范围、百分比组合和自定义文字保持原样。
  const single = text.match(/^([^\d+＋−-]{1,10}?)\s*([+＋−-]?\s*\d+(?:\.\d+)?[%％]?)$/);
  const kind = /防御|护甲|格挡/.test(text) ? 'shield' : /攻击|伤害/.test(text) ? 'blade'
    : item.category==='防具' ? 'shield' : item.category==='武器' ? 'blade' : 'gem';
  return <div className="item-combat" data-compact={!!single && text.length<14}>
    <Crest/>
    <CombatSeal kind={kind}/>
    <div className="item-combat-data">
      {single ? <div className="item-combat-main"><span>{single[1]}</span>{' '}<strong>{single[2]}</strong></div>
        : <div className="item-combat-text"><EffectLine text={text}/></div>}
      {upgraded && <small>基础 {upgraded.base}　强化 +{level} · +{upgraded.pct}%</small>}
    </div>
  </div>;
}

function RecordLine({ item }: { item: InventoryItem }) {
  const slot = item.equipped && item.equipSlot ? SLOT_DEFS.find(s=>s.key===item.equipSlot)?.label ?? '未分配' : '';
  return <div className="item-identity">
    <details className="item-record" key={item.id}>
      <summary className="item-identity-row">
        <span><DetailGlyph name="quantity"/>数量 <b>×{item.quantity}</b></span>
        {slot && <span><DetailGlyph name="slot"/>部位 <b>{slot}</b></span>}
        <span className="item-identity-id"><DetailGlyph name="id"/>编号<DetailGlyph name="down"/></span>
      </summary>
      <div><span>物品 ID</span> <code>{item.id}</code></div>
    </details>
    {!!item.tags?.length && <div className="item-tag-list">{item.tags.map((tag,i)=><span key={i}>{tag}</span>)}</div>}
  </div>;
}

export function ItemStats({ item, owned, editor }: { item: ItemFacts; owned?: InventoryItem; editor?: ReactNode }) {
  const details = [
    ['durability','耐久度',asText(item.durability)],
    ['score','评分',asText(item.score)],
    ['hit','杀敌数量',asText(item.killCount)],
    ['forge','类型',editor ?? asText(item.subType)],
    ['origin','产地',asText(item.origin)],
  ] as const;
  const visible = details.filter(([, , value])=>!!value);
  if (!owned && !visible.length && !asText(item.combatStat).trim()) return <GearNumbers numeric={item.numeric} />;
  return <div className="item-stats">
    <CombatFigure item={item} level={owned?.enhanceLevel ?? 0}/>
    <GearNumbers numeric={item.numeric} />
    {owned && <RecordLine item={owned}/>}
    {visible.length>0 && <dl className="item-metrics">
      {visible.map(([icon,name,value])=><div key={icon} className={typeof value!=='string'||value.length>10?'item-metric-wide':''}>
        <dt><DetailGlyph name={icon}/>{name}</dt><dd>{value}</dd>
      </div>)}
    </dl>}
  </div>;
}
