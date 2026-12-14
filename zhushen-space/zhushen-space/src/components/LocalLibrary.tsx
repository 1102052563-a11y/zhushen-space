import { useRef, useState } from 'react';
import { isDesktop } from '../platform';
import { libraryLabels, parseLibraryItem, uniqueLibraryName, type LibraryKind } from '../platform/library';
import { useSettings } from '../store/settingsStore';
import { stripKeys } from '../systems/portableSecrets';
import {
  flushLibrary, libraryInfo, openLibraryFolder, personalLibrary, reloadLibrary, saveWb,
} from '../systems/wbDb';

const button = 'rounded border border-edge px-2.5 py-1 text-xs text-dim hover:border-god/50 hover:text-god disabled:opacity-40';
const primary = 'rounded border border-god/50 bg-god/10 px-3 py-1 text-xs text-god hover:bg-god/20 disabled:opacity-40';
const pretty = (item: unknown) => JSON.stringify(stripKeys(item), null, 2);

export default function LocalLibrary() {
  return isDesktop() ? <DesktopLibrary /> : null;
}

function DesktopLibrary() {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState(false);
  const [kind, setKind] = useState<LibraryKind>('worldBooks');
  const [selected, setSelected] = useState('');
  const [editor, setEditor] = useState<{ value: string; id?: string }>();
  const [confirm, setConfirm] = useState<'delete' | 'reload'>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const all = useSettings((s) => s[kind]);
  const items = all.filter((item) => !item.builtin);
  const item = items.find((v) => v.id === selected) ?? items[0];
  const info = opened ? libraryInfo() : undefined;

  async function run(task: () => Promise<void>) {
    setStatus('');
    setConfirm(undefined);
    setBusy(true);
    try { await task(); }
    catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  function open() {
    setOpened(true);
    dialog.current?.showModal();
    void run(flushLibrary);
  }

  function download() {
    if (!item) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([pretty(item)], { type: 'application/json' }));
    link.download = info?.files[kind]?.[item.id] ?? `${kind}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }

  async function preview(file: File) {
    const next = parseLibraryItem(kind, await file.text());
    next.name = uniqueLibraryName(next.name, all);
    setEditor({ value: pretty(next) });
  }

  async function applyEdit() {
    if (!editor) return;
    const current = useSettings.getState()[kind];
    const edited = parseLibraryItem(kind, editor.value, editor.id);
    if (!editor.id) edited.name = uniqueLibraryName(edited.name, current);
    const next = editor.id ? current.map((v) => v.id === editor.id ? edited : v) : [...current, edited];
    useSettings.setState({ [kind]: next });
    setSelected(edited.id);
    setEditor(undefined);
    await saveWb(personalLibrary(useSettings.getState()));
    setStatus('已保存到本地资料库。');
  }

  async function remove() {
    if (!item) return;
    const state = useSettings.getState();
    if (kind === 'textPresets') state.removeTextPreset(item.id);
    else if (kind === 'textWorldBooks') state.removeTextWorldBook(item.id);
    else state.removeWorldBook(item.id);
    setSelected('');
    await saveWb(personalLibrary(useSettings.getState()));
    setStatus('已删除这份资料。');
  }

  async function reload() {
    const data = await reloadLibrary();
    const state = useSettings.getState();
    const merge = (key: LibraryKind) => {
      const ids = new Set(data[key].map((v) => v.id));
      return [...state[key].filter((v) => v.builtin && !ids.has(v.id)), ...data[key]];
    };
    useSettings.setState({ worldBooks: merge('worldBooks'), textWorldBooks: merge('textWorldBooks'), textPresets: merge('textPresets') });
    setStatus('已重新载入本地文件。');
  }

  return <>
    <button type="button" className={button + ' shrink-0'} onClick={open}>本地资料库</button>
    <dialog ref={dialog} aria-labelledby="library-title" onClose={() => setOpened(false)}
      onCancel={(e) => { if (busy || editor) e.preventDefault(); }}
      className="m-auto w-[min(94vw,44rem)] max-h-[88dvh] overflow-y-auto rounded-2xl border border-edge bg-void p-5 text-sm leading-6 text-slate-200 backdrop:bg-black/80">
      <div className="flex items-center justify-between gap-3">
        <h2 id="library-title" className="font-bold text-base">本地资料库</h2>
        <button type="button" className={button} disabled={busy || !!editor} onClick={() => dialog.current?.close()}>关闭</button>
      </div>
      {opened && <fieldset className="mt-3 space-y-3" disabled={busy}>
        <p className="text-xs leading-5 text-dim">这里只显示用户资料，每项单独保存为 JSON。在外部编辑时请保留文件名和 id，保存后重新载入。新增文件请通过「导入副本」加入。</p>
        {!!info?.issues.length && <div role="alert" className="rounded border border-amber-500/40 p-2 text-xs leading-5 text-amber-300">
          以下资料暂用上次有效版本。请在目录中修复文件后重新载入。
          {info.issues.map((issue) => <div className="break-all" key={issue}>{issue}</div>)}
        </div>}
        {editor ? <>
          <div className="text-xs text-god">{editor.id ? '编辑' : '导入副本'} · {libraryLabels[kind]}</div>
          <textarea aria-label="资料 JSON" spellCheck={false} className="w-full h-[42dvh] rounded border border-edge bg-panel p-3 font-mono text-xs leading-5 outline-none focus:border-god/60"
            value={editor.value} onChange={(e) => setEditor({ ...editor, value: e.target.value })} />
          <div className="flex gap-2">
            <button type="button" className={primary} onClick={() => void run(applyEdit)}>{editor.id ? '保存修改' : '确认导入'}</button>
            <button type="button" className={button} onClick={() => { setEditor(undefined); setStatus(''); }}>取消</button>
          </div>
        </> : <>
          <fieldset disabled={!!confirm} className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(libraryLabels) as LibraryKind[]).map((key) =>
                <button type="button" key={key} aria-pressed={key === kind} className={key === kind ? primary : button}
                  onClick={() => { setKind(key); setSelected(''); setStatus(''); }}>{libraryLabels[key]}</button>)}
            </div>
            {item ? <div className="rounded border border-edge bg-panel p-3">
              <select aria-label="选择资料" className="w-full bg-panel text-sm" value={item.id}
                onChange={(e) => { setSelected(e.target.value); setStatus(''); }}>
                {items.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.entries.length} 条</option>)}
              </select>
              <p className="mt-1 break-all font-mono text-xs text-dim">{kind}/{info?.files[kind]?.[item.id] ?? '待写入'}</p>
            </div> : <p className="text-sm text-dim">还没有自定义{libraryLabels[kind]}。</p>}
            <div className="flex flex-wrap gap-2">
              <input ref={picker} type="file" accept=".json,application/json" hidden onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void run(() => preview(file));
              }} />
              <button type="button" className={primary} onClick={() => picker.current?.click()}>导入副本</button>
              <button type="button" className={button} disabled={!item} onClick={download}>导出 JSON</button>
              <button type="button" className={button} disabled={!item} onClick={() => {
                setStatus('');
                setEditor({ value: pretty(item), id: item.id });
              }}>编辑 JSON</button>
              <button type="button" className={button} disabled={!item} onClick={() => setConfirm('delete')}>删除</button>
            </div>
            <hr className="border-edge" />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => void run(openLibraryFolder)}>打开资料目录</button>
              <button type="button" className={button} onClick={() => setConfirm('reload')}>从目录重新载入</button>
            </div>
            <p className="break-all text-xs text-dim">{info?.path}</p>
          </fieldset>
          {confirm && <div className="space-y-2">
            <p className="text-xs leading-5 text-amber-300">{confirm === 'delete'
              ? `确定删除「${item?.name}」及对应的本地文件吗？`
              : '将重新读取全部用户资料，放弃尚未写入的修改。若有冲突，请先取消并导出要保留的资料。'}</p>
            <div className="flex gap-2">
              <button type="button" className={primary} onClick={() => void run(confirm === 'delete' ? remove : reload)}>确认</button>
              <button type="button" className={button} onClick={() => setConfirm(undefined)}>取消</button>
            </div>
          </div>}
        </>}
      </fieldset>}
      <p className="mt-3 text-xs leading-5 text-god" role="status">{busy ? '处理中…' : status}</p>
    </dialog>
  </>;
}
