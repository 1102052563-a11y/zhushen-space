import { useState } from 'react';
import { useMp } from '../store/multiplayerStore';
import { bookmarks, removeBookmark, type RoomBookmark } from '../systems/mpRoomSave';
import { existingGuestBackup } from '../systems/mpSolo';
import { loadSlot } from '../systems/saveManager';
import type { RoomState } from '../systems/mpSession';

export function MpBookmarks() {
  const [entries,setEntries] = useState(bookmarks);
  const st = useMp();
  const backup = existingGuestBackup();
  const [working, setWorking] = useState(false);
  const busy = working || st.saveBusy;
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setWorking(true);
    try { await action(); }
    catch (e) { st._set({ error:String(e) }); }
    finally { setWorking(false); }
  }
  function remove(book: RoomBookmark) {
    const scope = book.role === 'host' ? '本机角色存档及全队的房间存档' : '此浏览器的个人联机存档';
    if (confirm('删除「' + book.roomName + '」的' + scope + '？此操作无法撤销。'))
      void run(async () => { await removeBookmark(book); setEntries(bookmarks()); });
  }
  return <>
    {backup && <div className="mp-actions mp-note mt-2">上次来宾进度尚未还原。
      <button disabled={busy} onClick={() => {
        if (confirm('将还原到上次联机前，当前尚未保存的更改会丢失。')) void run(async () => {
          if (!await loadSlot(backup.id,backup.restored)) throw Error('找不到上次备份，请在存档面板检查。');
        });
      }}>还原单机备份</button></div>}
    {entries.length > 0 && <section className="mp-bookmarks">
      <div className="mp-tick">冒险续玩</div>
      {entries.map(b => <div key={b.saveId} className="mp-actions">
        <div className="flex-1 min-w-0"><strong>{b.roomName}</strong>
          <div className="mp-note">{b.roomId} · 第 {b.turnId || 1} 回合 · {new Date(b.savedAt).toLocaleString('zh-CN')}</div>
        </div>
        <button className="mp-light" disabled={busy} onClick={() => {
          if (confirm('将备份当前进度，读入「' + b.roomName + '」的本机存档并重载页面。继续吗？')) st.handlers.onResumeRoom?.(b);
        }}>{b.role === 'host' ? '恢复房间' : '续玩入队'}</button>
        <button disabled={busy} onClick={() => remove(b)}>删除</button>
      </div>)}
      <div className="mp-note">房主先恢复房间。来宾使用保存时的浏览器和地址，在房主推进下一轮之前续玩。</div>
    </section>}
  </>;
}

export function SaveRoom({ st }: { st: RoomState }) {
  if (st.room?.mode !== 'adventure' || st.role === 'spectator') return null;
  return <div className="mp-actions mp-save">
    {st.role === 'host' && <button disabled={st.saveBusy || st.status !== 'connected'}
      onClick={() => st.handlers.onSaveRoom?.()}>保存冒险</button>}
    <div role="status" className="mp-note flex-1">
      {st.saveBusy ? '本机存档写入中，请勿离开。' : st.saveNotice ||
        (st.room.resumedFrom ? '已恢复冒险，队友席位保留 10 分钟。' :
          st.role === 'host' ? '空回合可保存，每间房保留最近一次冒险。' : '房主保存冒险时，本机同步保存角色进度。')}
    </div>
  </div>;
}
