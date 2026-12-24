import type { CSSProperties, ReactNode } from 'react';
import { DetailGlyph, EffectLine } from './ItemDossier';
export { ItemStats } from './ItemDossier';
import { useSettings } from '../../store/settingsStore';
import { foilForGrade, itemEtching } from '../../systems/holoFoils';
import { gradeName, quality, ranks } from '../equipmentLooks/ranks';
import './ItemSurface.css';

type ItemInfo = NonNullable<Parameters<typeof quality>[0]>;
type SurfaceProps = {
  item: ItemInfo;
  sheet: 'ItemDetail' | 'NpcItemDetail' | 'Channel';
  className: string;
  children: ReactNode;
};

/** 统一详情外壳。品级仅取本件物品，与穿戴者的最高品级、特效主题无关。 */
export function ItemSurface({ item, sheet, className, children }: SurfaceProps) {
  const grade = quality(item);
  const metal = ranks[grade];
  const enabled = useSettings(s => s.holoCardFx) && grade > 0;
  const cut = enabled ? metal.cut : 0;
  const style = {
    '--is-tone': metal.tone,
    '--is-edge': metal.edge,
    '--is-weight': metal.weight + '%',
    '--is-tilt': (110 + metal.tilt) + 'deg',
    '--is-etching': enabled ? itemEtching(foilForGrade(gradeName(grade))) : 'none',
  } as CSSProperties;
  return <div data-sheet={sheet} data-item-grade={grade} data-item-cut={cut} data-item-fx={enabled}
    className={'item-surface flex flex-col overflow-hidden w-full min-w-0 ' + className} style={style}>
    {children}
  </div>;
}

// 统一线条的分类印记，以免系统彩色 Emoji 遮盖物品品级。
const icons: Record<string, string> = {
  武器: 'M8 14 18 4 22 2 20 7 10 17M5 12 13 20M9 16 4 21M2 19 6 23',
  防具: 'M12 2 3 6 4 14Q5 19 12 22 19 19 20 14L21 6ZM12 6 8 12 12 18 16 12Z',
  饰品: 'M7 5 9 2H15L17 5 12 10ZM5 9A9 9 0 1 0 19 9M7 12A5 5 0 1 0 17 12',
  宝石: 'M2 9 7 4H17L22 9 12 21ZM2 9H22M12 21 8 9 12 4 16 9Z',
  载具: 'M2 8 10 12 12 5 14 12 22 8 19 15 12 20 5 15ZM6 8 12 2 18 8',
  消耗品: 'M8 2H16V5H8ZM10 5V9A7 7 0 1 0 14 9V5M5 15Q8 12 12 15T19 15',
  工具: 'M14 3 11 6 12 11 3 18A2.4 2.4 0 0 0 6 21L14 13 18 14 22 10V7L18 10 15 7 18 3Z',
  材料: 'M2 7 12 2 22 7V17L12 22 2 17ZM2 7 12 12 22 7M12 12V22M7 5 17 10V14',
  重要物品: 'M12 3 2 7 5 18 12 22 19 18 22 7ZM12 6 14 11 18 12 14 13 12 18 10 13 6 12 10 11Z',
  特殊物品: 'M12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9ZM5 6 3 4M19 6 21 4M5 18 3 20M19 18 21 20',
};
export function ItemSeal({ category }: { category: string }) {
  return <span className="item-seal" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      <path d={icons[category] ?? icons.特殊物品} />
    </svg>
  </span>;
}

/** 保持字段组件稳定，输入法编辑时不重挂 textarea。 */
export function ItemField({ label, children, feature }: { label: string; children: ReactNode; feature?: boolean }) {
  const icon = label.startsWith('镶嵌') ? 'gem' : label==='获得途径' ? 'origin' : label==='装备需求' ? 'slot' : feature ? 'effect' : 'mark';
  return <div className="forge-field item-block" data-feature={feature} data-quote={label==='简介'||undefined}>
    <div><DetailGlyph name={icon}/>{label}</div>
    <div>{feature && typeof children==='string' ? <EffectLine text={children}/> : children}</div>
  </div>;
}
