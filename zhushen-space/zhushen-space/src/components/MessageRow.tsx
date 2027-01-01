import { memo, useRef, useEffect, useMemo } from 'react';
import type { ChatMessage } from '../systems/chatMessage';
import { userToHtml, toHtmlWithImagesCached } from '../systems/narrativeHtml';
import { settlementPresentation } from '../systems/settlementView';
import { WorldSettlement } from './WorldSettlement';
import { isStoryImagePlaceholder, useStoryImages } from '../platform/storyImages';
import { useSettings } from '../store/settingsStore';
import { renderPhaseExpand } from '../systems/renderVars';
import { speakLine, resolveSpeakerVoice } from '../systems/tts';
import { readingFontStack } from '../systems/readingFonts';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { readingScene } from '../systems/readingScene';
import { realmProfile } from '../systems/realmIdentity';
import { realmClock } from '../systems/displayClock';
import { extractHtmlFences, sanitizeHtmlBlock } from '../systems/htmlSanitize';
import { useImageViewer } from '../store/imageViewerStore';
import { useReadingChoices } from '../systems/readingChoices';
import { useComposer } from '../store/composerStore';
import { useDice } from '../store/diceStore';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { dndChoicesEnabled, matchDndChoice } from '../systems/dndChoices';
import { prepareDndChoices, selectDndDraft } from './timelineChoices';
import HtmlSandbox from './HtmlSandbox';
import DiceCard from './DiceCard';
import MessageEditor, { type EditProps } from './MessageEditor';
import StoryImageActions, { type StoryImageHandler } from './StoryImageActions';
import MvuCode from './MvuCode';

/* ══════════ 聊天楼层（模块级 memo 组件·2026-07-23 从 App 内联 JSX 拆出） ══════════
   旧形态：每条消息的整套 JSX 内联在 App 的 map 里、无行级 memo → 每次 App 重渲（打字/流式 100ms flush/
   任意 state 变化）都重新执行并 diff 所有可见行。memo 化后 props 不变的行整体跳过——流式期间每帧只有
   流式那一条重渲（流式 setMessages 用 prev.map 只换那一条的对象引用，其余行引用稳定，正好满足 memo 前提）。
   ⚠向 MessageRow 传的回调必须是 App 侧 useCallback 的稳定引用；对象 prop（reading/ttsDlgOpts）必须 useMemo。
   编辑草稿是本组件局部 state：编辑键入只重渲本行，不再打扰 App。 */

/** 生成中允许预填，正式发送时仍从成稿读取候选与检定。 */
function DndOptions({ msg, latest }: { msg: ChatMessage; latest: boolean }) {
  const active = useCombat(s => s.battle.active);
  const connection = useMp(s => s.status);
  const enabled = useDice(s => dndChoicesEnabled(s.settings, active, connection));
  const preview = useReadingChoices(s => latest && !msg.dndChoices && s.current?.id===msg.id ? s.current.choices : undefined);
  const options = useMemo(() => prepareDndChoices(msg.dndChoices ?? preview), [msg.dndChoices,preview]);
  const selected = useComposer(s => {
    if (!enabled || !latest) return -1;
    const match = matchDndChoice(s.value, options);
    return match ? options.findIndex(item => item === match) : -1;
  });
  const previous = useRef('');
  if (!enabled || !options.length || (msg.narrativeDraft && !preview)) return null;
  const buttons = (
    <div className="grid gap-1.5" aria-label="候选行动">
      {options.map((option, index) => {
        const picked = selected === index;
        const fight = option.kind === 'external';
        const tone = fight ? 'text-rose-300' : option.kind === 'pass' ? 'text-emerald-300' : 'text-amber-200';
        return <button key={option.ins} type="button" disabled={!latest} aria-pressed={picked}
          onClick={() => {
            const composer = useComposer.getState();
            const draft = selectDndDraft(options, picked ? option.ins : composer.value, option.ins, previous.current);
            previous.current = draft.saved;
            composer.fill(draft.value);
          }}
          className={`group/action flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-god ${picked ? 'border-god/70 bg-god/10' : 'border-edge bg-panel/50 enabled:hover:border-god/50 enabled:hover:bg-god/5'}`}>
          <span className="shrink-0 font-mono text-xs text-god/80" aria-hidden="true">{picked ? '✓' : String(index + 1).padStart(2, '0')}</span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium leading-5">
              <span className="break-all text-slate-200">{option.actor}</span>
              <span className={tone}>{option.label}</span>
              {option.dc != null ? <>
                <span className="font-mono text-amber-200">DC {option.dc}</span>
                <span className={option.edge === '优势' ? 'text-emerald-300' : option.edge === '劣势' ? 'text-rose-300' : 'text-slate-400'}>{option.edge}</span>
              </> : <span className="text-slate-400">{fight ? '转入战斗' : '免检定'}</span>}
            </span>
            <span className="mt-0.5 block break-words text-sm leading-relaxed text-slate-300">{option.action}</span>
          </span>
          {latest && <span className="shrink-0 text-god/60 group-hover/action:text-god" aria-hidden="true">{picked ? '撤回' : '›'}</span>}
        </button>;
      })}
    </div>
  );
  if (!latest) return <details className="mt-2 text-xs text-slate-400">
    <summary className="mb-2 cursor-pointer">当时的行动选项 · {options.length} 项</summary>{buttons}
  </details>;
  return <section className="mt-3 border-t border-god/25 pt-3">
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1.5">
      <h4 className="text-sm font-medium text-god">{preview?'下一步行动 · 可先写草稿':'选择下一步行动'}</h4>
      <span className="text-xs text-slate-400">{preview?'本轮完成后再发送，未掷骰。':selected >= 0 ? '已选中，再点可撤回。更换动作后会重新判断。' : '点击填入草稿，发送时才检定。'}</span>
    </div>
    {buttons}
  </section>;
}

