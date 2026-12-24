import { useReducer, useState } from 'react';
import { useTurnReport } from '../store/turnReportStore';
import { healWatchdog } from '../systems/ledger/watchdog';
import { runStateTransaction } from '../systems/stateTransaction';
import { buildHealthRows, classifyFailures, collectRecentFailures } from '../systems/healthOverview';

const DOT: Record<string, string> = { ok: 'text-emerald-400', warn: 'text-amber-300', bad: 'text-rose-400' };

export default function HealthOverview() {
  const records = useTurnReport((s) => s.records);
  const [notice, setNotice] = useState('');
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const rows = buildHealthRows();
  const buckets = classifyFailures(collectRecentFailures());
  const worst = rows.some((r) => r.level === 'bad') ? 'bad' : rows.some((r) => r.level === 'warn') ? 'warn' : 'ok';

  function repair() {
    if (!window.confirm('将合并重复的物品和 NPC，按当前背包与钱包校准账本。确认修复当前进度吗？')) return;
    try {
      const h = runStateTransaction('状态一致性修复', healWatchdog);
      const parts = [
        h.driftRealigned && `已校准账本 ${h.driftRealigned} 项`,
        h.itemDeduped && `已合并物品 ${h.itemDeduped} 件`,
        h.npcDeduped && `已合并 NPC ${h.npcDeduped} 位`,
        h.npcAliasMerged && `已合并别名 ${h.npcAliasMerged} 项`,
      ].filter(Boolean);
      setNotice(parts.join('，') || '已重新检查，没有可自动校准的项目。');
    } catch {
      setNotice('修复失败，请检查当前进度后重试。');
    }
    refresh();
  }
  return (
    <div className={`mb-7 rounded-xl border p-3.5 bg-black/20 ${worst === 'bad' ? 'border-rose-600/50' : worst === 'warn' ? 'border-amber-600/40' : 'border-edge/50'}`}>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-200">🩺 运行概览</span>
        <span className="text-[11px] text-dim/55 flex-1">请优先检查黄色和红色提示</span>
        <button onClick={refresh} className="text-[11px] px-2 py-0.5 rounded border border-edge text-dim hover:text-slate-200 hover:border-god/40" title="重新检查">↻</button>
      </div>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.title} className="flex items-start gap-2 text-[12px] leading-relaxed">
            <span className={`shrink-0 ${DOT[r.level]}`}>●</span>
            <span className="shrink-0 text-slate-300 font-semibold">{r.icon} {r.title}</span>
            <span className="text-dim/80 min-w-0">{r.text}</span>
          </div>
        ))}
        {rows.some(row => row.canRepair) && (
          <button type="button" onClick={repair} className="rounded border border-amber-500/50 px-3 py-1 text-xs text-amber-300">
            修复重复记录并校准账本
          </button>
        )}
        {notice && <p role="status" className="text-xs text-dim">{notice}</p>}
        {buckets.length > 0 && (
          <div className="mt-2 pt-2 border-t border-edge/40 space-y-1">
            <div className="text-[11px] text-dim/60">最近失败原因</div>
            {buckets.map((b) => (
              <div key={b.bucket} className="flex items-start gap-2 text-[11px] leading-relaxed">
                <span className="shrink-0 text-amber-300/80">{b.label} ×{b.count}</span>
                <span className="text-dim/70 min-w-0">{b.hint} <span className="text-dim/45">{b.example}</span></span>
              </div>
            ))}
          </div>
        )}
        {!!records.length && (
          <details className="pt-2 text-xs text-dim">
            <summary className="cursor-pointer">最近记录 · 状态与物品</summary>
            <div className="max-h-52 overflow-y-auto break-words mt-2">
              {records.slice(-10).reverse().map(r => (
                <div key={r.id} className="border-t border-edge/50 py-1.5">
                  {r.turn >= 0 && <span>第 {r.turn} 回合 · </span>}{r.source}
                  <span className="ml-2">状态 {r.stateApplied} · 物品 {r.itemApplied}{r.itemBlocked ? ` · 拦截 ${r.itemBlocked}` : ''}</span>
                  {[...r.stateFailed, ...r.itemRejected, ...r.drift].map((msg, i) =>
                    <p key={i} className="text-amber-300/80">{msg}</p>)}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </div>
  );
}
