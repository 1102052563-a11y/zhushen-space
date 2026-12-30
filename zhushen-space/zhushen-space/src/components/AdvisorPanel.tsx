import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAdvisor, type AdvisorMsg } from '../store/advisorStore';
import { useCalendar } from '../store/calendarStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { acceptAdvisorCard, advisorContext, advisorRoute, askAdvisor } from '../systems/advisor';
import type { ChatMessage } from '../systems/chatMessage';
import { KIND_META, parseProposals, proposalLines, proposalTarget, type Proposal } from '../systems/proposalCard';
import { bumpAutoSave } from '../systems/saveManager';
import AdvisorStudio, { AdvisorModes, type AdvisorMode } from './AdvisorStudio';
import AdvisorHelp from './AdvisorHelp';
import ApiRoutePicker from './ApiRoutePicker';
import GameGlyph from './GameGlyph';
import { PanelMark } from './PanelChrome';
import './AdvisorPanel.css';

const prompts = [
  ['compass', '分析局势', '眼下最大的风险和机会是什么？给我两条走法，比较代价和退路。'],
  ['user', '揣摩动机', '结合刚刚发生的事，分析在场人物的动机。哪些有证据，哪些只是推测？'],
  ['search', '梳理伏笔', '还有哪些线索没有回收？最值得先查哪条，为什么？'],
  ['turn', '设计支线', '根据眼下的局势，设计一条三环支线任务，每一环都给我不同的选择。'],
  ['pin', '埋下伏笔', '围绕最近发生的一件小事埋一条伏笔，给出自然的回收时机。'],
  ['book', '安排节日', '为当前世界设计一个有当地特色的节日，拟一份世界历提案。'],
] as const;

function Suggestions({ pick }: { pick(text: string): void }) {
  return <div className="adv-prompts">
    {prompts.map(([icon, label, text]) =>
      <button key={label} title={text} onClick={() => pick(text)}>
        <GameGlyph name={icon} />{label}<span aria-hidden="true">↗</span>
      </button>)}
  </div>;
}

type Props = {
  messages: readonly ChatMessage[];
  blocked: boolean;
  guest: boolean;
  onClose(): void;
};
type Menu = 'reference' | 'route' | 'clear' | 'prompts' | 'help';
type CardProps = {
  message: AdvisorMsg;
  card: Proposal;
  index: number;
  disabled: boolean;
  guest: boolean;
  revise(text: string): void;
};

