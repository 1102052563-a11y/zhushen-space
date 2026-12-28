import { countWornGrades } from './equipmentLooks/wornGrades';
import { useState, type CSSProperties } from 'react';
import { gradeName, quality, ranks } from './equipmentLooks/ranks';
import { RankGem } from './equipmentLooks/RankEffects';
import { SLOT_DEFS, type SlotDef } from '../systems/equipSlots';
import { useHoloViewer } from '../store/holoViewerStore';
import { ForgeIcon } from './ForgeKit';
import { ItemIcon } from './itemEffects/ItemIcon';
import { ForgeMark } from './resonance/ForgeMark';
import { AppearanceStage } from './equipmentLooks/AppearanceStage';
import { FigureArt } from './equipmentLooks/FigureArt';
import './EquipmentFigure.css';

type Gear = {
  name: string;
  gradeDesc?: string;
  score?: string | number;
  enhanceLevel?: number;
  image?: string;
};
interface FigureProps<T extends Gear> {
  owner: string;
  items: ReadonlyMap<string, T>;
  onInspect: (item: T) => void;
  onPick: (slot: SlotDef) => void;
  readOnly?: boolean;
}

function metal(item?: Gear) {
  return item ? ranks[quality(item)].tone : 'var(--eq-steel)';
}
function tone(item?: Gear): CSSProperties {
  return { '--eq-tone': metal(item), '--eq-edge-glint':ranks[quality(item)].edge } as CSSProperties;
}
const slots = new Map(SLOT_DEFS.map(s => [s.key, s]));
const left = ['armor:head','armor:upper','armor:arms','armor:hands','armor:lower','weapon:main'];
const right = ['armor:shoulder','armor:inner','armor:belt','weapon:off1','armor:feet'];
const primary = new Set([...left, ...right]);
const auxiliary = SLOT_DEFS.filter(slot =>
  slot.group === 'vehicle' || (slot.group === 'weapon' && !primary.has(slot.key))
);
const accessories = SLOT_DEFS.filter(slot => slot.group === 'accessory');

