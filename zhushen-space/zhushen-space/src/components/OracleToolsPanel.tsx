import { PanelMark } from './PanelChrome';
import ApiRoutePicker from './ApiRoutePicker';
import StateDoctorPanel from './StateDoctorPanel';

export default function OracleToolsPanel({ onClose }: { onClose: () => void }) {
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="OracleTools" className="w-full max-w-3xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
          <PanelMark id="summary" />
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="text-sm font-bold text-slate-100">剧情工具</div>
            <div className="text-[12px] font-mono text-dim/60">状态诊断 · 参谋</div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg transition-colors">✕</button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 pb-6">
          <StateDoctorPanel defaultOpen />

          <details className="mt-6 rounded-xl border border-edge p-4">
            <summary className="cursor-pointer text-sm font-semibold">参谋 · 接口路由</summary>
            <p className="my-2 text-[13px] leading-relaxed text-dim">在「世界 → 参谋」里，想商量下一步就选问答，想控制节奏用剧情引导，想安排几幕故事用大纲和序列。平行推演可试走另一条路，不会推进正式剧情。</p>
            <p className="mb-3 text-[13px] leading-relaxed text-dim">这些功能共用下方的参谋接口。启用大纲和动态调整后，每个完成结算的剧情回合最多额外调用一次，发送本轮行动和正文。可在参谋页暂停。</p>
            <ApiRoutePicker routeKey="advisor" />
          </details>
          <div className="mt-6 text-[11px] text-dim/50 leading-snug">
            在「设置 → <b className="text-dim/70">预设中心</b>」可修改以上工具的提示词、恢复默认或随提示词包导入导出。
          </div>
        </div>
      </div>
    </div>
  );
}
