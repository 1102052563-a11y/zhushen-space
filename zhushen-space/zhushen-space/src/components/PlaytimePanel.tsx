import './AtlasViews.css';
import { PanelMark } from './PanelChrome';
import { useEffect, useState } from 'react';
import { chatReady, chatUid, chatName } from '../systems/chatIdentity';
import { playtimeMe, playtimeTop, isPlaytimeActive, type PlaytimeMe, type PlaytimeTopEntry } from '../systems/playtime';

/* 游玩时长 · 排行榜：凡登录者自动累计"活跃游玩"时长，看自己时长+名次 + 全服排行榜 + 全服累计在线时长。
   PlaytimeBoard = 纯内容（供聊天室「🏆 时长榜」view 内嵌复用）；PlaytimePanel = 独立 modal 外壳（⌘K 等直接打开时用）。 */
function fmtDur(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时 ${m} 分`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分钟`;
  return `${s} 秒`;
}
/** 带秒的时长（我的时长卡逐秒跳用·让它看着"实时"往上走）。 */
function fmtDurSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  if (d > 0) return `${d} 天 ${h} 时 ${m} 分 ${ss} 秒`;
  if (h > 0) return `${h} 时 ${m} 分 ${ss} 秒`;
  if (m > 0) return `${m} 分 ${ss} 秒`;
  return `${ss} 秒`;
}
const RANK_MEDAL = ['🥇', '🥈', '🥉'];

/** 游玩时长内容（我的时长卡 + 全服排行榜 + 累计在线时长）——不含 modal 外壳，填满父容器。 */
export function PlaytimeBoard() {
  const [me, setMe] = useState<PlaytimeMe | null>(null);
  const [board, setBoard] = useState<{ items: PlaytimeTopEntry[]; players: number; total: number }>({ items: [], players: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [liveSecs, setLiveSecs] = useState<number | null>(null);   // 我的时长·本地逐秒跳（可见+在玩时 +1/秒·拉取时向上对齐·只增不减）
  const myUid = chatUid();
  const logged = chatReady();

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [m, b] = await Promise.all([playtimeMe(), playtimeTop(100)]);
      if (cancelled) return;
      setMe(m); setBoard(b); setLoading(false);
      if (m) setLiveSecs((v) => Math.max(v ?? 0, m.seconds));   // 服务器值向上对齐（心跳每 60s 进账），绝不回跳
    };
    void load();
    const poll = setInterval(load, 20_000);   // 打开着时每 20s 自动刷新（时长/榜单/累计不再"开一次就冻住"）
    const tick = setInterval(() => {          // 我的时长逐秒跳：仅登录 + 页面可见 + 心跳在跑（=真在累计）时才 +1，避免不在玩也乱跳漂移
      if ((typeof document === 'undefined' || document.visibilityState === 'visible') && chatReady() && isPlaytimeActive())
        setLiveSecs((v) => (v == null ? v : v + 1));
    }, 1000);
    return () => { cancelled = true; clearInterval(poll); clearInterval(tick); };
  }, []);

  return (
    <div className="atlas-view atlas-playtime-board flex-1 overflow-y-auto p-4 space-y-4">
      {/* 我的时长卡 */}
      {logged ? (
        <div className="atlas-spot rounded-xl border border-god/30 bg-god/5 p-4 text-center space-y-1">
          <div className="text-[12px] font-mono text-dim/60">你（{chatName() || '道友'}）已游玩</div>
          <div className="text-2xl font-bold text-god">{me ? fmtDurSec(liveSecs ?? me.seconds) : '…'}</div>
          {me && (
            <div className="text-[13px] font-mono text-slate-300">
              排名 <span className="text-amber-300 font-bold">第 {me.rank}</span> / 共 {me.players} 人
              {!me.recorded && <span className="text-dim/50 ml-1">（继续游玩即上榜）</span>}
            </div>
          )}
        </div>
      ) : (
        <div className="atlas-spot rounded-xl border border-edge bg-panel p-4 text-center text-[13px] text-dim/70 leading-relaxed">
          在聊天室登录后，游玩时长会自动记录并参与排名。
        </div>
      )}

      {/* 排行榜 */}
      <div>
        <div className="flex-wrap flex items-center gap-2 mb-2 px-1">
          <span className="text-xs font-mono text-god/60 uppercase tracking-widest">游玩时长榜</span>
          <span className="text-[11px] font-mono text-dim/40">共 {board.players} 人 · 全服累计 {fmtDur(board.total)}</span>
          <div className="flex-1 h-px bg-edge/30" />
        </div>
        {loading ? (
          <div className="text-center text-dim/40 text-sm font-mono py-8">加载中…</div>
        ) : board.items.length === 0 ? (
          <div className="text-center text-dim/40 text-sm font-mono py-8">还没有人上榜，来当第一名！</div>
        ) : (
          <div className="atlas-leaderboard space-y-1">
            {board.items.map((e, i) => {
              const mine = logged && e.uid === myUid;
              return (
                <div key={e.uid} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 ${mine ? 'border-god/50 bg-god/10' : 'border-edge/60 bg-panel/40'}`}>
                  <span className={`w-8 shrink-0 text-center font-mono font-bold ${i < 3 ? 'text-base' : 'text-[13px] text-dim/50'}`}>{RANK_MEDAL[i] ?? i + 1}</span>
                  <span className={`flex-1 min-w-0 truncate text-sm ${mine ? 'text-god font-bold' : 'text-slate-200'}`}>{e.name || '道友'}{mine && <span className="text-[11px] text-god/70 ml-1">(你)</span>}</span>
                  <span className="shrink-0 text-[13px] font-mono text-amber-300/90">{fmtDur(e.seconds)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="text-xs text-dim text-center pt-1">每分钟统计一次，仅计算游戏界面可见时的活跃时长。</div>
    </div>
  );
}

/** 独立 modal 外壳（保留：⌘K 等直接打开时用；主入口已并入聊天室「🏆 时长榜」）。 */
export default function PlaytimePanel({ onClose }: { onClose: () => void }) {
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={onClose}>
      <div data-sheet="Playtime" className="atlas-view atlas-playtime bg-void border border-edge rounded-2xl w-full max-w-lg max-h-[88dvh] flex flex-col shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <header data-sheet-head="" className="flex items-center justify-between p-4 border-b border-edge shrink-0">
          <div className="flex items-center gap-2">
            <PanelMark id="playtime" />
            <h2 className="text-base font-bold text-slate-100">游玩时长 · 排行榜</h2>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg font-mono">✕</button>
        </header>
        <PlaytimeBoard />
      </div>
    </div>
  );
}
