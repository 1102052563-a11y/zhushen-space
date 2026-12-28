import { useEffect, useRef, useState } from 'react';
import type { SlotMeta } from '../../systems/saveManager';
import { latestSave } from './latest';

interface Props {
  ready: boolean;
  hasChat: boolean;
  restore: (slot: SlotMeta) => Promise<void>;
  onClose: () => void;
}

export default function ContinueGame({ ready, hasChat, restore, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [slot, setSlot] = useState<SlotMeta>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    const modal = dialog.current!;
    let active = true;
    modal.showModal();
    void latestSave().then(latest => {
      if (!active) return;
      if (!latest) setError('没有可继续的存档，请返回主菜单。');
      else setSlot(latest);
    }, () => { if (active) setError('暂时无法检查存档，请到存档管理中查看。'); });
    return () => { active = false; modal.close(); };
  }, []);

  async function confirm() {
    if (!slot || !ready || lock.current || error) return;
    lock.current = true;
    setBusy(true);
    try {
      await restore(slot);
      // A successful restore reloads the game. Never allow a second submission.
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '读档失败，请返回存档管理检查。');
      setBusy(false);
      lock.current = false;
    }
  }

  return <dialog className="op-continue" ref={dialog} aria-labelledby="op-continue-title"
    onCancel={event => { event.preventDefault(); if (!lock.current) onClose(); }}>
    <section>
      <h2 id="op-continue-title">继续游戏</h2>
      {slot && <>
        <p className="op-date">最近存档　{new Date(slot.updatedAt).toLocaleString()}</p>
        <h3>{slot.name || '未命名存档'}</h3>
        <p className="op-place">{[slot.preview?.playerName, slot.preview?.location,
          Number.isFinite(slot.preview?.turn) ? '第 ' + slot.preview.turn + ' 回合' : ''].filter(Boolean).join(' · ')}</p>
      </>}
      {error ? <p role="alert">{error}</p>
        : !ready || !slot ? <p role="status">正在检查进度…</p>
        : busy ? <p role="status">正在恢复进度…</p>
        : <p>{hasChat ? '读档会替换当前对话，未保存的进度会丢失。' : '要从这份存档继续吗？'}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" disabled={!slot || busy || !ready || !!error} onClick={() => void confirm()}>读取并继续</button>
      </footer>
    </section>
  </dialog>;
}
