import { useEffect } from 'react';
import { UPDATE_TITLE } from '../version';
import GameGlyph from './GameGlyph';

/** 顶部一次性「已更新到新版本」横幅。仅在版本号变化时显示，纯提示，不改任何玩家数据。
    P4：从单行说明升级为**更新日志条目**——每条可带 nav（点击经 runNavAction 直达该功能），
    治「功能做了没人发现」的最后一公里。旧单行口径（note）仍兼容。 */
export default function VersionToast({
  version, note, notes, onNav, onClose,
}: {
  version: string;
  note?: string;
  notes?: { text: string; nav?: string }[];
  onNav?: (label: string) => void;
  onClose: () => void;
}) {
  const list = notes?.length ? notes : note ? [{ text: note }] : [];
  // 有多条日志给 25 秒读完（也可点 ✕ 立即关闭）；单行保持原 12 秒
  useEffect(() => {
    const t = setTimeout(onClose, list.length > 1 ? 25000 : 12000);
    return () => clearTimeout(t);
  }, [onClose, list.length]);

  return (
    <div role="region" aria-label="更新提示" className="fixed left-1/2 -translate-x-1/2 z-[200] w-[min(480px,92vw)] max-h-[80dvh] overflow-y-auto rounded-xl border border-god/40 bg-panel shadow-xl fade-in"
      style={{ top: 'max(12px, env(safe-area-inset-top))' }}>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <span className="shrink-0 text-god"><GameGlyph name="compass" size={20} /></span>
        <div className="text-sm font-semibold text-god flex-1">{UPDATE_TITLE || '已更新到 v' + version}</div>
        <button onClick={onClose} aria-label="关闭更新提示" className="-my-2 -mr-2 min-h-10 min-w-10 shrink-0 rounded-lg text-dim hover:bg-god/10">✕</button>
      </div>
      {list.length > 0 && (
        <ul className="px-4 pb-3 space-y-1.5">
          {list.map((n, i) => (
            <li key={i} className="flex items-center gap-3 border-t border-edge pt-2 text-[13px] text-dim leading-relaxed">
              <span className="min-w-0 flex-1">{n.text}</span>
              {n.nav && onNav && (
                <button
                  onClick={() => { onNav(n.nav!); onClose(); }}
                  className="shrink-0 px-3 min-h-10 rounded-lg border border-god/30 text-god bg-god/5 hover:bg-god/10 text-[13px] whitespace-nowrap"
                >打开{n.nav}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
