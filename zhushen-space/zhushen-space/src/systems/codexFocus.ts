import { captureBackground } from './backgroundTasks';

type OpenTarget = (id: string) => void;
const listeners = new Map<string, OpenTarget>();
let pending: { panel: string; id: string; until: number; valid: () => boolean } | undefined;

/** 百科与懒加载面板之间的一次性定位。手动打开、读档和重新进入均不继承它。 */
export function focusCodexTarget(panel: string, id: string): void {
  pending = undefined;
  if (!id || !['worldLib', 'worldRecord', 'faction', 'story', 'backpack', 'misc', 'cosmos'].includes(panel)) return;
  const valid = captureBackground();
  if (!valid()) return;
  const open = listeners.get(panel);
  if (open) open(id);
  else if (panel !== 'story') pending = { panel, id, until: Date.now() + 8000, valid };
}

export function observeCodexTarget(panel: string, open: OpenTarget) {
  listeners.set(panel, open);
  if (pending?.panel === panel) {
    const request = pending;
    pending = undefined;
    if (request.until > Date.now() && request.valid()) open(request.id);
  }
  return () => { if (listeners.get(panel) === open) listeners.delete(panel); };
}
