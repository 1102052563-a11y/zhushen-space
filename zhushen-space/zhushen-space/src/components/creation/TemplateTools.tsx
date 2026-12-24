import { lazy, Suspense, useState } from 'react';
import { useCreationTemplates, type CreationTemplateData } from '../../store/creationTemplateStore';
import type { CreationDraft } from '../../systems/characterCreation';
import { accent, action, hint, input } from './controls';

const WorkshopPanel = lazy(() => import('../WorkshopPanel'));

export default function TemplateTools({ draft, onLoad }: {
  draft: CreationDraft;
  onLoad: (template: CreationTemplateData) => void;
}) {
  const { templates, addTemplate, removeTemplate } = useCreationTemplates();
  const [mode, setMode] = useState<'save' | 'import'>();
  const [name, setName] = useState('');
  const [workshop, setWorkshop] = useState<'upload' | 'browse'>();
  const [notice, setNotice] = useState('');

  function openSave() {
    setName(draft.name);
    setNotice('');
    setMode('save');
  }

  return <div className="mb-4 space-y-3 rounded-xl border border-edge bg-panel p-3 sm:p-4">
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <button type="button" className={mode === 'save' ? accent : action} aria-expanded={mode === 'save'}
        onClick={() => mode === 'save' ? setMode(undefined) : openSave()}>存为模板</button>
      <button type="button" className={mode === 'import' ? accent : action} aria-expanded={mode === 'import'}
        onClick={() => { setNotice(''); setMode(mode === 'import' ? undefined : 'import'); }}>
        导入模板{templates.length > 0 && '（' + templates.length + '）'}
      </button>
      <button type="button" className={action} onClick={() => {
        if (templates.length) setWorkshop('upload');
        else { openSave(); setNotice('请先保存角色模板，再上传到工坊。'); }
      }}>上传模板</button>
      <button type="button" className={action} onClick={() => setWorkshop('browse')}>创意工坊</button>
    </div>
    {mode === 'save' && <form className="flex items-center gap-2" onSubmit={e => {
      e.preventDefault();
      addTemplate(name, draft);
      setMode(undefined);
      setNotice('已保存，可从「导入模板」中使用。');
    }}>
      <input className={input + ' flex-1'} aria-label="模板名称" value={name} placeholder="模板名称（同名覆盖）" onChange={e => setName(e.target.value)} />
      <button type="submit" className={accent}>保存</button>
    </form>}
    {mode === 'import' && <div className="max-h-56 overflow-y-auto overscroll-contain divide-y divide-edge">
      {!templates.length && <p className={hint}>还没有保存的模板</p>}
      {templates.map(t => (
        <div key={t.id} className="flex items-center gap-1.5 py-1.5">
          <div className="min-w-0 flex-1">
            <div className="text-sm text-slate-100 truncate" title={t.name}>{t.name}</div>
            <div className={hint + ' truncate'}>{t.data.difficulty} · {t.data.paradise === '自定义' ? t.data.paradiseCustom || '自定义' : t.data.paradise}</div>
          </div>
          <button type="button" className={accent} onClick={() => onLoad(t.data)}>使用</button>
          <button type="button" className="px-2 text-sm text-dim hover:text-blood min-h-11" onClick={() => removeTemplate(t.id)}>删除</button>
        </div>
      ))}
    </div>}
    {notice && <p role="status" className={hint}>{notice}</p>}
    {workshop && <Suspense fallback={<div className={hint}>正在打开工坊…</div>}>
      <WorkshopPanel creationMode onClose={() => setWorkshop(undefined)}
        initialTab={workshop} initialType={workshop === 'upload' ? 'creationTemplate' : undefined} />
    </Suspense>}
  </div>;
}
