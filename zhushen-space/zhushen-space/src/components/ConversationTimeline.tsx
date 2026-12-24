import { lazy, type ComponentProps } from 'react';
import ChatTimeline from './ChatTimeline';
import type { ChatMessage } from '../systems/chatMessage';
import type { MessageWindow } from '../systems/messageWindow';

const PagedTimeline = lazy(() => import('./PagedTimeline'));

type Props = ComponentProps<typeof ChatTimeline<ChatMessage>> & {
  page?: MessageWindow;
  onExpand: (id?: number) => void;
};

export default function ConversationTimeline({ page, onExpand, ...props }: Props) {
  if (!page) return <ChatTimeline {...props} />;
  if (page.rows !== props.messages && props.editing == null) return <ChatTimeline {...props} tailOffset={page.start} />;
  return <PagedTimeline tail={page} limit={props.limit} editing={props.editing} navigation={props.navigation}
    renderRow={props.renderRow} onExpand={onExpand}>{props.children}</PagedTimeline>;
}
