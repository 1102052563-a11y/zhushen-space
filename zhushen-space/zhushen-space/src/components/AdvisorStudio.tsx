import { useLayoutEffect, useRef, useState } from 'react';
import { clearSimulation, runStudio, useStudio, type StudioMode } from '../systems/advisorPlan';
import type { ChatMessage } from '../systems/chatMessage';
import { Direction, StoryPlan } from './AdvisorStory';
import GameGlyph from './GameGlyph';
import './AdvisorStudio.css';

const modes = [
  ['chat', '参谋问答', 'chat'],
  ['guide', '剧情引导', 'compass'],
  ['outline', '剧情大纲', 'book'],
  ['sequence', '剧情序列', 'turn'],
  ['simulate', '平行推演', 'loop'],
] as const;
export type AdvisorMode = typeof modes[number][0];

export function AdvisorModes({ mode, disabled, select }: {
  mode: AdvisorMode; disabled: boolean; select(mode: AdvisorMode): void;
}) {
  const { guiding, active } = useStudio();
  return <nav className="adv-modes" aria-label="参谋模式">
    {modes.map(([key, label, icon]) => {
      const enabled = key === 'guide' ? guiding : (key === 'outline' || key === 'sequence') && active;
      return <button key={key} disabled={disabled} aria-pressed={key === mode}
        onClick={() => select(key)} title={enabled ? label + '已开启' : label}>
        <GameGlyph name={icon} size={16} /><span>{label}</span>
        {enabled && <i aria-label="已开启" />}
      </button>;
    })}
  </nav>;
}

type Props = {
  mode: AdvisorMode;
  messages: readonly ChatMessage[];
  blocked: boolean;
  guest: boolean;
  onBusy(busy: boolean): void;
};
type Confirmation = { prompt: string; label: string; commit(): void };
const progress = {
  guide: '正在拟定剧情方向', outline: '正在构思大纲', sequence: '正在编排序列',
  revise: '正在结合实际行动修订后续', simulate: '正在推演另一种可能',
};
const nextStep = '沿着上次的假设继续推演下一步，保留关键的不确定性。';

export default function AdvisorStudio({ mode, messages, blocked, guest, onBusy }: Props) {
  const studio = useStudio();
  const [drafts, setDrafts] = useState<Partial<Record<AdvisorMode, string>>>({});
  const [pending, setPending] = useState<StudioMode>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [error, setError] = useState('');
  const request = useRef<AbortController>();
  const feed = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const draft = drafts[mode] ?? '';
  const setDraft = (text: string) => setDrafts(old => ({ ...old, [mode]: text }));
  const readOnly = blocked || (guest && mode !== 'simulate');
  const disabled = readOnly || !!pending || !!confirmation;

  useLayoutEffect(() => {
    setConfirmation(undefined);
    setError('');
    return () => {
      request.current?.abort();
      request.current = undefined;
      onBusy(false);
    };
  }, [mode, onBusy]);

  useLayoutEffect(() => {
    if (mode === 'simulate' && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [mode, studio.simulation, pending]);

  if (mode === 'chat') return null;

  function commit(action: () => void) {
    if (readOnly || request.current) return;
    setError('');
    setConfirmation(undefined);
    try { action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  function confirm(prompt: string, label: string, action: () => void) {
    if (disabled) return;
    setError('');
    setConfirmation({ prompt, label, commit: action });
  }

  async function generate(kind: StudioMode) {
    if (readOnly || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(kind);
    onBusy(true);
    setError('');
    try {
      const question = draft.trim() || (kind === 'simulate' ? nextStep : '');
      await runStudio(kind, question, messages, controller.signal);
      if (!controller.signal.aborted) {
        setDraft('');
        if (page.current) page.current.scrollTop = 0;
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setPending(undefined);
        onBusy(false);
      }
    }
  }

  function stop() {
    request.current?.abort();
    request.current = undefined;
    setPending(undefined);
    onBusy(false);
  }

  const props = { studio, draft, setDraft, confirm, commit, generate };
  const simulation = studio.simulation;
  const canSimulate = !disabled && (!!draft.trim() || !!simulation.length);
  return <>
    {readOnly && <p className="adv-notice adv-hint" role="status">
      {blocked ? '请等本回合处理完毕后再操作。' : '联机时仅房主可调整剧情，你可以单独进行平行推演。'}
    </p>}
    {mode === 'simulate' ? <>
      <div className="adv-feed overflow-y-auto" ref={feed}>
        {!simulation.length && !pending && <div className="adv-welcome">
          <div className="adv-emblem" aria-hidden="true"><GameGlyph name="loop" /></div>
          <h3>如果换个选择呢？</h3>
          <p>试走一条岔路，再沿着结果追问。<br />推演单独保存，不改变正文、任务和角色状态。</p>
          <button className="adv-tool" disabled={disabled || !!draft}
            onClick={() => setDraft('如果我拒绝眼前的交易，谁最先改变立场？推演到下一个关键选择。')}>
            试试拒绝眼前的交易 <GameGlyph name="advance" size={14} />
          </button>
        </div>}
        {simulation.map(({ question, answer }, index) => <div className="adv-branch" key={index}>
          <div className="adv-question adv-text" data-no-i18n="">{question}</div>
          <div className="adv-author"><GameGlyph name="loop" />平行推演<span>第 {index + 1} 次</span></div>
          <div className="adv-text" data-no-i18n="">{answer}</div>
        </div>)}
        {pending && <div className="adv-question adv-text">{draft.trim() || nextStep}</div>}
      </div>
      <div className="adv-compose">
        <div className="adv-input">
          <textarea rows={2} disabled={disabled} maxLength={2000} value={draft} aria-label="推演假设"
            placeholder={simulation.length ? '输入追问，或直接继续上次推演…' : '假如我当时选择了…'}
            onChange={e => setDraft(e.currentTarget.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (canSimulate && !e.repeat) void generate('simulate');
            }} />
          <button className="adv-primary" disabled={!canSimulate} onClick={() => void generate('simulate')}>
            {simulation.length ? '继续推演' : '开始推演'}
          </button>
        </div>
        <div className="adv-caption">
          <span>独立保存最近 12 次，追问参考近 4 次。</span>
          <button className="ml-auto" disabled={disabled || (!simulation.length && !draft)} onClick={() =>
            confirm('清空当前世界的全部推演记录和草稿？', '确认清空', () => { clearSimulation(); setDraft(''); })}>
            清空推演
          </button>
        </div>
      </div>
    </> : <div className="adv-studio overflow-y-auto" key={mode} ref={page}>
      <fieldset disabled={disabled}>
        {mode === 'guide' ? <Direction {...props} /> : <StoryPlan {...props} mode={mode} />}
      </fieldset>
    </div>}
    {pending && <div className="adv-notice adv-progress" role="status">
      <span>{progress[pending]}…</span>
      <button className="adv-stop" onClick={stop}><GameGlyph name="stop" size={14} />停止</button>
    </div>}
    {confirmation && <div className="adv-notice adv-confirm" role="alert">
      <p>{confirmation.prompt}</p>
      <button autoFocus onClick={() => setConfirmation(undefined)}>取消</button>
      <button className="adv-primary" disabled={readOnly} onClick={() => commit(confirmation.commit)}>{confirmation.label}</button>
    </div>}
    {error && <div className="adv-notice adv-error" role="alert">
      <span>{error}</span><button aria-label="关闭错误提示" onClick={() => setError('')}><GameGlyph name="close" /></button>
    </div>}
  </>;
}
