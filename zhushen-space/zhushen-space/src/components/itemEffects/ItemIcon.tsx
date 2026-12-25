import { lazy, memo, Suspense, type CSSProperties, type ReactNode } from 'react';
import { ranks } from '../equipmentLooks/ranks';
import { relicProps, type RelicItem } from './relicProps';
import './ItemIcon.css';

// 阅读栏常驻，等展开列表后才加载图集。小图不挂载详情页的背景与动画。
const Art = lazy(() => import('./RelicArt').then(module => ({default: module.RelicArt})));

type Props = { item: RelicItem; size?: number | string; fallback?: ReactNode };
export const ItemIcon = memo(function ItemIcon({item, size = 38, fallback}: Props) {
  const photo = typeof item.image === 'string' && item.image;
  if (!photo && fallback && !item.equipSlot && !/^(武器|防具|饰品|载具|法宝)$/.test(item.category ?? '')) {
    return <>{fallback}</>;
  }
  const props = relicProps(item);
  const rank = ranks[props.grade];
  return <span className="item-icon" aria-hidden="true" style={{
    '--icon-size': typeof size === 'number' ? size + 'px' : size,
    '--relic-color': rank.tone, '--relic-edge': rank.edge,
  } as CSSProperties}>
    {photo ? <img alt="" loading="lazy" src={photo}/> :
      <Suspense fallback={null}><Art {...props}/></Suspense>}
  </span>;
});
