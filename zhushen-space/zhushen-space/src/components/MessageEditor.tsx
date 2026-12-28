import { useId } from 'react';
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

export default function MessageEditor({ msg, draft, onSaveEdit, onCancelEdit, current }: Required<EditProps> & {
  msg: ChatMessage;
  current?: boolean;
}) {
  const noteId = useId();
  const { id, text = msg.content, busy } = useStore(draft);
  const user = msg.role === 'user';
  let note = user ? '保存只改这条行动，不会自动发送。' : '保存只改正文，不会重算角色、物品或任务。';
  if (current === false) note = '这是历史记录。保存不会重做当时的回合，可能使当前回退点失效。建议先存档。';
  else if (user) note += current
    ? '有回退点时，可用「重新生成正文」重做最新回合，可能再次计费。'
    : '「重新生成正文」只针对最新回合。';
  const effects: string[] = [];
  if (user && (msg.dice?.length || msg.diceBlock != null)) {
    effects.push(!msg.dice?.length && msg.diceBlock === '' ? '修改行动会清除原来的免检记录。' : '修改行动会清除本楼的检定记录。');
  }
  if (!user && msg.dndChoices?.length) effects.push('修改正文会移除本楼的 ' + msg.dndChoices.length + ' 个行动选项。');
  if (msg.raw != null && msg.raw !== msg.content) effects.push('保存时将用框内文字替代原始文本。');
  async function submit() {
    if (draft.getState().busy) return;
    draft.setState({ busy: true });
    try { await onSaveEdit(id, text); }
    finally { draft.setState({ busy: false }); }
  }
  return (
    <fieldset disabled={busy} aria-busy={busy} className={user ? 'min-w-0 w-full max-w-sm space-y-2' : 'min-w-0 space-y-2'}>
      <textarea value={text} autoFocus aria-describedby={noteId} aria-label={user ? '编辑本楼行动' : '编辑本楼正文'}
        onChange={e => draft.setState({ text: e.target.value })}
        rows={user ? draftRows(text, 3, 20) : draftRows(text, 6, 28)}
        className={`w-full bg-void border border-god/40 rounded-lg px-3 py-2 leading-relaxed outline-none focus:border-god/70 resize-y ${user ? 'text-sm text-god/90 font-mono' : 'text-[16px] text-slate-200'}`}
      />
      <p id={noteId} className="text-xs leading-relaxed text-slate-300 [overflow-wrap:anywhere]">
        {note}{effects.length > 0 && <span className="block text-amber-300">{effects.join('')}</span>}
      </p>
      <div className={`flex items-center gap-2 flex-wrap ${user ? 'justify-end' : ''}`}>
        <button type="button" onClick={submit}
          className="px-3 py-1 rounded border border-god/40 text-god bg-god/10 hover:bg-god/20 text-[13px] font-mono transition-colors">
          {busy ? '保存中…' : '✓ 保存'}
        </button>
        <button type="button" onClick={onCancelEdit}
          className="px-3 py-1 rounded border border-edge text-dim hover:text-slate-300 text-[13px] font-mono transition-colors">取消</button>
      </div>
    </fieldset>
  );
}
