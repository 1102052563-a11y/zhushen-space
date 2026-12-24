import { useEffect, useMemo } from 'react';
import { isDesktop } from '../platform';
import { useSettings } from '../store/settingsStore';
import { useTeam } from '../store/adventureTeamStore';
import { useDm } from '../store/dmStore';
import { buildNavigation, paletteShortcut } from '../systems/panelNavigation';
import { navigationGlyphs } from './navigationGlyphs';
import './GameNavigation.css';
import CommandPalette from './CommandPalette';

// 只为即将打开的高频面板提前请求资源，避免入场后排队下载所有功能。
const navPanels = new Map<string, () => Promise<unknown>>([
  ['装备', () => import('./EquipmentPanel')],
  ['储存空间', () => import('./BackpackModal')],
  ['NPC', () => import('./NpcPanel')],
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
  menuOpen: boolean;
  commandsOpen: boolean;
  toggleCommands(): void;
  closeCommands(): void;
  onPick(label: string): void;
}

export default function GameNavigation({
  chatUnread, joyEnabled, pluginTools, menuOpen, commandsOpen, toggleCommands, closeCommands, onPick,
}: Props) {
  const grouped = useSettings(s => s.navGrouped);
  const { sections, palette } = useMemo(() => buildNavigation(!!grouped, joyEnabled, pluginTools), [grouped, joyEnabled, pluginTools]);
  // 分组折叠：从不用的整组收起来（点组标题切换·跨会话记住·仅分组模式生效）。老存档无此字段 → 兜底空数组＝全展开
  const navCollapsed = useSettings((s) => s.navCollapsed);
  const toggleNavGroup = useSettings((s) => s.toggleNavGroup);
  const collapsedSet = useMemo(() => new Set(Array.isArray(navCollapsed) ? navCollapsed : []), [navCollapsed]);
  // P4·红点泛化：聊天室之外，派遣战报未读也上导航（DispatchRecord.read 的注释本就写着「未读在导航打红点」，今天接上）
  const dispatchUnread = useTeam((s) => s.dispatchHistory.reduce((n, r) => n + (r.read ? 0 : 1), 0));
  // 📨 NPC主动来讯未读（各私信线程 unread 之和）：来讯落库时 bumpUnread，打开该会话清零
  const dmUnread = useDm((s) => Object.values(s.threads).reduce((n, t) => n + (t.unread || 0), 0));
  const navBadges = useMemo(() => {
    const b: Record<string, number> = {};
    if (chatUnread > 0) b['聊天室'] = chatUnread;
    if (dispatchUnread > 0) b['冒险团'] = dispatchUnread;
    if (dmUnread > 0) b['私信'] = dmUnread;
    return b;
  }, [chatUnread, dispatchUnread, dmUnread]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!paletteShortcut(e)) return;
      e.preventDefault();
      toggleCommands();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleCommands]);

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
          max-lg:fixed max-lg:top-[calc(3.5rem+env(safe-area-inset-top))] max-lg:bottom-0 max-lg:right-0 max-lg:z-50
          max-lg:shadow-[-8px_0_40px_rgba(0,0,0,0.5)] max-lg:transition-transform max-lg:duration-200
          ${menuOpen ? 'max-lg:translate-x-0' : 'max-lg:translate-x-full max-lg:invisible'}`}
      >
        <nav id="game-menu" aria-label="游戏功能" className="gn-menu">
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
          <div className="gn-scroll">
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
        </nav>
      </aside>
      <CommandPalette open={commandsOpen} items={palette} unread={navBadges}
        onClose={closeCommands} onPick={onPick} />
    </>
  );
}
