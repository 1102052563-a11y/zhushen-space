import { memo, useMemo, useSyncExternalStore, type ComponentType } from 'react';
import type { ConversationPreview, PreviewKind } from '../systems/conversationPreview';
import { formatPrompt } from '../systems/narrativeDiagnostics';
import { PreviewText } from './PreviewText';

const previews = {
  memory: ['查看注入记忆', '隐藏注入', 'border-emerald-400/40 text-emerald-400 bg-emerald-900/10'],
  prompt: ['查看输入', '隐藏输入', 'border-sky-400/40 text-sky-400 bg-sky-900/10'],
  raw: ['查看返回', '隐藏返回', 'border-god/40 text-god bg-god/5'],
} as const;
const previewKeys = Object.keys(previews) as PreviewKind[];

export interface PreviewProps {
  preview: ConversationPreview;
  DebugPanel: ComponentType<{ onClose(): void }>;
}

function usePreview(preview: ConversationPreview) {
  return useSyncExternalStore(preview.subscribe, preview.getState, preview.getState);
}

export const PreviewControls = memo(function PreviewControls({ preview }: Pick<PreviewProps, 'preview'>) {
  const state = usePreview(preview);
  return <div className="turn-preview">
    {state.hasDebug && <button type="button" onClick={preview.openDebug}
      className="px-2 py-0.5 border rounded transition-colors text-[10px] border-god/30 text-god/80 hover:border-god/50 hover:text-god"
      title="查看实际发给模型的提示词、注入块和返回">开发者</button>}
    {previewKeys.map(key => {
      if (!state[key]) return null;
      const [open, close, color] = previews[key];
      const selected = state.active === key;
      return <button type="button" key={key} aria-expanded={selected}
        className={`px-2 py-0.5 border rounded transition-colors text-[10px] ${selected ? color : 'border-edge text-dim hover:border-god/40 hover:text-god'}`}
        aria-label={selected ? close : open}
        onClick={() => preview.select(selected ? null : key)}>
        <span className="max-lg:hidden">{selected ? close : open}</span>
        <span className="lg:hidden">{[ '记忆', '输入', '返回' ][previewKeys.indexOf(key)]}</span>
      </button>;
    })}
  </div>;
});

export const PreviewContent = memo(function PreviewContent({ preview, DebugPanel }: PreviewProps) {
  const state = usePreview(preview);
  const { active } = state;
  const value = active && state[active];
  const text = useMemo(() => {
    if (typeof value === 'function') return value();
    if (typeof value === 'string') return value;
    return value ? formatPrompt(value) : '';
  }, [value]);

  return <>
    {active && value && <div key={active} className="shrink-0 border-t border-edge bg-void px-4 py-3 max-h-[min(25dvh,18rem)] overflow-y-auto">
      {active === 'memory' && <div className="text-[10px] font-mono text-emerald-400/70 mb-1.5">本回合实际注入正文的记忆 / 结构化档案（即主叙事 API 能看到的内容）</div>}
      {active === 'raw' && state.auxiliary && <div className="text-[10px] font-mono text-god/80 mb-1.5">世界管理任务返回（独立于正文输入）</div>}
      <PreviewText text={text} />
    </div>}
    {state.debugOpen && <DebugPanel onClose={preview.closeDebug} />}
  </>;
});
