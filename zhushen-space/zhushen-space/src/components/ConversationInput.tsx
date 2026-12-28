import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useComposer } from '../store/composerStore';
import { useCombat } from '../store/combatStore';
import { useDice } from '../store/diceStore';
import { usePlayer } from '../store/playerStore';
import { dndChoicesEnabled } from '../systems/dndChoices';
import { choiceDraftHint, prepareDndChoices } from './timelineChoices';
import { useImageViewer } from '../store/imageViewerStore';
import { useSettings } from '../store/settingsStore';
import { useMp } from '../store/multiplayerStore';
import { MAX_INPUT_IMAGES } from '../systems/inputImages';
import type { useInputImages } from '../systems/useInputImages';
import { selectedAdvanceText } from '../systems/useAutoAdvance';
import { ComposerTextarea, ComposerSendButton, EncounterButton } from './ChatComposer';
import GameGlyph from './GameGlyph';
import NarrativePaceOption from './NarrativePaceOption';

export function ChoiceDraftHint({ rows }: { rows: readonly string[] }) {
  const active = useCombat(s => s.battle.active);
  const connection = useMp(s => s.status);
  const hero = usePlayer(s => s.profile.name || '主角');
  const enabled = useDice(s => dndChoicesEnabled(s.settings, active, connection));
  const options = useMemo(() => prepareDndChoices(rows), [rows]);
  const hint = useComposer(s => enabled ? choiceDraftHint(s.value, options, hero) : '');
  if (!hint) return null;
  return <div role="status" className={'shrink-0 px-3 py-1 text-xs leading-5 ' +
    (hint.startsWith('已选') ? 'text-teal-300' : 'text-amber-200')}>{hint}</div>;
}

export function RoomProgress({ open }: { open(): void }) {
  const { room, status, role, turn, seats, submission, povBusy } = useMp();
  if (!room || (status !== 'connected' && status !== 'connecting')) return null;
  const count = seats.filter(seat => turn?.inputs?.[seat.seatId]?.text).length;
  const offline = seats.filter(seat => seat.offlineUntil).length;
  const warning = status === 'connecting' || room.hostOfflineUntil || offline > 0 || submission?.status === 'failed';
  const check = turn?.check;
  const checkStatus = check && (check.result
    ? check.skill + (check.result.success ? '成功' : '失败') + ' · ' + check.result.total + ' / DC ' + check.dc
    : '联合检定 · ' + check.skill + (role === 'spectator' ? '待掷骰' : '，查看邀请'));
  const message = status === 'connecting' ? '正在重新连接' : room.hostOfflineUntil ? '房主重连中' :
    povBusy || (turn?.phase === 'generating' ? '剧情生成中' : role === 'spectator' ? '旁观中' :
      submission?.status === 'sending' ? '等待回执' : submission?.status === 'failed' ? '未确认 · 查看原因' :
      offline ? offline + ' 人断线保席中' : checkStatus || (submission?.status === 'confirmed' ? '行动已确认' :
      role === 'host' ? '队友已提交 ' + count + '/' + seats.length : '等待你的行动'));
  return (
    <button onClick={open} aria-label="查看房间和队伍进度"
      className="flex w-full items-center gap-3 px-3 py-1.5 text-xs bg-panel/70 border-t border-edge text-left">
      <span className="truncate text-slate-300">{room.name}</span>
      <span className="shrink-0 text-slate-400">{turn ? '第 ' + (turn.turnId || 1) + ' 回合' : '准备中'}</span>
      <span role="status" className={'ml-auto truncate ' + (warning ? 'text-amber-200' : 'text-teal-300')}>{message}</span>
      <span className="shrink-0 text-slate-300">队伍 ›</span>
    </button>
  );
}

export function PreludeEditor() {
  const compact = useSettings(s => s.compactNarrative);
  const preludePrompt        = useSettings((s) => s.preludePrompt);   // 玩家常驻「前置提示词」（输入框上方可编辑，每回合注入正文最深处）
  const [preludeOpen, setPreludeOpen] = useState(false);   // 「前置提示词」编辑栏展开/收起（输入框上方，默认收起省空间）
  return (
    <>
      <button
        aria-expanded={preludeOpen} onClick={() => setPreludeOpen((o) => !o)}
        className="prelude-trigger" data-active={compact || !!preludePrompt.trim()}
        title="常驻前置提示词：每回合都会随发送注入正文最深处（紧贴你的输入前、权重最高）。玩家场外操作（加点/合成/强化/花费货币…）也会在其下自动追加通报，避免正文 OOC。"
      >
        <GameGlyph name="pin" size={15}/>前置提示词
        {(compact || !!preludePrompt.trim()) && <span className="prelude-enabled" aria-label={compact ? '紧凑叙事已启用' : '已启用'} />}
      </button>
      {preludeOpen && (
        <div className="prelude-editor space-y-1">
          <NarrativePaceOption />
          <textarea
            aria-label="常驻前置提示词"
            value={preludePrompt}
            onChange={(e) => useSettings.getState().setPreludePrompt(e.target.value)}
            rows={2}
            placeholder="常驻前置提示词：每回合随发送注入正文最深处（紧贴输入前·权重最高）。如：请始终以第二人称写；本局强调心理描写…（留空则不注入）"
            className="w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-amber-200/85 focus:outline-none focus:border-god/50 resize-y leading-relaxed"
          />
          <div className="text-xs text-dim">输入的提示词随每回合发送，留空可停用。场外操作通报会自动补充。</div>
        </div>
      )}
    </>
  );
}

