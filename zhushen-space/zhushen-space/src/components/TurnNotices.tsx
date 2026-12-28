import { useRef, useState } from 'react';
import type { TurnActivity } from '../systems/turnManager';

export function GameNotice({ text, dismiss, viewRoute }: { text: string; dismiss(): void; viewRoute?: () => void }) {
  return (
    <div role="status" className="shrink-0 flex items-center gap-2 px-4 py-2 bg-god/15 border-b border-god/40 text-god text-[13px] font-mono">
      <span aria-hidden="true" className="shrink-0">{viewRoute ? '🏁' : '🛟'}</span>
      <span className="flex-1 min-w-0 max-h-[12dvh] overflow-y-auto leading-snug [overflow-wrap:anywhere]">{text}</span>
      {viewRoute && <button type="button" onClick={() => { dismiss(); viewRoute(); }}
        className="shrink-0 px-2 py-0.5 border border-god/40 rounded hover:bg-god/10">🗺 看路线图</button>}
      <button type="button" onClick={dismiss} className="shrink-0 px-2 py-0.5 border border-god/40 rounded hover:bg-god/10">知道了</button>
    </div>
  );
}

type UnfinishedProps = {
  record: NonNullable<TurnActivity['unfinished']>;
  undo?: () => void;
  retry?: () => void;
  retryOpening(): void;
  keep(): void;
};

export function InterruptedTurnNotice({ record, undo, retry, retryOpening, keep }: UnfinishedProps) {
  const generating = record.phase === 'generation';
  return (
    <div role="alert" className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-2 text-xs text-amber-200 bg-panel">
      <span>第 {record.turn} 回合{generating ? '正文未生成完，尚未结算。' : '结算中断，请核对进度。'}</span>
      {generating && retry && <button type="button" className="rounded border border-god/50 bg-god/10 px-3 py-2 font-medium text-god" onClick={retry}>用原行动重试正文</button>}
      {!undo && record.turn === 1 && generating &&
        <button type="button" className="px-2 py-1 underline" onClick={retryOpening}>重试开局</button>}
      {undo && <button type="button" className="px-2 py-1 underline" onClick={undo}>撤销本次行动</button>}
      <button type="button" className="px-2 py-1 underline" onClick={keep}>保留现状并继续</button>
    </div>
  );
}

export function FailedSaveNotice({ turn, retry, discard }: {
  turn: number;
  retry(): Promise<boolean>;
  discard(): void;
}) {
  const writing = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setFailed(false);
    try { setFailed(!await retry()); }
    catch { setFailed(true); }
    finally { writing.current = false; setPending(false); }
  }
  return (
    <div role="alert" aria-busy={pending} className="shrink-0 px-4 py-2 text-xs text-gold bg-panel flex flex-wrap items-center gap-3">
      <span>第 {turn} 回合自动存档未完成。{failed && '重试失败。'}{pending ? '重试中…' : '请检查存储空间，或手动存档后跳过本次。'}</span>
      <button type="button" disabled={pending} className="underline disabled:opacity-60" onClick={save}>重试存档</button>
      <button type="button" disabled={pending} className="underline disabled:opacity-60" onClick={() => { if (!writing.current) discard(); }}>本回合跳过</button>
    </div>
  );
}
