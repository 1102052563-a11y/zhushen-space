import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMp, type MpHandlers } from '../store/multiplayerStore';
import { useCharacters } from '../store/characterStore';
import { useCombat } from '../store/combatStore';
import { sameRoom, sameRoomTurn } from './mpSession';
import { acceptsGuestAction, createGuestCombat } from './mpCombat';
import { cancelBackground } from './backgroundTasks';
import { onGiftResponse } from './mpGift';
import { myPlayerId } from './mpConfig';
import { applyWorldSnapshot } from './mpSnapshot';
import { genHiddenConditions } from './mpParty';
import { clearMpPending, promoteMpPending, discardMpReplay, replayMpPendingOnBoot } from './mpPendingRewards';
import { saveSlot, loadSlot } from './saveManager';
import { usePovRounds } from './usePovRounds';
import { runGuestPovRewrite } from './mpGuest';
import type { useCombatTurns } from './combatTurns';
import type { ChatMessage } from './chatMessage';

type Combat = Pick<ReturnType<typeof useCombatTurns>, 'startRaidCombat' | 'startRaidDungeon' | 'startDungeonEncounter' |
  'genRaidBossAI' | 'tallyRaidLoot' | 'handleRaidRelay' | 'submitCombatPlayerAction'>;
type Context = Combat & Parameters<typeof usePovRounds>[0] & {
  beforeChange(): Promise<boolean>;
  ready(): Promise<boolean>;
  setGenError(message: string): void;
};
type LogEntry = { role: string; content: string };

// 与房间日志的上限一致。复连日志只追加此前没有接收过的后缀，改写后的展示文字不参与比对。
export function createRoomHistory() {
  let history: LogEntry[] = [];
  let latest: { turn: number; text: string } | undefined;
  function append(entries: LogEntry[]) { history = [...history, ...entries].slice(-80); }
  function log(entries: LogEntry[]) {
    let shared = Math.min(entries.length, history.length);
    while (shared && !history.slice(-shared).every((row, i) =>
      entries[i].role === row.role && entries[i].content === row.content)) shared--;
    const fresh = entries.slice(shared);
    append(fresh);
    return fresh;
  }
  function receive(turn: number, text: string, input?: string) {
    if (turn > 0 && latest?.turn === turn && latest.text === text) return false;
    latest = { turn, text };
    if (input) append([{ role: 'user', content: String(input).slice(0, 4000) }]);
    append([{ role: 'assistant', content: text.slice(0, 8000) }]);
    return true;
  }
  return { log, receive };
}

