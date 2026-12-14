import { useCallback, useEffect, useRef, useState } from 'react';
import MigrationPanel from './MigrationPanel';
import StorageStatus from './StorageStatus';
import LocalLibrary from './LocalLibrary';
import FullBackup from './FullBackup';
import { isDesktop } from '../platform';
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
  onClose: () => void;
  onCleanupLive?: () => Promise<number>;   // 由 App 按需读取整局，清空正文配图并返回数量
}

export default function SaveLoadPanel({ messages, onClose, onCleanupLive }: Props) {
  const desktop = isDesktop();
  const [slots, setSlots] = useState<SlotMeta[]>([]);
  const [storageRevision, setStorageRevision] = useState(0);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [confirmLoad, setConfirmLoad] = useState<string | null>(null);
  const [confirmExtract, setConfirmExtract] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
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
  const [snapsOpen, setSnapsOpen] = useState(false);                   // 展开「自动备份」折叠区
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

  async function toggleClean() {
    const next = !cleanOpen; setCleanOpen(next);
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
    try { setAutoSnaps(await listAutoSnaps()); setSnapsErr(''); }
    catch (e: any) { setSnapsErr(String(e?.message ?? e) || '未知错误'); }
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
      flash(`✓ 已选文件夹「${name}」，之后每回合自动备份到此处（存到真实磁盘，浏览器清存储也不会丢）`);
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
      flash(`✓ 已从「${name}」导入到下方存档列表，点「读取」即可进入`);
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
    if (!cloudLoggedIn()) { flash('请先登录云存档'); setCloudOpen(true); return; }
    setCloudBusy(true);
    try { await cloudUpload(s.id); await refreshCloud(); flash(`☁️ 已上传「${s.name}」到云端`); }
    catch (e: any) { flash('❌ 上传失败：' + (e?.message ?? e)); }
    finally { setCloudBusy(false); }
  }
  async function handleCloudDownload(cs: CloudSaveMeta) {
    setCloudBusy(true);
    try { await cloudDownload(cs.id); await refresh(); flash(`✓ 已从云端下载「${cs.name}」到本地（新存档槽）`); }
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
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `诊断包_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`;
    a.click(); URL.revokeObjectURL(url);
  }

  // 读档和新游戏成功后由系统重载。失败时恢复操作，保留错误供用户查看。
  async function runSlotAction(label: string, action: () => Promise<void>, reload = false) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (reload) return;
    } catch (e: any) { flash(`❌ ${label}失败，${e?.message ?? e}`); }
    setBusy(false);
  }
  function handleNew() {
    return runSlotAction('新建存档', async () => {
      await saveSlot(null, `存档 ${new Date().toLocaleString('zh-CN', { hour12: false })}`, messages);
      await refresh();
      flash('✓ 已新建存档');
    });
  }
  function handleOverwrite(s: SlotMeta) {
    return runSlotAction('覆盖存档', async () => {
      await saveSlot(s.id, s.name, messages);
      await refresh();
      flash(`✓ 已覆盖「${s.name}」`);
    });
  }
  async function handleExtract(id: string) {
    setConfirmExtract(null);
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
    setConfirmLoad(null);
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
    setConfirmDel(null);
    return runSlotAction('删除存档', async () => {
      await deleteSlot(id);
      await refresh();
      if (snapsOpen) await refreshSnaps();
      flash('已删除');
    });
  }
  function handleRename(id: string) {
    setRenaming(null);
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
      await refresh();
      flash('✓ 已导入存档');
    });
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-2xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.85)] overflow-hidden">

        <header className="shrink-0 flex flex-wrap items-center gap-3 max-lg:gap-2 px-5 max-lg:px-3 py-3 border-b border-edge bg-panel">
          <div className="w-full flex items-center gap-3">
            <span className="text-god/60 text-lg shrink-0" aria-hidden="true">💾</span>
            <h2 className="shrink-0 text-base font-bold text-slate-100">存档管理</h2>
            <span className="hidden sm:inline text-[12px] font-mono text-dim">每个存档包含游戏进度和对话历史</span>
            <button onClick={onClose} aria-label="关闭存档管理" className="ml-auto px-1 text-dim hover:text-blood text-lg transition-colors">✕</button>
          </div>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
          {confirmNew ? (
            <>
              <span className="text-[12px] font-mono text-blood">开新游戏会清空当前进度（设置/预设保留）</span>
              <button onClick={() => runSlotAction('开启新游戏', newGame, true)} disabled={busy} className="px-2.5 py-1 text-[13px] font-mono border border-blood/60 text-blood rounded hover:bg-blood/10">确认新游戏</button>
              <button onClick={() => setConfirmNew(false)} className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded">取消</button>
            </>
          ) : (
            <button onClick={() => setConfirmNew(true)} disabled={busy}
              className="px-2.5 py-1 text-[13px] font-mono border border-amber-600/50 text-amber-400 rounded hover:bg-amber-900/20 transition-colors disabled:opacity-40">🆕 新游戏</button>
          )}
          <button onClick={handleNovelExport} disabled={busy}
            title="把【全部世界】的对话导出成小说形式的 TXT：含已离开的旧世界（按世界分隔标题）+ 当前世界；自动分章，只留剧情正文，剥除 <state>/结算卡/骰子卡等游戏数据，玩家行动以 ▷ 标出"
            className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors disabled:opacity-40">📖 导出小说</button>
          <button onClick={handleDiag} disabled={diagBusy}
            title="导出精简诊断包（不含图片/对话）：各存档与当前进度的 技能/天赋/副职业 计数 + 内存vs本地对照 + 容量占用，可直接粘贴给开发者排查"
            className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors disabled:opacity-40">{diagBusy ? '生成中…' : '🩺 诊断包'}</button>
          <button onClick={() => fileRef.current?.click()} disabled={busy}
            className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors disabled:opacity-40">导入</button>
          <button onClick={handleNew} disabled={busy}
            className="sm:ml-auto px-3 py-1 text-[13px] font-mono border border-god/50 text-god rounded hover:bg-god/10 transition-colors disabled:opacity-40">+ 新建存档</button>
        </header>

        {msg && <div role={msg.startsWith('❌') ? 'alert' : 'status'} className={`shrink-0 flex items-center gap-2 px-5 py-1.5 text-sm font-mono ${msg.startsWith('❌') ? 'text-blood' : 'text-god'}`}>
          <span className="break-all select-text">{msg}</span>
          {desktop && msg.startsWith('❌') && <button className="ml-auto text-dim" aria-label="关闭提示" onClick={() => setMsg('')}>✕</button>}
        </div>}

        {/* ⚠ 存储持久化告警：未授予=浏览器随时可能整批清掉存档（手动档先没→只剩自动档→全没的根因）。让风险可见+可自救。 */}
        <div className="flex-1 flex flex-col overflow-y-auto">
        {!desktop && persist && persist.supported && !persist.persisted && (
          <div className="shrink-0 mx-4 mt-3 rounded-lg border border-blood/50 bg-blood/10 px-4 py-2.5 text-[12px] font-mono leading-relaxed">
            <div className="text-blood font-bold mb-1">⚠ 存档未受持久化保护——可能被浏览器清除</div>
            <div className="text-dim/80">
              浏览器未授予「持久化存储」。存储紧张时本站存档（IndexedDB）可能被<span className="text-blood font-bold">整批清掉</span>——
              这正是「手动存档先消失、只剩自动档、最后连自动档也没」的原因。
              {persist.usageMB != null && persist.quotaMB != null && <> 当前已用 {persist.usageMB}MB / 配额 {persist.quotaMB}MB。</>}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <button onClick={handleRequestPersist} disabled={busy}
                className="px-2.5 py-1 border border-god/50 text-god rounded hover:bg-god/10 disabled:opacity-40">🔒 申请持久化保护</button>
              <span className="text-dim/60">或：把本站<b className="text-dim/80">加书签/常访问</b>提高授予率；重要进度用下方 <b className="text-god/80">☁️云存档</b> 或「导出」备份（最稳）。</span>
            </div>
          </div>
        )}
        {!desktop && persist && persist.persisted && (
          <div className="shrink-0 px-5 max-lg:px-3 pt-2 text-[11px] font-mono text-god/55">🔒 持久化存储已开启（存档不会被浏览器随意清除）{persist.usageMB != null && ` · 已用 ${persist.usageMB}MB${persist.quotaMB != null ? ` / ${persist.quotaMB}MB` : ''}`}</div>
        )}

        {/* 🧹 清理图片 / 存档瘦身：正文配图(dataURL)整张存进存档→单档可达数百 MB。直接剥掉图片缩小存档。 */}
        <div className="shrink-0 mx-4 mt-3 rounded-lg border border-edge/60 bg-panel/40 text-[12px] font-mono">
          <button onClick={toggleClean} className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-void/30">
            <span className="text-god/90">🧹 清理图片 · 存档瘦身{footprint ? `（${desktop ? '逐档导出' : '全部存档'}约 ${fmtBytes(footprint.storyBytes + footprint.avatarBytes)} 图片）` : ''}</span>
            <span className="text-dim/60">{cleanOpen ? '▲' : '▼'}</span>
          </button>
          {cleanOpen && (
            <div className="px-3 pb-3 pt-1 space-y-2 border-t border-edge/50">
              <div className="text-dim/75 leading-relaxed">
                {desktop ? '本机相同图片共用一份文件。下方按逐档导出估算大小，剥离图片可缩小导出文件。' : '移除存档中的正文配图可以缩小存档体积。'}
                <b className="text-blood/80">剥掉的图不可恢复</b>，但剧情文字 / 数值 / 角色档案都不受影响。
              </div>
              {footprint && (
                <div className="text-dim/70 leading-relaxed">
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
              <div className="text-dim/60 leading-relaxed">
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
            </div>
          )}
        </div>

        {/* 自动存档包含消息内的配图，独立的头像等图片库仅随手动档打包。 */}
        <div className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-5 max-lg:px-3 py-2 border-b border-edge/60 bg-panel/40 text-[12px] font-mono text-dim">
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input type="checkbox" checked={autoSaveEnabled !== false} onChange={(e) => setAutoSaveEnabled(e.target.checked)} className="accent-god" />
            <span className={autoSaveEnabled !== false ? 'text-god' : 'text-dim'}>{desktop ? '自动存档' : '每回合自动存档'}</span>
          </label>
          {autoSaveEnabled !== false && (
            <label className="flex items-center gap-1.5">
              <span>每</span>
              <input type="number" min={1} value={autoSaveEvery} onChange={(e) => setAutoSaveEvery(Number(e.target.value))}
                className="w-12 bg-void border border-edge rounded px-1 py-0.5 text-center text-slate-200 outline-none focus:border-god/50" />
              <span>回合存一次</span>
            </label>
          )}
          <span className="text-dim/70 max-lg:basis-full">{autoSaveEnabled !== false ? '自动档保留对话配图和附件。换设备时，请在「跨设备迁移」勾选当前进度，带上头像等独立图片库。' : '自动存档已关闭，请手动新建或覆盖存档。'}</span>
        </div>

        {/* ☁️ 云存档（Discord 登录 + 手动上传/下载，含图） */}
        <div className="shrink-0 border-b border-edge/60 bg-panel/30">
          <button onClick={() => setCloudOpen((v) => !v)} className="w-full flex items-center gap-2 px-5 max-lg:px-3 py-2 text-[12px] font-mono text-dim hover:text-god transition-colors">
            <span className="text-god/70">☁️</span>
            <span className="font-bold text-slate-200">云存档</span>
            {cUser ? <span className="text-god/80">· {cUser.name}</span> : <span className="text-dim/50">· 未登录</span>}
            {cloudBusy && <span className="animate-spin inline-block">◌</span>}
            <span className={`ml-auto text-god/50 transition-transform ${cloudOpen ? 'rotate-180' : ''}`}>▾</span>
          </button>
          {cloudOpen && (
            <div className="px-5 max-lg:px-3 pb-2 space-y-2">
              {!cUser ? (
                <div className="flex items-center gap-2 flex-wrap text-[12px] font-mono text-dim">
                  <button onClick={handleCloudLogin} disabled={cloudBusy}
                    className="px-3 py-1 rounded border border-[#5865F2]/60 text-[#aab4ff] bg-[#5865F2]/10 hover:bg-[#5865F2]/20 disabled:opacity-50 transition-colors">🎮 用 Discord 登录</button>
                  <button onClick={handleLocalLogin} disabled={cloudBusy}
                    className="px-3 py-1 rounded border border-edge text-slate-300 bg-slate-500/10 hover:bg-slate-500/20 disabled:opacity-50 transition-colors">📴 本地登录（免 Discord）</button>
                  <span className="text-dim/40">登录后可把存档(含图)同步到云端，换设备/重装都能拉回</span>
                  <div className="basis-full flex items-center gap-2 flex-wrap pt-1 text-[11px]">
                    <span className="text-dim/40">连不上 Discord 就用本地登录；已有旧身份码可导入：</span>
                    <input value={idImport} onChange={(e) => setIdImport(e.target.value)} placeholder="粘贴身份码"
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
                    <span className="text-dim/40 max-lg:basis-full">本地存档点「☁️上传」推到云端；下方为你的云端存档</span>
                  </div>
                  {loginKind() === 'local' && (
                    <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono">
                      <span className="text-amber-400/70">⚠ 本地身份码 = 你的账号密码，换设备/重装前务必备份，否则无法找回：</span>
                      <button onClick={handleCopyId} className="px-2 py-0.5 border border-god/30 text-god/80 rounded hover:bg-god/10">复制身份码</button>
                    </div>
                  )}
                  {cloudSaves.length === 0 ? (
                    <div className="text-[12px] font-mono text-dim/40 py-1">云端暂无存档——在下方本地存档上点「☁️上传」</div>
                  ) : cloudSaves.map((cs) => (
                    <div key={cs.id} className="rounded-lg border border-god/15 bg-god/5 px-3 py-2 flex items-center gap-2 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-slate-100 truncate">{cs.name} {cs.hasImages && <span className="text-[11px] text-god/60">🖼</span>}</div>
                        <div className="text-[12px] font-mono text-dim/60 truncate">回合 {cs.turn ?? 0}{cs.playerName ? ` · ${cs.playerName}` : ''} · {new Date(cs.updatedAt).toLocaleString('zh-CN', { hour12: false })} · {(cs.size / 1024 / 1024).toFixed(1)}MB</div>
                      </div>
                      {confirmCloudDel === cs.id ? (
                        <>
                          <button onClick={() => handleCloudDelete(cs.id)} className="px-2 py-0.5 text-[12px] font-mono border border-blood/60 text-blood rounded hover:bg-blood/10">删云端</button>
                          <button onClick={() => setConfirmCloudDel(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                        </>
                      ) : (
                        <>
                          <button onClick={() => handleCloudDownload(cs)} disabled={cloudBusy} className="px-2 py-0.5 text-[12px] font-mono border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50">⬇ 下载</button>
                          <button onClick={() => setConfirmCloudDel(cs.id)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded hover:border-blood/40 hover:text-blood">删</button>
                        </>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* 📁 本地文件夹存档 */}
        <div className="shrink-0 border-b border-edge/60 bg-panel/30">
          <div className="flex items-center pr-5 max-lg:pr-3">
            <button onClick={() => setFbOpen((v) => !v)} aria-expanded={fbOpen} className="flex-1 min-w-0 flex items-center gap-2 px-5 max-lg:px-3 py-2.5 text-[12px] font-mono text-dim hover:text-god transition-colors">
              <span className="text-god/70">📁</span>
              <span className="font-bold text-slate-200 shrink-0">{desktop ? '本地备份与恢复' : '本地文件夹'}</span>
              {desktop
                ? <span className="text-dim/60 truncate">· {fbAuto && autoSaveEnabled !== false ? '已启用自动备份' : '备份到应用专属文件夹'}</span>
                : fbSupported
                ? (fbFolder ? <span className="text-god/80 truncate max-w-[45%]">· {fbFolder}{fbAuto && fbPerm === 'granted' ? ' · 自动备份中' : ''}</span> : <span className="text-dim/50 truncate">· 防清除·推荐</span>)
                : <span className="text-dim/40 truncate">· 此浏览器不支持</span>}
              {fbBusy && <span className="animate-spin inline-block">◌</span>}
              <span className={`ml-auto text-god/50 transition-transform ${fbOpen ? 'rotate-180' : ''}`}>▾</span>
            </button>
            <MigrationPanel messages={messages} refresh={refresh} />
          </div>
          {fbOpen && (
            <div className="px-5 max-lg:px-3 pb-2.5 space-y-2 text-[12px] font-mono">
              {desktop && <StorageStatus key={storageRevision} />}
              {desktop && <div className="flex flex-wrap gap-2"><LocalLibrary /><FullBackup /></div>}
              {desktop && <h3 className="font-bold text-slate-200">独立文件备份</h3>}
              {fbError && (
                <div className="text-blood break-all" role="alert">{fbError}
                  <button onClick={fbRefresh} disabled={fbBusy} className="ml-2 text-god underline">重试</button>
                </div>
              )}
              {desktop && !fbFolder ? (
                !fbError && <div className="text-dim/60">正在检查备份目录…</div>
              ) : !fbSupported ? (
                <div className="text-dim/60 leading-relaxed">当前浏览器不支持「选择文件夹」（手机浏览器、Firefox、Safari 都不支持）。请改用上方 <b className="text-god/80">☁️云存档</b>，或下方每个存档的「导出」存成文件备份。</div>
              ) : !fbFolder ? (
                <div className="space-y-1.5">
                  <div className="text-dim/70 leading-relaxed">选一个磁盘文件夹，存档自动写成文件存到那里——文件在你电脑上，<b className="text-god/80">浏览器清存储也删不掉</b>，是最稳的防丢办法。</div>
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
                  {desktop && <div className="text-dim/70 leading-relaxed">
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
                    <span className={fbAuto ? 'text-god' : 'text-dim'}>{desktop
                      ? `随自动存档备份（${autoSaveEnabled === false ? '自动存档已关闭，备份暂停' : `每 ${autoSaveEvery || 1} 回合`}，不打包图片库，仅保留一份）`
                      : '每回合自动备份到此文件夹（不含图·省空间）'}</span>
                  </label>
                  {desktop && fbAuto && lastAutoBackupError() && (
                    <div role="alert" className="text-blood break-all">上次自动备份失败，{lastAutoBackupError()}</div>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button onClick={fbBackupNow} disabled={fbBusy} className="px-2.5 py-1 border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50">💾 立即备份（含图）</button>
                    <button onClick={fbListFiles} disabled={fbBusy} className="px-2.5 py-1 border border-edge text-dim rounded hover:text-god disabled:opacity-50">📂 从文件夹恢复</button>
                  </div>
                  {fbFiles && (
                    fbFiles.length === 0 ? <div className="text-dim/40">文件夹里暂无 .json 存档文件</div>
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
            </div>
          )}
        </div>

        <div className="shrink-0 p-4 space-y-2">
          {listErr && (
            <div role="alert" className="rounded-lg border border-amber-500/40 px-3 py-2 space-y-1 text-[12px] font-mono">
              <div className="flex items-center gap-2 text-amber-300">
                {desktop ? '无法读取 SQLite 存档列表' : '无法读取浏览器存档列表'}
                <button onClick={refresh} disabled={slotsLoading || busy} className="ml-auto text-god underline disabled:opacity-40">重试</button>
              </div>
              <div className="text-dim leading-relaxed">
                {slots.length > 0 && '下方仍显示上次读取的列表。'}
                {desktop ? '请展开「本地备份与恢复」检查数据库状态，或先将当前进度备份到独立文件。'
                  : '请重试或刷新页面。也可以从云存档、本地文件夹或自动备份恢复。'}
              </div>
              <div className="text-dim/80 break-all select-text">{listErr}</div>
            </div>
          )}
          {slots.length === 0 && !listErr && (
            <div className="py-16 text-center text-dim/40 text-sm font-mono border border-dashed border-edge rounded-xl">
              {slotsLoading ? '正在读取存档…' : <>暂无存档<div className="mt-2 text-dim/30">点右上「+ 新建存档」保存当前进度</div></>}
            </div>
          )}
          {slots.map((s) => (
            <div key={s.id} className="rounded-lg border border-edge bg-panel/60 px-3 py-2.5 space-y-1.5">
              <div className="flex items-center gap-2">
                {renaming === s.id ? (
                  <input autoFocus value={renameVal} onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null); }}
                    onBlur={() => handleRename(s.id)}
                    className="flex-1 bg-void border border-god/40 rounded px-2 py-0.5 text-sm font-mono text-slate-100 outline-none" />
                ) : (
                  <span className="flex-1 text-sm font-semibold text-slate-100 truncate">{s.name}</span>
                )}
                <span className="text-[12px] font-mono text-dim/50 shrink-0">{new Date(s.updatedAt).toLocaleString('zh-CN', { hour12: false })}</span>
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-dim/70 font-mono">
                <span>回合 {s.preview?.turn ?? 0}</span>
                {s.preview?.playerName && <span>主角 {s.preview.playerName}</span>}
                {s.preview?.location && <span>📍 {s.preview.location}</span>}
              </div>
              {s.preview?.lastText && <div className="text-[13px] text-dim/60 leading-relaxed line-clamp-2">{s.preview.lastText}</div>}

              <fieldset disabled={busy || !!listErr} className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1 disabled:opacity-50">
                {confirmLoad === s.id ? (
                  <>
                    <span className="text-[12px] font-mono text-amber-400">读取将覆盖当前进度？</span>
                    <button onClick={() => handleLoad(s.id)} disabled={busy} className="px-2 py-0.5 text-[12px] font-mono border border-amber-500/50 text-amber-300 rounded hover:bg-amber-900/20">确认读取</button>
                    <button onClick={() => setConfirmLoad(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                  </>
                ) : confirmDel === s.id ? (
                  <>
                    <span className="text-[12px] font-mono text-blood">确认删除？</span>
                    <button onClick={() => handleDelete(s.id)} className="px-2 py-0.5 text-[12px] font-mono border border-blood/60 text-blood rounded hover:bg-blood/10">删除</button>
                    <button onClick={() => setConfirmDel(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                  </>
                ) : confirmExtract === s.id ? (
                  <>
                    <span className="text-[12px] font-mono text-god">把此档的主角技能/天赋/副职业并入当前游戏（技能只增不减；<span className="text-amber-400">技能树点位会换成此档的</span>以保持一致）？</span>
                    <button onClick={() => handleExtract(s.id)} disabled={busy} className="px-2 py-0.5 text-[12px] font-mono border border-god/60 text-god rounded hover:bg-god/10">确认提取</button>
                    <button onClick={() => setConfirmExtract(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                  </>
                ) : (
                  <>
                    <Btn onClick={() => setConfirmLoad(s.id)} cls="border-god/40 text-god hover:bg-god/10">读取</Btn>
                    <Btn onClick={() => handleOverwrite(s)} cls="border-edge text-dim hover:border-god/40 hover:text-god">覆盖</Btn>
                    <Btn onClick={() => { setRenaming(s.id); setRenameVal(s.name); }} cls="border-edge text-dim hover:text-slate-200">改名</Btn>
                    <Btn onClick={() => runSlotAction('导出存档', () => exportSlot(s.id))} cls="border-edge text-dim hover:text-slate-200">导出</Btn>
                    <Btn onClick={() => handleCloudUpload(s)} cls="border-god/30 text-god/80 hover:bg-god/10" title="把这个存档（含图）上传到云端（需先在上方☁️登录）；同名存档会覆盖云端那份">☁️上传</Btn>
                    <Btn onClick={() => setConfirmExtract(s.id)} cls="border-god/30 text-god/80 hover:bg-god/10" title="把这个存档里【主角(B1)的 技能/天赋/副职业/称号】补进当前游戏（按名字去重、只增不减），并把技能树点位同步成此档的以保持一致；不读回整档、不动剧情/其它角色——救「技能丢了但旧档还在」">提主角</Btn>
                    <Btn onClick={() => setConfirmDel(s.id)} cls="border-edge text-dim hover:border-blood/40 hover:text-blood">删除</Btn>
                  </>
                )}
              </fieldset>
            </div>
          ))}

          {/* 🛟 自动备份（滚动·从主列表移到这里，避免一堆刷屏）：每回合一份、保最近 AUTOSNAP_KEEP 份，供回滚 */}
          <div className="rounded-lg border border-edge/60 bg-panel/20">
            <button onClick={() => setSnapsOpen((v) => !v)} className="w-full flex items-center gap-2 px-3 py-2 text-[12px] font-mono text-dim hover:text-god transition-colors">
              <span className="text-god/60">🛟</span>
              <span className="font-bold text-slate-300">{desktop ? '库内自动快照' : '自动备份'}{snapsOpen && autoSnaps.length ? ` (${autoSnaps.length})` : ''}</span>
              <span className="text-dim/40 max-lg:hidden">{desktop ? '随自动存档生成' : '每回合自动留一份'}·保最近 {AUTOSNAP_KEEP} 份·供回滚</span>
              <span className={`ml-auto text-god/50 transition-transform ${snapsOpen ? 'rotate-180' : ''}`}>▾</span>
            </button>
            {snapsOpen && (
              <div className="px-3 pb-2 space-y-1.5">
                {snapsErr ? (
                  <div role="alert" className="text-[12px] font-mono text-amber-300 break-all">
                    {desktop ? '读取库内快照失败' : '读取自动备份失败'}，{snapsErr}
                    <button onClick={refreshSnaps} className="ml-2 text-god underline">重试</button>
                  </div>
                ) : autoSnaps.length === 0 ? (
                  <div className="text-[12px] font-mono text-dim/40 py-1">{desktop ? '暂无库内快照' : '暂无自动备份'}</div>
                ) : autoSnaps.map((s) => (
                  <div key={s.id} className="rounded border border-edge/60 bg-void/40 px-2.5 py-1.5 flex items-center gap-2 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] text-slate-200 truncate">{s.name}</div>
                      <div className="text-[11px] font-mono text-dim/50 truncate">回合 {s.preview?.turn ?? 0}{s.preview?.location ? ` · 📍${s.preview.location}` : ''} · {new Date(s.updatedAt).toLocaleString('zh-CN', { hour12: false })}</div>
                    </div>
                    {confirmLoad === s.id ? (
                      <>
                        <span className="text-[12px] font-mono text-amber-400">回滚到此备份(覆盖当前)？</span>
                        <button onClick={() => handleLoad(s.id)} disabled={busy} className="px-2 py-0.5 text-[12px] font-mono border border-amber-500/50 text-amber-300 rounded hover:bg-amber-900/20">确认</button>
                        <button onClick={() => setConfirmLoad(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                      </>
                    ) : confirmDel === s.id ? (
                      <>
                        <button onClick={() => handleDelete(s.id)} disabled={busy} className="px-2 py-0.5 text-[12px] font-mono border border-blood/60 text-blood rounded hover:bg-blood/10">删</button>
                        <button onClick={() => setConfirmDel(null)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded">取消</button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => setConfirmLoad(s.id)} className="px-2 py-0.5 text-[12px] font-mono border border-god/40 text-god rounded hover:bg-god/10">回滚</button>
                        <button onClick={() => setConfirmDel(s.id)} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded hover:border-blood/40 hover:text-blood">删</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      </div>

      {diag && (
        <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setDiag(''); }}>
          <div className="w-full max-w-2xl h-[80dvh] flex flex-col rounded-2xl border border-god/30 bg-void shadow-[0_0_60px_rgba(0,0,0,0.85)] overflow-hidden">
            <header className="shrink-0 flex items-center gap-2 px-5 max-lg:px-3 py-3 border-b border-edge bg-panel">
              <span className="text-god/60 text-lg shrink-0">🩺</span>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-slate-100">诊断包</div>
                <div className="text-[12px] font-mono text-dim/60 truncate">已复制到剪贴板，可直接粘贴；下方亦可手动选择或下载 .txt</div>
              </div>
              <button onClick={() => { navigator.clipboard?.writeText(diag).then(() => flash('已复制')).catch(() => {}); }}
                className="px-2.5 py-1 text-[13px] font-mono border border-god/50 text-god rounded hover:bg-god/10 shrink-0">复制</button>
              <button onClick={downloadDiag}
                className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:text-god hover:border-god/40 shrink-0">下载</button>
              <button onClick={() => setDiag('')} className="text-dim/50 hover:text-blood text-lg ml-1 shrink-0">✕</button>
            </header>
            <textarea readOnly value={diag} onFocus={(e) => e.currentTarget.select()}
              className="flex-1 w-full resize-none bg-void text-[12px] font-mono text-slate-300 leading-relaxed p-4 outline-none whitespace-pre" />
          </div>
        </div>
      )}
    </div>
  );
}

function Btn({ onClick, cls, children, title }: { onClick: () => void; cls: string; children: React.ReactNode; title?: string }) {
  return (
    <button onClick={onClick} title={title} className={`px-2 py-0.5 text-[12px] font-mono border rounded transition-colors ${cls}`}>
      {children}
    </button>
  );
}
