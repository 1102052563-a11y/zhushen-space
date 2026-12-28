import { useEffect, useState } from 'react';

const wideLayout = '(min-width: 1024px)'; // Tailwind lg

/** 宽屏常驻，手机展开时挂载。含表单的侧栏首次显示后保留状态。 */
export function useDrawerContent(opened: boolean, keepMounted = false) {
  const [shown, setShown] = useState(() => (keepMounted && opened) || typeof window === 'undefined' ||
    !window.matchMedia || window.matchMedia(wideLayout).matches);
  const retain = keepMounted && (opened || shown);
  useEffect(() => {
    if (retain) {
      setShown(true);
      return;
    }
    const media = window.matchMedia?.(wideLayout);
    if (!media) return;
    const sync = () => setShown(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [retain]);
  return shown || opened;
}
