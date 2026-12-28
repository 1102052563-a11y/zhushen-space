import { useSettings } from '../store/settingsStore';
import { paradiseForName, paradiseStyle } from '../systems/paradiseThemes';
import { ParadiseBanner } from './ParadiseDesign';
import ParadiseSeal from './ParadiseSeal';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  createDraft, creationBudget, resolveCreation, setCreationAttr, type CreationData, type CreationDraft,
} from '../systems/characterCreation';
import AttributePanel from './creation/AttributePanel';
import { ParadiseFields, ProfileFields, RouteFields } from './creation/OriginFields';
import TalentFields from './creation/TalentFields';
import StartingAssets, { type PreviewGenerator } from './creation/StartingAssets';
import TemplateTools from './creation/TemplateTools';
import CreationSummary from './creation/CreationSummary';
import { action, Chevron } from './creation/controls';

interface Props {
  onConfirm: (data: CreationData) => void | Promise<void>;
  onCancel: () => void;
  onGenItems?: PreviewGenerator;
  onGenCompanions?: PreviewGenerator;
}

const frame = 'mx-auto w-full max-w-[1060px] px-3 sm:px-6';
const primary = 'min-w-0 min-h-11 rounded-lg bg-god text-void px-2 min-[375px]:px-3 text-[13px] min-[375px]:text-sm font-bold hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed';

