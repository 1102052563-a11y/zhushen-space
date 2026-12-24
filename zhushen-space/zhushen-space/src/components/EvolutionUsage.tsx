import { useTurnInsight } from '../store/turnInsightStore';
import { useMisc } from '../store/miscStore';
import { evolutionNames, type EvolutionKey, type EvolutionReport } from '../systems/evolutionSchedule';

function pendingText(keys: EvolutionKey[] = []) {
  // 旧快照可能包含已经下线的阶段。保留历史用量，只提示仍可重算的项目。
  const names = keys.filter(key => Object.hasOwn(evolutionNames, key)).map(key => evolutionNames[key]);
  return names.length ? names.join('、') + '有请求未执行。请核对本轮变化，必要时手动重算。' : '';
}

export function EvolutionLimitNotice() {
  const turn = useMisc(s => s.turnCount);
  const latest = useTurnInsight(s => s.snapshots.at(-1));
  const data = latest?.evolution;
  if (!data || latest?.turn !== turn) return null;
  const pending = pendingText(data.blocked);
  if (!pending) return null;
  return <div role="status" className="rounded-lg border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-xs leading-relaxed text-amber-200">
    第 {turn} 回合已用完 {data.limit} 次自动演化额度，{pending}
  </div>;
}

export function EvolutionUsage({ data }: { data: EvolutionReport }) {
  const pending = pendingText(data.blocked);
  return <section aria-label="本轮自动演化" className="rounded-xl border border-edge bg-panel/40 px-4 py-3 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-slate-200">自动演化</h3>
      <span className="text-god text-sm tabular-nums">{data.used}{data.limit ? ' / ' + data.limit : ''} 次</span>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
      {(Object.keys(evolutionNames) as EvolutionKey[]).map(key => {
        const last = data.lastAppliedTurn?.[key];
        const count = data.calls?.[key] ?? 0;
        return <div key={key} className="rounded-md bg-void/60 p-2 space-y-1">
          <div className="text-xs text-dim">{evolutionNames[key]}</div>
          <div className="text-sm text-slate-100 tabular-nums">{count} 次</div>
          {data.blocked?.includes(key) ? <div className="text-xs text-amber-300">待核对</div>
            : data.skipped?.includes(key) && count === 0 ? <div className="text-xs text-god">已跳过</div> : null}
          {last != null && <div className="text-[11px] text-dim">上次提交 #{last}</div>}
        </div>;
      })}
    </div>
    {pending && <div className="text-xs text-amber-300 leading-relaxed">{pending}</div>}
    <p className="text-xs text-dim leading-relaxed">按模型任务计数，预筛、重名核对和装备补全计入 NPC。接口重试与切换单独计费时，实际用量可能更多。</p>
  </section>;
}