type Props = {
  attachments: ReturnType<typeof useInputImages>;
  generating: boolean;
  autoAdvActive: boolean;
  toggleAutoAdvance(): void;
  stopAutoAdvance(): void;
  sendMessage(text?: string): Promise<void>;
  children: ReactNode;
};

export default function ConversationInput({
  attachments, generating,
  autoAdvActive, toggleAutoAdvance, stopAutoAdvance, sendMessage, children,
}: Props) {
  const [dragOverInput, setDragOverInput] = useState(false);            // 拖拽悬停高亮
  const imgFileInputRef = useRef<HTMLInputElement>(null);               // 隐藏的文件选择器（🖼 按钮触发）

  const { queue, view: { items, reading, notice } } = attachments;
  function addImageFiles(files: FileList | File[]) {
    stopAutoAdvance();
    void queue.add(files);
  }
  return (
    <>
      {/* 图片附件条：拖入/粘贴/选择的图片缩略图（可逐张移除）→ 随本回合以多模态喂给视觉正文接口 */}
      {(notice || reading) && (
        <div role="status" className="flex items-center gap-2 border-t border-edge/60 px-3 py-1 text-xs text-amber-200">
          <span>{reading ? '正在处理图片，完成后即可发送。' : notice}</span>
          {!reading && <button onClick={queue.dismiss} className="underline">知道了</button>}
        </div>
      )}
      {items.length > 0 && (
        <div className="shrink-0 border-t border-edge/60 bg-panel/40 px-3 py-1.5 flex items-center gap-2 flex-wrap">
          {items.map((item, i) => (
            <div key={i} className="relative group/att">
              <img
                src={item.src} alt="待发送图片"
                onClick={() => useImageViewer.getState().open(item.src, '待发送图片')}
                className="w-14 h-14 object-cover rounded border border-god/30 cursor-zoom-in"
              />
              <button
                onClick={() => queue.remove([item])}
                title="移除这张图片"
                className="absolute -top-1.5 -right-1.5 w-4 h-4 flex items-center justify-center rounded-full bg-blood text-white text-[10px] leading-none border border-void shadow hover:bg-blood/80"
              >✕</button>
            </div>
          ))}
          <span className="text-[11px] text-dim/50 font-mono">📎 {items.length}/{MAX_INPUT_IMAGES} 张图将随本回合发送（需正文接口为视觉模型，如 GPT-4o / Gemini / Claude）</span>
        </div>
      )}

      {children}

      <div className={`action-composer${dragOverInput ? ' is-dragging' : ''}`}
        onDragOver={(e) => { if (Array.from(e.dataTransfer?.types || []).includes('Files')) { e.preventDefault(); setDragOverInput(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOverInput(false); }}
        onDrop={(e) => { const fs = e.dataTransfer?.files; setDragOverInput(false); if (fs && fs.length) { e.preventDefault(); void addImageFiles(fs); } }}
      >
        <input
          ref={imgFileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => { if (e.target.files) void addImageFiles(e.target.files); e.target.value = ''; }}
        />
        <button
          aria-label="添加图片" onClick={() => imgFileInputRef.current?.click()}
          title="添加图片（也可直接拖入输入框 / 粘贴截图）：随本回合发给正文接口，需接口为视觉模型（GPT-4o / Gemini / Claude 视觉版等）"
          className="w-7 h-7 max-lg:w-9 max-lg:h-9 max-lg:order-2 flex items-center justify-center text-god/80 border border-god/30 rounded text-sm hover:bg-god/10 shrink-0"
        >
          <GameGlyph name="photo" size={19}/>
        </button>
        {/* 输入框 + ↵ 换行钮已拆到 ChatComposer（打字只重渲它，不再整 App 重渲）；值经 composerStore 读写 */}
        <ComposerTextarea onSend={() => { if (!generating && !reading) void sendMessage(); }} onAddImages={(files) => { void addImageFiles(files); }} />
        <button
          aria-label="推进剧情" onClick={() => sendMessage(selectedAdvanceText())}
          disabled={reading || generating}
          title="推进剧情（不用输入·顺当前局势与铺垫/伏笔/约定自然发展一拍，草稿保留）"
          className="w-7 h-7 max-lg:w-9 max-lg:h-9 max-lg:order-2 flex items-center justify-center text-emerald-300 border border-emerald-400/30 rounded hover:bg-emerald-400/10 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <GameGlyph name="advance" size={19}/>
        </button>
        <button
          onClick={toggleAutoAdvance}
          aria-pressed={autoAdvActive}
          aria-label={autoAdvActive ? '停止循环自动推进' : '循环自动推进'}
          disabled={(reading || generating) && !autoAdvActive}
          title={autoAdvActive ? '停止循环自动推进' : '循环自动推进（自动连推数拍·在设置调次数/间隔；输入新行动或添加图片就停）'}
          className={`w-7 h-7 max-lg:w-9 max-lg:h-9 max-lg:order-2 flex items-center justify-center border rounded shrink-0 transition-colors ${autoAdvActive ? 'text-rose-300 border-rose-400/50 bg-rose-500/10 animate-pulse' : 'text-emerald-300/70 border-emerald-400/30 hover:bg-emerald-400/10 disabled:opacity-40 disabled:cursor-not-allowed'}`}
        >
          <GameGlyph name={autoAdvActive ? 'stop' : 'loop'} size={18} />
        </button>
        <EncounterButton />
        <ComposerSendButton reading={reading} generating={generating} onSend={() => { void sendMessage(); }} />
      </div>
    </>
  );
}
