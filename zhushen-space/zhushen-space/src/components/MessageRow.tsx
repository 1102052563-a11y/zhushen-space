import { memo, useRef, useEffect, useMemo } from 'react';
import type { ChatMessage } from '../systems/chatMessage';
import { userToHtml, toHtmlWithImagesCached } from '../systems/narrativeHtml';
import { isStoryImagePlaceholder, useStoryImages } from '../platform/storyImages';
import { useSettings } from '../store/settingsStore';
import { renderPhaseExpand } from '../systems/renderVars';
import { speakLine, resolveSpeakerVoice } from '../systems/tts';
import { readingFontStack } from '../systems/readingFonts';
import { extractHtmlFences, sanitizeHtmlBlock } from '../systems/htmlSanitize';
import { useImageViewer } from '../store/imageViewerStore';
import { useComposer } from '../store/composerStore';
import { useShallow } from 'zustand/react/shallow';
import { useDice } from '../store/diceStore';
import { usePlayer } from '../store/playerStore';
import { useItems } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useTeam } from '../store/adventureTeamStore';
import { prepareChoices, selectedChoices } from './timelineChoices';
import HtmlSandbox from './HtmlSandbox';
import DiceCard from './DiceCard';
import MessageEditor, { type EditProps } from './MessageEditor';
import StoryImageActions, { type StoryImageHandler } from './StoryImageActions';
import MvuCode, { type FillMvuProfiles } from './MvuCode';

/* ══════════ 聊天楼层（模块级 memo 组件·2026-07-23 从 App 内联 JSX 拆出） ══════════
   旧形态：每条消息的整套 JSX 内联在 App 的 map 里、无行级 memo → 每次 App 重渲（打字/流式 100ms flush/
   任意 state 变化）都重新执行并 diff 所有可见行。memo 化后 props 不变的行整体跳过——流式期间每帧只有
   流式那一条重渲（流式 setMessages 用 prev.map 只换那一条的对象引用，其余行引用稳定，正好满足 memo 前提）。
   ⚠向 MessageRow 传的回调必须是 App 侧 useCallback 的稳定引用；对象 prop（reading/ttsDlgOpts）必须 useMemo。
   编辑草稿是本组件局部 state：编辑键入只重渲本行，不再打扰 App。 */

/** 胜率取决于角色面板和检定设置。只有展开的选项才订阅，普通打字不再重复遍历装备和技能。 */
const ChoiceOptions = memo(function ChoiceOptions({ opts }: { opts: string[] }) {
  return opts.some(opt => opt.includes('🎲'))
    ? <CheckedChoices opts={opts} />
    : <ChoiceGrid choices={prepareChoices(opts, false)} />;
});

function CheckedChoices({ opts }: { opts: string[] }) {
  const settings = useDice(s => s.settings.enabled && s.settings.autoMode ? s.settings : null);
  usePlayer(useShallow(({ profile: p }) => settings ? [p.attrs, p.tier, p.level, p.statusEffects, p.bioStrength] : null));
  useItems(s => settings ? s.items : null);
  useCharacters(s => settings ? s.characters.B1 : null);
  useSkillTree(useShallow(s => {
    const progress = settings && s.progress.B1;
    return progress?.activeTreeId ? [progress, s.trees[progress.activeTreeId]] : null;
  }));
  useTeam(s => settings && s.established && !s.disbanded ? s.perks : null);
  return <ChoiceGrid choices={prepareChoices(opts, !!settings)} />;
}

