import { useId, useLayoutEffect, useRef } from 'react';
import { publicMvuText } from '../systems/mvu/publicPaths';
import type { TurnConfirmation } from '../systems/turnTarget';

type Props = { action: TurnConfirmation; onClose(): void };

export function SkippedUpdates({ rows, warningId }: { rows?: string[]; warningId?: string }) {
  if (!rows?.length) return null;
  return <div data-mvu-skipped="" className="min-w-0 rounded-lg border border-amber-400/40 bg-amber-400/5 px-3 py-2 text-xs leading-relaxed text-amber-200 [overflow-wrap:anywhere]">
    {warningId && <p id={warningId} className="font-medium">确认后仅应用可用项，以下条目不会写入。</p>}
    <details open>
      <summary className="cursor-pointer py-1.5 font-medium text-amber-300">已跳过 · {rows.length} 项</summary>
      <ul tabIndex={0} aria-label="跳过原因" className="max-h-[30dvh] min-w-0 divide-y divide-amber-300/20 overflow-y-auto text-slate-200">
        {rows.map((row, i) => <li className="whitespace-pre-wrap py-1.5" key={i}>{publicMvuText(row)}</li>)}
      </ul>
    </details>
  </div>;
}

export default function TurnConfirmationDialog({ action, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const reminder = useRef<HTMLTextAreaElement>(null);
  const label = useId();
  const warningId = action.preview?.skipped?.length ? label + '-skipped' : undefined;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (reminder.current) reminder.current.value = '';
    dialog.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [action]);

  return (
    <dialog ref={ref} aria-labelledby={label} aria-describedby={label + '-scope'}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => e.stopPropagation()}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="m-auto w-[min(92vw,24rem)] max-h-[88dvh] overflow-y-auto rounded-2xl border border-edge bg-void text-slate-200 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm">
      <div className="px-5 py-3 border-b border-edge bg-panel">
        <h2 id={label} className="text-base font-bold text-slate-100">{action.title}</h2>
        <p className="text-xs text-amber-300/90 mt-1">当前为第 {action.turn} 回合</p>
      </div>
      <div id={label + '-scope'} className="px-5 py-4 text-sm text-slate-300 leading-relaxed">{action.desc}</div>
      {action.mvuReroll && <div className="mx-5 mb-4">
        <label htmlFor={label + '-reminder'} className="block text-sm font-medium text-god">提醒 AI（可选）</label>
        <textarea ref={reminder} id={label + '-reminder'} aria-describedby={label + '-hint'} rows={3} maxLength={500}
          placeholder={action.mvuReroll === 'module' ? '例如，药剂只用了一瓶，请核对数量。' : '例如，正文里捡到的两瓶药剂漏记了，请核对背包。'}
          className="mt-2 block w-full resize-y rounded-lg border border-edge bg-panel px-3 py-2 text-base leading-relaxed text-slate-100 placeholder:text-dim focus:border-god focus:outline-none" />
        <p id={label + '-hint'} className="mt-1.5 text-xs leading-relaxed text-slate-400">
          限 500 字，仅本次发送。自动附上本回合报错。
          {action.mvuReroll === 'module' && '这里只能修正所选操作。补漏掉的物品请用整轮重算。'}
        </p>
      </div>}
      {action.preview && <div className="mx-5 mb-4 min-w-0 space-y-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
        <SkippedUpdates rows={action.preview.skipped} warningId={warningId} />
        {!!action.preview.fixes.length && <div className="rounded-lg border border-god/25 bg-god/5 px-3 py-2">
          <h3 className="mb-1 font-medium text-god">本地修复 · {action.preview.fixes.length} 处</h3>
          <ul>{action.preview.fixes.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </div>}
        <details open={action.preview.refinement} className="rounded-lg border border-edge px-3 py-2">
          <summary className="cursor-pointer py-1 text-god">{action.preview.refinement ? '待追加的说明' : '查看待应用的操作'} · {action.preview.updates.length} 条</summary>
          <ol className="mt-1 divide-y divide-edge">{action.preview.updates.map((line, i) =>
            <li className="whitespace-pre-wrap py-1.5 font-mono" key={i}>{line}</li>)}</ol>
        </details>
      </div>}
      <div className="sticky bottom-0 px-5 py-3 border-t border-edge bg-panel grid grid-cols-2 gap-3">
        <button type="button" ref={cancel} onClick={onClose}
          className="min-h-11 rounded border border-god/50 bg-god/10 text-sm text-god focus-visible:outline-god">取消</button>
        <button type="button" aria-describedby={warningId} onClick={() => {
          const note = reminder.current?.value;
          onClose();
          if (action.mvuReroll) action.run(note);
          else action.run();
        }}
          className="min-h-11 rounded border border-amber-500/40 text-amber-300 text-sm hover:bg-amber-500/10">{action.preview ? '确认应用' : '确定'}</button>
      </div>
    </dialog>
  );
}
