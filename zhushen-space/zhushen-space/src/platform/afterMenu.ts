import { deferredPanel } from '../components/deferredPanel';
export { activateOnlineFonts } from './onlineFonts';

export const PlayerSidebar = deferredPanel(() => import('../components/PlayerSidebar'), { label: '角色面板' });
export const ConversationWidgets = deferredPanel(() => import('../components/ConversationWidgets'), { label: '浮窗', where: 'floating' });
export const WorldSelector = deferredPanel(() => import('../components/WorldSelector'), {
  label: '世界选择', hidden: props => !props.expanded,
});
export const WorldCardView = deferredPanel(() => import('../components/WorldCardView'), {
  label: '世界卡', where: 'overlay', close: props => props.onClose(),
});
export const TtsSettings = deferredPanel(() => import('../components/TtsSettings'), {
  label: '语音设置', where: 'overlay', close: props => props.onClose(),
});
export const ApiPromptPanel = deferredPanel(() => import('../components/ApiPromptPanel'), {
  label: '开发者调试台', where: 'overlay', close: props => props.onClose(),
});
