import { useCallback, useEffect, useRef, useState } from 'react';
import './SaveLoadPanel.css';
import Icon from './SettingsIcon';
import GameGlyph from './GameGlyph';
import { EmptySaves, SaveEntries, SnapshotEntries } from './SaveEntries';
import MigrationPanel from './MigrationPanel';
import StorageStatus from './StorageStatus';
import LocalLibrary from './LocalLibrary';
import FullBackup from './FullBackup';
import { isDesktop } from '../platform';
import { downloadFile, jsonFileTypes } from '../platform/downloadFile';
import type { ChatMessage } from '../systems/chatMessage';
import {
  listSlots, listAutoSnaps, saveSlot, loadSlot, renameSlot, deleteSlot, exportSlot, importSlot, newGame,
  extractPlayerFromSlot, getStorageStatus, requestPersistentStorage, backupCurrentToFolder, chatForExport, AUTOSNAP_KEEP, type SlotMeta,
} from '../systems/saveManager';
import {
  isFolderBackupSupported, getBackupDirectoryName, openBackupDirectory, pickFolder, forgetFolder,
  folderAutoEnabled, setFolderAutoEnabled, checkPermission as fbCheckPermission,
  listJsonFiles, readJsonFile, lastAutoBackupError,
} from '../systems/folderBackup';
import { buildDiagnosticBundle } from '../systems/diagnostics';
import { estimateSaveImages, stripSaveImages, fmtBytes, type ImgFootprint } from '../systems/imageCleanup';
import { pruneOrphanImages } from '../systems/imageSync';   // 清理图片库(drpg-images)里已删角色/物品的孤儿图——回收持久化存储
import { exportFullNovelTxt } from '../systems/novelExport';
import { useSettings } from '../store/settingsStore';
import {
  cloudUser, cloudLoggedIn, cloudLogin, cloudLogout, cloudListSaves, cloudUpload, cloudDownload, cloudDelete,
  localLogin, localAccountId, setLocalAccountId, loginKind,
  type CloudUser, type CloudSaveMeta,
} from '../systems/cloudSave';

interface Props {
  messages: any[];     // 当前界面的原始数组，桌面长档可能只含末页
  runSaveAction: (action: (rows: ChatMessage[]) => Promise<void>, replace: boolean) => Promise<void>;
  onClose: () => void;
  onCleanupLive?: () => Promise<number>;   // 由 App 按需读取整局，清空正文配图并返回数量
}

