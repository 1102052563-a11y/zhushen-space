import StatusDot from './StatusDot';
import { VenueHeader } from './VenueHeader';
import { ServerPresence, SignalMap } from './ChatRoomSignal';
import {
  LuTrophy, LuSettings, LuLogOut, LuArrowLeft, LuMessageSquareText, LuImage, LuUsers,
  LuSend, LuSmile, LuSticker, LuShare2, LuImagePlus, LuImages, LuPencil, LuCheck,
  LuKeyRound, LuShieldCheck, LuMessageCirclePlus, LuRadio, LuArrowRight, LuX,
} from 'react-icons/lu';
import { FaDiscord } from 'react-icons/fa6';
import './ChatRoomPanel.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChatRoom } from '../store/chatRoomStore';
import { chatClient } from '../systems/chatClient';
import { REACTION_EMOJIS } from '../systems/chatEmoji';
import { setMpName } from '../systems/mpConfig';
import { useItems } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { useNpc, hasRealNpcName } from '../store/npcStore';
import { fileToScaledDataUrl } from '../store/raidImageStore';
import {
  discordLoggedIn, discordLogin, localLogin, fetchChatIdentity, fullLogout, chatUid, chatDisplayUid, chatName,
  chatBound, setChatBound, chatReady, chatToken, chatAvatarVer, chatDicebearSeed, updateChatProfile,
} from '../systems/chatIdentity';
import { EntityCard, EntityDetailModal, type EntityKind } from './EntityDetail';
import NpcCardPreview from './NpcCardPreview';
import { buildNpcCardSnapshot } from '../systems/npcCard';
import ChatAvatar from './ChatAvatar';
import { AutoMessageText } from './AutoText';
import EmojiPicker from './EmojiPicker';
import StickerPicker from './StickerPicker';
import { stickerSrc, loadStickerPacks, type StickerRef } from '../systems/chatStickers';
import { chatImageUrl, listPublicChatImages, uploadChatImage, IMAGE_CHANNEL } from '../systems/chatImages';
import { DICEBEAR_STYLES, parseDicebear } from '../systems/dicebearAvatar';
import { chatNameColor, setChatNameColor, chatBubble, setChatBubble, NAME_COLORS, BUBBLE_SKINS, bubbleCls } from '../systems/chatCosmetics';
import { presenceStats, type PresenceStats } from '../systems/presence';   // 当前在玩人数(按IP·含未登录) + 累计在线时长
import { PlaytimeBoard } from './PlaytimePanel';   // 🏆 游玩时长榜·并入聊天室 view

const EQUIP_CATS = new Set(['武器', '防具', '饰品', '法宝']);
const SHARE_TABS: { k: EntityKind; label: string }[] = [
  { k: 'skill', label: '技能' }, { k: 'talent', label: '天赋' }, { k: 'equip', label: '装备' }, { k: 'npc', label: 'NPC' },
];
// NPC 分享：带**完整面板**数据（六维/技能/天赋/称号/副职业/装备/储存/经历），让接收方看到和平时一样的大面板。
// 仅剥立绘(avatar)以控制聊天广播体积——结构化数据本身不大。
function leanNpc(n: any) {
  const snap = buildNpcCardSnapshot(n?.id);
  if (!snap) return { name: n?.name || '', avatar: '' };
  // 聊天广播进 120 条环形缓冲共一份 DO 存储，单条收敛体积：剥立绘 + 经历/储存适度封顶（仍足够"完整面板"）
  return { ...snap, avatar: '', items: (snap.items || []).slice(0, 40), deeds: (snap.deeds || []).slice(-25) };
}

/* 全局实时聊天室面板：所有在线玩家即时收发消息，与开房/进游戏解耦。
   进入需 Discord 登录 → 获得从 #1 起的专属顺序 UID（systems/chatIdentity.ts，复用云存档登录）。
   连接层 systems/chatClient.ts（带 chatToken），状态 store/chatRoomStore.ts，后端 ChatDO.js。 */

