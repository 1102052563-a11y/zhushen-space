import { PanelMark } from './PanelChrome';
import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSettings } from '../store/settingsStore';
import { choicesLabels } from '../systems/choicesOutput';

interface Props {
  available: boolean;
  busy: boolean;
  onClose(): void;
  onRun(direction: string): void;
}

export default function ChoicesRegeneratePanel({ available, busy, onClose, onRun }: Props) {
  const [choicesDir, setChoicesDir] = useState('');
  const enabled = useSettings(useShallow(choicesLabels));
  const canSubmit = available && !busy && enabled.length > 0;
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div data-sheet="ChoicesRegenerate" role="dialog" aria-label="重新生成剧情选项等" aria-modal="true"
        className="w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col rounded-2xl border border-fuchsia-500/30 bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] overflow-hidden">
        <div data-sheet-head="" className="shrink-0 px-5 py-3 border-b border-edge bg-panel flex items-center gap-2">
          <PanelMark id="choicesRevar" />
          <div data-sheet-title="" className="text-sm font-bold text-slate-100">重新生成 选项 / 同人 / 事实 / 小剧场</div>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-3 text-[13px] text-slate-300">
          <div className="text-dim leading-relaxed">基于<b className="text-slate-200">最新一条正文</b>，对当前已开启的项重新生成一遍。只替换成功生成的内容。</div>
          <div className="text-[12px] font-mono">
            {enabled.length ? <>本次将重新生成<b className="text-fuchsia-300">{enabled.join(' · ')}</b></> : <span className="text-blood/90">请先在「设置 → 正文生成」开启至少一项。</span>}
          </div>
          {!available && <p role="status" className="text-amber-300">暂无可重算的完整正文。</p>}
          <div className="space-y-1">
            <div className="text-dim/70 font-mono text-[12px]">方向提示词（可留空）</div>
            <textarea aria-label="方向提示词" value={choicesDir} onChange={(ev) => setChoicesDir(ev.target.value)} rows={3}
              placeholder="可以写「围绕逃离展开，选项更激进」或「小剧场走治愈风」。"
              className="w-full bg-void border border-edge rounded px-2 py-1.5 text-[13px] text-slate-200 outline-none focus:border-fuchsia-500/50 resize-y leading-relaxed" />
          </div>
          <div className="text-[11px] text-dim/70 leading-relaxed">所有开启的项目共用一次生成请求，可在底部状态栏查看进度。</div>
          <div className="flex justify-end gap-2 pt-1">
            <button onClick={() => onClose()}
              className="px-3 py-1.5 text-[13px] rounded-md border border-edge text-dim hover:text-slate-200 transition-colors">取消</button>
            <button onClick={() => onRun(choicesDir)} disabled={!canSubmit}
              className="px-3 py-1.5 text-[13px] rounded-md border border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-200 hover:bg-fuchsia-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              {busy ? '◌ 生成中…' : '🔄 开始重新生成'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
