import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import type { ChatMessage } from './chatMessage';
import { mpClient } from './mpClient';
import { povAlign, povDeriveBranches, povRender } from './mpPovGeneration';
import { createPovRounds } from './mpPovRounds';
import { buildCardProfile, buildWorldSnapshot } from './mpSnapshot';
import type { TurnManager } from './turnManager';

interface Options {
  messagesRef: { current: ChatMessage[] };
  msgId: { current: number };
  setMessages(update: (rows: ChatMessage[]) => ChatMessage[]): void;
  turns: TurnManager;
  narrate(outline: string): Promise<string | undefined>;
  commit(text: string, id: number): void;
  evolve(text: string, id: number): Promise<void>;
}

// 联机事件只在挂载时注册。保留同一份收集器，用最新渲染对应的正文和结算函数。
export function usePovRounds(options: Options) {
  const current = useRef(options);
  useLayoutEffect(() => { current.current = options; }, [options]);
  const [rounds] = useState(() => createPovRounds({
    state: useMp.getState,
    hostName: () => usePlayer.getState().profile.name || '主角',
    busy: povBusy => useMp.getState()._set({ povBusy }),
    append(content) {
      const id = ++current.current.msgId.current;
      current.current.setMessages(rows => [...rows, { id, role: 'assistant', content }]);
      return id;
    },
    replace(id, content) {
      current.current.setMessages(rows => rows.map(row => row.id === id ? { ...row, content } : row));
    },
    remove(id) {
      current.current.setMessages(rows => rows.filter(row => row.id !== id));
    },
    relay: mpClient.relay,
    derive: (roster, signal) => povDeriveBranches(roster, current.current.messagesRef.current, signal),
    render(outline, guest, others, signal) {
      const snap = useMp.getState().cards.find(c => c.seatId === guest.id)?.snapshot;
      return povRender(outline, guest.name, others, snap ? buildCardProfile(snap) : '', signal);
    },
    align: povAlign,
    async narrate(outline, signal) {
      const { turns, narrate } = current.current;
      if (signal.aborted || turns.snapshot().generating) return;
      const stop = () => turns.stop();
      signal.addEventListener('abort', stop, { once: true });
      try { return await narrate(outline); }
      finally { signal.removeEventListener('abort', stop); }
    },
    commit(text, id, turnId, startNext) {
      current.current.commit(text, id);
      mpClient.publishWorld({ povMode: true, turnId, world: buildWorldSnapshot() });
      if (startNext) mpClient.startTurn();
    },
    evolve: (text, id) => { void current.current.evolve(text, id); },
  }));
  useEffect(() => {
    const unsubscribe = useMp.subscribe(rounds.sync);
    return () => { unsubscribe(); rounds.dispose(); };
  }, [rounds]);
  return rounds;
}
