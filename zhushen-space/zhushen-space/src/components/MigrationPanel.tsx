import { useRef, useState } from 'react';
import { listSlots, type SlotMeta } from '../systems/saveManager';
import { importMigration, migrationBlob, readMigration, type MigrationFile } from '../systems/portableMigration';

const button = 'rounded border border-edge px-2.5 py-1 text-[13px] text-dim hover:border-god/50 hover:text-god disabled:opacity-40';
const primary = 'rounded border border-god/50 bg-god/10 px-4 py-2 text-sm text-god hover:bg-god/20 disabled:opacity-40';
const option = 'flex items-start gap-2 [&>input]:mt-1 [&>input]:accent-amber-400 cursor-pointer';

export default function MigrationPanel({ messages, refresh }: { messages: any[]; refresh: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [slots, setSlots] = useState<SlotMeta[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [current, setCurrent] = useState(true);
  const [includeConfig, setIncludeConfig] = useState(false);
  const [includeAgents, setIncludeAgents] = useState(false);
  const [file, setFile] = useState<MigrationFile>();
  const [applyConfig, setApplyConfig] = useState(false);
  const [applyAgents, setApplyAgents] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    try { await task(); }
    catch (e) { setStatus(e instanceof Error ? e.message : '操作失败，请检查文件和剩余空间。'); }
    finally { setBusy(false); }
  }

  function open() {
    dialog.current?.showModal();
    setSelected([]);
    setSlots([]);
    void run(async () => setSlots(await listSlots()));
  }

  async function download() {
    const ids = current ? [null, ...selected] : selected;
    const blob = await migrationBlob(ids, messages, { config: includeConfig, agents: includeAgents });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `主神空间-迁移包-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    setStatus(`已生成迁移包，含 ${ids.length} 个存档。请将文件复制到目标设备。`);
  }

  function preview(input: File) {
    setFile(undefined);
    setApplyConfig(false);
    setApplyAgents(false);
    void run(async () => setFile(readMigration(await input.text())));
  }

  async function restore() {
    if (!file) return;
    const result = await importMigration(file, { config: applyConfig, agents: applyAgents });
    setFile(undefined);
    setStatus(result.message);
    if (result.ids.length) {
      try { await refresh(); setSlots(await listSlots()); }
      catch { setStatus(result.message + '请重新打开存档管理以刷新列表。'); }
    }
  }

  return <>
    <button type="button" className={button + ' shrink-0'} onClick={open}>跨设备迁移</button>
    <dialog ref={dialog} aria-labelledby="migration-title" onClose={() => setFile(undefined)}
      onCancel={(e) => { if (busy) e.preventDefault(); }}
      className="m-auto w-[min(92vw,30rem)] max-h-[88dvh] overflow-y-auto rounded-2xl border border-edge bg-void p-5 text-sm leading-6 text-slate-200 backdrop:bg-black/80">
      <div className="flex items-center justify-between gap-3">
        <h2 id="migration-title" className="font-bold text-base">跨设备迁移</h2>
        <button type="button" className={button} disabled={busy} onClick={() => dialog.current?.close()}>关闭</button>
      </div>
      <p className="mt-2 text-xs leading-5 text-dim">在原设备导出 JSON，再到目标设备选择文件。迁移包会清空接口密钥字段，仍含私人剧情与自填文本，请妥善保管。</p>
      <fieldset className="mt-4 space-y-3" disabled={busy}>
        {!file && <>
          <legend className="text-god font-bold">导出迁移包</legend>
          <label className={option}><input type="checkbox" checked={current} onChange={(e) => setCurrent(e.target.checked)} />当前进度（含图片）</label>
          {!!slots.length && <div className="rounded-lg border border-edge bg-panel p-3">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span>已有存档 · 已选 {selected.length}/{slots.length}</span>
              <button type="button" className="text-god" onClick={() => setSelected(selected.length === slots.length ? [] : slots.map((s) => s.id))}>
                {selected.length === slots.length ? '取消全选' : '全选'}
              </button>
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1">
              {slots.map((s) => <label className={option} key={s.id}>
                <input type="checkbox" checked={selected.includes(s.id)} onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, s.id] : selected.filter((id) => id !== s.id))} />
                <span className="truncate">{s.name} · 第 {s.preview?.turn ?? 0} 回合</span>
              </label>)}
            </div>
          </div>}
          <label className={option}><input type="checkbox" checked={includeConfig} onChange={(e) => setIncludeConfig(e.target.checked)} />全局配置、用户世界书与预设（不含密钥）</label>
          <label className={option}><input type="checkbox" checked={includeAgents} onChange={(e) => setIncludeAgents(e.target.checked)} />Agent 技能、子代理与作者指令</label>
          <button type="button" className={primary} disabled={!current && !selected.length && !includeConfig && !includeAgents} onClick={() => void run(download)}>导出迁移包</button>
          <hr className="border-edge" />
        </>}
        <div className="flex items-center gap-3">
          <h3 className="font-bold text-god">导入迁移包</h3>
          <input ref={picker} type="file" accept=".json,application/json" hidden onChange={(e) => {
            const input = e.target.files?.[0];
            e.target.value = '';
            if (input) preview(input);
          }} />
          <button type="button" className={button} onClick={() => picker.current?.click()}>{file ? '重新选择' : '选择文件'}</button>
        </div>
        {file && <>
          <p className="text-xs text-dim">仅导入可信文件。将新增 {file.slots.length} 个存档，保留当前进度。导入后可从存档列表手动读档。</p>
          <ul className="max-h-32 overflow-y-auto">{file.slots.map((s, i) => <li key={i} className="truncate">{s.name}</li>)}</ul>
          {file.config && <label className={option}><input type="checkbox" checked={applyConfig} onChange={(e) => setApplyConfig(e.target.checked)} />
            同意应用全局配置，会覆盖本机对应设置和同 ID 的用户世界书、预设。新接口须重新填密钥。
          </label>}
          {file.agents && <label className={option}><input type="checkbox" checked={applyAgents} onChange={(e) => setApplyAgents(e.target.checked)} />
            同意合并 {file.agents.skills.length} 个技能、{file.agents.subagents.length} 个子代理和作者指令，同名内容可能更新。
          </label>}
          <div className="flex gap-2">
            <button type="button" className={primary} disabled={!file.slots.length && !applyConfig && !applyAgents} onClick={() => void run(restore)}>确认导入</button>
            <button type="button" className={button} onClick={() => { setFile(undefined); setStatus(''); }}>取消</button>
          </div>
        </>}
      </fieldset>
      <p role="status" className="mt-3 text-xs leading-5 text-god">{busy ? '处理中…' : status}</p>
    </dialog>
  </>;
}
