import GameGlyph from './GameGlyph';
import { useId, useRef, useState } from 'react';

interface Props {
  /** 当前对话的完整楼层数，含未加载的历史分页。 */
  count: number;
  disabled?: boolean;
  recoveryHint?: string;
  onConfirm: () => void | boolean | Promise<void | boolean>;
}

export default function ClearConversationControl({
  count, disabled, recoveryHint = '清空前会自动保存恢复档。', onConfirm,
}: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const locked = useRef(false);
  const requestedAction = useRef<Props['onConfirm']>();
  const [requestedCount, setRequestedCount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const unavailable = disabled || !Number.isSafeInteger(count) || count <= 0;
  const changed = requestedCount !== null && requestedCount !== count;

  function show() {
    if (unavailable || locked.current || dialog.current?.open) return;
    requestedAction.current = onConfirm;
    setRequestedCount(count);
    setError('');
    dialog.current?.showModal();
    cancel.current?.focus();
  }

  async function confirmClear() {
    const action = requestedAction.current;
    if (!action || locked.current || unavailable || requestedCount !== count || !dialog.current?.open) return;
    locked.current = true;
    setSaving(true);
    setError('');
    try {
      if (await action() === false) setError('未能清空对话，请稍后重试。');
      else dialog.current?.close();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : '未能清空对话，请稍后重试。');
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  return <>
    <button type="button" aria-haspopup="dialog" aria-label="清空对话" title="清空对话"
      disabled={unavailable || saving} onClick={show}
      className="shrink-0 h-7 px-2 max-lg:px-0 max-lg:w-10 max-lg:h-11 max-lg:order-2 rounded border border-edge text-xs text-dim enabled:hover:text-blood enabled:hover:border-blood/50 disabled:opacity-40">
      <GameGlyph name="trash" size={16} />
    </button>
    <dialog ref={dialog} aria-labelledby={id} aria-describedby={id + '-scope'}
      onClose={() => { if (!dialog.current?.open) requestedAction.current = undefined; }}
      onCancel={e => { if (locked.current) e.preventDefault(); }}
      className="m-auto w-[min(92vw,26rem)] max-h-[88dvh] overflow-y-auto rounded-2xl border border-edge bg-panel p-5 text-sm text-slate-200 shadow-2xl backdrop:bg-black/75">
      <h2 id={id} className="text-base font-semibold">清空当前对话？</h2>
      <div id={id + '-scope'} className="mt-3 space-y-2 leading-relaxed">
        <p>将清空当前对话的全部 <strong>{requestedCount ?? count}</strong> 层记录，包括未显示的历史楼层。角色和世界进度会保留。</p>
        <p className="text-dim">{recoveryHint}</p>
      </div>
      {saving ? <p role="status" className="mt-3 text-god">正在保存恢复档并清空对话…</p>
        : changed ? <p role="alert" className="mt-3 text-gold">对话已更新，请取消后重新确认。</p>
        : error && <p role="alert" className="mt-3 break-words text-blood">{error}</p>}
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button ref={cancel} type="button" disabled={saving} onClick={() => dialog.current?.close()}
          className="min-h-11 rounded-lg border border-god/50 bg-god/10 font-medium text-god hover:bg-god/20 focus-visible:outline-god">取消</button>
        <button type="button" disabled={saving || unavailable || changed} onClick={confirmClear}
          className="min-h-11 rounded-lg border border-blood/50 text-blood enabled:hover:bg-blood/10 disabled:opacity-40">确认清空</button>
      </div>
    </dialog>
  </>;
}
