import type { ChatMessage } from '../systems/chatMessage';
import { pendingShots, type StoryImageAction } from '../systems/storyImagePlan';

export type StoryImageHandler = (id: number, action?: StoryImageAction) => void;

export default function StoryImageActions({ msg, busy, onAction }: {
  msg: ChatMessage;
  busy: boolean;
  onAction: StoryImageHandler;
}) {
  const shots = pendingShots(msg);
  if (busy) return <div role="status" className="mt-2 text-xs text-god/90">
    <span aria-hidden="true" className="inline-block animate-spin">◌</span>
    {shots.length ? ` 生图中 · 还有 ${shots.length} 张待完成` : ' 生图中…'}
  </div>;
  return (
    <div className="mt-1">
      {shots.length > 0 && <section aria-label="本回合待补配图" className="mt-2 rounded-lg border border-edge bg-panel/40 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-gold">待补配图 · {shots.length} 张</strong>
            <p className="mt-1 text-dim">沿用已保存的提示词，只调用生图接口。</p>
          </div>
          {shots.length > 1 && <button type="button" className="rounded-md border border-god/40 bg-god/10 px-3 py-2 text-god hover:bg-god/20"
            onClick={() => onAction(msg.id, { kind: 'retry', ids: shots.map(shot => shot.id) })}>
            补齐 {shots.length} 张
          </button>}
        </div>
        {shots.map(shot => <div key={shot.id} className="mt-2 flex items-start gap-2 border-t border-edge pt-2">
          <details className="min-w-0 flex-1">
            <summary className="cursor-pointer truncate py-2 text-slate-200 hover:text-god" title="查看已保存的提示词">
              {shot.anchor || shot.prompt}
            </summary>
            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-void p-2 leading-relaxed text-dim [overflow-wrap:anywhere]">{shot.prompt}</p>
            <button type="button" className="mt-1 py-2 text-dim hover:text-blood"
              onClick={() => onAction(msg.id, { kind: 'dismiss', id: shot.id })}>移除这条待补记录</button>
          </details>
          <button type="button" className="shrink-0 rounded-md border border-god/30 px-3 py-2 text-god hover:bg-god/10"
            onClick={() => onAction(msg.id, { kind: 'retry', ids: [shot.id] })}>补这张</button>
        </div>)}
      </section>}
      <button type="button" onClick={() => onAction(msg.id)}
        title="重新提取提示词并生成新图，不会改写正文"
        className="py-1 text-[11px] font-mono text-dim/70 hover:text-god transition-colors">
        {shots.length ? '重新提词并追加配图' : (msg.images?.length ? '🖼 追加配图' : '🖼 为本回合生图')}
      </button>
    </div>
  );
}
