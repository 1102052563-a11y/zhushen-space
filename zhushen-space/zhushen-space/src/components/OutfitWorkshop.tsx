import { PanelMark } from './PanelChrome';
import { ForgeEmpty } from './ForgeKit';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useOutfits } from '../store/outfitStore';
import { OutfitPanelBody } from './OutfitPanel';
import ImagePromptEditModal from './ImagePromptEditModal';
import { charLook, listWardrobeChars, currentPortraitPromptFor, saveAvatarPrompt, regenAvatarWithPrompt } from '../systems/outfitTryOn';
import { parseOutfitPack, type ParsedPack, type PackOutfit } from '../systems/outfitPack';
import { packList, packGetImg, packPut, packKeys, packDel, packClearPack, type PackDbEntry } from '../systems/outfitPackDb';
import { outfitImageKey } from '../systems/outfit';
import { outfitImgSet } from '../systems/outfitImages';
import { shrinkDataUrl } from '../systems/imageGen';
import {
  downloadOutfit, filterOutfitDownloads, listBuiltinPacks, listOutfitDownloads, outfitSize, readOutfitShard,
  type BuiltinPack, type OutfitDownload,
} from '../systems/outfitDownloads';

/* ════════════════════════════════════════════
   👗 形象工坊（右侧导航独立入口）——每个角色一个专属衣柜的总控台：
   ① 角色列（主角+NPC）→ ② 读取当前人物形象（档案/装备/激活穿搭）→ ③ 立绘生图提示词查看/编辑/按新词重生成
   → ④ 衣柜（OutfitPanelBody 复用：搭配增删改/激活/🎨试衣生图预览→存参考图）
   → ⑤ 成衣库：导入 Outfit-Manager 2.0 的 outfit-mgr-char-*.json 资产包（几百套带图），筛选后逐套「入柜」。
   成衣库存独立 IndexedDB（drpg-outfit-packs·跨存档·不进存档快照）；入柜才拷进 outfitStore+imageDb。
   概念借鉴 ST 插件 Outfit-Manager 2.0（无许可证·代码全自写）。
════════════════════════════════════════════ */

const inputCls = 'w-full bg-void border border-edge rounded px-2 py-1 text-[13px] text-slate-200 outline-none focus:border-god';

const downloadCls = 'shrink-0 px-2.5 py-1 text-[12px] border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-50';
const catalogPageSize = 24;

