import { EvolutionLimitNotice } from './EvolutionUsage';
import { lazy, Suspense, useMemo, type ComponentProps } from 'react';
import { createEditDraft } from './MessageEditor';
import type { takeReturnedAction } from '../systems/turnRecovery';
import { useComposer } from '../store/composerStore';
import ConversationTimeline from './ConversationTimeline';
import PanelLoading from './PanelLoading';
import StoryStrip from './StoryStrip';

const MessageRow = lazy(() => import('./MessageRow'));

type Row = Omit<ComponentProps<typeof MessageRow>, 'msg' | 'isLast' | 'draft' | 'storyImgBusy' | 'choicesOpen'>;
type Props = Omit<ComponentProps<typeof ConversationTimeline>, 'renderRow'> & {
  row: Row;
  busyStoryIds: ReadonlySet<number>;
  openChoices: ReadonlySet<number>;
  generating: boolean;
  phase: string;
  error: string;
};

/** 普通和分页列表共享同一个楼层渲染器。保留行组件的独立回调，避免流式预览刷新其他楼层。 */
export function ConversationHistory({
  row, busyStoryIds, openChoices, generating, phase, error, children, ...timeline
}: Props) {
  const empty = !timeline.messages.length;
  const draft = useMemo(() => timeline.editing == null ? undefined : createEditDraft(timeline.editing), [timeline.editing]);
  return (
    <Suspense fallback={<PanelLoading />}>
      <ConversationTimeline {...timeline} renderRow={(msg, last) => (
        <MessageRow {...row} key={msg.id} msg={msg} isLast={last} draft={timeline.editing === msg.id ? draft : undefined}
          canUndoMvu={last && !!msg.mvu && row.canUndoMvu} onReRollMvu={last && msg.mvu ? row.onReRollMvu : undefined}
          mvuBlockReason={last && msg.mvu ? row.mvuBlockReason : undefined}
          onRepairMvu={last && msg.mvu?.pending ? row.onRepairMvu : undefined}
          onApplyEditedMvu={last && msg.mvu?.pending ? row.onApplyEditedMvu : undefined}
          onFillMvuProfiles={last && msg.mvu ? row.onFillMvuProfiles : undefined}
          storyImgBusy={busyStoryIds.has(msg.id)} choicesOpen={openChoices.has(msg.id)} />
      )}>
        {empty && !generating && !error && (
          <div className="h-full flex items-center justify-center text-dim/30 text-sm font-mono select-none">
            在此输入行动，故事将在这里展开…
          </div>
        )}
        {!empty && <EvolutionLimitNotice />}
        {!empty && <StoryStrip />}
        {generating && (
          <div role="status" className="flex items-center gap-2 text-dim text-xs font-mono">
            <span aria-hidden="true" className="animate-spin inline-block">◌</span>
            <span>{phase || '正在生成…'}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="text-xs text-blood font-mono px-3 py-2 border border-blood/30 rounded-lg bg-blood/5 [overflow-wrap:anywhere]">
            ⚠ {error}
          </div>
        )}
        {children}
      </ConversationTimeline>
    </Suspense>
  );
}

type Draft = NonNullable<ReturnType<typeof takeReturnedAction>>;

export function ReturnedAction({ draft, appendImages, dismiss }: {
  draft: Draft;
  appendImages(images: string[]): void;
  dismiss(): void;
}) {
  function restore() {
    useComposer.getState().update(value => [value, draft.input].filter(Boolean).join('\n'));
    if (draft.images?.length) appendImages(draft.images);
    dismiss();
  }

  return (
    <details className="text-xs border border-gold/30 rounded-lg px-3 py-2">
      <summary className="cursor-pointer">查看已撤销的行动</summary>
      <p className="whitespace-pre-wrap break-words max-h-32 overflow-y-auto py-2">{draft.input}</p>
      {!!draft.images?.length && <p className="text-dim">含 {draft.images.length} 张图片</p>}
      <button type="button" className="text-gold py-2" onClick={restore}>追加到当前草稿</button>
      <button type="button" className="ml-4 py-2" onClick={dismiss}>忽略</button>
    </details>
  );
}

export function WaitingForParty({ text, send, cancel }: { text: string; send(): void; cancel(): void }) {
  return (
    <div className="text-xs font-mono px-3 py-2 border border-god/30 rounded-lg bg-god/5 flex items-center gap-2 flex-wrap">
      <span role="status" className="text-god/90 flex-1 min-w-0 [overflow-wrap:anywhere]">{text}</span>
      <button type="button" onClick={send}
        className="shrink-0 px-2 py-0.5 rounded border border-god/40 text-god/90 hover:bg-god/15 transition-colors">直接发送</button>
      <button type="button" onClick={cancel}
        className="shrink-0 px-2 py-0.5 rounded border border-edge text-dim/70 hover:text-slate-200 transition-colors">取消</button>
    </div>
  );
}
