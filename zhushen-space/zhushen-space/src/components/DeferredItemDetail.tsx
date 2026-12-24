import { deferredPanel } from './deferredPanel';

export const DeferredItemDetail = deferredPanel(
  async () => ({ default: (await import('./ItemDetailModal')).ItemDetailModal }),
  { label: '物品详情', where: 'overlay', close: props => props.onClose() },
);