export default function SaveLoadPanel({ messages, onClose, onCleanupLive, runSaveAction }: Props) {
  const desktop = isDesktop();
  const [slots, setSlots] = useState<SlotMeta[]>([]);
  const [storageRevision, setStorageRevision] = useState(0);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [diag, setDiag] = useState('');         // 诊断包文本（非空=显示结果浮层）
  const [diagBusy, setDiagBusy] = useState(false);
  const autoSaveEnabled = useSettings((s) => s.autoSaveEnabled);
  const autoSaveEvery = useSettings((s) => s.autoSaveEvery);
  const setAutoSaveEnabled = useSettings((s) => s.setAutoSaveEnabled);
  const setAutoSaveEvery = useSettings((s) => s.setAutoSaveEvery);
  const [cUser, setCUser] = useState<CloudUser | null>(cloudUser());   // 云存档登录用户
  const [cloudOpen, setCloudOpen] = useState(false);                   // 展开云存档区
  const [cloudSaves, setCloudSaves] = useState<CloudSaveMeta[]>([]);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [idImport, setIdImport] = useState('');                        // 导入身份码输入框
  const [confirmCloudDel, setConfirmCloudDel] = useState<string | null>(null);
  const [autoSnaps, setAutoSnaps] = useState<SlotMeta[]>([]);
  const [listErr, setListErr] = useState('');
  const [snapsErr, setSnapsErr] = useState('');
  // 存储持久化状态：未授予=best-effort，存储紧张时整批存档可能被浏览器清掉（"手动档先没→只剩自动档→全没"的根因）。让它可见。
  const [persist, setPersist] = useState<{ supported: boolean; persisted: boolean; usageMB: number | null; quotaMB: number | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // 🧹 清理图片 / 存档瘦身
  const [cleanOpen, setCleanOpen] = useState(false);
  const [footprint, setFootprint] = useState<ImgFootprint | null>(null);
  const [cleanBusy, setCleanBusy] = useState(false);
  const [confirmClean, setConfirmClean] = useState<'story' | 'all' | 'live' | 'orphan' | null>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<'local' | 'snaps' | 'backup' | 'tools'>('local');
  const [search, setSearch] = useState('');
  const snapsOpen = page === 'snaps';
  const [snapsLoading, setSnapsLoading] = useState(false);

  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    el.querySelector<HTMLElement>('#sv-title')?.focus();
    return () => el.close();
  }, []);
  function go(target: typeof page) {
    setPage(target);
    setConfirmNew(false);
    setConfirmClean(null);
    setConfirmCloudDel(null);
    if (target !== 'backup') {
      setCloudOpen(false);
      setFbOpen(false);
      setIdImport('');
    }
  }
  function showList() {
    setSearch('');
    go('local');
    modal.current?.querySelector('.sv-scroll')?.scrollTo(0, 0);
  }

  async function toggleClean() {
    const next = !cleanOpen; setCleanOpen(next);
    setConfirmClean(null);
    if (next && !footprint) { try { setFootprint(await estimateSaveImages()); } catch { /* 估算失败不致命 */ } }
  }
  async function doStrip(mode: 'story' | 'all') {
    setCleanBusy(true);
    try {
      const r = await stripSaveImages(mode);
      try { setFootprint(await estimateSaveImages()); } catch { /* */ }
      await refresh();
      if (!desktop) void getStorageStatus().then(setPersist);
      flash(desktop
        ? `✓ 已精简 ${r.slots} 个存档，导出时可少带约 ${fmtBytes(r.freedBytes)} 图片。本机共享文件已保留。`
        : `✓ 已给 ${r.slots} 个存档瘦身，释放约 ${fmtBytes(r.freedBytes)}（关页重开后浏览器占用统计才会回落）`);
    } catch (e: any) { flash('❌ 瘦身失败：' + (e?.message ?? e)); }
    finally { setCleanBusy(false); setConfirmClean(null); }
  }
  async function doStripLive() {
    if (!onCleanupLive) return;
    setCleanBusy(true);
    try {
      const n = await onCleanupLive();
      flash(n ? `✓ 已清空当前对话的 ${n} 张正文配图（下次存档不再带这些图）` : '当前对话没有正文配图');
    } catch (e: any) { flash('❌ 清理失败：' + (e?.message ?? e)); }
    finally { setCleanBusy(false); setConfirmClean(null); }
  }
  // 清理孤儿图片：删掉图片库里已删/合并 NPC、已消耗物品残留的头像图（长档"配图清完仍占几个 GB"的主因），保留现存角色的图
  async function doPruneOrphans() {
    setCleanBusy(true);
    try {
      const r = await pruneOrphanImages();
      if (!desktop) void getStorageStatus().then(setPersist);
      flash(r.removed > 0
        ? desktop
          ? `✓ 已清理 ${r.removed} 条图片引用。历史存档可能仍需使用的本机图片文件已保留。`
          : `✓ 已清理 ${r.removed} 张孤儿图片，释放约 ${fmtBytes(r.freed)}（保留 ${r.kept} 张现存角色的图；IndexedDB 删除后浏览器占用统计要关页重开才回落）`
        : `没有孤儿图片可清（图片库 ${r.kept} 张都属于现存角色/物品）`);
    } catch (e: any) { flash('❌ 清理失败：' + (e?.message ?? e)); }
    finally { setCleanBusy(false); setConfirmClean(null); }
  }

  const refresh = useCallback(async () => {
    // 查询失败时保留上次成功的列表，避免误报为空。
    setSlotsLoading(true);
    try {
      setSlots(await listSlots());
      setListErr('');
      if (desktop) setStorageRevision(n => n + 1);
    } catch (e: any) { setListErr(String(e?.message ?? e) || '未知错误'); }
    finally { setSlotsLoading(false); }
  }, [desktop]);
  async function refreshSnaps() {
    setSnapsLoading(true);
    try { setAutoSnaps(await listAutoSnaps()); setSnapsErr(''); }
    catch (e: any) { setSnapsErr(String(e?.message ?? e) || '未知错误'); }
    finally { setSnapsLoading(false); }
  }
  useEffect(() => {
    void refresh();
    if (!desktop) void getStorageStatus().then(setPersist);
    return () => { if (flashTimer.current !== null) clearTimeout(flashTimer.current); };
  }, [desktop, refresh]);
  // 申请持久化（用户手势触发，比启动时静默申请更易被浏览器授予）
  async function handleRequestPersist() {
    setBusy(true);
    try {
      const r = await requestPersistentStorage();
      setPersist(await getStorageStatus());
      flash(r.persisted ? '🔒 已开启持久化存储，存档不会被浏览器随意清除'
                        : '浏览器暂未授予持久化——请把本站加书签/常访问后再试，或用 ☁️云存档/导出 备份（最稳）');
    } finally { setBusy(false); }
  }

  // ── 📁 桌面端固定备份目录，网页版让用户选择并授权 ──
  const [fbSupported] = useState(isFolderBackupSupported());
  const [fbOpen, setFbOpen] = useState(false);
  const [fbFolder, setFbFolder] = useState<string | null>(null);
  const [fbAuto, setFbAuto] = useState(false);
  const [fbPerm, setFbPerm] = useState<'granted' | 'prompt' | 'denied' | 'none'>('none');
  const [fbFiles, setFbFiles] = useState<string[] | null>(null);   // null=未列出
  const [fbBusy, setFbBusy] = useState(false);
  const [fbError, setFbError] = useState('');
  async function fbRefresh() {
    if (!fbSupported) return;
    setFbError('');
    try {
      const folder = await getBackupDirectoryName();
      setFbFolder(folder);
      setFbPerm(folder ? await fbCheckPermission(false) : 'none');
      setFbAuto(await folderAutoEnabled());
    } catch (e: any) {
      setFbError(String(e?.message ?? e));
    }
  }
  async function fbOpenDirectory() {
    setFbBusy(true);
    try { await openBackupDirectory(); }
    catch (e: any) { flash('❌ 打开目录失败，' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在展开文件夹备份区时刷新（fbRefresh 非稳定身份）
  useEffect(() => { if (fbOpen) void fbRefresh(); }, [fbOpen]);
  async function fbPick() {
    setFbBusy(true);
    try {
      const name = await pickFolder();
      await fbCheckPermission(true);        // 选完即在手势内确保读写权限
      await setFolderAutoEnabled(true);     // 选了就默认开启自动备份
      await fbRefresh();
      flash(`✓ 已选文件夹「${name}」，已启用随自动存档备份`);
    } catch (e: any) { if (e?.name !== 'AbortError') flash('❌ ' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  async function fbToggleAuto(v: boolean) {
    setFbBusy(true);
    try {
      if (v) { const p = await fbCheckPermission(true); if (p !== 'granted') { flash('❌ 未授予写入权限，无法开启自动备份'); setFbPerm(p); return; } }
      await setFolderAutoEnabled(v); await fbRefresh();
      flash(v ? '✓ 已开启文件夹自动备份' : '已关闭文件夹自动备份');
    } catch (e: any) { flash('❌ 保存自动备份设置失败，' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  async function fbGrant() {
    setFbBusy(true);
    try { const p = await fbCheckPermission(true); setFbPerm(p); flash(p === 'granted' ? '✓ 已恢复写入授权，自动备份继续' : '❌ 未授权'); }
    finally { setFbBusy(false); }
  }
  async function fbBackupNow() {
    setFbBusy(true);
    try { const f = await backupCurrentToFolder(messages); if (fbFiles) await fbListFiles(); flash(`✓ 已备份到文件夹：${f}`); }
    catch (e: any) { flash('❌ 备份失败：' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  async function fbListFiles() {
    setFbBusy(true);
    try { setFbFiles(await listJsonFiles()); }
    catch (e: any) { flash('❌ 读取文件夹失败：' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  async function fbRestore(name: string) {
    setFbBusy(true);
    try {
      const txt = await readJsonFile(name);
      await importSlot(txt);
      await refresh();
      if (desktop) { setFbFiles(null); setFbOpen(false); }
      showList();
      flash(`✓ 已从「${name}」导入到本机存档，点「读取」即可进入`);
    }
    catch (e: any) { flash('❌ 恢复失败：' + (e?.message ?? e)); }
    finally { setFbBusy(false); }
  }
  async function fbForget() {
    setFbBusy(true);
    try { await forgetFolder(); await setFolderAutoEnabled(false); setFbFiles(null); await fbRefresh(); flash('已忘记文件夹（磁盘上的文件不会被删除）'); }
    finally { setFbBusy(false); }
  }
  useEffect(() => { if (snapsOpen) void refreshSnaps(); }, [snapsOpen]);
  // 展开云存档区且已登录 → 拉云端列表
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在展开云存档区时刷新（refreshCloud 非稳定身份）
  useEffect(() => { if (cloudOpen && cloudLoggedIn()) void refreshCloud(); }, [cloudOpen]);

  function flash(t: string) {
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    setMsg(t);
    if (!desktop || !t.startsWith('❌')) flashTimer.current = setTimeout(() => setMsg(''), 4000);
  }

  // 把【全部世界】对话导出成小说形式的 TXT（过往世界归档 + 当前世界实时；自动分章，剥除游戏数据块/结算卡，仅留剧情）
  async function handleNovelExport() {
    try {
      const { chapters, chars } = await exportFullNovelTxt(await chatForExport(messages));
      if (chapters === 0) { flash('暂无对话内容可导出'); return; }
      flash(`📖 已导出小说 TXT：${chapters} 章 · ${chars.toLocaleString()} 字`);
    } catch (e: any) { flash('❌ 导出失败：' + (e?.message ?? e)); }
  }

  async function refreshCloud() {
    if (!cloudLoggedIn()) { setCloudSaves([]); return; }
    setCloudBusy(true);
    try { setCloudSaves(await cloudListSaves()); }
    catch (e: any) { flash('❌ ' + (e?.message ?? e)); setCUser(cloudUser()); }
    finally { setCloudBusy(false); }
  }
  async function handleCloudLogin() {
    setCloudBusy(true);
    try { const u = await cloudLogin(); setCUser(u); await refreshCloud(); flash(`✓ 已登录云存档：${u.name}`); }
    catch (e: any) { flash('❌ ' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }
  function handleCloudLogout() { cloudLogout(); setCUser(null); setCloudSaves([]); flash('已登出云存档'); }
  // 免 Discord 的本地登录（受限网络）：身份码换会话，写同一套令牌键 → 云存档/聊天/交易等全部照旧
  async function handleLocalLogin() {
    setCloudBusy(true);
    try { const u = await localLogin(cUser?.name); setCUser(u); await refreshCloud(); flash(`✓ 已本地登录：${u.name}`); }
    catch (e: any) { flash('❌ ' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }
  async function handleImportId() {
    if (!setLocalAccountId(idImport)) { flash('❌ 身份码格式不对（16~200 位，仅字母数字与 _:.~-）'); return; }
    setIdImport('');
    await handleLocalLogin();
  }
  async function handleCopyId() {
    const id = localAccountId();
    try { await navigator.clipboard.writeText(id); flash('✓ 身份码已复制，请妥善保存（=你的账号密码）'); }
    catch { flash('复制失败，请手动记下身份码：' + id); }
  }
  async function handleCloudUpload(s: SlotMeta) {
    if (!cloudLoggedIn()) { flash('请先登录云存档'); go('backup'); setCloudOpen(true); return; }
    setCloudBusy(true);
    try { await cloudUpload(s.id); await refreshCloud(); flash(`☁️ 已上传「${s.name}」到云端`); }
    catch (e: any) { flash('❌ 上传失败：' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }
  async function handleCloudDownload(cs: CloudSaveMeta) {
    setCloudBusy(true);
    try { await cloudDownload(cs.id); await refresh(); showList(); flash(`✓ 已从云端下载「${cs.name}」到本地（新存档槽）`); }
    catch (e: any) { flash('❌ 下载失败：' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }
  async function handleCloudDelete(cloudId: string) {
    setConfirmCloudDel(null); setCloudBusy(true);
    try { await cloudDelete(cloudId); await refreshCloud(); flash('已删除云端存档'); }
    catch (e: any) { flash('❌ 删除失败：' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }

  async function handleDiag() {
    if (diagBusy) return;
    setDiagBusy(true);
    try {
      const txt = await buildDiagnosticBundle();
      setDiag(txt);
      try { await navigator.clipboard.writeText(txt); flash('🩺 诊断包已生成并复制到剪贴板'); }
      catch { flash('🩺 诊断包已生成（复制失败，请在弹窗里手动复制）'); }
    } catch (e: any) {
      flash('❌ 诊断包生成失败：' + (e?.message ?? e));
    } finally { setDiagBusy(false); }
  }
  function downloadDiag() {
    const blob = new Blob([diag], { type: 'text/plain;charset=utf-8' });
    void downloadFile(blob, `诊断包_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`)
      .catch(e => flash(e instanceof Error ? e.message : '导出诊断包失败'));
  }

  // 读档和新游戏成功后由系统重载。失败时恢复操作，保留错误供用户查看。
  async function runSlotAction(label: string, action: () => Promise<void>, reload = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (reload) await runSaveAction(action, true);
      else await action();
      if (reload) return;
    } catch (e: any) { flash(`❌ ${label}失败，${e?.message ?? e}`); }
    setBusy(false);
  }
  function handleNew() {
    return runSlotAction('新建存档', async () => {
      await runSaveAction(async rows => {
        await saveSlot(null, `存档 ${new Date().toLocaleString('zh-CN', { hour12: false })}`, rows);
      }, false);
      showList();
      await refresh();
      flash('✓ 已新建存档');
    });
  }
  function handleOverwrite(s: SlotMeta) {
    return runSlotAction('覆盖存档', async () => {
      await runSaveAction(async rows => { await saveSlot(s.id, s.name, rows); }, false);
      await refresh();
      flash(`✓ 已覆盖「${s.name}」`);
    });
  }
  async function handleExtract(id: string) {
    setBusy(true);
    try {
      const r = await extractPlayerFromSlot(id);
      if (!r) { flash('❌ 该存档里没有主角(B1)数据，无法提取'); return; }
      const c = r.counts;
      const tree = r.treeApplied ? '；技能树点位已同步该档' : '';
      if (r.added.length === 0) flash(`当前主角已包含该存档的全部 技能/天赋/副职业（无新增）${tree}。现 技能${c.skills}/天赋${c.traits}/副职业${c.subProfessions}`);
      else flash(`✓ 已并入主角：${r.added.join('、')}${tree}。现 技能${c.skills}/天赋${c.traits}/副职业${c.subProfessions}/称号${c.titles}`);
    } catch (e: any) { flash('❌ 提取失败：' + (e?.message ?? e)); }
    finally { setBusy(false); }
  }
  function handleLoad(id: string) {
    return runSlotAction('读取存档', async () => {
      flash(desktop ? '正在恢复进度…' : '读取中…即将重载页面');
      if (!await loadSlot(id)) {
        await refresh();
        if (snapsOpen) await refreshSnaps();
        throw new Error('该存档已不存在。');
      }
    }, true);
  }
  function handleDelete(id: string) {
    return runSlotAction('删除存档', async () => {
      await deleteSlot(id);
      await refresh();
      if (snapsOpen) await refreshSnaps();
      flash('已删除');
    });
  }
  function handleRename(id: string, renameVal: string) {
    return runSlotAction('存档改名', async () => {
      await renameSlot(id, renameVal);
      await refresh();
    });
  }
  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    e.target.value = '';
    return runSlotAction('导入存档', async () => {
      await importSlot(await file.text());
      showList();
      await refresh();
      flash('✓ 已导入存档');
    });
  }

  const query = search.trim().toLowerCase();
  const visible = query ? slots.filter(({ name, preview }) =>
    [name, preview?.playerName, preview?.location, preview?.lastText, '回合 ' + (preview?.turn ?? 0)].some(item => String(item || '').toLowerCase().includes(query))) : slots;
  const snapshotName = desktop ? '库内自动快照' : '自动备份';
  const saveEvery = autoSaveEvery || 1;
  const persistWarning = !desktop && persist?.supported && !persist.persisted;
  const actions = { onRead: handleLoad, onDelete: handleDelete };
  return (
    <dialog ref={modal} className="sv-shell" aria-labelledby="sv-title"
      onCancel={e => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (confirmNew) setConfirmNew(false);
        else if (confirmClean) setConfirmClean(null);
        else if (!busy) onClose();
      }}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="sv-panel">
        <header className="sv-top">
          <i><Icon name="save" size={21}/></i>
          <h2 id="sv-title" tabIndex={-1}>存档管理</h2>
          <input ref={fileRef} type="file" accept={jsonFileTypes} className="hidden" onChange={handleImport}/>
          <button className="sv-btn sv-import" onClick={() => fileRef.current?.click()} disabled={busy}
            title="从 JSON 文件导入新存档"><Icon name="update" size={16}/>导入</button>
          <button className="sv-btn sv-primary" onClick={handleNew} disabled={busy}>+ 新建存档</button>
          <button className="sv-x" aria-label="关闭存档管理" onClick={onClose}><Icon name="close" size={20}/></button>
        </header>
        {msg && <div role={msg.startsWith('❌') ? 'alert' : 'status'} className="sv-notice">
          <span>{msg}</span>
          <button aria-label="关闭提示" onClick={() => setMsg('')}><Icon name="close" size={16}/></button>
        </div>}
        <div className="sv-layout">
          <aside className="sv-sidebar">
            <nav aria-label="存档栏目">
              <button aria-pressed={page === 'local'} onClick={() => go('local')}><Icon name="save"/>本机存档</button>
              <button aria-pressed={snapsOpen} onClick={() => go('snaps')} aria-label={'🛟 ' + snapshotName}>
                <Icon name="memory"/>{desktop ? '自动快照' : '自动备份'}
              </button>
              <button aria-pressed={page === 'backup'} onClick={() => go('backup')}><Icon name="box"/>备份迁移</button>
              <button aria-pressed={page === 'tools'} onClick={() => go('tools')}><Icon name="general"/>存档工具</button>
            </nav>
            <div className="sv-options" data-secondary={page !== 'local' && !snapsOpen}>
              <label className="sv-autosave">
                自动存档
                <input type="checkbox" checked={autoSaveEnabled !== false} onChange={e => setAutoSaveEnabled(e.target.checked)}/>
              </label>
              {autoSaveEnabled !== false ?
                <label className="sv-every">每
                  <input aria-label="自动存档间隔" type="number" inputMode="numeric" min={1} step={1} value={saveEvery}
                    onFocus={e => e.target.select()} onChange={e => setAutoSaveEvery(Number(e.target.value))}/>
                  回合存一次
                </label>
                : <small>已关闭，请手动保存进度。</small>}
              {autoSaveEnabled !== false && <p>保留对话配图和附件。换设备时可用「跨设备迁移」带上头像等独立图片。</p>}
            </div>
            <div className="sv-storage">
              <Icon name="vars" size={16}/>
              {desktop ? '本机数据库' : persist?.usageMB != null ? '本机已用 ' + persist.usageMB + ' MB' : '浏览器存储'}
            </div>
          </aside>
          <div className="sv-scroll" key={page}>
            {page === 'local' && <>
              <div className="sv-bar">
                <h3>本机存档{!slotsLoading && !listErr && <small>{visible.length}{query && ' / ' + slots.length}</small>}</h3>
                {(slots.length > 0 || query) && <div className="sv-search">
                  <Icon name="search" size={16}/>
                  <input aria-label="搜索本机存档" type="search" placeholder="名称、主角、地点、回合、剧情" title="按存档名、主角、地点、回合或剧情摘要搜索"
                    value={search} onChange={e => setSearch(e.target.value)}/>
                </div>}
              </div>
              {persistWarning && <div className="sv-caution">
                <GameGlyph name="shield" size={19}/>
                <span>存档未受持久化保护，浏览器空间不足时可能会清除存档。请定期导出备份。</span>
                <button className="sv-btn sv-warn" disabled={busy} aria-label="🔒 申请持久化保护"
                  onClick={handleRequestPersist}>申请保护</button>
              </div>}
              {!desktop && persist?.persisted && <div className="sv-protected"><GameGlyph name="shield"/>持久化存储已开启</div>}
              {listErr && <div role="alert" className="sv-error">
                <b>{desktop ? '无法读取 SQLite 存档列表' : '无法读取浏览器存档列表'}</b>
                <button className="sv-btn" onClick={refresh} disabled={slotsLoading || busy}>重试</button>
                <p>{slots.length > 0 && '下方仍显示上次读取的列表。'}
                  {desktop ? '请在「备份迁移」中检查本地备份与恢复。' : '请重试或刷新页面，也可尝试从备份恢复。'}</p>
                <span>{listErr}</span>
              </div>}
              {!visible.length && !listErr && <EmptySaves loading={slotsLoading} filtered={!!query} clear={() => setSearch('')}/>}
              {!!visible.length && <SaveEntries slots={visible} disabled={busy || !!listErr} cloudBusy={cloudBusy} {...actions}
                onOverwrite={handleOverwrite} onRename={handleRename} onExtract={handleExtract} onUpload={handleCloudUpload}
                onExport={id => runSlotAction('导出存档', () => exportSlot(id))}/>}
            </>}

            {snapsOpen && <>
              <div className="sv-bar">
                <h3>{snapshotName}{!snapsLoading && !snapsErr && <small>{autoSnaps.length}</small>}</h3>
                <button className="sv-btn" disabled={snapsLoading || busy} onClick={refreshSnaps}>刷新</button>
              </div>
              <p className="sv-guide">每次自动存档时留一份备份，最多保留最近 {AUTOSNAP_KEEP} 份。回滚会替换当前进度，建议先存档。</p>
              {snapsErr ? <div role="alert" className="sv-error">
                <b>{desktop ? '读取库内快照失败' : '读取自动备份失败'}</b>
                <button className="sv-btn" onClick={refreshSnaps}>重试</button>
                <p>{snapsErr}</p>
              </div> : !autoSnaps.length ?
                <div className="sv-empty"><Icon name="memory" size={36}/>
                  <h4>{snapsLoading ? '读取中…' : desktop ? '暂无库内快照' : '暂无自动备份'}</h4>
                </div>
                : <SnapshotEntries slots={autoSnaps} disabled={busy || snapsLoading} {...actions}/>}
            </>}

            {page === 'backup' && <>
              <div className="sv-bar"><h3>备份与迁移</h3></div>
              <section className="sv-box sv-transfer">
                <div>
                  <h4><Icon name="arrow"/>跨设备迁移</h4>
                  <p>导出或导入迁移包，按需携带当前进度、存档、图片库和配置。</p>
                </div>
                <MigrationPanel messages={messages} refresh={refresh}/>
              </section>
              <section className="sv-box">
                <button className="sv-fold" onClick={() => setFbOpen(v => !v)} aria-expanded={fbOpen}>
                  <Icon name="box"/>
                  <span>{desktop ? '本地备份与恢复' : '本地文件夹'}</span>
                  <small>{fbBusy ? '处理中…' : !fbSupported ? '浏览器不支持' :
                    fbAuto && fbPerm === 'granted' && autoSaveEnabled !== false ? '已启用自动备份' :
                    desktop ? '应用专属文件夹' : '备份为 JSON 文件'}</small>
                  <GameGlyph name="down" size={16}/>
                </button>
                {fbOpen && <div className="sv-inner space-y-3">
                  {desktop && <StorageStatus key={storageRevision} />}
                  {desktop && <div className="flex flex-wrap gap-2"><LocalLibrary /><FullBackup /></div>}
                  {desktop && <h3 className="font-bold text-slate-200">独立文件备份</h3>}
                  {fbError && (
                    <div className="text-blood break-all" role="alert">{fbError}
                      <button onClick={fbRefresh} disabled={fbBusy} className="ml-2 text-god underline">重试</button>
                    </div>
                  )}
                  {desktop && !fbFolder ? (
                    !fbError && <div className="text-dim">正在检查备份目录…</div>
                  ) : !fbSupported ? (
                    <div className="text-dim leading-relaxed">此浏览器不支持文件夹备份。可改用云存档，或在「本机存档」中导出文件。</div>
                  ) : !fbFolder ? (
                    <div className="space-y-1.5">
                      <div className="text-dim leading-relaxed">选定文件夹后，自动存档还会写入独立的 JSON 文件。即使清空浏览器存储，磁盘上的文件仍会保留。</div>
                      <button onClick={fbPick} disabled={fbBusy} className="px-3 py-1 rounded border border-god/50 text-god bg-god/10 hover:bg-god/20 disabled:opacity-50">📁 选择存档文件夹</button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-dim break-all">文件夹 <span className="text-god select-text">{fbFolder}</span></span>
                        {desktop ? (
                          <button onClick={fbOpenDirectory} disabled={fbBusy} className="px-2 py-0.5 border border-edge text-dim rounded hover:text-god disabled:opacity-50">打开文件夹</button>
                        ) : (
                          <>
                            <button onClick={fbPick} disabled={fbBusy} className="px-2 py-0.5 border border-edge text-dim rounded hover:text-god disabled:opacity-50">更换</button>
                            <button onClick={fbForget} disabled={fbBusy} className="px-2 py-0.5 border border-edge text-dim rounded hover:text-blood disabled:opacity-50">忘记</button>
                          </>
                        )}
                      </div>
                      {desktop && <div className="text-dim leading-relaxed">
                        备份将当前进度另存为 JSON 文件，每份最多 256 MiB。恢复时会在 SQLite 存档库中新增一个存档，当前进度保持不变。
                      </div>}
                      {!desktop && fbPerm !== 'granted' && (
                        <div className="flex items-center gap-2 flex-wrap rounded border border-amber-600/40 bg-amber-900/10 px-2 py-1">
                          <span className="text-amber-400">⚠ 写入权限已失效（刷新后浏览器要求重新授权一次）</span>
                          <button onClick={fbGrant} disabled={fbBusy} className="px-2 py-0.5 border border-amber-500/50 text-amber-300 rounded hover:bg-amber-900/20">授权写入</button>
                        </div>
                      )}
                      <label className="flex items-center gap-1.5 cursor-pointer select-none">
                        <input type="checkbox" checked={fbAuto} disabled={fbBusy} onChange={(e) => fbToggleAuto(e.target.checked)} className="accent-god" />
                        <span className={fbAuto ? 'text-god' : 'text-dim'}>{`随自动存档备份（${autoSaveEnabled === false ? '自动存档已关闭，备份暂停' : `每 ${autoSaveEvery || 1} 回合`}，不打包图片库，仅保留一份）`}</span>
                      </label>
                      {desktop && fbAuto && lastAutoBackupError() && (
                        <div role="alert" className="text-blood break-all">上次自动备份失败，{lastAutoBackupError()}</div>
                      )}
                      <div className="flex items-center gap-2 flex-wrap">
                        <button onClick={fbBackupNow} disabled={fbBusy} className="px-2.5 py-1 border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50">💾 立即备份（含图）</button>
                        <button onClick={fbListFiles} disabled={fbBusy} className="px-2.5 py-1 border border-edge text-dim rounded hover:text-god disabled:opacity-50">📂 从文件夹恢复</button>
                      </div>
                      {fbFiles && (
                        fbFiles.length === 0 ? <div className="text-dim">文件夹里暂无 .json 存档文件</div>
                          : <div className="space-y-1 max-h-40 overflow-y-auto">
                              {fbFiles.map((name) => (
                                <div key={name} className="flex items-center gap-2 rounded border border-edge/60 bg-void/40 px-2 py-1">
                                  <span className="flex-1 min-w-0 truncate text-slate-300">{name}</span>
                                  <button onClick={() => fbRestore(name)} disabled={fbBusy} className="px-2 py-0.5 border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50 shrink-0">{desktop ? '导入为新档' : '导入'}</button>
                                </div>
                              ))}
                            </div>
                      )}
                    </div>
                  )}
                </div>}
              </section>
              <section className="sv-box">
                <button className="sv-fold" onClick={() => { setConfirmCloudDel(null); setCloudOpen(v => !v); }} aria-expanded={cloudOpen}>
                  <Icon name="world"/><span>云存档</span>
                  <small>{cloudBusy ? '处理中…' : cUser?.name ?? '未登录'}</small>
                  <GameGlyph name="down" size={16}/>
                </button>
                {cloudOpen && <div className="sv-inner space-y-3">
                  {!cUser ? (
                    <div className="flex items-center gap-2 flex-wrap text-[12px] text-dim">
                      <button onClick={handleCloudLogin} disabled={cloudBusy}
                        className="px-3 py-1 rounded border border-[#5865F2]/60 text-[#aab4ff] bg-[#5865F2]/10 hover:bg-[#5865F2]/20 disabled:opacity-50 transition-colors">🎮 用 Discord 登录</button>
                      <button onClick={handleLocalLogin} disabled={cloudBusy}
                        className="px-3 py-1 rounded border border-edge text-slate-300 bg-slate-500/10 hover:bg-slate-500/20 disabled:opacity-50 transition-colors">📴 本地登录（免 Discord）</button>
                      <span className="text-dim">登录后可手动同步含图存档。</span>
                      <div className="basis-full flex items-center gap-2 flex-wrap pt-1 text-[12px]">
                        <span className="text-dim">已有身份码时可直接导入登录。</span>
                        <input value={idImport} onChange={(e) => setIdImport(e.target.value)} aria-label="粘贴身份码" placeholder="粘贴身份码"
                          className="px-2 py-0.5 bg-black/30 border border-edge rounded text-slate-200 w-52 focus:border-god/40 outline-none" />
                        <button onClick={handleImportId} disabled={cloudBusy || !idImport.trim()}
                          className="px-2 py-0.5 border border-edge rounded hover:text-god disabled:opacity-40">导入并登录</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 flex-wrap text-[12px] font-mono">
                        <span className="text-dim">已登录 <span className="text-god">{cUser.name}</span></span>
                        <button onClick={refreshCloud} disabled={cloudBusy} className="px-2 py-0.5 border border-edge text-dim rounded hover:text-god disabled:opacity-50">刷新</button>
                        <button onClick={handleCloudLogout} className="px-2 py-0.5 border border-edge text-dim rounded hover:text-blood">登出</button>
                        <span className="text-dim max-lg:basis-full">在「本机存档」中选择「上传」，即可备份到云端。</span>
                      </div>
                      {loginKind() === 'local' && (
                        <div className="flex items-center gap-2 flex-wrap text-[12px] font-mono">
                          <span className="text-amber-400/70">请妥善保管身份码。换设备或重装前请备份，不要分享给他人。</span>
                          <button onClick={handleCopyId} className="px-2 py-0.5 border border-god/30 text-god/80 rounded hover:bg-god/10">复制身份码</button>
                        </div>
                      )}
                      {cloudSaves.length === 0 ? (
                        <div className="text-[12px] text-dim py-1">暂无云端存档</div>
                      ) : cloudSaves.map((cs) => (
                        <div key={cs.id} className="rounded-lg border border-god/15 bg-god/5 px-3 py-2 flex items-center gap-2 flex-wrap">
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold text-slate-100 truncate">{cs.name} {cs.hasImages && <span className="text-[12px] text-god/60">🖼</span>}</div>
                            <div className="text-[12px] text-dim truncate">回合 {cs.turn ?? 0}{cs.playerName ? ` · ${cs.playerName}` : ''} · {new Date(cs.updatedAt).toLocaleString('zh-CN', { hour12: false })} · {(cs.size / 1024 / 1024).toFixed(1)}MB</div>
                          </div>
                          {confirmCloudDel === cs.id ? (
                            <>
                              <button onClick={() => handleCloudDelete(cs.id)} className="px-2 py-0.5 text-[12px] border border-blood/60 text-blood rounded hover:bg-blood/10">删云端</button>
                              <button onClick={() => setConfirmCloudDel(null)} className="px-2 py-0.5 text-[12px] border border-edge text-dim rounded">取消</button>
                            </>
                          ) : (
                            <>
                              <button onClick={() => handleCloudDownload(cs)} disabled={cloudBusy} className="px-2 py-0.5 text-[12px] border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50">⬇ 下载</button>
                              <button onClick={() => setConfirmCloudDel(cs.id)} className="px-2 py-0.5 text-[12px] border border-edge text-dim rounded hover:border-blood/40 hover:text-blood">删</button>
                            </>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </div>}
              </section>
              {!desktop && persist?.usageMB != null && <p className="sv-guide">本站存储已用 {persist.usageMB} MB
                {persist.quotaMB != null && '，配额 ' + persist.quotaMB + ' MB'}。</p>}
            </>}

            {page === 'tools' && <>
              <div className="sv-bar"><h3>存档工具</h3></div>
              <section className="sv-box sv-transfer">
                <div><h4><Icon name="book"/>导出小说</h4>
                  <p>将全部世界的剧情按章节导出为 TXT，保留玩家行动并移除结算信息。</p>
                </div>
                <button className="sv-btn sv-accent" onClick={handleNovelExport} disabled={busy} aria-label="📖 导出小说">导出小说</button>
              </section>
              <section className="sv-box sv-transfer">
                <div><h4><Icon name="tasks"/>诊断包</h4>
                  <p>统计各存档的角色数据和存储占用，不包含图片或对话。生成后可复制或下载。</p>
                </div>
                <button className="sv-btn" onClick={handleDiag} disabled={diagBusy} aria-label={diagBusy ? '生成中…' : '🩺 诊断包'}>
                  {diagBusy ? '生成中…' : '生成诊断包'}
                </button>
              </section>
              <h4 className="sv-danger-title">谨慎操作</h4>
              <section className="sv-box">
                <button className="sv-fold" onClick={toggleClean} aria-expanded={cleanOpen} aria-label="🧹 清理图片 · 存档瘦身">
                  <Icon name="image"/><span>清理图片 · 存档瘦身</span>
                  <small>{footprint ? '图片约 ' + fmtBytes(footprint.storyBytes + footprint.avatarBytes) : '查看占用'}</small>
                  <GameGlyph name="down" size={16}/>
                </button>
                {cleanOpen && <div className="sv-inner space-y-3">
                    <div className="text-dim leading-relaxed">
                      {desktop ? '本机相同图片共用一份文件。下方按逐档导出估算大小，剥离图片可缩小导出文件。' : '移除存档中的正文配图可以缩小存档体积。'}
                      <b className="text-blood/80">图片移除后不可恢复</b>，但剧情文字 / 数值 / 角色档案都不受影响。
                    </div>
                    {footprint && (
                      <div className="text-dim leading-relaxed">
                        全部 {footprint.slots} 个存档里：<b className="text-god/80">{footprint.storyImgs}</b> 张正文配图（约 {fmtBytes(footprint.storyBytes)}）
                        ＋ <b className="text-god/80">{footprint.avatarImgs}</b> 张头像/装备图（约 {fmtBytes(footprint.avatarBytes)}）。
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button disabled={cleanBusy} onClick={() => setConfirmClean('story')}
                        className="px-2.5 py-1 border border-god/50 text-god rounded hover:bg-god/10 disabled:opacity-40">剥离所有存档·正文配图（留头像）</button>
                      <button disabled={cleanBusy} onClick={() => setConfirmClean('all')}
                        className="px-2.5 py-1 border border-blood/50 text-blood rounded hover:bg-blood/10 disabled:opacity-40">连头像/装备一起剥（最省）</button>
                      <button disabled={cleanBusy || !onCleanupLive} onClick={() => setConfirmClean('live')}
                        className="px-2.5 py-1 border border-dim/40 text-dim rounded hover:bg-void/40 disabled:opacity-40">清空当前对话配图</button>
                      <button disabled={cleanBusy} onClick={() => setConfirmClean('orphan')}
                        className="px-2.5 py-1 border border-god/50 text-god rounded hover:bg-god/10 disabled:opacity-40">{desktop ? '清理孤儿图片引用' : '清理孤儿图片（回收持久化存储）'}</button>
                    </div>
                    <div className="text-dim leading-relaxed">
                      清理孤儿图片只处理已删除或合并的 NPC、已消耗物品残留的图片，保留现有角色的图片。
                      {desktop && '为保护历史存档，仅移除当前图片库的引用，保留磁盘上的共享文件。'}
                    </div>
                    {confirmClean && (
                      <div className="rounded border border-blood/40 bg-blood/10 px-2.5 py-2 flex flex-wrap items-center gap-2">
                        <span className="text-blood/90">
                          {confirmClean === 'story' && '确认剥离全部存档的正文配图？（保留头像，不可恢复）'}
                          {confirmClean === 'all' && '确认剥离全部存档的所有图片？（含头像/装备，不可恢复）'}
                          {confirmClean === 'live' && '确认清空当前对话的正文配图？（不可恢复）'}
                          {confirmClean === 'orphan' && '确认清理图片库里的孤儿图？（只删已消失角色/物品的残留图，保留现存角色，不可恢复）'}
                        </span>
                        <button disabled={cleanBusy} onClick={() => { if (confirmClean === 'live') doStripLive(); else if (confirmClean === 'orphan') void doPruneOrphans(); else if (confirmClean) void doStrip(confirmClean); }}
                          className="px-2 py-0.5 border border-blood/60 text-blood rounded hover:bg-blood/20 disabled:opacity-40">{cleanBusy ? '处理中…' : '确认'}</button>
                        <button disabled={cleanBusy} onClick={() => setConfirmClean(null)} className="px-2 py-0.5 border border-dim/40 text-dim rounded hover:bg-void/40">取消</button>
                      </div>
                    )}
                </div>}
              </section>
              <section className="sv-box sv-transfer sv-new-game">
                <div><h4><Icon name="play"/>新游戏</h4>
                  <p>开启新游戏会清空当前进度，设置和预设将保留。请先确认已保存。</p>
                </div>
                {confirmNew ? <div className="sv-confirm">
                  <button className="sv-btn" onClick={() => setConfirmNew(false)}>取消</button>
                  <button className="sv-btn sv-danger" onClick={() => runSlotAction('开启新游戏', newGame, true)} disabled={busy}>确认新游戏</button>
                </div> :
                  <button className="sv-btn sv-danger" aria-label="🆕 新游戏" onClick={() => setConfirmNew(true)} disabled={busy}>新游戏</button>}
              </section>
            </>}
          </div>
        </div>
      </div>

      {diag && <SaveDiagnostics value={diag} onClose={() => setDiag('')} onCopy={() => {
        navigator.clipboard?.writeText(diag).then(() => flash('已复制')).catch(() => flash('无法访问剪贴板，请手动复制'));
      }} onDownload={downloadDiag}/>}
    </dialog>
  );
}

function SaveDiagnostics({ value, onClose, onCopy, onDownload }: {
  value: string; onClose(): void; onCopy(): void; onDownload(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} className="sv-diag" aria-label="诊断包" onCancel={onClose}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div>
      <header className="sv-top">
        <h2>诊断包</h2>
        <button className="sv-btn sv-accent" onClick={onCopy}>复制</button>
        <button className="sv-btn" onClick={onDownload}>下载</button>
        <button className="sv-x" onClick={onClose} aria-label="关闭诊断包"><Icon name="close"/></button>
      </header>
      <textarea readOnly value={value} aria-label="诊断包内容" onFocus={e => e.currentTarget.select()}/>
    </div>
  </dialog>;
}
