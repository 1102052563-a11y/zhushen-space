// 网页沿用原有同步组件和字体。桌面构建由 Vite 将该入口指向 afterMenu.desktop.tsx。
import './onlineFonts.css';
export { default as PlayerSidebar } from '../components/PlayerSidebar';
export { default as PlayerEquipPanel } from '../components/PlayerEquipPanel';
export { default as ItemListPanel } from '../components/ItemListPanel';
export { default as WorldSelector } from '../components/WorldSelector';
export { default as WorldCardView } from '../components/WorldCardView';
export { default as TtsSettings } from '../components/TtsSettings';
export { default as ApiPromptPanel } from '../components/ApiPromptPanel';

export function activateOnlineFonts() {
  // 网页随样式表加载。
}