function ProposalView({ message, card, index, disabled, guest, revise }: CardProps) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const applied = message.applied?.includes(index);
  const label = KIND_META[card.kind].label;
  const lines = proposalLines(card);
  const target = proposalTarget(card);
  const missing = !!card.ref && !target;
  const subject = card.ref ? '修改' + label + ' · ' + (target || card.ref) : '新增' + label;

  function apply() {
    if (disabled || guest || applied) return;
    setConfirming(false);
    const result = acceptAdvisorCard(message, index);
    setError(result.ok ? '' : result.msg);
    if (result.ok) void bumpAutoSave();
  }

  return <article className="adv-proposal" data-applied={!!applied}>
    <header>
      <GameGlyph name={card.kind === 'quest' ? 'turn' : card.kind === 'thread' ? 'pin' : 'book'} />
      <strong>{subject}</strong>
      {applied ? <span>✓ 已应用</span> : <span>待确认</span>}
    </header>
    <dl>{lines.map(({ label, value }, i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!applied && <>
      {error && <p className="adv-warning" role="alert">{error}</p>}
      {guest || missing
        ? <p className="adv-hint">{guest ? '联机时仅房主可应用提案。' : '原条目已失效，无法应用。'}</p>
        : confirming
          ? <footer>
              <p>将{card.ref ? '修改' : '写入'}当前存档中的{label}，不会推进回合。</p>
              <button onClick={() => setConfirming(false)}>取消</button>
              <button className="adv-primary" onClick={apply} disabled={disabled}>确认应用</button>
            </footer>
          : <footer>
              <button disabled={disabled} onClick={() => revise(
                '请调整这份' + subject + '草案' + (card.ref ? '（编号 ' + card.ref + '）' : '') + '。\n' +
                lines.map(l => l.label + '　' + l.value).join('\n') + '\n我的修改意见是'
              )}>让参谋调整</button>
              <button className="adv-primary" disabled={disabled} onClick={() => setConfirming(true)}>应用</button>
            </footer>}
    </>}
  </article>;
}

const Reply = memo(function Reply({ message, disabled, guest, revise }: Omit<CardProps, 'card' | 'index'>) {
  const { text, cards, invalid } = useMemo(() => parseProposals(message.content, String(message.id)), [message.content, message.id]);
  return <div className="adv-reply">
    <div className="adv-author"><PanelMark id="advisor" compact />参谋{message.turn != null && <span>第 {message.turn} 回合</span>}</div>
    {text && <div className="adv-text" data-no-i18n="">{text}</div>}
    {cards.map((card, index) => <ProposalView key={card.id} {...{ message, card, index, disabled, guest, revise }} />)}
    {invalid > 0 && <p className="adv-warning">{invalid} 张提案格式不完整或字段无效，已跳过。可以请参谋重新拟定。</p>}
  </div>;
});

function ArchivedMessage({ message }: { message: AdvisorMsg }) {
  // 旧记录保留原内容，无法确认世界归属的卡片不能再应用到当前进度。
  const parsed = message.role === 'assistant' ? parseProposals(message.content) : undefined;
  return <div className="adv-text" data-no-i18n="">
    <b>{message.world == null ? '旧版' : message.world || '轮回乐园'} · {parsed ? '参谋' : '我'}</b>{'\n'}
    {parsed?.text ?? message.content}
    {parsed?.cards.map((card, i) => <details key={i}>
      <summary>{KIND_META[card.kind].label}提案{message.applied?.includes(i) && ' · 已应用'}</summary>
      {proposalLines(card, message.world ?? '旧版未标注').map(l => l.label + '　' + l.value).join('\n')}
    </details>)}
    {!!parsed?.invalid && <details><summary>查看原始回复</summary>{message.content}</details>}
  </div>;
}

function Route() {
  useSettings(s => s.apiRoutes);
  useSettings(s => s.apiLibrary);
  const { label, chain } = advisorRoute();
  return <>
    <p className="adv-hint">五个页面共用参谋接口。未指定时会尝试已有的杂项演化或正文接口。生成、问答与推演按所用接口计费。</p>
    <p className="adv-hint mb-2">{label}{chain.length ? ' · ' + chain.map(api => api.modelId || '默认模型').join(' → ') : ''}</p>
    <ApiRoutePicker routeKey="advisor" />
  </>;
}

// 独立订阅参考资料，避免输入问题或逐字显示回答时重复计算人物状态与任务清单。
const Reference = memo(function Reference({ messages, open, toggle, busy }: Pick<Props, 'messages'> & {
  open: boolean; toggle(key: Menu): void; busy: boolean;
}) {
  const withStory = useAdvisor(s => s.withStory);
  useMisc();
  usePlayer(s => s.profile);
  useGame(s => s.player);
  useNpc(s => s.npcs);
  useCalendar(s => s.items);
  const context = advisorContext(messages, withStory);
  return <>
    <button className="adv-reference" onClick={() => toggle('reference')} aria-expanded={open}>
      <GameGlyph name="book" />
      <b>参考资料</b>
      <span>{context.tasks} 任务 · {context.threads} 伏笔 · {context.actors} 在场{!withStory && ' · 不附正文'}</span>
      <GameGlyph name="down" size={14} />
    </button>
    {open && <div className="adv-options">
      <label className="flex items-center gap-2">
        <input type="checkbox" disabled={busy} checked={withStory}
          onChange={e => useAdvisor.getState().setWithStory(e.currentTarget.checked)} />
        附带最近行动和正文（最多 4 条）
      </label>
      <p className="adv-hint">此开关适用于各页的手动请求。大纲自动核对会单独发送本轮行动和正文，可在「剧情大纲」关闭动态调整。</p>
      <p className="adv-hint">提问时会参考以下资料和本世界最近 6 轮问答。历史提案仅保留类型。</p>
      <div className="adv-text" data-no-i18n="">{context.text}</div>
    </div>}
  </>;
});

export default function AdvisorPanel({ messages, blocked, guest, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController>();
  const follow = useRef(true);
  const msgs = useAdvisor(s => s.msgs);
  const world = useMisc(s => s.worldName);
  const turn = useMisc(s => s.turnCount);
  const draft = useAdvisor(s => s.draft);
  const setDraft = useAdvisor(s => s.setDraft);
  const [pending, setPending] = useState('');
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<Menu>();
  const [mode, setMode] = useState<AdvisorMode>('chat');
  const [studioBusy, setStudioBusy] = useState(false);
  const withStory = useAdvisor(s => s.withStory);
  const busy = !!pending;
  const current = useMemo(() => msgs.filter(m => m.world === world), [msgs, world]);
  const other = msgs.length - current.length;
  const empty = !current.length && !busy;
  const toggle = useCallback((key: Menu) => setMenu(old => old === key ? undefined : key), []);
  const studioProgress = useCallback((working: boolean) => {
    if (working) setMenu(undefined);
    setStudioBusy(working);
  }, []);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (window.innerWidth >= 1024) input.current?.focus({ preventScroll: true });
    return () => { request.current?.abort(); el.close(); };
  }, []);

  useLayoutEffect(() => {
    const el = feed.current;
    if (el && follow.current && !empty) el.scrollTop = el.scrollHeight;
  }, [current.length, busy, preview, empty, mode]);

  function close() {
    request.current?.abort();
    onClose();
  }

  const fill = useCallback((text: string) => {
    const old = useAdvisor.getState().draft.trimEnd();
    setDraft(old ? old + '\n' + text : text);
    setMenu(undefined);
    setError('');
    input.current?.focus();
    requestAnimationFrame(() => {
      const el = input.current;
      if (el) { el.setSelectionRange(el.value.length, el.value.length); el.scrollTop = el.scrollHeight; }
    });
  }, [setDraft]);

  async function send() {
    const question = draft.trim();
    if (!question || request.current || blocked) return;
    const controller = new AbortController();
    request.current = controller;
    setMenu(undefined);
    setError('');
    setPreview('');
    follow.current = true;
    setPending(question);
    try {
      const ok = await askAdvisor(question, messages, withStory, controller.signal, setPreview);
      if (controller.signal.aborted) return;
      if (!ok) { setError('存档已变化，请核对资料后重试。'); return; }
      void bumpAutoSave();
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setPending('');
        setPreview('');
      }
    }
  }

  function stop() {
    request.current?.abort();
    request.current = undefined;
    setPending('');
    setPreview('');
    input.current?.focus();
  }

  return <dialog ref={dialog} data-sheet-veil="" aria-label="参谋" className="adv-dialog fixed inset-0"
    onCancel={e => { e.preventDefault(); if (menu) setMenu(undefined); else close(); }}
    onClick={e => { if (e.target === e.currentTarget) close(); }} onKeyDown={e => e.stopPropagation()}>
    <section data-sheet="Advisor" className="adv-sheet flex flex-col h-[86dvh] overflow-hidden">
      <header data-sheet-head="" className="pc-heading">
        <PanelMark id="advisor" />
        <div className="pc-title"><h2>参谋</h2><p className="truncate">{world || '轮回乐园'} · 第 {turn} 回合</p></div>
        <button className="adv-tool" aria-expanded={menu === 'route'} onClick={() => toggle('route')} disabled={busy || studioBusy}>
          <GameGlyph name="tools" />接口
        </button>
        {mode === 'chat' && <button className="adv-tool" title="清空参谋对话" aria-label="清空参谋对话" disabled={busy || (!msgs.length && !draft)}
          aria-expanded={menu === 'clear'} onClick={() => toggle('clear')}><GameGlyph name="trash" /></button>}
        <button data-sheet-close="" aria-label="关闭参谋" onClick={close}><GameGlyph name="close" /></button>
      </header>
      <AdvisorModes mode={mode} disabled={busy || studioBusy} select={next => {
        setMenu(undefined);
        follow.current = true;
        setMode(next);
      }} />
      <AdvisorHelp mode={mode} open={menu === 'help'} toggle={() => toggle('help')} />
      {mode === 'chat' && <Reference messages={messages} open={menu === 'reference'} busy={busy} toggle={toggle} />}
      {menu && menu !== 'reference' && menu !== 'help' && <div className="adv-options">
        {menu === 'route' && <Route />}
        {menu === 'prompts' && <Suggestions pick={fill} />}
        {menu === 'clear' && <div className="adv-confirm">
          <p>清空本存档的问答记录和草稿？已应用的提案、剧情设置和推演记录会保留。</p>
          <button onClick={() => setMenu(undefined)}>取消</button>
          <button className="adv-warning" onClick={() => {
            useAdvisor.getState().clear(); setError(''); setMenu(undefined); void bumpAutoSave();
          }}>确认清空</button>
        </div>}
      </div>}
      <AdvisorStudio key={world} {...{ mode, messages, blocked, guest }} onBusy={studioProgress} />
      {mode === 'chat' && <>
      <div className="adv-feed overflow-y-auto" ref={feed} onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}>
        {other > 0 && <details className="adv-archive">
          <summary>其他世界与旧版记录 · {other} 条</summary>
          <p className="adv-hint">仅供回看，不会随本次提问发送。</p>
          {msgs.filter(m => m.world !== world).map(m => <ArchivedMessage key={m.id} message={m} />)}
        </details>}
        {empty && <div className="adv-welcome">
          <div className="adv-emblem" aria-hidden="true"><GameGlyph name="compass" size={46} /></div>
          <h3>下一步怎么走？</h3>
          <p>参谋会结合当前存档，帮你权衡风险与退路。<br />选个话题填入问题，改好再发送。</p>
          <Suggestions pick={fill} />
        </div>}
        {current.map(m => m.role === 'user'
          ? <div key={m.id} className="adv-question adv-text" data-no-i18n="">{m.content}</div>
          : <Reply key={m.id} message={m} guest={guest} disabled={blocked || busy} revise={fill} />)}
        {busy && <>
          <div className="adv-question adv-text">{pending}</div>
          <div className="adv-reply">
            <div className="adv-author" role="status"><PanelMark id="advisor" compact />{preview ? '参谋正在回答…' : '参谋正在分析…'}</div>
            {preview && <div className="adv-text">{preview}</div>}
          </div>
        </>}
      </div>
      <div className="adv-compose">
        {blocked && <p className="adv-hint" role="status">请等本回合处理完毕后再提问或应用提案。</p>}
        {error && <div className="adv-error" role="alert">
          <span>{error}</span><button onClick={() => void send()} disabled={blocked || !draft.trim()}>重试</button>
        </div>}
        <div className="adv-input">
          <textarea ref={input} value={busy ? '' : draft} readOnly={busy} rows={2} aria-label="向参谋提问"
            onChange={e => { setDraft(e.target.value); setError(''); }}
            placeholder={busy ? '停止后可继续编辑问题…' : '向参谋提问，或商量一份提案…'}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (!e.repeat) void send();
            }} />
          {busy
            ? <button onClick={stop} className="adv-stop"><GameGlyph name="stop" />停止</button>
            : <button onClick={() => void send()} className="adv-primary" disabled={blocked || !draft.trim()}><GameGlyph name="send" />发送</button>}
        </div>
        <div className="adv-caption">
          {!empty && <button disabled={busy} aria-expanded={menu === 'prompts'} onClick={() => toggle('prompts')}>常用问题</button>}
          <span>提问不推进回合，提案确认后才生效。</span>
          <span className="adv-keys">Enter 发送 · Shift + Enter 换行</span>
        </div>
      </div>
      </>}
    </section>
  </dialog>;
}
