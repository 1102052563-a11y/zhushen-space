import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ChatNavigation } from '../components/ChatTimeline';
import { captureBackground } from './backgroundTasks';
import { observeCodexTarget } from './codexFocus';
import { comicInsert, editFloor, isLastInput, type FloorChange } from './chatFloors';
import type { ChatMessage } from './chatMessage';
import type { useConversation } from './useConversation';

type Conversation = Pick<ReturnType<typeof useConversation>,
  'page' | 'pageRef' | 'edit' | 'withFull' | 'ensureFull' | 'expanding' | 'setMessages' | 'updateRecent'>;

export function useConversationFloors(
  { page, pageRef, edit, withFull, ensureFull, expanding, setMessages, updateRecent }: Conversation,
  messagesRef: MutableRefObject<ChatMessage[]>,
  lastUserInputRef: MutableRefObject<string>,
) {
  const chatNavigation = useRef<ChatNavigation>(null);
  const jumpAfterRead = useRef<number>();
  const [editingMsgId, setEditingMsgId] = useState<number | null>(null);
  const editor = useRef<{ id: number }>();

  useEffect(() => {
    if (!page && jumpAfterRead.current != null) {
      chatNavigation.current?.jumpToMessage(jumpAfterRead.current);
      jumpAfterRead.current = undefined;
    }
  }, [page]);

  const expandAt = useCallback((id?: number, action?: () => void) => {
    const current = captureBackground();
    if (!current()) return;
    if (pageRef.current && (editor.current || id != null)) jumpAfterRead.current = editor.current?.id ?? id;
    withFull(() => { if (current()) action?.(); });
  }, [pageRef, withFull]);

  useEffect(() => observeCodexTarget('story', raw => {
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || !/^\d+$/.test(raw)) return;
    if (!chatNavigation.current?.jumpToMessage(id) && pageRef.current) expandAt(id);
  }), [expandAt, pageRef]);

  const updateFloor = useCallback((id: number, change: FloorChange) => {
    const current = captureBackground();
    if (!current()) return;
    const apply: FloorChange = rows => current() ? change(rows) : rows;
    // 阅读器在编辑期间固定当前页。只有要写的楼层本身不在末页时才需要展开。
    if (pageRef.current && !messagesRef.current.some(row => row.id === id)) {
      expandAt(editor.current?.id, () => setMessages(apply));
    } else updateRecent(apply, editor.current?.id);
  }, [expandAt, messagesRef, pageRef, setMessages, updateRecent]);

  useEffect(() => {
    const insert = (event: Event) => {
      const comic = comicInsert((event as CustomEvent<unknown>).detail);
      if (comic) updateFloor(comic.id, comic.change);
    };
    window.addEventListener('zs-comic-insert', insert);
    return () => window.removeEventListener('zs-comic-insert', insert);
  }, [updateFloor]);

  const cleanupImages = useCallback(async (reset: () => void) => {
    const active = captureBackground();
    if (!active() || !await ensureFull() || !active()) throw new Error('未能完整读取当前对话，配图未清理。');
    reset();
    const count = messagesRef.current.reduce((sum, m) => sum + (m.images?.length ?? 0), 0);
    if (count) setMessages(rows => active() ? rows.map(row => row.images?.length ? { ...row, images: [] } : row) : rows);
    return count;
  }, [ensureFull, messagesRef, setMessages]);

  const startEditCb = useCallback((id: number) => {
    editor.current = { id };
    setEditingMsgId(id);
  }, []);
  const cancelEditCb = useCallback(() => {
    editor.current = undefined;
    setEditingMsgId(null);
  }, []);

  const saveMessageEdit = useCallback(async (id: number, text: string) => {
    const session = editor.current;
    const active = captureBackground();
    if (!active()) return;
    if (pageRef.current && expanding && !await ensureFull()) return;
    if (!active() || session !== editor.current) return;
    if (pageRef.current) {
      const last = await edit(id, text);
      if (last === undefined || !active()) return;
      if (last) lastUserInputRef.current = text;
    } else {
      if (isLastInput(messagesRef.current, id)) lastUserInputRef.current = text;
      setMessages(rows => editFloor(rows, id, text));
    }
    // 只关闭提交时的编辑器，避免迟到的保存操作关掉新开的编辑器。
    if (session?.id === id && session === editor.current) cancelEditCb();
  }, [cancelEditCb, edit, ensureFull, expanding, lastUserInputRef, messagesRef, pageRef, setMessages]);

  return { chatNavigation, jumpAfterRead, expandAt, updateFloor, cleanupImages,
    editingMsgId, startEditCb, cancelEditCb, saveMessageEdit };
}