function ChoiceGrid({ choices }: { choices: ReturnType<typeof prepareChoices> }) {
  const selected = useComposer(s => selectedChoices(choices, s.value));
  return (
    <div className="px-3 pb-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
      {choices.map(({ tag, odds, disp, ins }, i) => {
        const letter = String.fromCharCode(65 + i);
        const nsfw = i === choices.length - 1;   // 最后一个（H）= 限制级 18+
        const picked = selected[i] === '1';
        return (
          <button key={i} title={tag && odds != null ? `带检定：发送时按 ${tag.attrLabel}·${tag.difficulty} 自动掷骰（当前胜算约 ${odds}%）` : '点选叠加进输入框，再点取消（可多选，编辑后发送）'}
            onClick={() => useComposer.getState().update((prev) => {
              const cur = prev ?? '';
              const o = ins;
              if (cur.includes(o)) {                                          // 再点已选项 → 取消：移除该项并规整逗号（保留手输文字）
                return cur.replace(o, '').replace(/，\s*，/g, '，').replace(/^[，\s]+|[，\s]+$/g, '');
              }
              const base = cur.replace(/[，,\s]+$/, '');                       // 末尾已有分隔则复用，避免叠重
              return base ? `${base}，${o}` : o;                              // 叠加而非覆盖；单行输入框用「，」分隔（换行会被 input 吞掉看不见）
            })}
            className={`text-left rounded-lg border px-3 py-2 text-sm leading-snug transition-colors ${nsfw ? 'border-rose-500/40 bg-rose-500/5 text-rose-200/90 hover:bg-rose-500/15' : 'border-edge bg-panel/40 text-slate-300 hover:border-god/40 hover:text-god'} ${picked ? 'ring-1 ring-god/50' : ''}`}>
            <span className="font-mono text-[12px] text-dim/50 mr-1.5">{picked ? '✓' : letter}{nsfw ? '·18+' : ''}</span>{disp}
            {tag && odds != null && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 align-middle text-[11px] font-mono px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300/90 whitespace-nowrap">
                🎲{tag.attrLabel}·{tag.difficulty} ~{odds}%
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

interface MessageRowProps extends EditProps {
  msg: ChatMessage;
  isLast: boolean;      // 末楼：挂 .last_mes 别名类（ST 美化 CSS 常用锚点）；只在追加新楼时翻转，最多重渲 2 行
  reading: ReturnType<typeof useSettings.getState>['reading'];
  thinkDisplay: 'hidden' | 'fold' | 'open';
  ttsDlgOpts: { speakable: boolean; npcNames: string[] } | undefined;
  storyImgBusy: boolean;
  choicesOpen: boolean;
  onToggleChoices: (id: number) => void;
  onReRollMvu?: (id: number, issueIndex?: number) => void;
  onRepairMvu?: (id: number) => void;
  onApplyEditedMvu?: (id: number, code: string) => Promise<{ ok: boolean; message?: string; issues?: import('../systems/mvu/settlementGroups').MvuIssue[] }>;
  canUndoMvu?: boolean;
  mvuBlockReason?: string;
  onFillMvuProfiles?: FillMvuProfiles;
  onStartEdit?: (id: number) => void;
  onRegenImage: (msgId: number, idx: number) => void;
  onEditImagePrompt: (msgId: number, idx: number, prompt: string) => void;
  onManualImages: StoryImageHandler;
}

const MessageRow = memo(function MessageRow({ msg, isLast, draft, reading, thinkDisplay, ttsDlgOpts, storyImgBusy, choicesOpen,
  onToggleChoices, onReRollMvu, onRepairMvu, onApplyEditedMvu, canUndoMvu, mvuBlockReason, onFillMvuProfiles, onStartEdit, onSaveEdit, onCancelEdit,
  onRegenImage, onEditImagePrompt, onManualImages }: MessageRowProps) {
  const illustClickTimer = useRef<number | null>(null);          // 正文配图单击/双击消歧：单击延时开灯箱，双击则取消并重生成
  const media = useStoryImages(msg);
  useEffect(() => () => {
    // 250ms 内换图、换楼或进入编辑时，原图地址可能已失效。
    if (illustClickTimer.current !== null) window.clearTimeout(illustClickTimer.current);
    illustClickTimer.current = null;
  }, [msg.id, msg.role, msg.images, msg.inputImages, draft]);
  const retryImages = media.error && (
    <button type="button" onClick={media.retry} title={media.error}
      className="my-1 rounded border border-amber-400/40 px-2 py-1 text-xs text-amber-300">
      本楼有图片未能载入，点击重试
    </button>
  );
  // 前端卡（默认关）：开着才把 ```html 围栏抽成沙箱 iframe（HtmlSandbox·memo——html 不变绝不重渲，流式期间 iframe 不重载）。
  // 设置零订阅读取（切开关后回聊天视图必整树重渲，够新）；抽取按 content 记忆化（纯正则、便宜）。
  const sandboxOn = (() => { try { return useSettings.getState().renderHtmlSandbox === true; } catch { return false; } })();
  const fenceSplit = useMemo(
    () => (sandboxOn && msg.role !== 'user' && msg.content.includes('```') ? extractHtmlFences(msg.content) : null),
    [sandboxOn, msg.role, msg.content],
  );
  return (
    // ST 兼容别名：.mes / .last_mes / is_user 属性（+内部 .mes_block/.mes_text）——纯挂名零样式，让酒馆美化包选择器直接命中
    <div data-msg-id={msg.id} {...({ is_user: msg.role === 'user' ? 'true' : 'false' } as any)} className={`mes${isLast ? ' last_mes' : ''}${msg.role === 'user' ? ' flex justify-end' : ''}`}>
      {draft ? (
        <MessageEditor msg={msg} draft={draft} onSaveEdit={onSaveEdit} onCancelEdit={onCancelEdit} />
      ) : msg.role === 'user' ? (
        <div className="group flex items-start justify-end gap-1.5">
          {onStartEdit && <button
            onClick={() => onStartEdit(msg.id)}
            title="编辑这条你发送的内容（只改本楼文本，不会重新发送/触发演化；想按新内容重写正文，改完点「⟳ 重新生成」）"
            className="mt-1 shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 max-lg:opacity-60 transition-opacity w-7 h-7 flex items-center justify-center rounded-md border border-edge bg-void/85 text-dim/60 hover:text-god hover:border-god/40"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
          </button>}
          <div className="flex flex-col items-end min-w-0 mes_block">
            <div className="max-w-sm px-4 py-2 rounded-xl bg-god/10 border border-god/20 text-sm text-god/90 font-mono mes_text"
              dangerouslySetInnerHTML={{ __html: userToHtml(msg.content) }} />
            {media.inputImages && media.inputImages.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 justify-end max-w-sm">
                {media.inputImages.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt="发送的图片" loading="lazy" decoding="async"
                    onClick={() => { if (!isStoryImagePlaceholder(src)) useImageViewer.getState().open(src, '发送的图片'); }}
                    className="max-w-[160px] max-h-40 rounded-lg border border-god/25 cursor-zoom-in"
                  />
                ))}
              </div>
            )}
            {retryImages}
            {msg.dice && msg.dice.map((d, i) => <DiceCard key={i} data={d} />)}
          </div>
        </div>
      ) : (
        <div className="group relative mes_block">
          <div className="narrative-actions absolute top-0 right-0 z-10 flex items-center gap-1">
            {onStartEdit && <button
              onClick={() => onStartEdit(msg.id)}
              title="编辑这段正文"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity w-7 h-7 flex items-center justify-center rounded-md border border-edge bg-void/85 text-dim/60 hover:text-god hover:border-god/40"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
            </button>}
          </div>
          <div className="narrative-heading" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor">
              <path d="M2 4q4-1 8 2 4-3 8-2v12q-4-1-8 1-4-2-8-1zM10 6v11" />
            </svg>
            <span>剧情</span>
          </div>
          {/* 思维链折叠块：类名对齐 SillyTavern Reasoning（mes_reasoning_*），酒馆思维链美化 CSS 可直接命中。
              内容走 React 文本渲染（自动转义·think 里的 <标签> 不会当 HTML）；think 永不进提示词历史/演化/导出。
              流式思考中（正文未开始）自动展开，正文出现即收起；open 模式恒展开。 */}
          {msg.think && thinkDisplay !== 'hidden' && (
            <details className="mes_reasoning_details" open={thinkDisplay === 'open' || !msg.content}>
              <summary className="mes_reasoning_summary">
                <span className="mes_reasoning_header_title">💭 {msg.content ? '思考过程' : '思考中…'}</span>
              </summary>
              <div className="mes_reasoning">{msg.think}</div>
            </details>
          )}
          <div
            className="text-slate-300 narrative-content mes_text"
            data-dlg={reading.dialogueHl === false ? '0' : '1'}
            data-inner={reading.innerDim === false ? '0' : '1'}
            style={{ fontSize: `${reading.fontSize}px`, letterSpacing: `${reading.letterSpacing}px`, fontFamily: readingFontStack(reading.fontFamily), '--narr-lh': String(reading.lineHeight), '--narr-para': `${reading.paraSpacing ?? 0.45}em` } as any}
            onClick={(e) => {
              const t = e.target as HTMLElement;
              const play = t.closest('.dialogue-play') as HTMLElement | null;   // 行内对话小喇叭 → 用说话人音色朗读该句
              if (play) { e.preventDefault(); const line = play.dataset.line || ''; const spk = play.dataset.speaker || ''; if (line) void speakLine(line, spk ? resolveSpeakerVoice(spk) : undefined); return; }
              const regen = t.closest('.illust-regen') as HTMLElement | null;
              if (regen) { e.preventDefault(); onRegenImage(msg.id, Number(regen.dataset.imgIdx)); return; }   // 点右上🔄重新生成（手机不用双击）
              const editP = t.closest('.illust-edit-prompt') as HTMLElement | null;
              if (editP) { e.preventDefault(); const i = Number(editP.dataset.imgIdx); const im = msg.images?.[i]; if (im) onEditImagePrompt(msg.id, i, im.prompt || ''); return; }   // 点✏️编辑提示词
              const el = t.closest('.story-illust') as HTMLElement | null;
              if (!el) return;
              const idx = Number(el.dataset.imgIdx);
              if (illustClickTimer.current) { clearTimeout(illustClickTimer.current); illustClickTimer.current = null; }
              const im = media.images?.[idx];
              if (!im || isStoryImagePlaceholder(im.url)) return;
              illustClickTimer.current = window.setTimeout(() => {   // 延时开灯箱：若紧跟双击会被取消
                illustClickTimer.current = null;
                useImageViewer.getState().open(im.url, im.nsfw || '正文配图');
              }, 250);
            }}
            onDoubleClick={(e) => {
              const el = (e.target as HTMLElement).closest('.story-illust') as HTMLElement | null;
              if (!el) return;
              if (illustClickTimer.current) { clearTimeout(illustClickTimer.current); illustClickTimer.current = null; }   // 取消单击开灯箱
              onRegenImage(msg.id, Number(el.dataset.imgIdx));
            }}
            dangerouslySetInnerHTML={{ __html: toHtmlWithImagesCached(msg.id, renderPhaseExpand(msg.id, fenceSplit && fenceSplit.fences.length ? fenceSplit.text : msg.content), media.images, ttsDlgOpts) }}
          />
          {retryImages}
          {/* 前端卡沙箱：抽出的 ```html 围栏按序渲染在正文之后（正文里留【🧩 前端卡 n】占位行对应） */}
          {fenceSplit && fenceSplit.fences.map((f, fi) => <HtmlSandbox key={fi} html={f} />)}
          {msg.role === 'assistant' && msg.mvu && <MvuCode result={msg.mvu} story={msg.content} latest={isLast}
            id={msg.id} canUndo={canUndoMvu} onReRoll={onReRollMvu} onRepairMvu={onRepairMvu} onApplyEditedMvu={onApplyEditedMvu}
            mvuBlockReason={mvuBlockReason} onFillMvuProfiles={onFillMvuProfiles} />}
          {msg.role === 'assistant' && <StoryImageActions msg={msg} busy={storyImgBusy} onAction={onManualImages} />}
          {msg.fanficNote && (
            <details className="mt-2 rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5 px-3 py-2 text-[13px]">
              <summary className="cursor-pointer text-fuchsia-300/80 font-mono select-none">🔍 同人搜索内容</summary>
              <div className="mt-2 text-slate-300 whitespace-pre-wrap leading-relaxed">{msg.fanficNote}</div>
            </details>
          )}
          {msg.factNote && (
            <details className="mt-2 rounded-lg border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-[13px]">
              <summary className="cursor-pointer text-sky-300/80 font-mono select-none">🔎 事实查证</summary>
              <div className="mt-2 text-slate-300 whitespace-pre-wrap leading-relaxed">{msg.factNote}</div>
            </details>
          )}
          {/* 剧情选项：附在本楼正文末尾，点击展开查看（点选叠加进输入框）*/}
          {msg.choices && msg.choices.length > 0 && (
            <div className="mt-2 rounded-lg border border-fuchsia-500/25 bg-fuchsia-500/5">
              <button
                onClick={() => onToggleChoices(msg.id)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-[12px] font-mono text-fuchsia-300/80 hover:text-fuchsia-200 transition-colors">
                <span>🎭 剧情选项</span>
                <span className="px-1 rounded bg-void/60 text-dim/70">{msg.choices.length}</span>
                <span className="flex-1 text-left text-dim/40 truncate">{choicesOpen ? '可多选 · 点选叠加，再点取消' : '点击展开 · 可多选叠加'}</span>
                <span className={`transition-transform ${choicesOpen ? 'rotate-180' : ''}`}>▾</span>
              </button>
              {choicesOpen && <ChoiceOptions opts={msg.choices} />}
            </div>
          )}
          {/* 小剧场沿用正文的 HTML 过滤，兼容读档时已有的旧内容。 */}
          {msg.theaterHtml && (
            <div className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.04] px-3 py-2">
              <div className="text-[12px] font-mono text-amber-300/80 mb-1.5 select-none">🎭 小剧场 · 番外彩蛋</div>
              <div className="zs-theater text-[13px] leading-relaxed text-slate-200" dangerouslySetInnerHTML={{ __html: sanitizeHtmlBlock(msg.theaterHtml) }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default MessageRow;
