import GameGlyph from './GameGlyph';
import { memo, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useChatRoom } from '../store/chatRoomStore';
import type { PanelId } from '../systems/panelNavigation';

const key = 'drpg-chat-bubble-off';
type Offset = { dx: number; dy: number };
function readOffset(): Offset {
  try {
    const pos = JSON.parse(localStorage.getItem(key) || 'null');
    if (Number.isFinite(pos?.dx) && Number.isFinite(pos?.dy)) return { dx: pos.dx, dy: pos.dy };
  } catch { /* 旧位置损坏时用默认角落 */ }
  return { dx: 0, dy: 0 };
}

// 新位置相对停靠点存储。保留旧浮窗的偏移量，窗口变窄或软键盘弹出时夹在可视区内。
function clamp(button: HTMLButtonElement, { dx, dy }: Offset) {
  const host = button.parentElement;
  if (!host || (!dx && !dy)) return { dx, dy };
  const { left, top } = host.getBoundingClientRect();
  return {
    dx: Math.max(4 - left, Math.min(dx, innerWidth - left - button.offsetWidth - 4)),
    dy: Math.max(4 - top, Math.min(dy, innerHeight - top - button.offsetHeight - 4)),
  };
}

type Props = { chatUnread: number; openPanel(id: PanelId): void };

export const ChatRoomBubble = memo(function ChatRoomBubble({ chatUnread, openPanel }: Props) {
  const chatOnline = useChatRoom(s => s.roster.length);
  const button = useRef<HTMLButtonElement>(null);
  const [chatBubbleOff, move] = useState(readOffset);
  const drag = useRef({ id: -1, x: 0, y: 0, start: chatBubbleOff, last: chatBubbleOff, moved: false });

  useLayoutEffect(() => {
    const node = button.current;
    if (!node?.parentElement) return;
    const fit = () => {
      const pos = clamp(node, drag.current.id === -1 ? readOffset() : drag.current.last);
      move(prev => prev.dx === pos.dx && prev.dy === pos.dy ? prev : pos);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node.parentElement);
    if (node.parentElement.parentElement) observer.observe(node.parentElement.parentElement);
    window.addEventListener('resize', fit);
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); };
  }, []);

  function onChatBubbleDown(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: chatBubbleOff, last: chatBubbleOff, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onChatBubbleMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (d.id !== e.pointerId) return;
    const x = e.clientX - d.x, y = e.clientY - d.y;
    if (!d.moved && Math.abs(x) + Math.abs(y) <= 5) return;
    d.moved = true;
    d.last = clamp(e.currentTarget, { dx: d.start.dx + x, dy: d.start.dy + y });
    move(d.last);
  }

  function onChatBubbleUp(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (d.id !== e.pointerId) return;
    d.id = -1;
    if (d.moved) {
      try { localStorage.setItem(key, JSON.stringify(d.last)); } catch { /* 仅当页记忆 */ }
    }
  }

  return (
    <span className="chat-dock">
    <button
      ref={button}
      aria-label="聊天室"
      onPointerDown={onChatBubbleDown}
      onPointerMove={onChatBubbleMove}
      onPointerUp={onChatBubbleUp}
      onPointerCancel={onChatBubbleUp}
      onLostPointerCapture={onChatBubbleUp}
      onClick={e => { if (!e.detail || !drag.current.moved) openPanel('chatRoom'); }}
      title="聊天室（可拖动）"
      style={{ transform: `translate(${chatBubbleOff.dx}px, ${chatBubbleOff.dy}px)` }}
      className="chat-trigger" data-floating={!!(chatBubbleOff.dx || chatBubbleOff.dy)}
    >
      <GameGlyph name="chat" />
      {chatUnread > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blood text-white text-[10px] font-bold flex items-center justify-center leading-none animate-pulse shadow">{chatUnread > 99 ? '99+' : chatUnread}</span>
      )}
      {chatOnline > 0 && (
        <span className="absolute -bottom-1 -right-1 flex items-center gap-0.5 px-1 h-[15px] rounded-full bg-emerald-600 border border-void text-white text-[9px] font-bold leading-none" title={`${chatOnline} 人在线`}>
          <span className="w-1 h-1 rounded-full bg-emerald-200" />{chatOnline > 99 ? '99+' : chatOnline}
        </span>
      )}
    </button>
    </span>
  );
});