// 地点和时间是当前存档的状态，不能拿来标注旧楼。只有当前剧情订阅这些字段。
function CurrentScene() {
  const world = useMisc(s => s.worldName);
  const time = useMisc(s => s.worldTime || s.paradiseTime);
  const location = usePlayer(s => s.profile.location);
  const showTime = useSettings(s => s.storyStrip.on && s.storyStrip.time);
  const home = usePlayer(s => s.profile.homeParadise);
  const current = realmProfile(home, world, location);
  const when = current.hub ? realmClock(time, current.name) : time;
  const scene = readingScene(world ? current.worldName : '', current.location, showTime ? when : '');
  return <ReadingHeading title={scene.title} context={scene.context} />;
}

function ReadingHeading({ title, context }: { title?: string; context?: string }) {
  return <>
    <div className="narrative-heading" aria-hidden={context ? undefined : true}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor">
        <path d="M2 4q4-1 8 2 4-3 8-2v12q-4-1-8 1-4-2-8-1zM10 6v11" />
      </svg>
      <span>{context || '剧情'}</span>
    </div>
    {title && <h2 className="narrative-scene" data-long={title.length > 14 || undefined}>{title}</h2>}
  </>;
}

interface MessageRowProps extends EditProps {
  latestInput?: boolean;
  msg: ChatMessage;
  isLast: boolean;      // 末楼：挂 .last_mes 别名类（ST 美化 CSS 常用锚点）；只在追加新楼时翻转，最多重渲 2 行
  reading: ReturnType<typeof useSettings.getState>['reading'];
  thinkDisplay: 'hidden' | 'fold' | 'open';
  ttsDlgOpts: { speakable: boolean; npcNames: string[] } | undefined;
  storyImgBusy: boolean;
  onReRollMvu?: (id: number, issueIndex?: number, action?: 'repair') => void;
  onRefineMvu?: (id: number) => void;
  onRepairMvu?: (id: number) => void;
  onApplyEditedMvu?: (id: number, code: string, issueIndex?: number) => Promise<{ ok: boolean; message?: string; issues?: import('../systems/mvu/settlementGroups').MvuIssue[] }>;
  canUndoMvu?: boolean;
  mvuBlockReason?: string;
  onStartEdit?: (id: number) => void;
  onRegenImage: (msgId: number, idx: number) => void;
  onEditImagePrompt: (msgId: number, idx: number, prompt: string) => void;
  onManualImages: StoryImageHandler;
}

