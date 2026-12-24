import { createStore, useStore } from 'zustand';
import type { ChatMessage } from '../systems/chatMessage';
import { draftRows } from './timelineWindow';

// 分页切换可能卸载行组件。每次编辑单独持有一份草稿，只有编辑器订阅键入和提交状态。
export function createEditDraft(id: number) {
  return createStore<{ id: number; text?: string; busy: boolean }>(() => ({ id, busy: false }));
}

export interface EditProps {
  draft?: ReturnType<typeof createEditDraft>;
  onSaveEdit: (id: number, text: string) => Promise<void>;
  onCancelEdit: () => void;
}

export default function MessageEditor({ msg, draft, onSaveEdit, onCancelEdit }: Required<EditProps> & { msg: ChatMessage }) {
  const { id, text = msg.content, busy } = useStore(draft);
  const user = msg.role === 'user';
  async function submit() {
    if (draft.getState().busy) return;
    draft.setState({ busy: true });
    try { await onSaveEdit(id, text); }
    finally { draft.setState({ busy: false }); }
  }
  return (
    <fieldset disabled={busy} aria-busy={busy} className={user ? 'min-w-0 w-full max-w-sm space-y-2' : 'min-w-0 space-y-2'}>
      <textarea value={text} autoFocus aria-label={user ? '编辑本楼行动' : '编辑本楼正文'}
        onChange={e => draft.setState({ text: e.target.value })}
        rows={user ? draftRows(text, 3, 20) : draftRows(text, 6, 28)}
        className={`w-full bg-void border border-god/40 rounded-lg px-3 py-2 leading-relaxed outline-none focus:border-god/70 resize-y ${user ? 'text-sm text-god/90 font-mono' : 'text-[16px] text-slate-200'}`}
      />
      <div className={`flex items-center gap-2 flex-wrap ${user ? 'justify-end' : ''}`}>
        {user && <span className="text-[11px] text-dim/70 font-mono mr-auto">保存后可点「⟳ 重新生成」按新行动重写正文</span>}
        <button type="button" onClick={submit}
          className="px-3 py-1 rounded border border-god/40 text-god bg-god/10 hover:bg-god/20 text-[13px] font-mono transition-colors">
          {busy ? '保存中…' : '✓ 保存'}
        </button>
        <button type="button" onClick={onCancelEdit}
          className="px-3 py-1 rounded border border-edge text-dim hover:text-slate-300 text-[13px] font-mono transition-colors">取消</button>
        {!user && <span className="text-[11px] text-dim/70 font-mono">仅修改本楼显示文本，不会重新触发演化</span>}
      </div>
    </fieldset>
  );
}
