import { lazy, Suspense, type Attributes, type ComponentProps, type ComponentType } from 'react';
import PanelLoading from '../components/PanelLoading';
import onlineFonts from './onlineFonts.css?url';

// 每个入口局部挂起，侧栏和浮窗加载期间仍保留原布局与聊天区。
function panel<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, overlay = false) {
  const Component = lazy(load);
  return function DeferredPanel(props: ComponentProps<typeof Component> & Attributes) {
    return <Suspense fallback={overlay ? <PanelLoading /> : null}><Component {...props} /></Suspense>;
  };
}

export const PlayerSidebar = panel(() => import('../components/PlayerSidebar'));
export const PlayerEquipPanel = panel(() => import('../components/PlayerEquipPanel'));
export const ItemListPanel = panel(() => import('../components/ItemListPanel'));
export const WorldSelector = panel(() => import('../components/WorldSelector'), true);
export const WorldCardView = panel(() => import('../components/WorldCardView'), true);
export const TtsSettings = panel(() => import('../components/TtsSettings'), true);
export const ApiPromptPanel = panel(() => import('../components/ApiPromptPanel'), true);

// 单独插入可选的联网字体样式，不让网络或字体服务阻塞游戏样式表的加载。
export function activateOnlineFonts() {
  if (document.getElementById('lunhui-online-fonts')) return;
  const link = document.createElement('link');
  link.id = 'lunhui-online-fonts';
  link.rel = 'stylesheet';
  link.href = onlineFonts;
  document.head.appendChild(link);
}
