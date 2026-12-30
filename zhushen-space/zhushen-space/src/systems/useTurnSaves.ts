import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSettings } from '../store/settingsStore';
import { flushChatWrites } from './chatDb';
import type { ChatMessage } from './chatMessage';
import { readMessageWindow } from './messageWindow';
import { autoSaveSlot, saveTurnPoint, undoPointHasChat } from './saveManager';
import { browserFailureStore } from './turnSaveFailure';
import { createTurnSaves, publishedReply } from './turnSaves';

interface TurnSaveOptions {
  messages: ChatMessage[];
  messagesRef: { current: ChatMessage[] };
  turnCountRef: { current: number };
  generating: boolean;
  settling: boolean;
  tailSending: boolean;
  historyReady: boolean;
  waitForSettlement: () => Promise<boolean>;
  isSettling: () => boolean;
  setGenError: (error: string) => void;
}

/** 在对话的增量写入 effect 之后调用，保证自动档读取的是已提交的楼层。 */
export function useTurnSaves(options: TurnSaveOptions) {
  const { messages, messagesRef, turnCountRef, generating, settling, tailSending, historyReady } = options;
  const [canUndo, setCanUndo] = useState(false);
  const [savingPoint, setSavingPoint] = useState(false);
  const [failedSaveTurn, setFailedSaveTurn] = useState<number>();
  const current = useRef(options);
  useLayoutEffect(() => { current.current = options; }, [options]);
  // 同步面板写入也可能失败，此时正文还在 React 的提交队列里。等前面的对话 effect
  // 登记最终楼层后再让读档逻辑 flush，不能用流式预览或尚未入库的正文做核验。
  const [publication] = useState(() => {
    let published: ChatMessage | undefined;
    const listeners = new Set<() => void>();
    return {
      update(row?: ChatMessage) {
        published = row;
        listeners.forEach(check => check());
      },
      wait(id: number, matches?: (row: ChatMessage) => boolean) {
        // 人工修正沿用原楼号，必须等对话 effect 已登记修正后的楼层。
        const ready = () => published?.id === id && (!matches || matches(published));
        if (ready()) return Promise.resolve();
        return new Promise<void>((resolve, reject) => {
          const check = () => {
            if (!ready()) return;
            clearTimeout(timer);
            listeners.delete(check);
            resolve();
          };
          const timer = setTimeout(() => {
            listeners.delete(check);
            reject(Error('未能确认本回合正文已经提交。'));
          }, 5000);
          listeners.add(check);
        });
      },
    };
  });

  // 联机事件及启动回调会长时间持有这些方法。切换界面和重渲染都不重建待保存任务。
  const [saves] = useState(() => createTurnSaves({
    messagesRef, turnCountRef, setCanUndo, setFailedSaveTurn, setSavingPoint,
    settings: useSettings.getState,
    failures: browserFailureStore,
    readPrevious: readMessageWindow,
    waitForReply: publication.wait,
    waitForSettlement: () => current.current.waitForSettlement(),
    isSettling: () => current.current.isSettling(),
    setGenError: error => current.current.setGenError(error),
    flushChat: flushChatWrites,
    saveAuto: autoSaveSlot,
    saveUndo: (rows, previous) => saveTurnPoint(rows, turnCountRef.current, previous ?? null),
    checkUndo: (rows, identify) => undoPointHasChat(rows, identify, turnCountRef.current),
  }));

  useEffect(() => {
    const last = publishedReply(messages);
    publication.update((settling || (!generating && !tailSending)) && historyReady ? last : undefined);
    if (generating || settling || tailSending || !historyReady) return;
    void saves.flushReady(last?.id);
  }, [messages, generating, settling, tailSending, historyReady, saves, publication]);

  return { ...saves, canUndo, savingPoint, failedSaveTurn, waitForReply: publication.wait };
}