export function useMpEvents(options: Context) {
  const { onRelay: handlePovRelay, runPovTurn } = usePovRounds(options);
  const ref = useRef({ ...options, handlePovRelay });
  useLayoutEffect(() => { ref.current = { ...options, handlePovRelay }; });
  const [guestCombat] = useState(() => createGuestCombat(text => ref.current.setGenError(text)));
  useEffect(() => {
    let history = createRoomHistory();
    const handlers: MpHandlers = {
      onWorld(payload, isReplay) {
        const mp = useMp.getState();
        if (mp.role === 'host' || mp.status !== 'connected') return;
        const content = String(payload?.narrative ?? '');
        if (!isReplay && content && !history.receive(payload.turnId, content, payload.turnUser)) return;
        applyWorldSnapshot(payload?.world);
        if (isReplay || !content) return;
        const { msgId, setMessages, evolve } = ref.current;
        const mid = ++msgId.current;
        setMessages(prev => [...prev, { id: mid, role: 'assistant', content }]);
        if (mp.role !== 'player') return;
        if (mp.guestPovOn) void runGuestPovRewrite(content, mid, setMessages);
        void evolve(content, mid);
      },
      onNarrativeLog(entries) {
        if (useMp.getState().role === 'host' || !entries?.length) return;
        const fresh = history.log(entries);
        if (!fresh.length) return;
        const { msgId, setMessages } = ref.current;
        // 先分配楼号。React 可能多次运行更新函数，内部不能再改写计数器。
        const marker: ChatMessage = { id: ++msgId.current, role: 'system', content: '—— 已接入房主的剧情进度 ——' };
        const rows = fresh.map<ChatMessage>(e => ({ id: ++msgId.current, role: e.role === 'user' ? 'user' : 'assistant', content: e.content }));
        setMessages(prev => [...prev, marker, ...rows]);
      },
      onCombat: (payload: any) => {
        if (useMp.getState().role === 'host') return;
        if (payload?.battle) useCombat.setState({ battle: payload.battle });   // 来宾：渲染房主广播的战斗态
        const seat = useMp.getState().mySeatId;   // 把自己的技能注到 MP_<座位> 下，战斗面板技能下拉才认得
        if (seat && !useCharacters.getState().characters[`MP_${seat}`]) {
          const sk = useCharacters.getState().characters['B1']?.skills || [];
          try { useCharacters.setState((s) => ({ characters: { ...s.characters, [`MP_${seat}`]: { id: `MP_${seat}`, skills: sk, traits: [] } } })); } catch {}
        }
      },
      onCombatAction: (payload, seatId) => {
        if (!payload?.kind || !acceptsGuestAction(seatId, payload.step)) return;
        void ref.current.submitCombatPlayerAction(payload?.kind, payload?.targetIds || [], payload?.skillId, payload?.itemId);   // 房主：替来宾的战斗角色结算其出手
      },
      onRelay: (m) => {
        const from = m.from;
        switch (m.event) {   // m.payload 按 event 收窄（见 mpProtocol RelayPayloads）
          case 'gift_offer':
            if (m.payload?.toPlayerId === myPlayerId()) useMp.getState()._set({ incomingGift: { ...m.payload, from } });   // 收件人弹窗
            break;
          case 'gift_response':
            onGiftResponse(m.payload);   // 赠予方：拒收/超时退回
            break;
          case 'share': {
            const c = { id: 'sh_' + Date.now() + Math.random().toString(36).slice(2, 5), name: from?.name || '', role: from?.role || 'player', share: m.payload, at: Date.now() };
            useMp.getState()._set({ comments: [...useMp.getState().comments, c].slice(-100) });   // 分享 → 房间聊天卡片
            break;
          }
          case 'raid_boss': case 'raid_loot': case 'raid_roll': case 'raid_loot_result': case 'raid_dungeon': case 'raid_reward':
            ref.current.handleRaidRelay(m, myPlayerId);
            break;
          case 'pov_outline':
          case 'pov_draft':
          case 'pov_final':
            ref.current.handlePovRelay(m);
            break;
          case 'solo_toggle': {   // 分头行动：维护全房「谁在分头行动」的显示列表（仅显示，行动仍由房主统一写进同一份正文）
            const sset = new Set(useMp.getState().splitSeats);
            if (m.payload.solo) sset.add(m.payload.seatId); else sset.delete(m.payload.seatId);
            useMp.getState()._set({ splitSeats: Array.from(sset) });
            break;
          }
          case 'hidden_sync':   // 隐藏结局：来宾同步房主广播的条件库（目标 + 解锁状态显示）
            if (useMp.getState().role !== 'host') useMp.getState()._set({ hiddenConditions: (m.payload.conditions || []) as any });
            break;
          default: { const _exhaustive: never = m; void _exhaustive; }   // 新增 relay 事件却没在此处理 → 编译期报错（穷尽性守卫）
        }
      },
      async onGuestJoin() {
        const ctx = ref.current;
        if (ctx.turns.busy || !await ctx.ready() || !await ctx.beforeChange() || ctx.turns.busy) {
          throw Error('当前回合尚未就绪，请稍后重试。');
        }
        await saveSlot('mp-solo-backup', '🔙 联机前·单机备份', ctx.messagesRef.current);
        history = createRoomHistory();
        clearMpPending();
      },
      async onGuestRestore() {
        promoteMpPending();
        try {
          if (!await loadSlot('mp-solo-backup')) throw Error('找不到联机前单机备份。');
        } catch (error) {
          discardMpReplay();
          ref.current.setGenError('还原单机备份失败，请在存档面板重试。');
          throw error;
        }
      },
      onStartRaid: (boss: any) => { if (useMp.getState().role === 'host') ref.current.startRaidCombat(boss); },   // 房主：开战组队讨伐
      onRaidTally: () => { if (useMp.getState().role === 'host') ref.current.tallyRaidLoot(); },   // 房主：结算战利分配
      onGenRaidBoss: (opts: any) => { if (useMp.getState().role === 'host') void ref.current.genRaidBossAI(opts?.theme || '', opts?.difficulty || 'normal'); },   // 房主：AI 现生 BOSS
      onStartDungeon: (opts: any) => { if (useMp.getState().role === 'host') ref.current.startRaidDungeon(opts?.difficulty || 'normal', opts?.kind || 'bakal'); },   // 房主：开启副本（巴卡尔/安图恩）
      onStartDungeonEncounter: (encId: any) => { if (useMp.getState().role === 'host') ref.current.startDungeonEncounter(String(encId)); },   // 房主：开打副本某一场
      onGenHidden: () => { void genHiddenConditions(ref.current.setGenError); },   // 隐藏结局：房主编织跨玩家条件
    };
    useMp.getState().setHandlers(handlers);
    const unsubscribe = useMp.subscribe((live, old) => {
      if (old.status !== 'connected') return;
      if (old.role === 'player' && !sameRoom(old, live)) cancelBackground();
      if (old.role === 'host' && !sameRoomTurn(old, live) && ref.current.turns.snapshot().generating) ref.current.turns.stop();
    });
    return () => {
      unsubscribe();
      const state = useMp.getState();
      if (state.handlers === handlers) state.setHandlers({});
    };
  }, []);
  useEffect(() => { try { replayMpPendingOnBoot(); } catch (e) { console.warn('[MP] 离房奖励补发异常', e); } }, []);
  return { guestCombat, runPovTurn };
}
