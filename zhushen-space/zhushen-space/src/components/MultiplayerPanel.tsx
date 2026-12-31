import StatusDot from './StatusDot';
import './AtlasViews.css';
import './MultiplayerPanel.css';
import { MpAdventure } from './MpAdventure';
import { MpBookmarks, SaveRoom } from './MpSaves';
import { MpDungeonReady, MpDungeonTarget } from './MpDungeonReady';
import { MpExchange } from './MpExchange';
import { isLoanItem } from '../systems/mpExchange';
import { isBoundScythe, SCYTHE_LOCK } from '../systems/molianBinding';
import { PanelMark } from './PanelChrome';
import { useEffect, useRef, useState } from 'react';
import { useRaidImages, fileToScaledDataUrl } from '../store/raidImageStore';
import { useMp } from '../store/multiplayerStore';
import { mpClient } from '../systems/mpClient';
import { battleWaitReason, isReadyCard } from '../systems/mpCardStatus';
import type { RoomState } from '../systems/mpSession';
import { myMpName, setMpName, lanClient, localClient, desktopRooms, setLocalRooms, roomBase } from '../systems/mpConfig';
import { useItems } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { giveItems, shareToRoom } from '../systems/mpGift';
import { usePlayer } from '../store/playerStore';
import { generateRaidBoss, RAID_DIFFS, affixById, type RaidDifficulty } from '../systems/raidBoss';

function statusLabel(s: string) {
  return s === 'connected' ? '已连接' : s === 'connecting' ? '连接中…' : s === 'closed' ? '已断开' : s === 'error' ? '错误' : '未连接';
}
function roleLabel(r: string) {
  return r === 'host' ? '房主' : r === 'player' ? '玩家' : '旁观';
}

