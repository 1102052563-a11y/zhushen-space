import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import type { ChatMessage } from './chatMessage';
import * as db from './chatDb';
import { captureBackground } from './backgroundTasks';
import type { MessageWindow } from './messageWindow';
import { reportStorageFailure } from '../platform/sqlite';
import { replaceSavedImages } from '../platform/storyImages';
import { isDesktop } from '../platform';

type View = { messages: ChatMessage[]; page?: MessageWindow; retiring?: boolean; focusAfterWrite?: number };

/** 单楼编辑要求末页版本与数据库完全一致。后台写入尚在等待自动收拢时，先接管这一页。
 *  先安装收拢后的基线，即使单楼编辑失败也能在同一版本上重试。
 */
export async function commitPagedEdit(
  page: MessageWindow, rows: ChatMessage[], id: number, text: string,
  current: (expected: MessageWindow, messages: ChatMessage[]) => boolean,
  install: (next: MessageWindow) => void,
) {
  let base = page;
  if (rows !== page.rows) {
    await db.settleTail(page, rows, () => current(page, rows), next => {
      base = next;
      next.focusId = id;
      install(next);
    });
    if (base === page) throw new Error('末页仍在更新，请稍后重试。');
  }
  if (!current(base, base.rows)) return;
  const result = await db.editMessage(base, id, text);
  if (!current(base, base.rows)) return;
  install(result.page);
  return result.isLastUser;
}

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

  const open = useCallback(async (allowPaging: boolean, hasCount = false) => {
    const initial = await db.openConversation(allowPaging, hasCount);
    if (alive.current) {
      install(initial);
      hydrated.current = true;
      setReady(true);
    }
    return initial;
  }, [install]);

  // 读档事务已替换聊天库。同步交接引用和 React 视图，后续重放才能沿用原楼号。
  const installRestored = useCallback((messages: ChatMessage[]) => {
    if (!alive.current || !hydrated.current) throw Error('对话已关闭。');
    revision.current++;
    setFailure('');
    install({ messages });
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

  // 普通发送与检定共用同一轮。结束后才能响应“载入全部”，避免在流式写入中途更换基线。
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
    const task = commitPagedEdit(page, messagesRef.current, id, text,
      (expected, rows) => alive.current && pageRef.current === expected && messagesRef.current === rows && !turn.current,
      next => install({ messages: next.rows, page: next }),
    ).catch(error => {
      if (alive.current) setFailure('编辑未保存。' + String(error instanceof Error ? error.message : error));
      return undefined;
    }).finally(() => { editRef.current = undefined; });
    editRef.current = task;
    return task;
  }, [install, messagesRef]);

  const withFull = useCallback((action: () => void) => {
    revision.current++;
    if (pageRef.current) {
      void ensureFull().then(ok => { if (ok && alive.current) action(); });
    } else if (hydrated.current || !isDesktop()) action();
  }, [ensureFull]);

  const updateRecent = useCallback((update: (previous: ChatMessage[]) => ChatMessage[], editing?: number) => {
    const apply = () => setView(prev => {
      const messages = update(prev.messages);
      return messages === prev.messages ? prev : { messages, page: prev.page, focusAfterWrite: editing ?? prev.focusAfterWrite };
    });
    revision.current++;
    // 单楼提交已占用版本时，回写排在它后面，基于提交后的末页计算，避免覆盖新文本。
    // 等过提交的更新须与 install 一起按序渲染，不能插到刚提交的新版本之前。
    const immediate = editing != null && !!pageRef.current && !editRef.current;
    const commit = () => {
      if (!alive.current) return;
      if (!turn.current && expandingRef.current) withFull(apply);
      else if (editRef.current) void editRef.current.then(commit);
      // 仅在分页编辑期间同步登记外部事件的末页写入。否则同一帧点保存会拿到旧基线，
      // 单楼事务先提交，随后异步到达的旧末页将被拒绝。正常流式生成仍按批渲染。
      else if (immediate) flushSync(apply);
      else apply();
    };
    commit();
  }, [withFull]);

  const setMessages = useCallback((update: SetStateAction<ChatMessage[]>) => {
    if (turn.current && typeof update === 'function') return updateRecent(update);
    withFull(() => setView(prev => {
      const messages = typeof update === 'function' ? update(prev.messages) : update;
      return messages === prev.messages ? prev : { messages };
    }));
  }, [updateRecent, withFull]);

  const { page, messages, focusAfterWrite } = view;
  const dirtyTail = !!page && page.rows !== messages;
  // 完整进度和末页各自使用对应的写入队列入口。必须在 useTurnSaves 登记自动档之前提交。
  // 图片压缩回执可能跨越切档或重载，只能替换同一局、同一视图里仍然匹配的图片。
  const compact = useCallback((origin?: MessageWindow) => {
    const active = captureBackground();
    const current = () => active() && alive.current && pageRef.current === origin && !expandingRef.current;
    return (saved: ReadonlyMap<string, string>) => {
      if (current()) updateRecent(rows => current() ? replaceSavedImages(rows, saved) : rows);
    };
  }, [updateRecent]);
  useEffect(() => {
    if (!ready || page) return;
    void db.putChanged(messages as db.StoredMsg[], compact()).catch(reportStorageFailure);
  }, [messages, ready, page, compact]);
  useLayoutEffect(() => {
    if (!dirtyTail || !page) return;
    void db.putTailChanged(page, messages, compact(page)).catch(reportStorageFailure);
  }, [page, messages, dirtyTail, compact]);

  useEffect(() => {
    if (!dirtyTail || !page || sending || expanding) return;
    const idle = () => alive.current && pageRef.current === page &&
      messagesRef.current === messages && !turn.current && !expandingRef.current && !editRef.current;
    const timer = setTimeout(() => {
      void db.settleTail(page, messages, idle, next => {
        if (focusAfterWrite != null && next.total === page.total) next.focusId = focusAfterWrite;
        install({ page: next, messages: next.rows });
      })
        .catch(error => { if (idle()) setFailure(String(error instanceof Error ? error.message : error)); });
    }, 350);
    return () => clearTimeout(timer);
  }, [page, messages, dirtyTail, sending, expanding, install, messagesRef, focusAfterWrite]);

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

  // 清空的目标是确认时的视图。与普通 setMessages 不同，数据库已清空后不能再请求展开旧页。
  const captureClear = useCallback((rows: ChatMessage[], expected?: MessageWindow) => {
    const token = revision.current;
    return {
      current: () => alive.current && hydrated.current && token === revision.current &&
        !turn.current && !editRef.current && !expandingRef.current && pageRef.current === expected &&
        messagesRef.current === rows && (!expected || expected.rows === rows),
      installEmpty() {
        revision.current++;
        setFailure('');
        install({ messages: [] });
      },
    };
  }, [install, messagesRef]);

  return { ...view, ready, expanding, failure, open, installRestored, setMessages, ensureFull, withFull, updateRecent, captureClear,
    edit, beginTail, endTail, turn, dirtyTail, sending,
    pageRef, hydrated, release, clearFailure: () => setFailure('') };
}