function nameColor(hue?: number) { return typeof hue === 'number' ? `hsl(${hue} 70% 72%)` : '#cbd5e1'; }
function parseUid(playerId?: string): number { return playerId && playerId.startsWith('chat:') ? (parseInt(playerId.slice(5), 10) || 0) : 0; }
function fmtTime(at: number) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function ChatRoomPanel({ onClose }: { onClose: () => void }) {
  const st = useChatRoom();
  // 当前在玩人数 + 累计在线时长：进面板即轮询（每 30s·只读·不登记自己·登记由 App 的在玩心跳负责）
  const [pres, setPres] = useState<PresenceStats | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => { void presenceStats().then((p) => { if (alive && p) setPres(p); }); };
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // ── 门禁（Discord 登录 + 起名 + UID）──
  const entered = st.entered;   // 会话级：是否已进入(连过)——由 chatClient/后台连接驱动
  const [loggedIn, setLoggedIn] = useState(() => discordLoggedIn());
  const [uid, setUid] = useState(() => chatUid());
  const [dispUid, setDispUid] = useState(() => chatDisplayUid());   // 显示号(自定义靓号·缺省=内部 uid)
  const [customUidInput, setCustomUidInput] = useState(() => String(chatDisplayUid() || ''));
  const [busy, setBusy] = useState(false);
  const [gateErr, setGateErr] = useState('');
  const [name, setName] = useState(() => chatName() || '道友');
  const [bindConfirm, setBindConfirm] = useState(false);   // 进入后弹「绑定到此存档？」
  const bindAskedRef = useRef(false);                       // 本会话只问一次

  // ── 个人设置（头像/改名）──
  const [view, setView] = useState<'chat' | 'settings' | 'playtime'>('chat');
  const [profBusy, setProfBusy] = useState(false);
  const [profMsg, setProfMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [dbStyle, setDbStyle] = useState(() => parseDicebear(chatDicebearSeed()).style);          // DiceBear 样式
  const [dbSeed, setDbSeed] = useState(() => parseDicebear(chatDicebearSeed()).seed || ('p' + (chatUid() || 1)));   // DiceBear 预览种子
  const myAvv = st.me?.avv ?? chatAvatarVer();
  const avvOf = (pid?: string): number => {
    if (!pid) return 0;
    if (pid === st.me?.playerId) return st.me?.avv ?? chatAvatarVer();
    return st.roster.find((r) => r.playerId === pid)?.avv ?? 0;
  };
  // 名牌颜色（他人可见）+ 气泡皮肤（本地）
  const [bubble, setBubble] = useState(() => chatBubble());
  const ncOf = (pid?: string): string => {
    if (!pid) return '';
    if (pid === st.me?.playerId) return st.me?.nc || chatNameColor();
    return st.roster.find((r) => r.playerId === pid)?.nc || '';
  };
  const pickNameColor = (c: string) => {
    setChatNameColor(c);
    setProfMsg(c ? '✓ 名牌颜色已更新' : '✓ 已恢复默认颜色');
    chatClient.connect(chatName() || name, chatToken(), chan);   // 重连把新名牌色广播给在场所有人
  };
  const pickBubble = (id: string) => { setChatBubble(id); setBubble(id); };
  // 头像来源：DiceBear 种子（他人可见，随 roster 广播）
  const myDs = st.me?.ds || chatDicebearSeed();
  const dsOf = (pid?: string): string => {
    if (!pid) return '';
    if (pid === st.me?.playerId) return st.me?.ds || chatDicebearSeed();
    return st.roster.find((r) => r.playerId === pid)?.ds || '';
  };
  // 显示号(自定义靓号)：自己用 dispUid、他人从名单取 du，缺省回退内部 uid（头像仍按内部 uid，互不影响）
  const duOf = (pid?: string): number => {
    if (!pid) return 0;
    if (pid === st.me?.playerId) return st.me?.du || dispUid || parseUid(pid);
    return st.roster.find((r) => r.playerId === pid)?.du || parseUid(pid);
  };
  const duTag = (pid?: string): string => { const n = duOf(pid); return n ? '#' + n : ''; };
  const avatarMode: 'pal' | 'upload' | 'dicebear' = myDs ? 'dicebear' : (myAvv > 0 ? 'upload' : 'pal');

  // ── 聊天态 ──
  const [editingName, setEditingName] = useState(false);
  const [draft, setDraft] = useState('');
  const [showRoster, setShowRoster] = useState(true);
  const [mobileRoster, setMobileRoster] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);

  // ── 分享（技能/天赋/装备/NPC）──
  const skills = useCharacters((s) => s.characters['B1']?.skills || []);
  const traits = useCharacters((s) => s.characters['B1']?.traits || []);
  const allItems = useItems((s) => s.items);
  const npcRecords = useNpc((s) => s.npcs);
  const equips = useMemo(() => (allItems || []).filter((it: any) => EQUIP_CATS.has(String(it.category || ''))), [allItems]);
  const npcs = useMemo(() => Object.values(npcRecords || {}).filter((n: any) => hasRealNpcName(n)), [npcRecords]);
  const [tray, setTray] = useState<'share' | 'emoji' | 'sticker' | 'pool' | null>(null);
  // ── 图片分享频道（🖼·公共图片区）──
  const [chan, setChan] = useState(() => chatClient.channel());
  const [pool, setPool] = useState<{ hash: string; name?: string }[]>([]);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgLightbox, setImgLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const imgFileRef = useRef<HTMLInputElement>(null);
  const switchChannel = (ch: string) => {
    setMobileRoster(false);
    if (ch === chan) return;
    setChan(ch); setTray(null); setReactingId(null);
    chatClient.connect(chatName() || name, chatToken(), ch);   // 重连该频道；hello 会整体换成频道自己的 backlog
    atBottomRef.current = true;
  };
  const togglePool = async () => {
    if (tray === 'pool') { setTray(null); return; }
    setTray('pool');
    setPool(await listPublicChatImages());
  };
  const flashChatError = (msg: string) => {
    useChatRoom.getState()._set({ error: msg });
    setTimeout(() => { if (useChatRoom.getState().error === msg) useChatRoom.getState()._set({ error: null }); }, 4000);
  };
  const onImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (imgFileRef.current) imgFileRef.current.value = '';
    if (!f || imgBusy) return;
    setImgBusy(true);
    try {
      const dataUrl = await fileToScaledDataUrl(f, 1600);
      const cap = draft.replace(/\s+/g, ' ').trim().slice(0, 120);
      const up = await uploadChatImage(dataUrl, cap || f.name.replace(/\.[^.]+$/, '') || '图片');
      chatClient.image({ hash: up.hash, ...(up.w ? { w: up.w } : {}), ...(up.h ? { h: up.h } : {}), ...(cap ? { caption: cap } : {}) });
      setDraft(''); atBottomRef.current = true;
    } catch (err: any) { flashChatError(err?.message || '图片上传失败'); }
    setImgBusy(false);
  };
  const [, setStickersV] = useState(0);   // 文件夹直投的表情包 manifest 异步加载完后，bump 一下让消息流里的贴纸重新解析
  const sendSticker = (ref: StickerRef) => {
    chatClient.sticker(ref);   // 内置/文件={pack,id}；云端上传={hash}。sendRaw 自身在未连接时是 no-op
    setTray(null);
    atBottomRef.current = true;
  };
  const [shareTab, setShareTab] = useState<EntityKind>('skill');
  const [shareSel, setShareSel] = useState('');
  const [detail, setDetail] = useState<{ kind: EntityKind; data: any } | null>(null);
  const [reactingId, setReactingId] = useState<string | null>(null);   // 哪条消息正在选回应表情

  const shareList: any[] = shareTab === 'skill' ? skills : shareTab === 'talent' ? traits : shareTab === 'npc' ? npcs : equips;
  const shareData = shareList.find((x) => (x.id || x.name) === shareSel) || null;
  const doShare = () => {
    if (!shareData) return;
    chatClient.share(shareTab, shareTab === 'npc' ? leanNpc(shareData) : shareData);
    setTray(null); setShareSel('');
    atBottomRef.current = true;
  };

  // 进场：标记面板打开 + 清未读；已登录则预取 UID；已绑定则兜底确保连接（后台没连上时）。
  // 离场：仅标记关闭——不断连、不清消息（老消息保留，关闭期间新消息走未读红点）。
  useEffect(() => {
    useChatRoom.getState()._set({ open: true, unread: 0 });
    try { localStorage.removeItem('drpg-chat-mutes'); } catch { /* 屏蔽功能已移除：清掉旧屏蔽名单，让之前误屏蔽全员的人自动恢复 */ }
    loadStickerPacks().then(() => setStickersV((v) => v + 1));   // 拉文件夹直投的表情包，加载完重渲染让消息流里的贴纸出图
    if (discordLoggedIn()) {
      setLoggedIn(true);
      if (chatName()) setName(chatName());
      if (chatBound() && chatReady() && !useChatRoom.getState().entered) {
        chatClient.ensureConnected(chatName() || '道友', chatToken());
      }
      fetchChatIdentity().then((id) => { setUid(id.uid); setDispUid(id.displayUid ?? id.uid); setCustomUidInput(String(id.displayUid ?? id.uid)); }).catch(() => {});
    }
    return () => { useChatRoom.getState()._set({ open: false }); };

  }, []);

  // 新消息自动滚到底（仅当本来贴底）
  useEffect(() => {
    const el = listRef.current;
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [st.messages, view, mobileRoster]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  const connected = st.status === 'connected';

  // ── 门禁动作 ──
  const doLogin = async () => {
    setBusy(true); setGateErr('');
    try {
      await discordLogin();
      setLoggedIn(true);
      try { const id = await fetchChatIdentity(); setUid(id.uid); setDispUid(id.displayUid ?? id.uid); setCustomUidInput(String(id.displayUid ?? id.uid)); if (!name.trim() || name === '道友') setName(id.name || name); } catch { /* */ }
    } catch (e: any) { setGateErr(e?.message || '登录失败'); }
    setBusy(false);
  };
  // 免 Discord 的本地登录（受限网络）：换取会话后照常拉专属 UID，流程与 Discord 登录一致
  const doLocalLogin = async () => {
    setBusy(true); setGateErr('');
    try {
      await localLogin(name);
      setLoggedIn(true);
      try { const id = await fetchChatIdentity(); setUid(id.uid); setDispUid(id.displayUid ?? id.uid); setCustomUidInput(String(id.displayUid ?? id.uid)); if (!name.trim() || name === '道友') setName(id.name || name); } catch { /* */ }
    } catch (e: any) { setGateErr(e?.message || '本地登录失败'); }
    setBusy(false);
  };
  const doEnter = async () => {
    const n = (name || '').trim() || '道友';
    setBusy(true); setGateErr('');
    try {
      const id = await fetchChatIdentity(n);
      setUid(id.uid); setDispUid(id.displayUid ?? id.uid); setCustomUidInput(String(id.displayUid ?? id.uid)); setMpName(n);
      setChan('lobby');
      chatClient.connect(n, id.chatToken);   // entered 由 hello 置真 → 面板转聊天
      if (!chatBound() && !bindAskedRef.current) { bindAskedRef.current = true; setBindConfirm(true); }   // 进入后弹一次绑定确认
    } catch (e: any) { setGateErr(e?.message || '进入失败'); }
    setBusy(false);
  };
  const confirmBind = (yes: boolean) => { if (yes) setChatBound(true); setBindConfirm(false); };
  const doLogout = () => { chatClient.leave(); fullLogout(); setLoggedIn(false); setUid(0); setDispUid(0); setCustomUidInput(''); setGateErr(''); };
  const doExit = () => { chatClient.leave(); setChatBound(false); setView('chat'); setTray(null); setMobileRoster(false); };   // 退出：断开+解绑→回门禁（保留 Discord 登录）

  // ── 聊天动作 ──
  const send = () => {
    const t = draft.trim();
    if (!t || !connected) return;
    if (chatClient.send(t)) { setDraft(''); atBottomRef.current = true; }
  };
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  const applyName = () => {
    const n = (name || '').trim() || '道友';
    setName(n); setMpName(n); chatClient.rename(n); setEditingName(false);
    fetchChatIdentity(n).catch(() => {});   // 同步改名到 D1（不阻塞）
  };

  // ── 个人设置动作 ──
  const onAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    setProfBusy(true); setProfMsg('');
    try {
      const dataUrl = await fileToScaledDataUrl(f, 96);
      const id = await updateChatProfile({ avatar: dataUrl });
      chatClient.connect(chatName() || name, id.chatToken, chan);   // 重连把新头像版本广播给在场所有人（自己也即时更新）
      setProfMsg('✓ 头像已更新');
    } catch (err: any) { setProfMsg(err?.message || '头像上传失败'); }
    setProfBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  };
  const onChangeName = async () => {
    const n = (name || '').trim() || '道友';
    setProfBusy(true); setProfMsg('');
    try {
      const id = await updateChatProfile({ name: n });
      setName(id.name);
      if (id.nameLocked) { setProfMsg('⚠ ' + (id.nameLockMsg || '昵称暂时无法更改')); }
      else { setMpName(id.name); chatClient.rename(id.name); setProfMsg('✓ 昵称已更新'); }
    } catch (err: any) { setProfMsg(err?.message || '改名失败'); }
    setProfBusy(false);
  };
  const onChangeUid = async () => {
    const want = parseInt((customUidInput || '').replace(/\D/g, ''), 10) || 0;
    if (!want) { setProfMsg('⚠ 请输入有效编号（纯数字）'); return; }
    setProfBusy(true); setProfMsg('');
    try {
      const id = await updateChatProfile({ customUid: want });
      if (id.uidLocked) { setProfMsg('⚠ ' + (id.uidLockMsg || 'UID 暂时无法更改')); }
      else if (want !== id.uid && id.customUid !== want) {   // 后端没把自定义号应用上 → 多半 worker 还没部署最新版（旧 /api/chat/me 忽略 customUid，返回原 uid）
        setProfMsg('⚠ 没生效：后端还没更新（请在 multiplayer-worker 里跑 npm run deploy 部署）');
      } else {
        const du = id.displayUid ?? id.uid;
        setDispUid(du); setCustomUidInput(String(du));
        chatClient.connect(chatName() || name, id.chatToken, chan);   // 重连：把新显示号(令牌里的 du)广播给在场所有人
        setProfMsg('✓ 编号已更新为 #' + du);
      }
    } catch (err: any) { setProfMsg(err?.message || '更改失败'); }
    setProfBusy(false);
  };
  // 头像来源切换（DiceBear / 像素动物），切完重连广播给在场所有人
  const applyDicebear = async (seed: string) => {
    setProfBusy(true); setProfMsg('');
    try { const id = await updateChatProfile({ dicebearSeed: seed }); chatClient.connect(chatName() || name, id.chatToken, chan); setProfMsg('✓ 已用 DiceBear 头像'); }
    catch (err: any) { setProfMsg(err?.message || '切换失败'); }
    setProfBusy(false);
  };
  const rerollDicebear = () => setDbSeed('p' + (uid || 1) + '-' + Math.random().toString(36).slice(2, 7));
  const usesPixelPal = async () => {
    setProfBusy(true); setProfMsg('');
    try { const id = await updateChatProfile({ avatarMode: 'pal' }); chatClient.connect(chatName() || name, id.chatToken, chan); setProfMsg('✓ 已切回像素动物'); }
    catch (err: any) { setProfMsg(err?.message || '切换失败'); }
    setProfBusy(false);
  };

  const connectedName = st.me?.name || name.trim() || '道友';
  const statusText = st.status === 'connecting' ? '连接中…' : !entered ? '未进入'
    : connected ? `${st.roster.length} 人在线` : st.status === 'closed' ? '已断开' : '未连接';
  const gate = !entered && view !== 'playtime';
  const pictures = chan === IMAGE_CHANNEL;
  const returning = () => setView('chat');
  const identityNumber = dispUid || uid || duOf(st.me?.playerId);

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 flex items-center justify-center" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="ChatRoom" role="dialog" aria-modal="true" aria-label="聊天室"
        className={`venue venue-chat flex flex-col overflow-hidden ${gate ? 'cr-entry' : 'cr-room'}`}>
        <VenueHeader id="chatRoom" title="聊天室" onClose={onClose} subtitle={
          <><StatusDot status={st.status} /> {statusText}{entered && !!identityNumber && ` · #${identityNumber}`}</>
        }>
          <button className="cr-nav" aria-label="游玩时长榜" title="游玩时长榜" aria-pressed={view === 'playtime'}
            onClick={() => setView(v => v === 'playtime' ? 'chat' : 'playtime')}>
            <LuTrophy/><span>时长榜</span>
          </button>
          {entered && <>
            <button className="cr-nav" aria-label="个人设置" title="个人设置" aria-pressed={view === 'settings'}
              onClick={() => setView(v => v === 'settings' ? 'chat' : 'settings')}>
              <LuSettings/><span>个人设置</span>
            </button>
            <button className="cr-nav cr-exit" aria-label="退出聊天室" title="断开连接并停止自动进入，保留登录状态" onClick={doExit}>
              <LuLogOut/><span>退出</span>
            </button>
          </>}
        </VenueHeader>

        {view === 'playtime' ? (
          <div className="flex-1 flex flex-col overflow-hidden">
            <button className="cr-back" onClick={returning}><LuArrowLeft/> 返回聊天室</button>
            <PlaytimeBoard />
          </div>
        ) : !entered ? (
          <div className="cr-gate">
            <section className="cr-station">
              <SignalMap/>
              {pres ? <ServerPresence stats={pres}/> : (
                <div className="cr-station-caption"><LuRadio/> 全服公共频道</div>
              )}
            </section>
            <section className="cr-login">
              {!loggedIn ? <>
                <h3>进入聊天室</h3>
                <p>登录后获取专属编号，与其他契约者实时交流，分享装备和图片。</p>
                <button className="cr-primary" onClick={doLogin} disabled={busy}>
                  <FaDiscord/> 用 Discord 登录
                </button>
                <button className="cr-local" onClick={doLocalLogin} disabled={busy}>
                  <LuKeyRound/> 本地登录（免 Discord）
                </button>
                <div className="cr-backup"><LuShieldCheck/><span>使用本地登录后，请到「存档」页备份身份码。丢失后无法找回账号。</span></div>
              </> : <>
                <h3>{uid > 0 ? <>专属编号 <b>#{dispUid || uid}</b></> : '正在分配编号…'}</h3>
                <label htmlFor="cr-nickname">聊天昵称</label>
                <input id="cr-nickname" value={name} onChange={e => setName(e.target.value.slice(0, 24))}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy && name.trim()) void doEnter(); }}
                  placeholder="输入昵称" autoFocus/>
                <button className="cr-primary" onClick={doEnter} disabled={busy || !name.trim()}>
                  {busy ? '进入中…' : '进入聊天室'} <LuArrowRight/>
                </button>
                <button className="cr-logout" onClick={doLogout} disabled={busy}>退出登录</button>
              </>}
              {!loggedIn && busy && <div role="status">登录中…</div>}
              {(gateErr || st.error) && <div role="alert">{gateErr || st.error}</div>}
            </section>
          </div>
        ) : view === 'settings' ? (
          <>
            <button className="cr-back" onClick={returning}><LuArrowLeft/> 返回聊天</button>
            <div className="cr-profile">
              <div className="cr-profile-id">
                <ChatAvatar uid={uid} avv={myAvv} ds={myDs} size={56} ring="#5fd3bc" />
                <div>
                  <div className="text-sm font-bold text-slate-100">{connectedName} <span className="font-mono text-god text-xs">#{identityNumber}</span></div>
                  <div className="text-[11px] text-dim/50">个人设置 · 头像与显示身份</div>
                </div>
              </div>

              <div className="cr-field space-y-2">
                <div className="text-[12px] font-semibold text-slate-200">头像来源 <span className="text-[10px] text-dim/40 font-normal">· 聊天里其他人也能看到</span></div>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onAvatarFile} />
                <div className="flex flex-wrap gap-1.5">
                  <button onClick={usesPixelPal} disabled={profBusy} className={`px-2.5 py-1 rounded-lg text-[12px] border transition-colors ${avatarMode === 'pal' ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>像素动物</button>
                  <button onClick={() => { if (avatarMode !== 'dicebear') applyDicebear(`${dbStyle}~${dbSeed}`); }} disabled={profBusy} className={`px-2.5 py-1 rounded-lg text-[12px] border transition-colors ${avatarMode === 'dicebear' ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>DiceBear</button>
                  <button onClick={() => fileRef.current?.click()} disabled={profBusy} className={`px-2.5 py-1 rounded-lg text-[12px] border transition-colors ${avatarMode === 'upload' ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>上传</button>
                </div>
                {avatarMode === 'dicebear' && (
                  <div className="space-y-2 pt-0.5">
                    <div className="flex flex-wrap gap-1.5">
                      {DICEBEAR_STYLES.map((s) => (
                        <button key={s.id} onClick={() => setDbStyle(s.id)} title={s.label}
                          className={`flex flex-col items-center gap-0.5 p-1 rounded-lg border transition-colors ${dbStyle === s.id ? 'border-god/50 bg-god/10' : 'border-edge hover:bg-panel2'}`}>
                          <ChatAvatar uid={uid} avv={0} ds={`${s.id}~${dbSeed}`} size={28} />
                          <span className="text-[9px] text-dim/55">{s.label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <ChatAvatar uid={uid} avv={0} ds={`${dbStyle}~${dbSeed}`} size={40} ring="#5fd3bc" />
                      <button onClick={rerollDicebear} className="px-2.5 py-1 rounded-lg text-[12px] border border-edge text-dim/70 hover:text-slate-200 transition-colors">换一个</button>
                      <button onClick={() => applyDicebear(`${dbStyle}~${dbSeed}`)} disabled={profBusy} className="px-2.5 py-1 rounded-lg text-[12px] bg-god/15 border border-god/40 text-god/90 hover:bg-god/25 disabled:opacity-40 transition-colors">用这个</button>
                    </div>
                  </div>
                )}
                <div className="text-[11px] text-dim/40 leading-relaxed">DiceBear 开源头像：多数 CC0；fun-emoji 为 CC-BY（作者 Davis Uche）。按样式+种子在本地生成、无外部请求。</div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-slate-200">昵称 <span className="text-[10px] text-amber-400/70 font-normal">· 每 2 天可修改一次</span></div>
                <div className="flex items-center gap-2 max-w-sm">
                  <input aria-label="昵称" value={name} onChange={(e) => setName(e.target.value.slice(0, 24))} className="flex-1 bg-void border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-god/40" />
                  <button onClick={onChangeName} disabled={profBusy} className="px-3 py-1.5 rounded-lg text-[13px] bg-god/15 border border-god/40 text-god/90 hover:bg-god/25 disabled:opacity-40 transition-colors">{profBusy ? '…' : '更改'}</button>
                </div>
              </div>

              {/* 自定义编号（靓号·全局唯一·2 天冷却）*/}
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-slate-200">自定义编号 <span className="text-[10px] text-amber-400/70 font-normal">· 每 2 天可修改一次</span></div>
                <div className="flex items-center gap-2 max-w-sm">
                  <span className="text-god font-mono text-sm">#</span>
                  <input aria-label="自定义编号" value={customUidInput} onChange={(e) => setCustomUidInput(e.target.value.replace(/\D/g, '').slice(0, 7))} inputMode="numeric" placeholder="纯数字编号" className="flex-1 bg-void border border-edge rounded-lg px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-god/40" />
                  <button onClick={onChangeUid} disabled={profBusy} className="px-3 py-1.5 rounded-lg text-[13px] bg-god/15 border border-god/40 text-god/90 hover:bg-god/25 disabled:opacity-40 transition-colors">{profBusy ? '…' : '更改'}</button>
                </div>
                <div className="text-[10px] text-dim/40">选择未被占用的编号。更改仅影响显示，不影响账号身份。</div>
              </div>

              {/* 名牌颜色（他人可见）*/}
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-slate-200">名牌颜色 <span className="text-[10px] text-dim/40 font-normal">· 你名字的颜色，聊天里其他人也能看到</span></div>
                <div className="flex flex-wrap gap-1.5">
                  <button onClick={() => pickNameColor('')} title="默认（按编号配色）" className={`w-8 h-8 rounded-md border text-[10px] flex items-center justify-center ${!(st.me?.nc || chatNameColor()) ? 'border-god text-god' : 'border-edge text-dim/50'}`}>默</button>
                  {NAME_COLORS.map((c) => {
                    const cur = (st.me?.nc || chatNameColor()) === c;
                    return <button key={c} onClick={() => pickNameColor(c)} title={c} className={`w-8 h-8 rounded-md border-2 transition-transform hover:scale-110 ${cur ? 'border-white' : 'border-transparent'}`} style={{ background: c }} />;
                  })}
                </div>
              </div>

              {/* 气泡皮肤（本地视图）*/}
              <div className="space-y-1.5">
                <div className="text-[12px] font-semibold text-slate-200">气泡皮肤 <span className="text-[10px] text-dim/40 font-normal">· 你看到的消息气泡样式（仅本地）</span></div>
                <div className="flex flex-wrap gap-1.5">
                  {BUBBLE_SKINS.map((b) => (
                    <button key={b.id} onClick={() => pickBubble(b.id)} className={`px-2.5 py-1 rounded-lg text-[12px] border transition-colors ${bubble === b.id ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>{b.label}</button>
                  ))}
                </div>
              </div>

              {profMsg && <div role="status">{profMsg}</div>}

              <div className="cr-license">名牌配色取自开源 Open Color（MIT）。</div>
            </div>
          </>
        ) : (
          <div className="cr-live" data-mobile-roster={mobileRoster}>
            <nav className="cr-channels" aria-label="聊天频道">
              <button aria-pressed={!pictures} onClick={() => switchChannel('lobby')}><LuMessageSquareText/>闲聊</button>
              <button aria-pressed={pictures} onClick={() => switchChannel(IMAGE_CHANNEL)}><LuImage/>图片分享</button>
              <button className="cr-roster-toggle" onClick={() => setShowRoster(v => !v)} aria-expanded={showRoster} aria-controls="cr-roster">
                <LuUsers/>{showRoster ? '隐藏名单' : '在线名单'}
              </button>
              <button className="cr-roster-mobile" onClick={() => setMobileRoster(v => !v)} aria-expanded={mobileRoster} aria-controls="cr-roster">
                {mobileRoster ? <><LuArrowLeft/>返回</> : <><LuUsers/>在线 {st.roster.length}</>}
              </button>
            </nav>
            <div className="cr-conversation">
              {pictures && <div className="cr-notice">图片公开可见，请仅上传有权分享的内容。</div>}
              <div ref={listRef} onScroll={onScroll} className="cr-feed" role="log" aria-label="聊天消息">
                {!st.messages.length && (
                  <div className="cr-quiet">
                    {pictures ? <LuImages/> : <LuMessageSquareText/>}
                    {connected ? pictures ? '还没有图片，分享第一张吧' : '还没有消息，打个招呼吧' : statusText}
                  </div>
                )}
                {st.messages.map(m => {
                  if (m.system) return <div key={m.id} className="cr-system">{m.system}</div>;
                  const mine = m.playerId === st.me?.playerId && !!m.playerId;
                  const nc = ncOf(m.playerId) || nameColor(m.hue);
                  const reactions = Object.entries(m.reactions || {}).filter(([, people]) => people.length);
                  const picking = reactingId === m.id;
                  const imageSrc = m.image ? chatImageUrl(m.image.hash) : '';
                  const sticker = m.sticker && stickerSrc(m.sticker);
                  return (
                    <article key={m.id} className="cr-message" data-mine={mine}>
                      <ChatAvatar uid={parseUid(m.playerId)} avv={avvOf(m.playerId)} ds={dsOf(m.playerId)} size={34} ring={nc} />
                      <div className="cr-payload">
                        <div className="cr-meta">
                          <strong style={{ color: nc }}>{m.name}{mine && ' (你)'}</strong>
                          <span>{duTag(m.playerId)}</span>
                          <time>{fmtTime(m.at)}</time>
                          <button title="添加表情回应" aria-label="添加表情回应" aria-expanded={picking}
                            onClick={() => setReactingId(picking ? null : m.id)}><LuMessageCirclePlus/></button>
                        </div>
                        {m.image ? (
                          <figure>
                            <button onClick={() => setImgLightbox({ src: imageSrc, caption: m.image?.caption })}>
                              <img src={imageSrc} alt={m.image.caption || '分享图片'} loading="lazy" draggable={false} />
                            </button>
                            {m.image.caption && <figcaption>{m.image.caption}</figcaption>}
                          </figure>
                        ) : m.sticker ? (
                          sticker ? <img src={sticker} alt="贴纸" loading="lazy" className="cr-sticker" draggable={false} /> : '[表情包]'
                        ) : m.share ? (
                          <div className="cr-card">
                            <EntityCard kind={m.share.kind as EntityKind} data={m.share.data}
                              onOpen={() => setDetail({ kind: m.share!.kind as EntityKind, data: m.share!.data })} mt />
                          </div>
                        ) : (
                          <div className={`cr-text ${bubbleCls(bubble) || 'cr-default'}`}><AutoMessageText text={m.text} /></div>
                        )}
                        {(reactions.length > 0 || picking) && (
                          <div className="cr-reactions">
                            {reactions.map(([emoji, people]) => (
                              <button key={emoji} aria-pressed={!!st.me && people.includes(st.me.playerId)}
                                onClick={() => chatClient.react(m.id, emoji)}>{emoji} {people.length}</button>
                            ))}
                            {picking && <div>
                              {REACTION_EMOJIS.map(emoji =>
                                <button key={emoji} onClick={() => { chatClient.react(m.id, emoji); setReactingId(null); }}>{emoji}</button>
                              )}
                            </div>}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="cr-compose">
                {tray === 'emoji' && <EmojiPicker onPick={(e) => setDraft((d) => (d + e).slice(0, 500))} onClose={() => setTray(null)} />}
                {tray === 'sticker' && <StickerPicker onPick={sendSticker} onClose={() => setTray(null)} />}
                {tray === 'pool' && (
                  <div className="cr-drawer space-y-1.5">
                    <div className="text-[11px] font-mono text-dim/50">公共图池 · 大家上传过的图（{pool.length}）· 点一张直接发到频道</div>
                    {pool.length === 0 && <div className="text-[11px] text-dim/40 py-2 text-center">还没有图片，点「上传图片」分享第一张</div>}
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                      {pool.map((it) => (
                        <button key={it.hash} onClick={() => { chatClient.image({ hash: it.hash, ...(it.name ? { caption: it.name } : {}) }); setTray(null); atBottomRef.current = true; }}
                          title={it.name || '发送这张图片'} className="h-16 rounded-lg overflow-hidden border border-edge hover:border-god/40 bg-panel/40 transition-colors">
                          <img src={chatImageUrl(it.hash)} alt={it.name || ''} loading="lazy" className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {imgLightbox && (
                  <div data-sheet-veil="" className="fixed inset-0 z-[80] bg-black/85 flex items-center justify-center p-4 cursor-zoom-out" onClick={() => setImgLightbox(null)}>
                    <div data-sheet="ChatRoom" className="max-w-4xl max-h-full flex flex-col items-center gap-2" role="dialog" aria-label="查看图片">
                      <button className="absolute top-4 right-4" data-sheet-close="" aria-label="关闭图片"><LuX/></button>
                      <img src={imgLightbox.src} alt="" className="max-h-[82vh] max-w-full object-contain rounded" />
                      {imgLightbox.caption && <div className="text-[13px] text-slate-200">{imgLightbox.caption}</div>}
                    </div>
                  </div>
                )}
                {tray === 'share' && (
                  <div className="cr-drawer space-y-2">
                    <div className="flex gap-1 flex-wrap">
                      {SHARE_TABS.map((t) => (
                        <button key={t.k} onClick={() => { setShareTab(t.k); setShareSel(''); }}
                          className={`px-2.5 py-1 rounded-md text-[12px] border ${shareTab === t.k ? 'bg-god/15 border-god/40 text-god/90' : 'border-edge text-dim/70 hover:text-slate-200'}`}>{t.label}</button>
                      ))}
                    </div>
                    <select aria-label="分享内容" value={shareSel} onChange={(e) => setShareSel(e.target.value)} className="w-full px-2 py-1.5 rounded-lg bg-panel border border-edge text-sm text-slate-100 outline-none focus:border-god/40">
                      <option value="">— 选择{SHARE_TABS.find((t) => t.k === shareTab)?.label} —</option>
                      {shareList.map((x, i) => <option key={x.id || i} value={x.id || x.name}>{x.name}{x.gradeDesc ? ` · ${x.gradeDesc}` : x.rarity ? ` · ${x.rarity}` : x.bioStrength ? ` · ${x.bioStrength}` : x.realm ? ` · ${String(x.realm).split(/[|｜]/)[0]}` : x.level ? ` · ${x.level}` : ''}</option>)}
                    </select>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-dim/40">{shareList.length === 0 ? `你还没有可分享的${SHARE_TABS.find((t) => t.k === shareTab)?.label}` : ''}</span>
                      <button onClick={doShare} disabled={!shareData} className="shrink-0 px-3 py-1.5 rounded-lg bg-god/15 border border-god/40 text-god/90 text-[13px] hover:bg-god/25 disabled:opacity-40 transition-colors">分享到聊天室</button>
                    </div>
                  </div>
                )}
                {st.error && <div role="alert">{st.error}</div>}
                <div className="cr-tools">
                  <button onClick={() => setTray(tray === 'emoji' ? null : 'emoji')}
                    disabled={!connected} aria-pressed={tray === 'emoji'} aria-label="表情" title="表情"><LuSmile/></button>
                  <button onClick={() => setTray(tray === 'sticker' ? null : 'sticker')}
                    disabled={!connected} aria-pressed={tray === 'sticker'} aria-label="表情包" title="表情包"><LuSticker/></button>
                  <button onClick={() => setTray(tray === 'share' ? null : 'share')}
                    disabled={!connected} aria-pressed={tray === 'share'} aria-label="分享卡片" title="分享技能、天赋、装备或 NPC"><LuShare2/><span>分享卡片</span></button>
                  {pictures && <>
                    <button onClick={() => imgFileRef.current?.click()} disabled={!connected || imgBusy}
                      title="上传图片并发送，输入框文字作为图片说明" aria-label="上传图片"><LuImagePlus/><span>{imgBusy ? '上传中' : '上传图片'}</span></button>
                    <button onClick={() => void togglePool()} disabled={!connected} aria-pressed={tray === 'pool'}
                      title="公共图池" aria-label="公共图池"><LuImages/><span>公共图池</span></button>
                    <input ref={imgFileRef} type="file" accept="image/*" hidden onChange={e => void onImageFile(e)}/>
                  </>}
                  <div className="cr-author">
                    {editingName ? <>
                      <input value={name} onChange={e => setName(e.target.value.slice(0, 24))}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) applyName(); }}
                        aria-label="发言昵称" autoFocus />
                      <button onClick={applyName} aria-label="确认昵称"><LuCheck/></button>
                    </> : (
                      <button onClick={() => setEditingName(true)} aria-label="编辑发言昵称" title="编辑发言昵称">
                        <span>{connectedName}</span><LuPencil/>
                      </button>
                    )}
                  </div>
                </div>
                <div className="cr-input">
                  <textarea value={draft} onChange={e => setDraft(e.target.value.slice(0, 500))} onKeyDown={onKey} rows={1}
                    aria-label="聊天消息" title="Enter 发送，Shift+Enter 换行"
                    placeholder={connected ? (pictures ? imgBusy ? '图片上传中…' : '消息或图片说明…' : '说点什么…') : statusText}
                    disabled={!connected}/>
                  <span>{draft.length}/500</span>
                  <button className="cr-primary" onClick={send} disabled={!connected || !draft.trim()}><LuSend/>发送</button>
                </div>
              </div>
            </div>

            <aside id="cr-roster" className="cr-roster" data-visible={showRoster} aria-label="在线名单">
              <h3><LuUsers/> 在线成员 <span>{st.roster.length}</span></h3>
              <div className="cr-members">
                {!st.roster.length && <p>暂无在线成员</p>}
                {st.roster.map(p => (
                  <div key={p.playerId}>
                    <ChatAvatar uid={parseUid(p.playerId)} avv={p.avv} ds={p.ds} size={28}/>
                    <strong style={{ color: ncOf(p.playerId) || nameColor(p.hue) }}>{p.name}{p.playerId === st.me?.playerId && ' (你)'}</strong>
                    <span>{duTag(p.playerId)}</span>
                  </div>
                ))}
              </div>
              <ServerPresence stats={pres}/>
            </aside>
          </div>
        )}
      </div>

      {detail && (detail.kind === 'npc'
        ? <NpcCardPreview data={detail.data} onClose={() => setDetail(null)} mt />
        : <EntityDetailModal kind={detail.kind} data={detail.data} onClose={() => setDetail(null)} mt />)}

      {/* 绑定确认（进入后弹一次）*/}
      {bindConfirm && (
        <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) confirmBind(false); }}>
          <div role="dialog" aria-label="绑定聊天身份" data-sheet="ChatRoom" className="venue venue-chat w-full max-w-sm rounded-2xl border border-god/40 bg-void p-5 shadow-[0_0_60px_rgba(0,0,0,0.85)] text-center space-y-3">
            <LuShieldCheck className="mx-auto text-god text-3xl"/>
            <div className="text-sm font-bold text-slate-100">绑定到此存档？</div>
            <div className="text-[12px] text-dim/60 leading-relaxed">把聊天身份 <span className="text-god font-mono">#{dispUid || uid}</span>「{(name || '道友').trim() || '道友'}」绑定到此存档。<br />以后进聊天室<span className="text-god">免登录直接进</span>，不用每次重来。</div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => confirmBind(true)} className="flex-1 px-3 py-2 rounded-lg text-sm font-semibold bg-god/20 border border-god/40 text-god hover:bg-god/30 transition-colors">绑定</button>
              <button onClick={() => confirmBind(false)} className="flex-1 px-3 py-2 rounded-lg text-sm border border-edge text-dim/70 hover:text-slate-200 transition-colors">暂不</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
