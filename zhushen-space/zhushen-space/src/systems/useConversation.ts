import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type SetStateAction } from 'react';
import type { ChatMessage } from './chatMessage';
import * as db from './chatDb';
import type { MessageWindow } from './messageWindow';
import { reportStorageFailure } from '../platform/sqlite';
import { replaceSavedImages } from '../platform/storyImages';
import { isDesktop } from '../platform';

type View = { messages: ChatMessage[]; page?: MessageWindow; retiring?: boolean };

// 浏览页只在 PagedTimeline 内。发送期间保留起始页身份，界面允许追加和更新末页。
export function useConversation(messagesRef: MutableRefObject<ChatMessage[]>) {
  const [view, setView] = useState<View>({ messages: [] });
  const [ready, setReady] = useState(false);
  const [expanding, setExpanding] = useState(false);
  const [failure, setFailure] = useState('');
  const pageRef = useRef<MessageWindow>();
  const expandingRef = useRef<Promise<boolean>>();
  const editRef = useRef<Promise<boolean | undefined>>();
  const turn = useRef<{ done: Promise<void>; finish: () => void }>();
  const [sending, setSending] = useState(false);
  const revision = useRef(0);
  const hydrated = useRef(false);
  const alive = useRef(true);

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useLayoutEffect(() => {
    messagesRef.current = view.messages;
    // 完整列表刚切回分页时，React 的上一次提交还引用着旧数组和旧 effect。
    // 在封面空闲下来之前完成第二次提交，让两份视图都只持有末页。
    if (view.retiring) setView(current => current === view ? { messages: view.messages, page: view.page } : current);
  }, [messagesRef, view]);

  const install = useCallback((next: View) => {
    pageRef.current = next.page;
    messagesRef.current = next.messages;
    setView(next);
  }, [messagesRef]);

  const open = useCallback(async (allowPaging: boolean) => {
    const initial = await db.openConversation(allowPaging);
    if (alive.current) {
      install(initial);
      hydrated.current = true;
      setReady(true);
    }
    return initial;
  }, [install]);

  const ensureFull = useCallback((): Promise<boolean> => {
    revision.current++;
    if (expandingRef.current) return expandingRef.current;
    if (!pageRef.current) return Promise.resolve(hydrated.current);
    setExpanding(true);
    setFailure('');
    const task = (async () => {
      if (turn.current) await turn.current.done;
      if (editRef.current) await editRef.current;
      const page = pageRef.current;
      if (!page || !alive.current) return false;
      await db.flushChatWrites();
      const messages = await db.expandConversation(page);
      if (!alive.current || pageRef.current !== page) return false;
      install({ messages });
      return true;
    })().catch(error => {
      if (alive.current) setFailure(String(error instanceof Error ? error.message : error));
      return false;
    }).finally(() => {
      expandingRef.current = undefined;
      if (alive.current) setExpanding(false);
    });
    expandingRef.current = task;
    return task;
  }, [install]);

  // 普通发送与细纲、检定共用同一轮。结束后才能响应“载入全部”，避免在流式写入中途更换基线。
  const beginTail = useCallback(() => {
    if (!pageRef.current || turn.current || editRef.current || expandingRef.current) return false;
    revision.current++;
    let finish!: () => void;
    const done = new Promise<void>(resolve => { finish = resolve; });
    turn.current = { done, finish };
    setSending(true);
    return true;
  }, []);
  const endTail = useCallback(() => {
    turn.current?.finish();
    turn.current = undefined;
    setSending(false);
  }, []);

  const edit = useCallback((id: number, text: string) => {
    const page = pageRef.current;
    if (!page || turn.current || editRef.current || expandingRef.current) return Promise.resolve(undefined);
    revision.current++;
    setFailure('');
    const task = db.editMessage(page, id, text).then(result => {
      if (!alive.current || page !== pageRef.current) return;
      install({ messages: result.page.rows, page: result.page });
      return result.isLastUser;
    }).catch(error => {
      if (alive.current) setFailure('编辑未保存。' + String(error instanceof Error ? error.message : error));
      return undefined;
    }).finally(() => { editRef.current = undefined; });
    editRef.current = task;
    return task;
  }, [install]);

  const withFull = useCallback((action: () => void) => {
    revision.current++;
    if (pageRef.current) {
      void ensureFull().then(ok => { if (ok && alive.current) action(); });
    } else if (hydrated.current || !isDesktop()) action();
  }, [ensureFull]);

  const updateRecent = useCallback((update: (previous: ChatMessage[]) => ChatMessage[]) => {
    const apply = () => setView(prev => {
      const messages = update(prev.messages);
      return messages === prev.messages ? prev : { messages, page: prev.page };
    });
    revision.current++;
    if (!turn.current && (expandingRef.current || editRef.current)) withFull(apply);
    else apply();
  }, [withFull]);

  const setMessages = useCallback((update: SetStateAction<ChatMessage[]>) => {
    if (turn.current && typeof update === 'function') return updateRecent(update);
    withFull(() => setView(prev => {
      const messages = typeof update === 'function' ? update(prev.messages) : update;
      return messages === prev.messages ? prev : { messages };
    }));
  }, [updateRecent, withFull]);

  const { page, messages } = view;
  const dirtyTail = !!page && page.rows !== messages;
  useLayoutEffect(() => {
    if (!dirtyTail || !page) return;
    void db.putTailChanged(page, messages, saved => {
      if (pageRef.current === page && alive.current && !expandingRef.current) {
        updateRecent(current => replaceSavedImages(current, saved));
      }
    }).catch(reportStorageFailure);
  }, [page, messages, dirtyTail, updateRecent]);

  useEffect(() => {
    if (!dirtyTail || !page || sending || expanding) return;
    const idle = () => alive.current && pageRef.current === page &&
      messagesRef.current === messages && !turn.current && !expandingRef.current;
    const timer = setTimeout(() => {
      void db.settleTail(page, messages, idle, next => install({ page: next, messages: next.rows }))
        .catch(error => { if (idle()) setFailure(String(error instanceof Error ? error.message : error)); });
    }, 350);
    return () => clearTimeout(timer);
  }, [page, messages, dirtyTail, sending, expanding, install, messagesRef]);

  const release = useCallback((rows: ChatMessage[]) => {
    const token = ++revision.current;
    const idle = () => alive.current && revision.current === token && messagesRef.current === rows &&
      !pageRef.current && !expandingRef.current;
    const timer = setTimeout(() => {
      void db.releaseConversation(rows, idle, page => install({ messages: page.rows, page, retiring: true }))
        .catch(reportStorageFailure);
    }, 3000);
    return () => { clearTimeout(timer); revision.current++; };
  }, [install, messagesRef]);

  return { ...view, ready, expanding, failure, open, setMessages, ensureFull, withFull, updateRecent,
    edit, beginTail, endTail, turn, dirtyTail, sending,
    pageRef, hydrated, release, clearFailure: () => setFailure('') };
}