export function EquipmentFigure<T extends Gear>({ owner, items, onInspect, onPick, readOnly = false }: FigureProps<T>) {
  const [active, hover] = useState<string>();
  const activeSlot = active ? slots.get(active) : undefined;
  const activeItem = active ? items.get(active) : undefined;
  const open = (slot: SlotDef) => {
    const item = items.get(slot.key);
    if (item) onInspect(item);
    else if (!readOnly) onPick(slot);
  };
  const render = (key: string) => {
    const slot = slots.get(key)!;
    const docked = !primary.has(key);
    const item = items.get(key);
    const grade = quality(item);
    const level = item?.enhanceLevel ?? 0;
    const name = item && item.name + (level ? ' +' + level : '');
    const mark = item && level > 0 && <small className="eq-boost"><ForgeMark item={item} compact/></small>;
    const label = item ? slot.label + ' · ' + name + ' · ' + (item.gradeDesc || gradeName(grade)) : slot.label + ' · 空位';
    return <div className="eq-pin" key={key} data-grade={grade} data-cut={ranks[grade].cut} data-on={active === key} data-worn={!!item} style={tone(item)}
      onPointerEnter={() => hover(key)} onPointerLeave={() => hover(undefined)} onFocus={() => hover(key)} onBlur={() => hover(undefined)}>
      <button type="button" className={'eq-slot'+(item ? '' : ' border-dashed')}
        data-slot={key} disabled={!item && readOnly} aria-label={label}
        title={item ? label + ' · ' + ranks[grade].title + '（点击查看详情）' : readOnly ? label : '点击装备（'+slot.label+'）'} onClick={() => open(slot)}>
        {docked ? <span className="eq-caption">
          <span className="eq-slot-name">
            {!item ? <ForgeIcon slot={key} size={15}/> : !item.image && <ItemIcon item={item} size={24}/>}
            {slot.label}
          </span>
          {item ? <>
            <strong>{item.name}</strong>
            <small className="eq-slot-quality"><RankGem grade={grade}/>{gradeName(grade)}</small>
            {mark}
          </> : <small className="eq-slot-empty">{readOnly ? '空位' : '＋ 装备'}</small>}
        </span> : <>
          {!item ? <ForgeIcon slot={key} size={18}/> : !item.image && <ItemIcon item={item} size={36}/>}
          <span className="eq-caption">
            <span>{key === 'weapon:off1' ? '副手 1' : slot.label}</span>
            {item && <strong>{item.name}</strong>}
            {mark}
          </span>
          <RankGem grade={grade}/>
        </>}
      </button>
      {item?.image && <button type="button" className="eq-picture" title="点击查看大图"
        aria-label={'放大'+item.name+'图片'} onClick={() => useHoloViewer.getState().showItem(item)}>
        <img src={item.image} alt="" />
      </button>}
    </div>;
  };
  const {grade:peak,count,grades,counts}=countWornGrades(
    SLOT_DEFS.filter(slot=>items.has(slot.key)).map(slot=>quality(items.get(slot.key)))
  );
  const accessoryCount = accessories.filter(slot => items.has(slot.key)).length;
  return <div className="eq-board">
    <AppearanceStage key={owner} owner={owner} peak={peak} count={count}>
      {(look,field) => <div className="eq-stage" data-peak={peak} data-count={count} data-field={field} style={{'--eq-rank':ranks[peak].tone} as CSSProperties}>
        <FigureArt key={look.id+look.variant} look={look} live={{
          active, hover, field, peak, count, open: key => open(slots.get(key)!),
          part(key) {
            const item = items.get(key);
            return { label: slots.get(key)!.label + ' · ' + (item?.name || '空位'), tone: metal(item), grade:quality(item),
              locked: readOnly && !item, worn: !!item };
          },
        }}/>
        <div className="eq-side">{left.map(render)}</div>
        <div className="eq-side eq-right">{right.map(render)}</div>
      </div>}
    </AppearanceStage>
    <div className="eq-readout">
      {activeSlot && <div className="eq-reading">
        <strong>{activeSlot.label}</strong>
        {activeItem ? <><span>{activeItem.name}</span>
          <span className="eq-grade" style={tone(activeItem)}>{activeItem.gradeDesc || gradeName(quality(activeItem))}</span></>
          : <span>{readOnly ? '未穿戴' : '可装备' + activeSlot.allowedCats.join('、')}</span>}
      </div>}
      <div className="eq-key" data-covered={!!activeSlot}>
        {grades.length ? <>
        <strong>{peak ? '主环' : '装备品质'}</strong>
        {(peak ? [peak,...grades.filter(n=>n!==peak)] : grades).map(n => <span key={n} className="eq-grade" data-dominant={n===peak&&n>0} title={ranks[n].title+' · '+counts[n]+' 件'} style={{ '--eq-tone': ranks[n].tone } as CSSProperties}><RankGem grade={n}/>{gradeName(n)}{(counts[n]>1 || n===peak) && ' ×'+counts[n]}</span>)}
      </> : <span>{readOnly ? '当前没有穿戴装备' : '点击部位穿戴装备，颜色表示装备品质'}</span>}
      </div>
    </div>
    <div className="eq-dock">
      <div className="eq-auxiliary" role="group" aria-label="副武器与载具">
        {auxiliary.map(slot => render(slot.key))}
      </div>
      <div className="eq-accessories" role="group" aria-label="饰品">
        <div className="eq-dock-title">
          <ForgeIcon slot="accessory" size={16} />
          <strong>饰品</strong>
          <span>{accessoryCount} / {accessories.length}</span>
        </div>
        {accessories.map(slot => render(slot.key))}
      </div>
    </div>
  </div>;
}
