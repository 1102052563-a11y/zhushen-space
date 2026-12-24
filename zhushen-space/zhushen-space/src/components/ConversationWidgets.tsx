import PlayerEquipPanel from './PlayerEquipPanel';
import OnScenePanel from './OnScenePanel';
import ItemListPanel from './ItemListPanel';

/** 桌面共用一排快捷入口。物品详情只在点击时加载。 */
export default function ConversationWidgets({ onOpenNpc }: { onOpenNpc(id: string): void }) {
  return <div className="reading-shelf">
    <PlayerEquipPanel />
    <OnScenePanel onOpenNpc={onOpenNpc} />
    <ItemListPanel />
  </div>;
}