export default function CharacterCreation({ onConfirm, onCancel, onGenItems, onGenCompanions }: Props) {
  const [draft, setDraft] = useState(() => createDraft());
  const [confirming, setConfirming] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [running, setRunning] = useState({ startItems: false, companions: false });
  const awaitingPreview = running.startItems || running.companions;
  function onBusy(kind: keyof typeof running, busy: boolean) {
    setRunning(state => ({ ...state, [kind]: busy }));
    if (busy) setTemplatesOpen(false);
  }
  const submission = useRef(false);
  const [error, setError] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const editTop = useRef(0);

  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = confirming ? 0 : editTop.current;
  }, [confirming]);

  const { used, remaining } = creationBudget(draft);
  const patch = (change: Partial<CreationDraft>) => setDraft(prev => ({ ...prev, ...change }));
  const language = useSettings(s => s.language);
  const skin = paradiseForName(draft.paradise);
  const fields = { draft, patch };
  const data = confirming ? resolveCreation(draft) : null;
  const toTop = () => scroll.current?.scrollTo({ top: 0 });

  async function submit() {
    if (submission.current || !data || remaining < 0) return;
    submission.current = true;
    setSubmitting(true);
    setError('');
    try { await onConfirm(data); }
    catch (e) { setError(e instanceof Error ? e.message : '角色创建未完成，请重试。'); }
    finally { submission.current = false; setSubmitting(false); }
  }

  return <dialog ref={modal} aria-labelledby="creation-title" onCancel={e => e.preventDefault()}
    data-paradise={skin.id} data-language={language} className="realm-creation fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden bg-void p-0 text-slate-200 backdrop:bg-void"
    style={{ fontFamily: 'var(--app-font)', ...paradiseStyle(skin) }}>
    <div className="flex h-full flex-col bg-[radial-gradient(ellipse_at_50%_0%,rgb(var(--c-god)/.06),transparent_60%)]">
      <header className="shrink-0 border-b border-edge bg-void/80 pt-[env(safe-area-inset-top)]">
        <div className={frame + ' flex min-h-16 items-center justify-between gap-2 py-2 sm:min-h-20'}>
          <div className="flex items-center gap-2.5">
            <ParadiseSeal id={skin.id} className="w-9 sm:w-11 text-god" />
            <h1 id="creation-title" className="text-xl sm:text-2xl font-bold tracking-wider text-slate-100">{data ? '最终确认' : '角色创建'}</h1>
          </div>
          {!data && <button type="button" disabled={awaitingPreview} className={action + ' gap-1.5'} aria-expanded={templatesOpen} aria-controls="creation-templates"
            onClick={() => { if (!templatesOpen) toTop(); setTemplatesOpen(!templatesOpen); }}>
            角色模板<Chevron open={templatesOpen} />
          </button>}
        </div>
      </header>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={frame + ' py-3 sm:py-6'}>
          {data ? <>
            <ParadiseBanner p={skin} name={data.paradise} />
            <CreationSummary data={data} used={used} busy={submitting} />
          </> : <>
            <div id="creation-templates">{templatesOpen && <TemplateTools draft={draft} onLoad={template => {
              setDraft(createDraft(template));
              setRevision(v => v + 1);
              setTemplatesOpen(false);
              toTop();
            }} />}</div>
            <ParadiseFields {...fields} />
            <div className="grid grid-cols-1 items-start gap-3 sm:gap-5 min-[960px]:grid-cols-2">
              <div className="grid min-w-0 gap-3 sm:gap-5">
                <AttributePanel draft={draft} onDifficulty={difficulty => patch({ difficulty })}
                  onAttribute={(key, value) => setDraft(prev => setCreationAttr(prev, key, value))} />
                <RouteFields {...fields} />
              </div>
              <ProfileFields {...fields} />
              <TalentFields {...fields} />
              <div key={revision} className="grid min-w-0 gap-3 sm:gap-5">
                <StartingAssets {...fields} kind="startItems" generate={onGenItems} onBusy={onBusy} />
                <StartingAssets {...fields} kind="companions" generate={onGenCompanions} onBusy={onBusy} />
              </div>
            </div>
          </>}
        </div>
      </div>
      <footer aria-busy={submitting || awaitingPreview} className="shrink-0 border-t border-edge bg-panel pb-[env(safe-area-inset-bottom)]">
        {awaitingPreview && <p role="status" className={frame + ' pt-2 text-sm text-god'}>
          正在生成{[running.startItems && '携带物品', running.companions && '随行人物'].filter(Boolean).join('和')}，完成或取消后可继续。
        </p>}
        {error && <div role="alert" className={frame + ' pt-2 text-sm text-blood [overflow-wrap:anywhere]'}>{error}</div>}
        <div className={frame + ' flex items-center gap-1.5 min-[375px]:gap-2 sm:gap-3 py-2.5 sm:py-3'}>
          {data ? <>
            <button disabled={submitting} className={action + ' sm:px-5'} onClick={() => { setError(''); setConfirming(false); }}>← 返回修改</button>
            <button disabled={submitting} className={primary + ' flex-1 sm:flex-none sm:max-w-[60%] sm:ml-auto sm:px-6 truncate'} onClick={submit}>
              {submitting ? '正在进入…' : '确认 · 进入' + data.paradise}
            </button>
          </> : <>
            <button type="button" className={action + ' shrink-0 sm:px-6'} onClick={onCancel}>取消</button>
            <button type="button" className={'ml-auto min-h-11 text-xs sm:text-sm tabular-nums ' + (remaining < 0 ? 'text-blood' : 'text-dim')}
              onClick={() => { setTemplatesOpen(false); scroll.current?.querySelector('#creation-attributes')?.scrollIntoView({ block: 'start' }); }} title="返回属性分配">
              {remaining < 0 ? '超出' + -remaining : '剩余' + remaining}点<span aria-hidden className="hidden min-[360px]:inline"> ↑</span>
            </button>
            <button type="button" disabled={remaining < 0 || awaitingPreview} className={primary + ' sm:px-6'} onClick={() => {
              editTop.current = scroll.current?.scrollTop ?? 0;
              setTemplatesOpen(false);
              setConfirming(true);
            }}>{remaining < 0 ? '属性点超额，请调整' : '下一步 · 确认设定'}</button>
          </>}
        </div>
      </footer>
    </div>
  </dialog>;
}
