import { useCallback, useEffect, useMemo, useRef } from 'react';
import { isDesktop } from '../platform';
import { useSettings } from '../store/settingsStore';
import { useTeam } from '../store/adventureTeamStore';
import { useDm } from '../store/dmStore';
import { buildNavigation, paletteShortcut } from '../systems/panelNavigation';
import { navigationGlyphs } from './navigationGlyphs';
import './GameNavigation.css';
import CommandPalette from './CommandPalette';
import { useDrawerContent } from './useDrawerContent';

function topLayer() {
  return document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
    ?.closest<HTMLElement>('[data-sheet], [data-escape-layer], [role="dialog"], [data-sheet-veil]');
}

// 关闭按钮仍可用时，表单进入等待态也不能让 Tab 落到背后的发送或主菜单按钮上。
function keepDialogFocus(event: KeyboardEvent) {
  const layer = topLayer();
  if (!layer || !layer.matches('[role="dialog"][aria-modal="true"], [data-sheet-veil] [data-sheet]')) return;
  const active = document.activeElement;
  if (active && !layer.contains(active) && active.closest('[role="listbox"],[role="menu"]')) return;
  const stops = Array.from(layer.querySelectorAll<HTMLElement>(
    'button,a[href],input,select,textarea,summary,[tabindex],[contenteditable="true"]',
  )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert],[hidden],[aria-hidden="true"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
  if (stops.length && layer.contains(active) && active !== layer &&
      active !== (event.shiftKey ? stops[0] : stops[stops.length - 1])) return;
  event.preventDefault();
  (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
}

// 只为即将打开的高频面板提前请求资源，避免入场后排队下载所有功能。
const navPanels = new Map<string, () => Promise<unknown>>([
  ['装备', () => import('./EquipmentPanel')],
  ['储存空间', () => import('./BackpackModal')],
  ['NPC', () => import('./NpcPanel')],
  ['NPC日记', () => import('./NpcDiaryPanel')],
  ['私信', () => import('./DmPanel')],
  ['群聊', () => import('./DmPanel')],
  ['存档', () => import('./SaveLoadPanel')],
  ['设置', () => import('./SettingsPanel')],
]);
function warmNavPanel(label: string) {
  if (isDesktop() || document.hidden || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const load = navPanels.get(label);
  if (load) void load().catch(() => { /* 点击时通过 React.lazy 重试 */ });
}

function Badge({ count = 0 }: { count?: number }) {
  if (!count) return null;
  return <span className="gn-unread" aria-label={`${count} 条未读`}>{count > 99 ? '99+' : count}</span>;
}

interface Props {
  chatUnread: number;
  joyEnabled: boolean;
  pluginTools?: boolean;
  mvuMode?: boolean;
  menuOpen: boolean;
  commandsOpen: boolean;
  toggleCommands(): void;
  closeCommands(): void;
  onPick(label: string): void;
}

export default function GameNavigation({
  chatUnread, joyEnabled, pluginTools, mvuMode, menuOpen, commandsOpen, toggleCommands, closeCommands, onPick,
}: Props) {
  // 手机收起菜单时卸载按钮列表，保留滚动位置和独立的命令面板。
  const showMenu = useDrawerContent(menuOpen);
  const scrollTop = useRef(0);
  const restoreScroll = useCallback((el: HTMLDivElement | null) => {
    if (el) el.scrollTop = scrollTop.current;
  }, []);
  const grouped = useSettings(s => s.navGrouped);
  const { sections, palette } = useMemo(() => buildNavigation(!!grouped, joyEnabled, pluginTools, mvuMode),
    [grouped, joyEnabled, pluginTools, mvuMode]);
  // 分组折叠：从不用的整组收起来（点组标题切换·跨会话记住·仅分组模式生效）。老存档无此字段 → 兜底空数组＝全展开
  const navCollapsed = useSettings((s) => s.navCollapsed);
  const toggleNavGroup = useSettings((s) => s.toggleNavGroup);
  const collapsedSet = useMemo(() => new Set(Array.isArray(navCollapsed) ? navCollapsed : []), [navCollapsed]);
  // P4·红点泛化：聊天室之外，派遣战报未读也上导航（DispatchRecord.read 的注释本就写着「未读在导航打红点」，今天接上）
  const dispatchUnread = useTeam((s) => s.dispatchHistory.reduce((n, r) => n + (r.read ? 0 : 1), 0));
  const threads = useDm(s => s.threads);
  const navBadges = useMemo(() => {
    const b: Record<string, number> = {};
    if (chatUnread > 0) b['聊天室'] = chatUnread;
    if (dispatchUnread > 0) b['冒险团'] = dispatchUnread;
    for (const t of Object.values(threads)) {
      if (!t.unread) continue;
      const label = t.kind === 'group' ? '群聊' : '私信';
      b[label] = (b[label] ?? 0) + t.unread;
    }
    return b;
  }, [chatUnread, dispatchUnread, threads]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Tab' && !e.defaultPrevented && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey &&
          !document.querySelector('dialog[open]')) {
        keepDialogFocus(e);
        return;
      }
      if (e.key === 'Escape' && !e.repeat && !e.defaultPrevented && !e.isComposing &&
          !document.querySelector('dialog[open]')) {
        if (commandsOpen) { e.preventDefault(); closeCommands(); return; }
        // 只关闭实际在最上层、明确支持返回的弹窗。嵌套的确认和编辑框不能穿透回退。
        const top = topLayer();
        if (top?.hasAttribute('data-escape-layer')) {
          const close = top.querySelector<HTMLButtonElement>('[data-sheet-close], [data-escape-close]');
          if (close && !close.disabled) { e.preventDefault(); close.click(); }
        }
        return;
      }
      if (!paletteShortcut(e)) return;
      e.preventDefault();
      toggleCommands();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCommands, commandsOpen, closeCommands]);

  function jumpTo(index: number) {
    const name = sections[index]?.name;
    if (!name) return;
    if (collapsedSet.has(name)) toggleNavGroup(name);
    requestAnimationFrame(() => {
      const heading = document.getElementById(`nav-section-${index}`);
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'start' });
    });
  }

  return (
    <>
      <aside
        className={`gn-rail shrink-0 border-l border-edge bg-panel
          max-lg:fixed max-lg:top-[var(--game-mast-bottom)] max-lg:bottom-0 max-lg:right-0 max-lg:z-50
          max-lg:shadow-[-8px_0_40px_rgba(0,0,0,0.5)] max-lg:transition-transform max-lg:duration-200
          ${menuOpen ? 'max-lg:translate-x-0' : 'max-lg:translate-x-full max-lg:invisible'}`}
      >
        <nav id="game-menu" aria-label="游戏功能" className="gn-menu">
          {showMenu && <>
            <div className="gn-head">
              <span className="gn-title">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM5 5l2 2m12-2-2 2M5 19l2-2m12 2-2-2" /></svg>
                功能导航
              </span>
              {grouped ? (
                <label className="gn-jump">
                  跳转
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                  <select value="" aria-label="跳转到功能分组" onChange={e => jumpTo(Number(e.target.value))}>
                    <option value="" disabled>选择分组</option>
                    {sections.map((sec, index) => <option key={sec.name} value={index}>{sec.name}（{sec.items.length}）</option>)}
                  </select>
                </label>
              ) : (
                <button type="button" className="gn-jump" onClick={toggleCommands} title="查找功能（Ctrl/⌘ K）">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="m16 16 5 5" /></svg>
                  查找
                </button>
              )}
            </div>
            <div className="gn-scroll" ref={restoreScroll} onScroll={e => { scrollTop.current = e.currentTarget.scrollTop; }}>
              {sections.map((sec, index) => {
                const collapsed = !!sec.name && collapsedSet.has(sec.name);
                const groupBadge = collapsed ? sec.items.reduce((n, it) => n + (navBadges[it.label] ?? 0), 0) : 0;
                return (
                  <div key={sec.name || '_flat'} className="gn-section">
                    {sec.name && (
                      <button
                        type="button" className="gn-heading" id={`nav-section-${index}`}
                        aria-expanded={!collapsed}
                        onClick={() => toggleNavGroup(sec.name)}
                        title={collapsed ? `展开「${sec.name}」（${sec.items.length} 项）` : `折叠「${sec.name}」——不常用的功能可以收起来`}
                      >
                        <span>{sec.name}</span>
                        <Badge count={groupBadge} />
                        <span className="gn-rule" />
                        <span className="gn-count">{sec.items.length}</span>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                      </button>
                    )}
                    {!collapsed && (
                      <div className="gn-grid">
                        {sec.items.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onPointerDown={() => warmNavPanel(item.label)}
                            onFocus={e => { if (e.currentTarget.matches(':focus-visible')) warmNavPanel(item.label); }}
                            onClick={() => onPick(item.label)}
                            className="gn-item nav-btn"
                          >
                            <svg viewBox="0 0 24 24" className="nav-ico" aria-hidden="true">
                              <path d={navigationGlyphs[item.panel] ?? 'M12 2 3 12l9 10 9-10Z'} />
                            </svg>
                            <span className="gn-label">{item.label}</span>
                            <Badge count={navBadges[item.label]} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>}
        </nav>
      </aside>
      <CommandPalette open={commandsOpen} items={palette} unread={navBadges}
        onClose={closeCommands} onPick={onPick} />
    </>
  );
}
