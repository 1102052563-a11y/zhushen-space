import { ConversationWidgets, PlayerSidebar } from '../platform/afterMenu';
import { useDrawerContent } from './useDrawerContent';

/** 主修只影响星图与属性。职业留空时也不在侧栏回写档案。 */
export function PlayerSidebarSlot({ opened, blocked }: { opened: boolean; blocked?: boolean }) {
  const shown = useDrawerContent(opened, true);
  return shown ? <PlayerSidebar powerBlocked={blocked} /> : null;
}

export function DesktopWidgets({ onOpenNpc }: { onOpenNpc(id: string): void }) {
  const shown = useDrawerContent(false, true);
  if (!shown) return null;
  return <div className="max-lg:hidden">
    <ConversationWidgets onOpenNpc={onOpenNpc} />
  </div>;
}