const MessageRow = memo(function MessageRow({ msg, isLast, latestInput, draft, reading, thinkDisplay, ttsDlgOpts, storyImgBusy,
  onReRollMvu, onRefineMvu, onRepairMvu, onApplyEditedMvu, canUndoMvu, mvuBlockReason, onStartEdit, onSaveEdit, onCancelEdit,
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
  // 先收起原始清单，避免清单内的 HTML 代码块另行跑到实收卡外。
  const presentation = useMemo(
    () => settlementPresentation(msg.content, msg.role === 'assistant' ? msg.settlementReceipt : undefined),
    [msg.content, msg.role, msg.settlementReceipt],
  );
  const fenceSplit = useMemo(
    () => (sandboxOn && msg.role !== 'user' && presentation.text.includes('```') ? extractHtmlFences(presentation.text) : null),
    [sandboxOn, msg.role, presentation.text],
  );
  return (
    // ST 兼容别名：.mes / .last_mes / is_user 属性（+内部 .mes_block/.mes_text）——纯挂名零样式，让酒馆美化包选择器直接命中
    <div data-msg-id={msg.id} {...({ is_user: msg.role === 'user' ? 'true' : 'false' } as any)} className={`mes${isLast ? ' last_mes' : ''}${msg.role === 'user' ? ' flex justify-end' : ''}`}>
      {draft ? (
        <MessageEditor msg={msg} current={msg.role === 'user' ? latestInput : isLast} draft={draft} onSaveEdit={onSaveEdit} onCancelEdit={onCancelEdit} />
      ) : msg.role === 'user' ? (
        <div className={`group flex items-start justify-end gap-1.5 min-w-0 max-w-full${msg.dice?.some(d=>d.table) ? ' w-full' : ''}`}>
          {onStartEdit && <button
            onClick={() => onStartEdit(msg.id)}
            title="编辑这条你发送的内容。保存只修改本楼，不会自动重发。"
            className="mt-1 shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 max-lg:opacity-60 transition-opacity w-7 h-7 flex items-center justify-center rounded-md border border-edge bg-void/85 text-dim/60 hover:text-god hover:border-god/40"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
          </button>}
          <div className="flex flex-col items-end min-w-0 mes_block">
            <div className="max-w-sm max-sm:max-w-full [overflow-wrap:anywhere] px-4 py-2 rounded-xl bg-god/10 border border-god/20 text-sm text-god/90 font-mono mes_text"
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
            {msg.dice?.map((d,i) => msg.dice!.length === 1
              ? <DiceCard key={i} data={d} />
              : <details className="roll-beat" key={i}>
                  <summary>
                    <span className="roll-number">第 {i+1} 拍</span>
                    <span className="roll-title">{d.actorName} · {d.action || d.attrLabel}</span>
                    <span className="roll-grade" data-ok={d.success}>{d.story?.outcome || d.level}</span>
                  </summary>
                  <DiceCard data={d}/>
                </details>)}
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
          {isLast && msg.role === 'assistant' && !msg.narrativeDraft && !presentation.receipt && !msg.settlementReceipt
            ? <CurrentScene /> : <ReadingHeading />}
          {/* 思维链折叠块：类名对齐 SillyTavern Reasoning（mes_reasoning_*），酒馆思维链美化 CSS 可直接命中。
              内容走 React 文本渲染（自动转义·think 里的 <标签> 不会当 HTML）；think 永不进提示词历史/演化/导出。
              流式和已完成的消息使用同一默认状态，用户仍可手动切换。 */}
          {msg.think && thinkDisplay !== 'hidden' && (
            <details className="mes_reasoning_details" open={thinkDisplay === 'open'}>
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
            dangerouslySetInnerHTML={{ __html: toHtmlWithImagesCached(msg.id, renderPhaseExpand(msg.id,
              fenceSplit?.fences.length ? fenceSplit.text : presentation.text), media.images, ttsDlgOpts) }}
          />
          {presentation.receipt ? <WorldSettlement receipt={presentation.receipt} record={presentation.record} latest={isLast} />
            : msg.role === 'assistant' && msg.settlementReceipt && Array.isArray(msg.settlementReceipt.actual) &&
            Array.isArray(msg.settlementReceipt.notes) && (
            <section className="my-3 p-3 rounded-lg border border-emerald-400/35 bg-emerald-900/10 text-[13px] leading-relaxed break-words" aria-label="本次清算实收" data-settle-report="legacy">
              <h4 className="font-semibold text-emerald-300 mb-2">清算实收　{String(msg.settlementReceipt.world)}</h4>
              <ul className="grid gap-1 sm:grid-cols-2 font-mono text-slate-200">
                {msg.settlementReceipt.actual.map((line, i) => <li key={i}>{String(line)}</li>)}
              </ul>
              {isLast && msg.settlementReceipt.careNeeded===true && <button type="button"
                className="my-2 rounded-md border border-god/40 px-3 py-2 text-god hover:bg-god/10"
                onClick={()=>useComposer.getState().appendOnce('我检查当前伤势、生命和能量，只询问治疗方案、需要的时间及费用，暂不治疗，不付款，等我决定。')}>
                询问治疗方案 · 填入草稿
              </button>}
              {msg.settlementReceipt.notes.length > 0 && <div className="mt-2 pt-2 border-t border-edge space-y-1 text-amber-200/90">
                {msg.settlementReceipt.notes.map((note, i) => <p key={i}>{String(note)}</p>)}
              </div>}
            </section>
          )}
          {retryImages}
          {/* 前端卡沙箱：抽出的 ```html 围栏按序渲染在正文之后（正文里留【🧩 前端卡 n】占位行对应） */}
          {fenceSplit && fenceSplit.fences.map((f, fi) => <HtmlSandbox key={fi} html={f} />)}
          {msg.role === 'assistant' && msg.mvu && <MvuCode result={msg.mvu} story={msg.content} latest={isLast}
            id={msg.id} canUndo={canUndoMvu} onReRoll={onReRollMvu} onRepairMvu={onRepairMvu} onApplyEditedMvu={onApplyEditedMvu}
            mvuBlockReason={mvuBlockReason} onRefine={onRefineMvu} />}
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
          {msg.dndChoices?.length || isLast ? <DndOptions msg={msg} latest={isLast} /> : null}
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
