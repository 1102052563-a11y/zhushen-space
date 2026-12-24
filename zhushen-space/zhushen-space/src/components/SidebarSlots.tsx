import { useEffect, useState } from 'react';
import { ConversationWidgets, PlayerSidebar } from '../platform/afterMenu';
import { usePlayer } from '../store/playerStore';
import { useSkillTree } from '../store/skillTreeStore';

const wideLayout = '(min-width: 1024px)'; // Tailwind lg

/** 手机首次展开抽屉或切到宽屏时挂载，之后交给原有 CSS 控制，避免丢失表单与折叠状态。 */
function useFirstDisplay(opened = false) {
  const [shown, setShown] = useState(() => opened || typeof window === 'undefined' ||
    !window.matchMedia || window.matchMedia(wideLayout).matches);
  useEffect(() => {
    if (shown) return;
    const media = window.matchMedia(wideLayout);
    const show = () => { if (opened || media.matches) setShown(true); };
    show();
    media.addEventListener('change', show);
    return () => media.removeEventListener('change', show);
  }, [opened, shown]);
  return shown || opened;
}

/** 即使侧栏未打开，也要像原来一样在职业留空时补入当前技能树的职业。 */
export function PlayerSidebarSlot({ opened, blocked }: { opened: boolean; blocked?: boolean }) {
  const shown = useFirstDisplay(opened);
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
  const shown = useFirstDisplay();
  if (!shown) return null;
  return <div className="max-lg:hidden">
    <ConversationWidgets onOpenNpc={onOpenNpc} />
  </div>;
}
