import { FineGlyph } from './FineGlyph';
import { PanelMark } from './PanelChrome';
import { useMemo, useState } from 'react';
import type { ChatMessage } from '../systems/chatMessage';
import {
  countNarrativeFloors, floorRange, manualPhases,
  type ManualProgress, type FloorRange, type ManualPhase,
} from '../systems/manualEvolution';

interface Props {
  rows: readonly ChatMessage[];
  progress: ManualProgress;
  busy: Record<string, boolean>;
  blocked: boolean;
  failed: Record<string, boolean>;
  choicesRunning: boolean;
  onClose(): void;
  onHistory(): void;
  onAll(): void;
  onChoices(): void;
  onImages(): void;
  onMemory(): void;
  confirm(details: { title: string; desc: string; run: () => void }): void;
  onBatch(key: ManualPhase, range: FloorRange, extra: string): void;
}

type Phase = typeof manualPhases[number];
interface Entry {
  icon: string;
  label: string;
  run(): void;
  fk?: string;
  phase?: Phase;
  all?: boolean;
}

export default function ManualEvolutionPanel(props: Props) {
  const [phase, setPhase] = useState<Phase>();
  const { onClose, onHistory, confirm, onAll, onChoices, onMemory, onImages } = props;
  const entries: Entry[] = [
    { icon: '♻', label: '全部变量', all: true, run: () => confirm({
      title: '重算全部变量', desc: '保留本回合正文，在当前页撤销并重跑全部演化。确定继续？',
      run: () => { onClose(); onAll(); },
    }) },
    ...manualPhases.map(p => ({ ...p, phase: p, fk: p.key, run: () => setPhase(p) })),
    { icon: '🧠', label: '记忆整理', run: () => confirm({
      title: '重 ROLL「记忆整理」', desc: '重新整理记忆。确定继续？', run: onMemory,
    }) },
    { icon: '🖼', label: '生图（肖像 + 装备）', fk: 'image', run: () => confirm({
      title: '重 ROLL「生图（肖像 + 装备）」', desc: '重新生成肖像与装备图片。确定继续？', run: onImages,
    }) },
    { icon: '🎭', label: '同人 / 事实 / 小剧场', fk: 'choices', run: onChoices },
  ];
  return (
    <>
      <div data-sheet-veil="" className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-start justify-center p-4 pt-[12vh] max-lg:pt-[8vh]"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div data-sheet="ManualEvolution" className="pc-recompute w-full max-w-lg rounded-2xl border border-god/30 bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] overflow-hidden">
          <div data-sheet-head="" className="flex items-center gap-2 px-4 py-3 border-b border-edge">
            <PanelMark id="revar" />
            <div className="flex-1 min-w-0">
              <div data-sheet-title="" className="text-sm font-bold text-slate-100">重算单项变量（重 ROLL）</div>
              <div className="text-[11px] text-dim/60 leading-snug">选择一项可按楼层重算。选择「全部变量」会重跑本回合全部演化。</div>
            </div>
            <button type="button" onClick={() => { onClose(); onHistory(); }}
              className="shrink-0 rounded-lg border border-god/40 px-2 py-1.5 text-xs text-god hover:bg-god/10">变量记录</button>
            <button data-sheet-close="" onClick={() => onClose()} aria-label="关闭" className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg border border-edge text-dim/70 hover:text-blood hover:border-blood/40 transition-colors text-base">✕</button>
          </div>
          {props.blocked && <p role="status" className="text-xs text-amber-200 px-4 py-2">请先完成当前回合或处理未完成的回合，再重算变量。</p>}
          <div className="max-h-[60dvh] overflow-y-auto py-1">
            {entries.map(x => {
              const job = x.phase && props.progress[x.phase.key];
              const prog = job?.single ? undefined : job;
              const busy = !prog && (job?.single || (x.fk === 'choices' ? props.choicesRunning : !!(x.fk && props.busy[x.fk])));
              const blocked = x.all ? props.blocked || !!Object.keys(props.progress).length : x.phase && props.blocked;
              const failed = !prog && !busy && !!(x.fk && props.failed[x.fk]);
              return (
                <button key={x.label} data-recompute={x.all ? "all" : x.phase ? "phase" : "tool"} disabled={blocked || busy || !!prog} onClick={x.run}
                className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm text-left transition-colors disabled:cursor-default ${(prog || busy) ? 'text-god bg-god/5' : failed ? 'text-slate-200 hover:bg-blood/10' : 'text-dim hover:text-god hover:bg-god/10'}`}>
                <span className="w-5 text-center text-xs"><FineGlyph mark={x.icon} symbol={x.fk ?? (x.all ? "revar" : "summary")} /></span>
                <span className="flex-1">{x.label}</span>
                {x.all
                  ? <span className="text-[10px] font-mono text-amber-300/70 border border-amber-600/40 rounded px-1.5 py-0.5 shrink-0">保留正文</span>
                  : <span className="flex items-center gap-1.5 shrink-0">
                      {prog
                        ? <span className="text-[10px] font-mono text-god border border-god/50 bg-god/10 rounded px-1.5 py-0.5 flex items-center gap-1"><span className="inline-block animate-spin">⟳</span>批量 {prog.cur}/{prog.total}</span>
                        : busy
                        ? <span className="text-[10px] font-mono text-god border border-god/50 bg-god/10 rounded px-1.5 py-0.5 flex items-center gap-1"><span className="inline-block animate-spin">⟳</span>正在重 ROLL…</span>
                        : <>
                            {failed && <span className="text-[10px] font-mono text-blood border border-blood/40 bg-blood/10 rounded px-1.5 py-0.5">⚠ 更新失败</span>}
                            <span className="text-[10px] font-mono text-dim/40">{x.phase ? '按楼层 ›' : '重 ROLL ›'}</span>
                          </>}
                    </span>}
              </button>
              );
            })}
          </div>
        </div>
      </div>
      {phase && <FloorDialog rows={props.rows} phase={phase} onClose={() => setPhase(undefined)}
        blocked={props.blocked || !!props.progress[phase.key] || !!props.busy[phase.key]} onBatch={props.onBatch} />}
    </>
  );
}

function FloorDialog({ rows, phase, onClose, onBatch, blocked }: Pick<Props, 'rows' | 'onClose' | 'onBatch' | 'blocked'> & { phase: Phase }) {
  const T = useMemo(() => countNarrativeFloors(rows), [rows]);
  const [floorStart, setFloorStart] = useState(String(T || 1));
  const [floorEnd, setFloorEnd] = useState(String(T || 1));
  const [floorStep, setFloorStep] = useState('1');
  const [floorExtra, setFloorExtra] = useState('');
  const range = floorRange(T, floorStart, floorEnd, floorStep);
  const { lo, hi, step, span, times } = range;
  function submit() {
    onClose();
    onBatch(phase.key, range, floorExtra);
  }
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
      <div data-sheet="ManualEvolution" role="dialog" aria-label={`按楼层更新「${phase.label}」`} className="w-full max-w-md max-h-[calc(100dvh-2rem)] flex flex-col rounded-2xl border border-god/30 bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] overflow-hidden">
        <div data-sheet-head="" className="px-5 py-3 border-b border-edge bg-panel shrink-0 flex items-center gap-2">
          <span className="text-god/70 text-lg">♻</span>
          <div data-sheet-title="" className="text-sm font-bold text-slate-100">按楼层更新「{phase.label}」</div>
        </div>
        <div className="px-5 py-4 overflow-y-auto space-y-3 text-[13px] text-slate-300">
          <div className="text-dim leading-relaxed">AI 正文从旧到新共 <b className="text-slate-200">{T}</b> 层。默认只更新最新一层，也可以选择一段楼层分批重算。</div>
          {T === 0 ? (
            <div className="text-blood/90 font-mono">暂无正文楼层 —— 先发一条消息再来。</div>
          ) : (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-20 shrink-0 text-dim/70 font-mono">楼层范围</span>
                <input type="number" min={1} max={T} aria-label="起始正文楼层" value={floorStart} onChange={(ev) => setFloorStart(ev.target.value)}
                  className="w-20 bg-void border border-edge rounded px-2 py-1 font-mono text-slate-100 outline-none focus:border-god/50" />
                <span className="text-dim/60 font-mono">→</span>
                <input type="number" min={1} max={T} aria-label="结束正文楼层" value={floorEnd} onChange={(ev) => setFloorEnd(ev.target.value)}
                  className="w-20 bg-void border border-edge rounded px-2 py-1 font-mono text-slate-100 outline-none focus:border-god/50" />
                <button onClick={() => { setFloorStart('1'); setFloorEnd(String(T)); }}
                  className="text-[11px] font-mono text-dim hover:text-god ml-auto">全部楼层</button>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-20 shrink-0 text-dim/70 font-mono">每几层一次</span>
                <input type="number" min={1} max={Math.max(1, span)} aria-label="每批楼层数" value={floorStep} onChange={(ev) => setFloorStep(ev.target.value)}
                  className="w-20 bg-void border border-edge rounded px-2 py-1 font-mono text-slate-100 outline-none focus:border-god/50" />
              </div>
              <div className="rounded-lg border border-god/20 bg-god/5 px-3 py-2 text-[12px] font-mono text-god/80">
                第 {lo}–{hi} 层（共 {span} 层）· 每 {step} 层一次 → <b className="text-god">本次更新 {times} 次</b>
              </div>
              <div className="space-y-1">
                <div className="text-dim/70 font-mono text-[12px]">额外提示词（可留空）</div>
                <textarea aria-label="额外提示词" value={floorExtra} onChange={(ev) => setFloorExtra(ev.target.value)} rows={2}
                  placeholder="重点更新主角心境变化 / 把 NPC 关系网补全 / 只记录本段新出现的势力…"
                  className="w-full bg-void border border-edge rounded px-2 py-1.5 text-[13px] text-slate-200 outline-none focus:border-god/50 resize-y leading-relaxed" />
              </div>
              <div className="text-[11px] text-dim/50 leading-relaxed">将按顺序更新「{phase.label}」，每批都会附上额外提示词。请求失败时跳过该批，写入失败时停止后续更新。</div>
            </>
          )}
        </div>
        <div className="px-5 py-3 border-t border-edge bg-panel/60 shrink-0 flex justify-end gap-2">
          <button onClick={() => onClose()} className="px-3 py-1.5 rounded border border-edge text-dim hover:text-slate-200 text-sm font-mono transition-colors">取消</button>
          <button disabled={blocked || T === 0} onClick={submit} className="px-3 py-1.5 rounded border border-god/50 text-god hover:bg-god/10 disabled:opacity-40 text-sm font-mono transition-colors">开始更新（{times} 次）</button>
        </div>
      </div>
    </div>
  );
}