export default function MultiplayerPanel({ onClose }: { onClose: () => void }) {
  const st = useMp();
  const inRoom = (st.status === 'connecting' || st.status === 'connected') && !!st.room;

  const [name, setName] = useState(() => myMpName());
  const [rooms, setRooms] = useState<any[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState(false);
  const [protocol, setProtocol] = useState<1 | 2>();
  const listRequest = useRef(0);
  const [roomName, setRoomName] = useState('');
  const [byInvite, setByInvite] = useState(false);
  const [maxSeats, setMaxSeats] = useState(4);
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  useEffect(() => () => { creating.current = false; }, []);
  const [comment, setComment] = useState('');
  const [usePreset, setUsePreset] = useState(true);   // 建房：是否启用联机专用正文规则
  const [usePov, setUsePov] = useState(false);   // 建房：是否启用「分头三段式」（主控-分支-对齐：每人看到自己支线的独立正文）
  const [privatePov, setPrivatePov] = useState(false);
  const [mode, setMode] = useState<'adventure' | 'raid'>('adventure');   // 建房模式：共同冒险 / 组队讨伐

  const refreshList = async () => {
    const request = ++listRequest.current;
    setLoadingList(true);
    setListError(false);
    try {
      const rows = await mpClient.listRooms(v => {
        if (request !== listRequest.current) return;
        setProtocol(v);
        if (v === 1) setPrivatePov(false);
      });
      if (request === listRequest.current) setRooms(rows);
    } catch {
      if (request === listRequest.current) { setRooms([]); setListError(true); }
    } finally {
      if (request === listRequest.current) setLoadingList(false);
    }
  };
  useEffect(() => { if (!inRoom) refreshList();   }, [inRoom]);

  const ensureName = () => { const n = (name || '').trim() || '道友'; setMpName(n); return n; };
  const doCreate = async () => {
    if (creating.current || useMp.getState().saveBusy || useMp.getState().status === 'connecting') return;
    creating.current = true;
    const n = ensureName(); setBusy(true);
    try {
      const id = await mpClient.createRoom({ name: roomName.trim() || `${n}的${mode === 'raid' ? '讨伐战' : '秘境'}`, hostName: n,
        maxSeats, mode, privatePov: mode === 'adventure' && privatePov, visibility: byInvite ? 'private' : 'public' });
      if (!creating.current || useMp.getState().status === 'connected' || useMp.getState().status === 'connecting') return;
      useMp.getState().setMpPresetOn(usePreset);
      useMp.getState().setPovMode(usePov || (mode === 'adventure' && privatePov));
      mpClient.connect(id, { name: n, want: 'play' });
    } catch (e: any) { if (creating.current) alert('建房失败：' + (e?.message || e)); }
    finally { creating.current = false; setBusy(false); }
  };
  const doJoin = (code: string, want: 'play' | 'watch') => {
    if (!code.trim() || creating.current || useMp.getState().saveBusy || useMp.getState().status === 'connecting') return;
    mpClient.connect(code.trim().toUpperCase(), { name: ensureName(), want });
  };

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Multiplayer" className="atlas-view atlas-mp w-full max-w-3xl h-[82dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
          <PanelMark id="mp" />
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="text-base font-bold text-slate-100">联机 · 组队 <span className="mp-server">{lanClient() ? '局域网' : localClient() ? '本机房间' : '默认服务'}</span></div>
            <div className="text-[12px] font-mono text-dim/60 truncate flex items-center gap-1.5">
              <StatusDot status={st.status} />{inRoom && st.status === 'connecting' ? '正在重连' : statusLabel(st.status)}{st.role ? ` · ${roleLabel(st.role)}` : ''}
            </div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg transition-colors">✕</button>
        </header>

        {st.error && <div className="shrink-0 px-5 py-2 text-[12px] text-blood/80 bg-blood/5 border-b border-blood/20">{st.error}</div>}

        {st.status === 'connecting' && !inRoom ? (
          <div className="flex-1 grid place-content-center gap-4 text-center">
            <p role="status" className="text-sm text-slate-200">正在连接并准备房间进度…</p>
            <button className="px-4 py-2 rounded-lg border border-edge text-sm text-god" onClick={() => mpClient.leave()}>取消连接</button>
          </div>
        ) : !inRoom ? (
          <div className="atlas-lobby flex-1 overflow-y-auto px-5 py-4 space-y-5">
            <div>
              {desktopRooms() && <div className="mp-notice mb-3">
                <span>{localClient() ? '请保持主版联机启动器运行。' : '本机房间需先运行主版联机启动器。'}</span>
                <button className="mp-light" disabled={busy || st.saveBusy} onClick={() => {
                  setLocalRooms(!localClient());
                  setRooms([]); setProtocol(undefined); setPrivatePov(false); setJoinCode('');
                  useMp.getState()._set({ error: null });
                  void refreshList();
                }}>{localClient() ? '切回默认服务' : '切换到本机房间'}</button>
              </div>}
              {protocol === 1 && <div className="mp-notice mb-3">当前服务使用兼容模式，支持共同冒险和组队讨伐。独立见闻、联合检定、互借与房间存档需使用新版服务。</div>}
              <label className="text-[12px] font-mono text-dim/70">你的称呼</label>
              <input aria-label="你的称呼" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} placeholder="道友"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-panel border border-edge text-sm text-slate-100 focus:border-god/50 outline-none" />
              {protocol !== 1 && <MpBookmarks key={roomBase()} />}
            </div>

            <div className="atlas-spot atlas-create-room rounded-xl border border-edge bg-panel/50 p-3 space-y-2.5">
              <div className="text-[13px] font-semibold text-god/80">开新房间</div>
              <div className="flex gap-1.5">
                <button onClick={() => setMode('adventure')} className={`flex-1 px-2 py-1.5 rounded-lg text-[12px] border ${mode === 'adventure' ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>🗺 共同冒险</button>
                <button onClick={() => setMode('raid')} className={`flex-1 px-2 py-1.5 rounded-lg text-[12px] border ${mode === 'raid' ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>⚔ 组队讨伐</button>
              </div>
              <div className="text-[11px] text-dim/50">{mode === 'adventure' ? '每人提交行动，房主统一推进剧情。' : protocol === 1 ? '队友先提交一次行动同步角色卡，再由房主开战。' : '进房自动同步角色卡，队员到齐即可开战。'}</div>
              <input aria-label="房间名" value={roomName} maxLength={40} onChange={(e) => setRoomName(e.target.value)} placeholder="房间名（留空自动取名）"
                className="w-full px-3 py-2 rounded-lg bg-panel border border-edge text-sm text-slate-100 focus:border-god/50 outline-none" />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-mono text-dim/70">来宾席</span>
                <select aria-label="来宾席" value={maxSeats} onChange={(e) => setMaxSeats(Number(e.target.value))}
                  className="px-2 py-1.5 rounded-lg bg-panel border border-edge text-sm text-slate-100 outline-none">
                  {[2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n} 人</option>)}
                </select>
                <button disabled={busy} onClick={doCreate}
                  className="ml-auto px-4 py-1.5 rounded-lg bg-god/15 border border-god/40 text-god/90 text-sm hover:bg-god/25 disabled:opacity-50 transition-colors">建房并进入</button>
              </div>
              <div className="mp-guide">房主不占来宾席，最多 {maxSeats + 1} 人参战。</div>
              <label className="flex items-start gap-2 text-[12px] text-dim/70 cursor-pointer leading-relaxed">
                <input type="checkbox" checked={byInvite} onChange={e => setByInvite(e.target.checked)} className="accent-god mt-0.5" />
                <span>仅限邀请码加入，房间不在大厅展示</span>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-dim/70 cursor-pointer leading-relaxed">
                <input type="checkbox" checked={usePreset} onChange={(e) => setUsePreset(e.target.checked)} className="accent-god mt-0.5" />
                <span>使用联机专用正文规则，分别回应每位玩家</span>
              </label>
              <label className="flex items-start gap-2 text-[12px] text-dim/70 cursor-pointer leading-relaxed">
                <input type="checkbox" checked={usePov || (mode === 'adventure' && privatePov)} disabled={mode === 'adventure' && privatePov} onChange={(e) => setUsePov(e.target.checked)} className="accent-god mt-0.5" />
                <span>分头三段式。各自生成支线，房主统一合稿。未配置正文接口的队友由房主代写，每回合耗时较长。</span>
              </label>
              {mode === 'adventure' && protocol === 2 && <label className="flex items-start gap-2 text-[12px] text-dim/70 cursor-pointer leading-relaxed">
                <input type="checkbox" checked={privatePov} onChange={e => setPrivatePov(e.target.checked)} className="accent-god mt-0.5" />
                <span>独立见闻。自动开启分头三段式，各看自己的正文，可主动公开线索。房主和房主的模型仍会收到全队资料与行动。</span>
              </label>}
            </div>

            <div className="atlas-spot mp-invitation rounded-xl border border-edge bg-panel/50 p-3 space-y-2.5">
              <div className="text-[13px] font-semibold text-god/80">用邀请码加入</div>
              <div className="flex items-center gap-2">
                <input aria-label="邀请码" value={joinCode} onChange={(e) => setJoinCode(e.target.value.trim().toUpperCase())} placeholder="6 位邀请码" maxLength={6}
                  className="flex-1 px-3 py-2 rounded-lg bg-panel border border-edge text-sm text-slate-100 font-mono tracking-widest uppercase focus:border-god/50 outline-none" />
                <button onClick={() => doJoin(joinCode, 'play')} className="px-3 py-2 rounded-lg bg-god/15 border border-god/40 text-god/90 text-sm hover:bg-god/25 transition-colors">加入</button>
                <button onClick={() => doJoin(joinCode, 'watch')} title="只旁观" className="px-3 py-2 rounded-lg border border-edge text-dim/80 text-sm hover:text-slate-200 hover:bg-panel transition-colors">旁观</button>
              </div>
            </div>

            <div className="atlas-open-rooms space-y-2">
              <div className="flex items-center gap-2">
                <div className="text-[13px] font-semibold text-dim/80">公共房间 <span className="font-mono text-dim/50">{rooms.length}</span></div>
                <button onClick={refreshList} disabled={loadingList} className="ml-auto text-[12px] text-dim/60 hover:text-god/80 transition-colors">{loadingList ? '刷新中…' : '⟳ 刷新'}</button>
              </div>
              {!loadingList && rooms.length === 0 && <div role="status" className="text-[12px] text-dim/40 py-4 text-center">{listError ? (desktopRooms() && localClient() ? '请启动主版联机并允许本地网络访问，也可在启动器打开的网页中进入。' : '未连接到房间服务，请检查连接后刷新。') : '暂无公开房间，开一个吧'}</div>}
              {rooms.map((r) => (
                <div key={r.roomId} className="flex items-center gap-2 p-2.5 rounded-xl border border-edge bg-panel/70 hover:border-god/40 transition-colors">
                  <div className="flex-1 min-w-0">
                    <div className="text-[14px] text-slate-100 truncate">{r.name}{r.privatePov && <span className="mp-server">独立见闻</span>}</div>
                    <div className="text-[11px] font-mono text-dim/50">{r.hostName} · 来宾 {r.players}/{r.maxSeats} · <span className="text-god/60">{r.roomId}</span></div>
                  </div>
                  <button onClick={() => doJoin(r.roomId, 'play')} disabled={r.players >= r.maxSeats}
                    className="px-3 py-1.5 rounded-lg bg-god/15 border border-god/40 text-god/90 text-[13px] hover:bg-god/25 disabled:opacity-40 transition-colors">{r.players >= r.maxSeats ? '满' : '加入'}</button>
                  <button onClick={() => doJoin(r.roomId, 'watch')} className="px-2.5 py-1.5 rounded-lg border border-edge text-dim/70 text-[13px] hover:text-slate-200 transition-colors">旁观</button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <RoomView st={st} comment={comment} setComment={setComment} />
        )}
      </div>
    </div>
  );
}

function Countdown({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  const remaining = Math.ceil((until - now) / 1000);
  return <span className="mp-warning">{remaining > 0 ? '等待重连 ' + remaining + ' 秒' : '等待房间更新'}</span>;
}

function TeamBoard({ st }: { st: RoomState }) {
  const { room, turn, seats, cards, submission } = st;
  if (!room) return null;
  const generating = turn?.phase === 'generating';
  const resolved = turn?.phase === 'resolved';
  const confirmed = seats.filter(s => turn?.inputs[s.seatId]?.text?.trim()).length;
  const phase = generating ? '生成中 · 行动已锁定' : resolved ? '已结算' : turn ? '收集行动中' : '准备中';
  const pending = room.privatePov && st.role !== 'host' ? '' : battleWaitReason(st);
  const retryable = !generating && !resolved && st.status === 'connected' && !room.hostOfflineUntil &&
    ((turn?.turnId ?? 0) === submission?.turnId || (turn?.turnId === 1 && submission?.turnId === 0));
  return (
    <section aria-label="队伍状态">
      <div className="mp-head">
        <strong aria-live="polite">{turn ? '第 ' + (turn.turnId || 1) + ' 回合' : room.mode === 'raid' ? '讨伐队伍' : '冒险队伍'} · {phase}</strong>
        <span className="mp-confirmations">
          {seats.map(s => <i key={s.seatId} aria-hidden="true" data-ready={!!turn?.inputs[s.seatId]?.text?.trim()} />)}
          {turn ? '行动已确认 ' + confirmed + '/' + seats.length : '来宾席 ' + seats.length + '/' + room.maxSeats}
        </span>
      </div>
      <div className="mp-team">
        <div className="mp-member">
          <i data-away={!!room.hostOfflineUntil} className="mp-warning" />
          <div><b>{room.hostName}</b>{st.role === 'host' && <span className="mp-note mp-self">我</span>}</div>
          <span className="mp-state mp-tick">房主</span>
          <span className="mp-state mp-note">{room.hostOfflineUntil ? <Countdown until={room.hostOfflineUntil} />
            : st.status === 'connecting' ? '待确认' : generating ? '推演中' : '在线'}</span>
        </div>
        {seats.map(seat => {
          const card = cards.find(c => c.seatId === seat.seatId)?.snapshot;
          const redacted = room.privatePov && st.role !== 'host' && st.mySeatId !== seat.seatId && card?.hidden;
          const ready = redacted || isReadyCard(card);
          const mine = st.mySeatId === seat.seatId;
          const did = !!turn?.inputs[seat.seatId]?.text?.trim();
          const selfStatus = mine ? submission?.status : null;
          const action = selfStatus === 'sending' ? '确认中' : selfStatus === 'failed' ? '提交失败' :
            did ? '行动已确认' : (generating || resolved) ? '未参与' : turn ? '待提交' : '在线';
          return (
            <div className="mp-member" key={seat.seatId}>
              <i data-away={!!seat.offlineUntil} className="mp-warning" />
              <div>
                <b>{seat.name}</b>{mine && <span className="mp-note mp-self">我</span>}
                {st.splitSeats.includes(seat.seatId) && <span className="mp-note mp-self">分头中</span>}
                {ready && <span className="mp-note">{card.name !== seat.name ? card.name + ' · ' : ''}生命上限 {card.maxHp} · 技能 {redacted ? card.skillCount : card.skills.length}</span>}
              </div>
              <span className={'mp-state ' + (ready ? 'mp-tick' : 'mp-warning')}>{ready ? '角色卡已同步' : room.protocolVersion === 1 ? '随行动同步' : '角色卡待同步'}</span>
              <span className="mp-state mp-note">{seat.offlineUntil ? <Countdown until={seat.offlineUntil} /> :
                st.status === 'connecting' ? '待确认' : action}</span>
            </div>
          );
        })}
      </div>
      {st.status === 'connected' && room.hostOfflineUntil && <div role="status" className="mp-notice mp-warning">
        房主离线，行动提交暂停。倒计时结束前未重连将关闭房间。
      </div>}
      {st.status === 'connected' && pending && <div role="status" className="mp-notice mp-warning">开战前请等待{pending}。</div>}
      {st.role === 'player' && submission && submission.status !== 'confirmed' && (
        <div role="status" className={'mp-notice ' + (submission.status === 'failed' ? 'mp-warning' : '')}>
          <span>{submission.status === 'sending' ? '正在等待服务器确认行动' : submission.error || '行动尚未确认'}</span>
          {submission.status === 'failed' && retryable && <button className="mp-light" onClick={() => mpClient.resendInput()}>重新提交</button>}
        </div>
      )}
    </section>
  );
}

function RoomView({ st, comment, setComment }: { st: RoomState; comment: string; setComment: (s: string) => void }) {
  const { room, turn } = st;
  const isHost = st.role === 'host';
  const connected = st.status === 'connected';
  const [copyFeedback, setCopyFeedback] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  const myCard = st.cards.find(c => c.seatId === st.mySeatId);
  useEffect(() => {
    if (!syncing) return;
    const timer = setTimeout(() => { setSyncing(false); setSyncError(true); }, 8000);
    return () => clearTimeout(timer);
  }, [syncing]);
  useEffect(() => { setSyncing(false); setSyncError(false); }, [myCard]);
  useEffect(() => {
    if (!copyFeedback) return;
    const timer = setTimeout(() => setCopyFeedback(''), 2200);
    return () => clearTimeout(timer);
  }, [copyFeedback]);
  useEffect(() => {
    if (follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [st.comments]);
  if (!room) return null;
  const sendComment = () => {
    const text = comment.trim();
    if (text && connected && mpClient.comment(text)) { setComment(''); follow.current = true; }
  };
  const toggleSplit = () => {
    const next = !st.splitMode;
    if (next && !confirm('你的行动将单独描写，仍由房主统一推进剧情。随时可以点「汇合」回到主队。确定分头行动？')) return;
    if (mpClient.relay('solo_toggle', { seatId: st.mySeatId || '', solo: next })) useMp.getState().setSplitMode(next);
  };
  const copyCode = async () => {
    try { await navigator.clipboard.writeText(room.roomId); setCopyFeedback('已复制'); }
    catch { setCopyFeedback('请手动复制'); }
  };
  return (
    <div className="mp-room flex-1 flex flex-col min-h-0">
      {!connected && <div className="mp-notice mp-warning" role="status">
        <span>正在重连，暂时显示上次同步的队伍状态。</span>
        <button className="mp-light" onClick={() => mpClient.leave()}>取消重连</button>
      </div>}
      <div className="mp-scroll" ref={scroll} onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      }}>
      <div className="mp-bar">
        <div className="mp-actions">
          <strong>{room.name}</strong>
          <button className="mp-light select-text" onClick={copyCode} aria-live="polite">{copyFeedback || '复制码'} {room.roomId}</button>
          {room.visibility === 'private' && <span className="mp-note">仅限邀请</span>}
          {room.privatePov && <span className="mp-server">独立见闻</span>}
        </div>
        <div className="mp-actions">
          {isHost && <button className="mp-light" disabled={!connected || (!!turn && turn.phase !== 'resolved')}
            onClick={() => mpClient.startTurn()}>{turn?.phase === 'resolved' ? '开启下一回合' : '开启回合'}</button>}
          {isHost && <button disabled={!connected || turn?.phase === 'generating'} onClick={() => useMp.getState().handlers.onGenHidden?.()}
            title="房主用正文接口生成需要全队收集剧情道具的隐藏结局">隐藏结局</button>}
          {st.role === 'player' && <>
            {room.protocolVersion === 2 && <button className="mp-light" disabled={!connected || syncing} onClick={() => {
              const sent = mpClient.syncCard();
              setSyncing(sent);
              setSyncError(!sent);
            }}>{syncing ? '同步中…' : '同步角色卡'}</button>}
            {!room.privatePov && <button disabled={!connected} aria-pressed={st.guestPovOn} onClick={() => useMp.getState().setGuestPovOn(!st.guestPovOn)}
              title="用你的正文接口把公开剧情改写成个人视角">我的视角{st.guestPovOn ? ' · 开' : ''}</button>}
            <button disabled={!connected || turn?.phase === 'generating'} aria-pressed={st.splitMode} onClick={toggleSplit}>
              {st.splitMode ? '汇合' : '分头行动'}
            </button>
          </>}
          <button onClick={() => { follow.current = true; end.current?.scrollIntoView({ block: 'nearest' }); }}>聊天</button>
          {connected && (isHost
            ? <button disabled={st.saveBusy} className="mp-leave" onClick={() => { if (confirm('关闭房间？所有人将断开。')) mpClient.closeRoom(); }}>关房</button>
            : <button disabled={st.saveBusy} className="mp-leave" onClick={() => mpClient.leave()}>离开</button>)}
        </div>
      </div>
      <TeamBoard st={st} />
      {room.protocolVersion === 1
        ? <div className="mp-notice">兼容房间 · 队友提交行动时同步角色卡。请等队友提交完毕后再推进剧情或开战。</div>
        : <SaveRoom st={st} />}
      {room.protocolVersion === 2 && room.mode !== 'raid' && <MpAdventure key={room.roomId} st={st} />}
      {connected && syncError && <div role="status" className="mp-notice mp-warning">尚未收到角色卡同步确认，请重试。</div>}
      {connected && myCard?.snapshot && !isReadyCard(myCard.snapshot) &&
        <div role="status" className="mp-notice mp-warning">当前角色卡不完整。请检查角色名称、属性和技能后重新同步。</div>}
      {st.povBusy && <div className="mp-notice">{st.povBusy}</div>}
      {st.splitMode && <div className="mp-notice">分头行动中。你的下一次行动将单独描写，点「汇合」回到主队。</div>}
      {room.mode === 'raid' && <fieldset disabled={!connected}><RaidView st={st} /></fieldset>}

      {st.hiddenConditions?.length > 0 && (
        <div className="shrink-0 px-5 py-3 border-b border-edge">
          <div className="text-[12px] font-mono text-fuchsia-300/70 mb-2">🔮 隐藏结局 · 集齐剧情道具解锁（鼓励分头去支线搜集）</div>
          <div className="space-y-1.5">
            {st.hiddenConditions.map((c: any) => (
              <div key={c.id} className={`text-[12px] rounded-lg border p-2 ${c.met ? 'border-fuchsia-500/50 bg-fuchsia-500/10' : 'border-edge bg-panel/50'}`}>
                <div className="flex items-center gap-1.5">
                  <span>{c.met ? '🔓' : '🔒'}</span>
                  <span className="text-slate-100 font-semibold truncate">{c.title}</span>
                  {c.met && <span className="text-[10px] font-mono px-1 rounded border border-fuchsia-500/40 text-fuchsia-300/80 shrink-0">已解锁</span>}
                </div>
                <div className="text-[11px] text-dim/70 mt-1">集齐：{(c.requiredItems || []).map((it: string) => `【${it}】`).join(' ')}</div>
                <div className={`text-[11px] mt-0.5 ${c.met ? 'text-fuchsia-300/90' : 'text-dim/50'}`}>奖励：{c.met ? c.reward : '？？？（达成后揭晓）'}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {room.protocolVersion === 2 && st.role !== 'spectator' && <MpExchange st={st} />}
      <fieldset disabled={!connected}><ShareGift seats={st.seats.filter(s => !s.offlineUntil)} mySeatId={st.mySeatId} /></fieldset>

      <div className="mp-chat px-5 py-3 space-y-1.5">
        {st.comments.length === 0 && <div className="text-[12px] text-dim/40 text-center py-6">房间内聊天 · 旁观弹幕 · 分享都在这里</div>}
        {st.comments.map((c: any) => (
          c.share ? (
            <div key={c.id} className="text-[13px]">
              <span className="text-dim/50 text-[11px]">{c.name} 分享了{c.share.kind === 'item' ? '物品' : c.share.kind === 'skill' ? '技能' : '天赋'}</span>
              <div className="mt-0.5 rounded-lg border border-god/30 bg-god/5 p-2">
                <div className="text-[13px] text-slate-100">{c.share.data?.name || '（无名）'}{c.share.data?.gradeDesc ? <span className="text-[11px] text-amber-300/70"> · {c.share.data.gradeDesc}</span> : c.share.data?.level ? <span className="text-[11px] text-cyan-300/70"> · {c.share.data.level}</span> : null}</div>
                {(c.share.data?.effect || c.share.data?.desc) && <div className="text-[12px] text-dim/70 mt-0.5 leading-relaxed">{String(c.share.data.effect || c.share.data.desc).slice(0, 120)}</div>}
              </div>
            </div>
          ) : (
            <div key={c.id} className="text-[13px] leading-relaxed">
              <span className={`font-semibold ${c.role === 'host' ? 'text-amber-300/80' : c.role === 'spectator' ? 'text-dim/60' : 'text-god/80'}`}>{c.name}</span>
              <span className="text-dim/40 text-[11px]">{c.role === 'spectator' ? ' (旁观)' : ''}：</span>
              <span className="text-slate-200">{c.text}</span>
            </div>
          )
        ))}
      </div>

      <div ref={end} />
      </div>
      <div className="mp-compose shrink-0 px-5 py-3 border-t border-edge bg-panel/50 flex items-center gap-2">
        <input value={comment} aria-label="房间聊天" maxLength={500} onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendComment(); }}
          placeholder="说点什么…" className="flex-1 px-3 py-2 rounded-lg bg-panel border border-edge text-sm text-slate-100 focus:border-god/50 outline-none" />
        <button disabled={!connected || !comment.trim()} onClick={sendComment} className="px-4 py-2 rounded-lg bg-god/15 border border-god/40 text-god/90 text-sm hover:bg-god/25 transition-colors">发送</button>
      </div>
    </div>
  );
}

/* 赠予/分享：从自己物品/技能/天赋里选一个 → 分享到房间聊天，或（物品）赠予某位在座成员 */
function ShareGift({ seats, mySeatId }: { seats: any[]; mySeatId: string | null }) {
  const items = useItems((s) => s.items);
  const skills = useCharacters((s) => s.characters['B1']?.skills || []);
  const traits = useCharacters((s) => s.characters['B1']?.traits || []);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'item' | 'skill' | 'talent'>('item');
  const [sel, setSel] = useState('');
  const [recipient, setRecipient] = useState('');
  const others = (seats || []).filter((s) => s.seatId !== mySeatId);
  const list: any[] = tab === 'item' ? items.filter(it => !isLoanItem(it)) : tab === 'skill' ? skills : traits;
  const selData = list.find((x) => (x.id || x.name) === sel) || null;

  const doShare = () => { if (selData) shareToRoom(tab, selData); };
  const doGift = () => {
    const it = items.find((x) => (x.id || x.name) === sel);
    const to = others.find((s) => s.seatId === recipient);
    if (it && !isLoanItem(it) && !isBoundScythe(it) && to) { giveItems(to.playerId, [it]); setSel(''); setRecipient(''); }
  };

  return (
    <div className="shrink-0 border-b border-edge">
      <button onClick={() => setOpen((v) => !v)} className="w-full px-5 py-2 text-left text-[12px] font-mono text-dim/70 hover:text-god/80 transition-colors">
        {open ? '▾' : '▸'} 🎁 赠予 / 📢 分享
      </button>
      {open && (
        <div className="px-5 pb-3 space-y-2">
          <div className="flex gap-1">
            {(['item', 'skill', 'talent'] as const).map((t) => (
              <button key={t} onClick={() => { setTab(t); setSel(''); }}
                className={`px-2.5 py-1 rounded-md text-[12px] border ${tab === t ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>
                {t === 'item' ? '物品' : t === 'skill' ? '技能' : '天赋'}
              </button>
            ))}
          </div>
          <select value={sel} onChange={(e) => setSel(e.target.value)} className="w-full px-2 py-1.5 rounded-lg bg-panel border border-edge text-sm text-slate-100 outline-none">
            <option value="">— 选择{tab === 'item' ? '物品' : tab === 'skill' ? '技能' : '天赋'} —</option>
            {list.map((x, i) => <option key={x.id || i} value={x.id || x.name}>{x.name}{x.quantity > 1 ? ` ×${x.quantity}` : ''}{x.gradeDesc ? ` · ${x.gradeDesc}` : x.level ? ` · ${x.level}` : ''}</option>)}
          </select>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={doShare} disabled={!selData} className="px-3 py-1.5 rounded-lg bg-god/15 border border-god/40 text-god/90 text-[13px] hover:bg-god/25 disabled:opacity-40 transition-colors">📢 分享到房间</button>
            {tab === 'item' && (isBoundScythe(selData) ? <span className="text-xs text-amber-300">{SCYTHE_LOCK}</span> :
              <>
                <select value={recipient} onChange={(e) => setRecipient(e.target.value)} className="px-2 py-1.5 rounded-lg bg-panel border border-edge text-[13px] text-slate-100 outline-none">
                  <option value="">— 赠予给 —</option>
                  {others.map((s) => <option key={s.seatId} value={s.seatId}>{s.name}</option>)}
                </select>
                <button onClick={doGift} disabled={!sel || !recipient} className="px-3 py-1.5 rounded-lg border border-amber-600/40 text-amber-300/80 text-[13px] hover:bg-amber-600/10 disabled:opacity-40 transition-colors">🎁 赠予</button>
              </>
            )}
          </div>
          {tab === 'item' && <div className="text-[11px] text-dim/40">赠予的物品会从你背包暂扣，对方收下才转移；拒收/超时自动退回。</div>}
        </div>
      )}
    </div>
  );
}

/* 副本 BOSS 立绘框：有图显图、无图回退 emoji；房主可 📷 导入(自动压缩)/✕ 清除。图存本机 raidImageStore(按 encId)，各客户端各自设、不碰版权素材。 */
function RaidBossFrame({ id, emoji, isHost }: { id: string; emoji: string; isHost: boolean }) {
  const img = useRaidImages((s) => s.images[id]);
  const fileRef = useRef<HTMLInputElement>(null);
  const onPick = async (e: any) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { const url = await fileToScaledDataUrl(f); useRaidImages.getState().setImage(id, url); } catch { /* */ }
    e.target.value = '';
  };
  return (
    <div className="relative shrink-0">
      <div className="w-11 h-11 rounded-lg border border-rose-500/30 bg-slate-900/60 overflow-hidden flex items-center justify-center">
        {img ? <img src={img} alt="" className="w-full h-full object-cover" /> : <span className="text-2xl">{emoji}</span>}
      </div>
      {isHost && (
        <>
          <button onClick={() => fileRef.current?.click()} title="导入立绘" className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-slate-800 border border-rose-500/40 text-[10px] flex items-center justify-center hover:bg-slate-700">📷</button>
          {img && <button onClick={() => useRaidImages.getState().clearImage(id)} title="清除立绘" className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-slate-800 border border-slate-600 text-[9px] text-slate-300 flex items-center justify-center hover:text-rose-300">✕</button>}
          <input ref={fileRef} type="file" accept="image/*" onChange={onPick} className="hidden" />
        </>
      )}
    </div>
  );
}

/* 组队讨伐：房主选难度→生成多阶段 BOSS→广播预览→开战；来宾看预览等开战。战斗本身复用联机战斗(CombatPanel)。 */
function RaidView({ st }: { st: RoomState }) {
  const isHost = st.role === 'host';
  const wait = battleWaitReason(st);
  const boss = st.raidBoss;
  const dungeon = st.raidDungeon;
  const myTier = usePlayer((s) => s.profile?.tier);
  const [diff, setDiff] = useState<RaidDifficulty>('normal');
  const [theme, setTheme] = useState('');
  const partySize = (st.seats?.length || 0) + 1;

  const gen = () => {
    const b = generateRaidBoss(diff, { partySize, partyTier: myTier });
    useMp.getState()._set({ raidBoss: b });
    mpClient.relay('raid_boss', b);   // 广播给来宾预览
  };
  const start = () => { if (boss) useMp.getState().handlers.onStartRaid?.(boss); };
  const genDungeon = (kind: string) => useMp.getState().handlers.onStartDungeon?.({ difficulty: diff, kind });
  const resetDungeon = () => { useMp.getState()._set({ raidDungeon: null }); mpClient.relay('raid_dungeon', null); };

  // ── 组队副本：巴卡尔攻坚战进度面板（多场战斗串联，自选顺序打三龙→解锁龙王） ──
  if (dungeon) {
    const dragonsLeft = dungeon.encounters.filter((e: any) => e.kind === 'dragon' && e.status !== 'cleared').length;
    const cleared = dungeon.stage === 'cleared';   // 本体击破即通关（侧目标可选·不计入）
    return (
      <div className="shrink-0 px-5 py-3 border-b border-edge bg-rose-950/10">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[13px] font-bold text-rose-200 truncate">🐉 {dungeon.name}</div>
          <span className="text-[11px] font-mono text-dim/60 shrink-0">【{dungeon.difficultyLabel}】</span>
        </div>
        <div className="mb-2">
          <div className="flex items-center justify-between text-[11px] mb-0.5">
            <span className="text-rose-300/80">🔥 {dungeon.dreadLabel || '恐惧之龙王槽'}（{dungeon.dreadMode === 'dot' ? '越满越痛·速清子目标' : '满则团灭·快通关'}）</span>
            <span className="font-mono text-rose-300/70">{Math.round(dungeon.dread || 0)}/{dungeon.dreadMax || 100}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-amber-500 to-rose-600 transition-all duration-300" style={{ width: `${Math.min(100, ((dungeon.dread || 0) / (dungeon.dreadMax || 100)) * 100)}%` }} />
          </div>
        </div>
        {cleared
          ? <div className="mb-2 py-1 rounded-lg bg-amber-600/15 border border-amber-500/40 text-center text-[13px] text-amber-200 font-bold">🏆 副本通关！</div>
          : <div className="mb-2 text-[11px] text-dim/50">子目标未灭时本体锁血（剩 {dragonsLeft} 个）。{dungeon.linear ? '须按顺序逐关开打。' : '自选顺序逐个开打。'}</div>}
        {st.room?.protocolVersion === 2 && <MpDungeonReady st={st} />}
        <div className="space-y-1.5">
          {dungeon.encounters.map((e: any, idx: number) => {
            const bloodLocked = e.kind === 'boss' && dragonsLeft > 0;
            const linearLocked = !!dungeon.linear && idx > 0 && dungeon.encounters.slice(0, idx).some((p: any) => p.status !== 'cleared');
            const locked = bloodLocked || linearLocked;
            const done = e.status === 'cleared';
            return (
              <div key={e.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${done ? 'border-emerald-600/30 bg-emerald-950/20' : e.kind === 'boss' ? 'border-rose-500/40 bg-rose-950/25' : 'border-edge bg-panel/40'}`}>
                <RaidBossFrame id={e.id} emoji={e.emoji} isHost={isHost} />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium text-slate-100 truncate">{e.name}{e.kind === 'boss' ? ' · 本体' : e.kind === 'side' ? ' · 可选' : ''}</div>
                  <div className="text-[11px] font-mono text-dim/50 truncate">{e.boss?.tier} · HP {Number(e.boss?.maxHp).toLocaleString()}{e.note ? ` · ${e.note}` : ''}</div>
                </div>
                {done ? <span className="text-[11px] text-emerald-300 font-medium shrink-0">✅ 已击破</span>
                  : locked ? <span className="text-[11px] text-dim/50 shrink-0">🔒 {bloodLocked ? '血锁' : '待解锁'}</span>
                  : isHost && st.room?.protocolVersion === 1
                    ? <button className="mp-light" disabled={!!battleWaitReason(st)} onClick={() => st.handlers.onStartDungeonEncounter?.(e.id)}>{e.kind === 'boss' ? '讨伐龙王' : '开打'}</button>
                  : isHost ? <MpDungeonTarget encId={e.id} />
                  : <span className="text-[11px] text-dim/50 shrink-0">待战</span>}
              </div>
            );
          })}
        </div>
        {isHost
          ? <div className="mt-2 flex justify-end"><button onClick={resetDungeon} className="text-[11px] text-dim/50 hover:text-rose-300 transition-colors">解散副本</button></div>
          : <div className="mt-2 text-[11px] text-dim/40 text-center">房主推进副本进度，你随房主战斗</div>}
      </div>
    );
  }

  return (
    <div className="shrink-0 px-5 py-3 border-b border-edge bg-rose-950/10">
      <div className="text-[12px] font-mono text-rose-300/70 mb-2">⚔ 组队讨伐</div>
      {boss ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-2xl">{boss.emoji}</span>
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-bold text-slate-100 truncate">{boss.name}</div>
              <div className="text-[11px] font-mono text-dim/60">{boss.tier} · 【{boss.difficultyLabel}】· {boss.phases?.length} 阶段 · HP {Number(boss.maxHp).toLocaleString()}</div>
            </div>
          </div>
          {boss.affixes?.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {boss.affixes.map((id: string) => { const a = affixById(id); return a ? <span key={id} title={a.desc} className="text-[11px] px-1.5 py-0.5 rounded border border-rose-600/40 text-rose-300/80">{a.emoji}{a.name}</span> : null; })}
            </div>
          )}
          <div className="text-[12px] text-dim/70 leading-relaxed">{boss.intro}</div>
        </div>
      ) : (
        <div className="text-[12px] text-dim/40 py-2 text-center">{isHost ? '选难度 → 生成 BOSS' : '等待房主生成 BOSS…'}</div>
      )}
      {isHost && (
        <div className="mt-2 space-y-2">
          <div className="flex gap-1">
            {RAID_DIFFS.map((d) => (
              <button key={d.id} onClick={() => setDiff(d.id)}
                className={`flex-1 px-1.5 py-1 rounded-md text-[12px] border ${diff === d.id ? 'bg-rose-600/20 border-rose-500/50 text-rose-200' : 'border-edge text-dim/70 hover:text-slate-200'}`}>{d.label}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <input value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="AI BOSS 主题(可选，如：堕落剑圣)"
              className="flex-1 px-2 py-1.5 rounded-lg bg-panel border border-edge text-[12px] text-slate-100 focus:border-rose-500/50 outline-none" />
            <button onClick={() => useMp.getState().handlers.onGenRaidBoss?.({ theme, difficulty: diff })}
              className="px-3 py-1.5 rounded-lg bg-fuchsia-600/20 border border-fuchsia-500/40 text-fuchsia-200 text-[13px] hover:bg-fuchsia-600/30 transition-colors">✨ AI 生成</button>
          </div>
          <div className="flex gap-2">
            <button onClick={gen} className="flex-1 px-3 py-1.5 rounded-lg bg-god/15 border border-god/40 text-god/90 text-[13px] hover:bg-god/25 transition-colors">{boss ? '↻ 重生(图鉴)' : '生成 BOSS(图鉴)'}</button>
            <button onClick={start} disabled={!boss || !!wait} title={wait} className="flex-1 px-3 py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/50 text-rose-200 text-[13px] hover:bg-rose-600/30 disabled:opacity-40 transition-colors">⚔ 开战</button>
          </div>
          <div className="text-[11px] text-dim/50 mb-0.5">开多场副本：</div>
          <div className="flex gap-1.5">
            <button onClick={() => genDungeon('bakal')} className="flex-1 px-2 py-1.5 rounded-lg bg-amber-600/15 border border-amber-500/40 text-amber-200 text-[12px] hover:bg-amber-600/25 transition-colors">🐉 巴卡尔</button>
            <button onClick={() => genDungeon('anton')} className="flex-1 px-2 py-1.5 rounded-lg bg-slate-600/20 border border-slate-400/40 text-slate-200 text-[12px] hover:bg-slate-600/30 transition-colors">🤖 安图恩</button>
            <button onClick={() => genDungeon('vykas')} className="flex-1 px-2 py-1.5 rounded-lg bg-pink-600/15 border border-pink-500/40 text-pink-200 text-[12px] hover:bg-pink-600/25 transition-colors">💋 比阿基斯</button>
          </div>
        </div>
      )}
    </div>
  );
}