function OutfitCatalog({ entries, disabled, onDownload }: {
  entries: PackDbEntry[];
  disabled: boolean;
  onDownload: (item: OutfitDownload) => Promise<boolean>;
}) {
  const [catalog, setCatalog] = useState<OutfitDownload[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(catalogPageSize);
  const [pending, setPending] = useState('');
  const [failed, setFailed] = useState('');
  const installed = useMemo(() => new Set(entries.map(e => e.key)), [entries]);
  const matches = useMemo(() => filterOutfitDownloads(catalog ?? [], search), [catalog, search]);

  useEffect(() => {
    let alive = true;
    void listOutfitDownloads().then(
      list => { if (alive) setCatalog(list); },
      () => { if (alive) setCatalog([]); },
    );
    return () => { alive = false; };
  }, [attempt]);

  async function select(item: OutfitDownload) {
    if (pending || disabled || installed.has(item.key)) return;
    setPending(item.key);
    setFailed('');
    const ok = await onDownload(item);
    if (!ok) setFailed(item.key);
    setPending('');
  }

  return (
    <section className="rounded-lg border border-edge bg-void/40 p-2.5 space-y-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-2">
        <h3 className="text-god font-semibold text-[13px]">按套下载</h3>
        <span className="text-dim/70">{catalog === null ? '正在读取在线目录…' : !!catalog.length && `${matches.length} / ${catalog.length} 套 · 只下载选中的成衣`}</span>
      </div>
      {catalog?.length === 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-dim">
          在线目录暂时不可用，仍可使用本地成衣。
          <button className={downloadCls} onClick={() => { setCatalog(null); setAttempt(n => n + 1); }}>重试加载</button>
        </div>
      )}
      {!!catalog?.length && (
        <>
          <input className={inputCls} type="search" aria-label="搜索在线成衣名称或标签" placeholder="搜索名称或标签，可用空格组合"
            value={search} onChange={e => { setSearch(e.target.value); setLimit(catalogPageSize); }} />
          <div key={search} className="max-h-52 overflow-y-auto divide-y divide-edge">
            {!matches.length && <div className="py-2 text-dim/70">没有匹配的成衣，试试其他名称或标签。</div>}
            {matches.slice(0, limit).map(item => {
              const saved = installed.has(item.key);
              const action = saved ? '已入库' : pending === item.key ? '入库中…' : failed === item.key ? '重试下载' : '下载';
              return (
                <div key={item.key} className="flex items-center gap-2 py-1.5">
                  <div className="min-w-0 flex-1 break-words">
                    <div className="text-slate-200 font-semibold">{item.name}</div>
                    <div className="text-dim/70 text-[11px]">{item.packName}{item.tags && ' · ' + item.tags}</div>
                  </div>
                  <span className="shrink-0 font-mono text-dim/75 text-[11px]">{outfitSize(item.bytes)}</span>
                  <button className={downloadCls} aria-label={action + '「' + item.name + '」'} disabled={saved || disabled || !!pending}
                    onClick={() => { void select(item); }}>{action}</button>
                </div>
              );
            })}
            {matches.length > limit && (
              <button className="w-full py-2 text-god" onClick={() => setLimit(n => n + catalogPageSize)}>
                显示更多（{limit}/{matches.length}）
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/* 成衣库（模块级定义——⚠内联进父组件会每键重挂断输入法） */
function PackLibrary({ charId, charName }: { charId: string; charName: string }) {
  const [entries, setEntries] = useState<PackDbEntry[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  const [msg, setMsg] = useState('');
  const [filterPack, setFilterPack] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(24);
  const fileRef = useRef<HTMLInputElement>(null);

  async function reload() {
    setLoading(true);
    try { setEntries(await packList()); } catch { setEntries([]); }
    setLoading(false);
  }
  useEffect(() => { void reload(); }, []);

  const [builtins, setBuiltins] = useState<BuiltinPack[] | null>(null);
  const [listing, setListing] = useState(false);
  async function showBuiltins() {
    if (listing || builtins?.length) return;
    setListing(true);
    try { setBuiltins(await listBuiltinPacks()); } catch { setBuiltins([]); }
    finally { setListing(false); }
  }

  const packs = useMemo(() => [...new Set(entries.map((e) => e.charName).filter(Boolean))], [entries]);
  const topTags = useMemo(() => {
    const cnt = new Map<string, number>();
    for (const e of entries) for (const t of (e.tags || '').split(',').map((x) => x.trim()).filter(Boolean)) cnt.set(t, (cnt.get(t) ?? 0) + 1);
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
  }, [entries]);

  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => entries.filter((e) =>
    (!filterPack || e.charName === filterPack)
    && (!filterTag || (e.tags || '').split(',').map((x) => x.trim()).includes(filterTag))
    && (!q || [e.name, e.desc, e.tags].some((s) => (s || '').toLowerCase().includes(q)))),
  [entries, filterPack, filterTag, q]);
  const shown = filtered.slice(0, visible);

  // 一次只读当前页首张尚未加载的图。空值标记缺图，不能让坏记录卡住后续条目。
  const nextThumb = shown.find((e) => e.hasImage && !Object.hasOwn(thumbs, e.key))?.key;
  useEffect(() => {
    if (nextThumb === undefined) return;
    let alive = true;
    void packGetImg(nextThumb).catch(() => undefined).then((img) => {
      if (alive) setThumbs((m) => ({ ...m, [nextThumb]: img ?? '' }));
    });
    return () => { alive = false; };
  }, [nextThumb]);

  /** 共用导入管线：去重（key=包名#源id，与手动导整包同键→互不重复）→ 逐张压缩(768) → 入库。可中停续传。 */
  async function runImport(packs: ParsedPack[]) {
    const existing = await packKeys();
    const jobs: { cn: string; o: PackOutfit }[] = [];
    let dupTotal = 0, skippedTotal = 0;
    for (const p of packs) {
      skippedTotal += p.skipped;
      for (const o of p.outfits) {
        if (existing.has(o.key)) { dupTotal++; continue; }
        jobs.push({ cn: p.charName, o });
      }
    }
    const names = [...new Set(packs.map((p) => p.charName))].join('、');
    if (!jobs.length) {
      setMsg(`✓ 「${names}」的穿搭已全部在库（重复导入自动跳过）`);
      await reload();
      return;
    }
    cancelRef.current = false;
    setImp({ done: 0, total: jobs.length });
    let done = 0, imgFail = 0;
    for (const { cn, o } of jobs) {
      if (cancelRef.current) break;
      let img = '';
      if (o.imageData) {
        try { img = await shrinkDataUrl(o.imageData, 768, 0.8); } catch { imgFail++; }   // 单张坏图不拖垮整包
      }
      await packPut({ key: o.key, charName: cn, name: o.name, desc: o.desc, tags: o.tags, hasImage: !!img, createdAt: o.createdAt || Date.now() }, img || undefined);
      done++;
      setImp({ done, total: jobs.length });
    }
    setImp(null);
    setMsg(`✓ 导入「${names}」：新入库 ${done} 套`
      + (dupTotal ? `，跳过重复 ${dupTotal} 套` : '')
      + (skippedTotal ? `，源文件空条目 ${skippedTotal} 条` : '')
      + (imgFail ? `，${imgFail} 张图片压缩失败（只存了文字）` : '')
      + (cancelRef.current ? '（已手动停止，再点一次续传）' : ''));
    await reload();
  }

  /** 网络读取、文件读取和写库共用同一把锁，避免同一件成衣重复入库。 */
  async function importFrom(read: () => Promise<ParsedPack[]>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setMsg('');
    try {
      const data = await read();
      setMsg('');
      await runImport(data);
      return true;
    } catch (err) {
      setMsg('✗ 导入失败，' + (err instanceof Error ? err.message : String(err)));
      return false;
    } finally {
      setImp(null);
      setBusy(false);
    }
  }

  async function onImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (f) await importFrom(async () => [parseOutfitPack(await f.text())]);
  }

  /** 手动导入整包时才读取所有分片。 */
  async function importBuiltin(bp: BuiltinPack) {
    await importFrom(async () => {
      const packs: ParsedPack[] = [];
      for (let i = 0; i < bp.shards.length; i++) {
        setMsg(`读取「${bp.name}」分片 ${i + 1}/${bp.shards.length}…`);
        packs.push(await readOutfitShard(bp.shards[i]));
      }
      return packs;
    });
  }

  async function addToWardrobe(e: PackDbEntry) {
    setMsg('');
    try {
      const S = useOutfits.getState();
      const oid = S.addOutfit(charId, { name: e.name, desc: e.desc, tags: e.tags, imageTags: '' });
      if (e.hasImage) {
        const img = thumbs[e.key] || (await packGetImg(e.key));
        if (img) {
          await outfitImgSet(outfitImageKey(charId, oid), img);
          S.updateOutfit(charId, oid, { hasImage: true });
        }
      }
      setMsg(`✓ 已把「${e.name}」放进 ${charName} 的衣柜（含参考图）——回「衣柜与形象」页激活/试衣`);
    } catch (err: any) { setMsg('✗ 入柜失败：' + (err?.message || String(err))); }
  }
  async function onDelEntry(e: PackDbEntry) {
    if (!window.confirm(`从成衣库删除「${e.name}」？（跨存档共用，删了所有档都没；已入柜的不受影响）`)) return;
    await packDel(e.key);
    setEntries((list) => list.filter((x) => x.key !== e.key));
    setThumbs((m) => { const n = { ...m }; delete n[e.key]; return n; });
  }
  async function onDelPack() {
    if (!filterPack) return;
    if (!window.confirm(`删除整包「${filterPack}」的全部 ${entries.filter((x) => x.charName === filterPack).length} 套？（跨存档共用·不可恢复；已入柜的不受影响）`)) return;
    const n = await packClearPack(filterPack);
    setMsg(`✓ 已删除整包「${filterPack}」共 ${n} 套`);
    setFilterPack('');
    setThumbs({});
    void reload();
  }

  const chipCls = (on: boolean) => `px-2 py-0.5 rounded-full text-[11px] font-mono border transition-colors ${on ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim/60 hover:text-slate-200'}`;

  return (
    <div className="space-y-3">
      <OutfitCatalog entries={entries} disabled={busy || loading}
        onDownload={item => importFrom(async () => [await downloadOutfit(item)])} />
      <div className="text-[12px] text-dim/70 leading-relaxed">
        成衣保存在本机，所有存档共用。点击「入柜」可复制到 {charName} 的衣柜。
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { void onImportFile(e); }} />
        <button onClick={() => fileRef.current?.click()} disabled={busy || loading}
          className="px-3 py-1 text-[13px] font-mono border border-god/50 text-god rounded hover:bg-god/10 disabled:opacity-40 transition-colors">📥 导入本地成衣包</button>
        {imp && (
          <>
            <span className="text-[12px] font-mono text-god/80">⏳ 压缩入库 {imp.done}/{imp.total}…</span>
            <button onClick={() => { cancelRef.current = true; }} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim rounded hover:text-red-300">停止</button>
          </>
        )}
        {!imp && entries.length > 0 && <span className="text-[12px] text-dim/50 font-mono">库存 {entries.length} 套</span>}
        {!busy && filterPack && <button onClick={() => { void onDelPack(); }} className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim/60 rounded hover:text-red-300" title="删除当前筛选的整个来源包">🗑 删除整包</button>}
      </div>
      {imp && <div className="h-1.5 rounded bg-void overflow-hidden"><div className="h-full bg-god/60 transition-all" style={{ width: `${Math.round((imp.done / Math.max(1, imp.total)) * 100)}%` }} /></div>}
      {msg && <div role="status" className={`text-[12px] font-mono leading-relaxed ${msg.startsWith('✓') ? 'text-emerald-300' : 'text-amber-300'}`}>{msg}</div>}

      <details className="rounded-lg border border-edge bg-void/40 p-2.5 space-y-1.5 text-[12px]"
        onToggle={e => { if (e.currentTarget.open) void showBuiltins(); }}>
          <summary className="cursor-pointer text-god">整包导入（可选）</summary>
          <div className="text-dim/70">优先读取已安装的离线包。未安装时会下载整包，约几十 MB，已入库的成衣自动跳过。</div>
          {listing && <div className="text-dim">读取整包目录…</div>}
          {!listing && builtins?.length === 0 && (
            <button className={downloadCls} onClick={() => { void showBuiltins(); }}>整包目录不可用，点击重试</button>
          )}
          {builtins?.map((bp) => {
            const inLib = entries.filter((x) => x.charName === bp.name).length;
            const full = bp.count > 0 && inLib >= bp.count;
            return (
              <div key={bp.id} className="flex items-center gap-2 flex-wrap">
                <span className="text-[13px] text-slate-200 font-semibold">{bp.name}</span>
                <span className="text-[11px] text-dim/50 flex-1">{bp.count} 套{inLib ? `（已入库 ${inLib}${full ? '·齐了' : ''}）` : ''}</span>
                <button onClick={() => { void importBuiltin(bp); }} disabled={busy || loading}
                  className="px-2 py-0.5 text-[12px] font-mono border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-40 transition-colors">
                  {full ? '整包校对补缺' : '导入整包'}
                </button>
              </div>
            );
          })}
      </details>

      {entries.length > 0 && (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={() => setFilterPack('')} className={chipCls(!filterPack)}>全部来源</button>
            {packs.map((p) => <button key={p} onClick={() => setFilterPack(filterPack === p ? '' : p)} className={chipCls(filterPack === p)}>{p}</button>)}
          </div>
          {topTags.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button onClick={() => setFilterTag('')} className={chipCls(!filterTag)}>全部标签</button>
              {topTags.map((t) => <button key={t} onClick={() => setFilterTag(filterTag === t ? '' : t)} className={chipCls(filterTag === t)}>{t}</button>)}
            </div>
          )}
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`🔎 搜索 ${filtered.length} 套（名称/描述/标签）…`} className={inputCls} />
        </>
      )}

      {loading && <div className="text-[12px] text-dim/40 text-center py-4">读取成衣库…</div>}
      {!loading && entries.length === 0 && <ForgeEmpty id="outfitWorkshop" heading="本机暂无成衣">可在上方按套下载，或导入 Outfit-Manager 导出的 outfit-mgr-char-*.json 文件。</ForgeEmpty>}
      {!loading && entries.length > 0 && shown.length === 0 && <ForgeEmpty compact id="outfitWorkshop" heading="没有匹配的穿搭" />}

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
        {shown.map((e) => (
          <div key={e.key} className="rounded-lg border border-edge bg-void/40 overflow-hidden flex flex-col">
            {thumbs[e.key]
              ? <img src={thumbs[e.key]} alt={e.name} loading="lazy" className="w-full h-44 object-cover" />
              : <div className="w-full h-44 flex items-center justify-center text-3xl text-dim/20 bg-void/60">{e.hasImage ? '⏳' : '👗'}</div>}
            <div className="p-2 space-y-1 flex-1 flex flex-col">
              <div className="text-[12px] text-slate-200 font-semibold leading-snug">{e.name}</div>
              {e.tags && <div className="text-[10px] font-mono text-dim/45 leading-snug">[{e.tags}]</div>}
              <div className="text-[11px] text-dim/60 leading-snug max-h-8 overflow-hidden flex-1">{e.desc}</div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <button onClick={() => { void addToWardrobe(e); }} title={`拷进 ${charName} 的衣柜（文字+参考图）`}
                  className="flex-1 px-1.5 py-0.5 text-[11px] font-mono border border-god/40 text-god rounded hover:bg-god/10 transition-colors">⤵ 入柜</button>
                <button disabled={busy} onClick={() => { void onDelEntry(e); }} className="px-1.5 py-0.5 text-[11px] text-dim/50 hover:text-red-300">🗑</button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {filtered.length > visible && (
        <button onClick={() => setVisible((v) => v + 24)} className="w-full px-3 py-1.5 text-[12px] font-mono border border-edge text-dim rounded hover:text-god transition-colors">
          显示更多（{visible}/{filtered.length}）
        </button>
      )}
    </div>
  );
}

// 角色列表单独订阅排序和显示所需的数据，编辑标签时无需重排所有 NPC。
const WardrobeChars = memo(function WardrobeChars({ sel, setSel }: { sel: string; setSel: (id: string) => void }) {
  useNpc((s) => s.npcs);
  usePlayer((s) => s.profile.name);
  usePlayer((s) => s.profile.avatar);
  const byChar = useOutfits((s) => s.byChar);
  const chars = listWardrobeChars();
  return (
    <aside className="lg:w-56 shrink-0 border-b lg:border-b-0 lg:border-r border-edge p-2 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto">
      {chars.map((c) => {
        const n = byChar[c.id]?.outfits.length ?? 0;
        return (
          <button key={c.id} onClick={() => setSel(c.id)}
            className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border text-left shrink-0 lg:shrink lg:w-full transition-colors ${sel === c.id ? 'border-god/50 bg-god/10' : 'border-edge hover:border-god/30'}`}>
            {c.avatar
              ? <img src={c.avatar} alt="" className="w-8 h-8 rounded-full object-cover border border-edge shrink-0" />
              : <span className="w-8 h-8 rounded-full bg-void/60 border border-edge flex items-center justify-center text-dim/30 shrink-0">👤</span>}
            <span className="min-w-0">
              <span className={`block text-[13px] font-semibold truncate max-w-[9rem] ${sel === c.id ? 'text-god' : 'text-slate-200'}`}>{c.dead ? '☠ ' : ''}{c.name}</span>
              <span className="block text-[10px] text-dim/45 truncate">{c.hint}{n ? ` · 👗${n}` : ''}</span>
            </span>
          </button>
        );
      })}
    </aside>
  );
});

export default function OutfitWorkshop({ onClose }: { onClose: () => void }) {
  const [sel, setSel] = useState('B1');
  const npc = useNpc((s) => s.npcs[sel]);
  const profile = usePlayer((s) => s.profile);
  const setProfile = usePlayer((s) => s.setProfile);
  const upsertNpc = useNpc((s) => s.upsertNpc);
  const [tab, setTab] = useState<'wardrobe' | 'pack'>('wardrobe');
  const [promptOpen, setPromptOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [tagsDraft, setTagsDraft] = useState<string | null>(null);   // null=非编辑态

  // charLook 还会读当前衣柜和主角装备，换装时要同步更新预览。
  useOutfits((s) => s.byChar[sel]);
  useItems((s) => sel === 'B1' ? s.items : undefined);
  const look = charLook(sel);
  useEffect(() => { setErr(''); setNote(''); setTagsDraft(null); }, [sel]);

  const current = sel === 'B1' ? profile : npc;
  const hasCustomPrompt = !!current?.avatarPrompt?.trim();
  const curImageTags = current?.imageTags || '';

  async function regen(p: string) {
    setBusy(true); setErr(''); setNote('');
    try {
      await regenAvatarWithPrompt(sel, p);
      setPromptOpen(false);
      setNote('✓ 已按新提示词重生成立绘并保存提示词');
    } catch (e: any) { setErr(e?.message || String(e)); }
    setBusy(false);
  }
  function saveTags() {
    if (tagsDraft === null) return;
    const v = tagsDraft.trim().slice(0, 400);
    if (sel === 'B1') setProfile({ imageTags: v });
    else if (npc) upsertNpc(sel, { imageTags: v });
    setTagsDraft(null);
    setNote('✓ 生图标签已保存——之后立绘/配图/漫画三条线都用它');
  }

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-2 sm:p-6" onClick={onClose}>
      <div data-sheet="OutfitWorkshop" className="forge-desk forge-wardrobe w-full max-w-5xl h-[94dvh] sm:h-[92dvh] rounded-xl border border-edge bg-panel flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <header data-sheet-head="" className="flex items-center justify-between gap-3 px-4 py-3 border-b border-edge shrink-0">
          <div className="min-w-0">
            <span data-sheet-title="" className="text-sm font-bold text-slate-100"><PanelMark id="outfitWorkshop" /> 形象工坊</span>
            <span className="hidden sm:inline text-[11px] text-dim/50 ml-2">每个角色一个专属衣柜：读形象 · 搭配 · 试衣生图 · 生图提示词</span>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/60 hover:text-slate-200 text-sm shrink-0">✕</button>
        </header>
        <div className="flex-1 flex flex-col lg:flex-row min-h-0">
          <WardrobeChars sel={sel} setSel={setSel} />
          {/* 右侧主区 */}
          <main className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
            <div className="forge-strip">
              <button onClick={() => setTab('wardrobe')} className={`px-3 py-1 rounded-lg text-[13px] font-mono border transition-colors ${tab === 'wardrobe' ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim/60 hover:text-slate-200'}`}>衣柜与形象</button>
              <button onClick={() => setTab('pack')} className={`px-3 py-1 rounded-lg text-[13px] font-mono border transition-colors ${tab === 'pack' ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim/60 hover:text-slate-200'}`}>成衣库</button>
            </div>

            {tab === 'pack' && <PackLibrary charId={sel} charName={look?.name || sel} />}

            {tab === 'wardrobe' && (look ? (
              <>
                {/* ① 当前形象（读取自档案·随剧情演化） */}
                <section className="rounded-lg border border-edge bg-void/40 p-3">
                  <div className="flex items-start gap-3">
                    {look.avatar
                      ? <img src={look.avatar} alt={look.name} className="w-20 h-20 rounded-lg object-cover border border-edge shrink-0" />
                      : <div className="w-20 h-20 rounded-lg bg-void/60 border border-edge flex items-center justify-center text-3xl text-dim/25 shrink-0">👤</div>}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-[13px] font-bold text-slate-100">{look.name} <span className="text-[11px] text-dim/45 font-normal ml-1">当前形象（读取自档案，随剧情演化）</span></div>
                      {look.rows.length === 0 && <div className="text-[12px] text-dim/40">档案里还没有外观信息</div>}
                      {look.rows.map((r) => (
                        <div key={r.label} className="text-[12px] leading-relaxed"><span className="text-dim/45">{r.label}：</span><span className="text-dim/90 break-all">{r.value}</span></div>
                      ))}
                    </div>
                  </div>
                </section>

                {/* ② 生图提示词 */}
                <section className="rounded-lg border border-edge bg-void/40 p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12px] font-mono text-god/70">✏️ 生图提示词</span>
                    <button onClick={() => { setErr(''); setNote(''); setPromptOpen(true); }} disabled={busy}
                      className="px-2 py-0.5 text-[12px] font-mono border border-god/40 text-god rounded hover:bg-god/10 disabled:opacity-40 transition-colors">✏️ 查看/编辑完整提示词</button>
                    {hasCustomPrompt && (
                      <button onClick={() => { if (window.confirm('清除已保存的自定义提示词，恢复按档案自动拼装？')) { saveAvatarPrompt(sel, ''); setNote('✓ 已恢复自动拼装'); } }} disabled={busy}
                        className="px-2 py-0.5 text-[12px] font-mono border border-edge text-dim/60 rounded hover:text-slate-200 disabled:opacity-40 transition-colors">🧹 恢复自动</button>
                    )}
                    <span className="text-[11px] text-dim/45">{hasCustomPrompt ? '已保存自定义提示词（「重新生成」按它出图）' : '未自定义——按档案字段实时拼装'}</span>
                  </div>
                  {/* 生图标签：三条生图线（立绘/正文配图/漫画）持续生效的英文标签——改这里才是「长期改形象提示词」 */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] text-dim/45">生图标签（英文·三线通用·演化可能更新）：</span>
                      {tagsDraft === null
                        ? <button onClick={() => setTagsDraft(curImageTags)} className="px-2 py-0.5 text-[11px] font-mono border border-edge text-dim/60 rounded hover:text-god transition-colors">✎ 编辑</button>
                        : (
                          <>
                            <button onClick={saveTags} className="px-2 py-0.5 text-[11px] font-mono border border-emerald-500/50 text-emerald-300 rounded hover:bg-emerald-500/10 transition-colors">💾 保存</button>
                            <button onClick={() => setTagsDraft(null)} className="px-2 py-0.5 text-[11px] font-mono border border-edge text-dim/60 rounded hover:text-slate-200 transition-colors">取消</button>
                          </>
                        )}
                    </div>
                    {tagsDraft === null
                      ? <div className="text-[11px] font-mono text-dim/60 break-all leading-relaxed">{curImageTags || '（空——生成立绘时会自动翻译档案外观补上）'}</div>
                      : <textarea rows={2} value={tagsDraft} onChange={(e) => setTagsDraft(e.target.value)} placeholder="1girl, long black hair, ..." className={inputCls + ' resize-y font-mono'} />}
                  </div>
                  {err && <div className="text-[12px] font-mono text-blood whitespace-pre-line leading-snug">{err}</div>}
                  {note && <div className="text-[12px] font-mono text-emerald-300">{note}</div>}
                </section>

                {/* ③ 衣柜（复用弹层内容区：搭配/激活/🎨试衣/参考图/模板库） */}
                <section className="rounded-lg border border-edge bg-void/40 p-3">
                  <OutfitPanelBody charId={sel} charName={look.name} currentAttire={look.attire} />
                </section>
              </>
            ) : (
              <div className="text-[13px] text-dim/50 p-4">角色不存在（可能已删除）——从左侧选择另一个角色。</div>
            ))}
          </main>
        </div>
      </div>
      {promptOpen && look && (
        <ImagePromptEditModal
          title={`${look.name} · 立绘生图提示词`}
          initialPrompt={currentPortraitPromptFor(sel)}
          busy={busy}
          note="「💾 仅保存」只把改后的提示词存回（下次「重新生成」用它）；「🔄 重新生成」立即按新词重出立绘并保存。想长期改形象请改上方「生图标签」或档案里的基底外观。"
          onClose={() => { if (!busy) setPromptOpen(false); }}
          onSaveOnly={(p) => { saveAvatarPrompt(sel, p); setPromptOpen(false); setNote('✓ 提示词已保存（未生成）'); }}
          onSubmit={(p) => { void regen(p); }}
        />
      )}
    </div>
  );
}
