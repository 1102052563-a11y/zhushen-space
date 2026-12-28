import { useEffect } from 'react';
import { ConversationWidgets, PlayerSidebar } from '../platform/afterMenu';
import { usePlayer } from '../store/playerStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useDrawerContent } from './useDrawerContent';

/** 即使侧栏未打开，也要像原来一样在职业留空时补入当前技能树的职业。 */
export function PlayerSidebarSlot({ opened, blocked }: { opened: boolean; blocked?: boolean }) {
  const shown = useDrawerContent(opened, true);
  const profession = usePlayer(s => s.profile.profession);
  const treeProfession = useSkillTree(s => {
    const id = s.progress.B1?.activeTreeId;
    return id ? s.trees[id]?.profession : undefined;
  });
  useEffect(() => {
    const value = treeProfession?.trim();
    if (value && !profession?.trim()) usePlayer.getState().setProfile({ profession: value });
  }, [profession, treeProfession]);
  return shown ? <PlayerSidebar powerBlocked={blocked} /> : null;
}

export function DesktopWidgets({ onOpenNpc }: { onOpenNpc(id: string): void }) {
  const shown = useDrawerContent(false, true);
  if (!shown) return null;
  return <div className="max-lg:hidden">
    <ConversationWidgets onOpenNpc={onOpenNpc} />
  </div>;
}
