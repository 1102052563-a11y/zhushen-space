import { generationScope } from '../systems/generationDiagnostics';
import { lazy, Suspense, useRef, useState, useEffect, type ChangeEvent } from 'react';
import { useSettings, endpointToConfig, type WorldBook, type WorldBookEntry, type TextGenPreset, type STPromptEntry, type RegexScript, type ApiEndpoint } from '../store/settingsStore';
import { apiChatFallback, fetchWithProxy, gwProxyBase } from '../systems/apiChat';
import { isDesktop } from '../platform';
import { modelFetch } from '../platform/network';
import ModelTaskPanel from './ModelTaskPanel';
import { BackgroundGenerationSettings } from './BackgroundGeneration';
import { backgroundQueue } from '../systems/apiThrottle';
import { reloadGame } from '../platform/storageLifecycle';
import { chatUrlFor, modelsFetchArgs, endsWithVersionSegment, normalizeApiBase, OMITTABLE_PARAMS } from '../systems/apiUrl';
import { READING_FONTS, readingFontStack } from '../systems/readingFonts';
import {
  COMBAT_PROMPT_BUDGETS, COMBAT_WORLD_BOOK_BUDGETS, PROMPT_BUDGETS, WORLD_BOOK_BUDGETS, type PromptMode,
} from '../systems/promptBudget';
import { UI_THEMES, themeLabel } from '../systems/uiThemes';
import { ParadisePalette } from './ParadiseDesign';
import { toSTPreset, toStRegexScript, toStRegexScripts } from '../systems/stPresetExport';
import { runRegexReplace, compileFindRegex } from '../systems/regexEngine';   // 正则试跑预览：与 App.applyRegex 同一编译/替换引擎，预览即实况
// 本地网关（仿 SillyTavern 本地后端）：?raw 内嵌脚本源码 → 设置页一键下载，玩家不需要 clone 仓库；与 tools/ 下文件同源零漂移
import localGatewaySrc from '../../tools/local-gateway/local-gateway.mjs?raw';
import localGatewayBat from '../../tools/local-gateway/启动本地网关.bat?raw';
import { ADVANCE_PRESET_BUILTINS, PLOT_CHOICES_RULE } from '../promptRules';
import { useTheater } from '../store/theaterStore';   // 🎭 小剧场·花样模板库
import PromptCenterPanel, { LintHints } from './PromptCenterPanel';   // 预设中心：各功能主提示词编辑页；LintHints=🩺 模板语法体检提示条
import { seedInitialVars } from '../systems/initialVars';   // 🌱 [初始变量] 内容包种子（世界书区按钮）
import SettingsFrame from './SettingsFrame';
import { PreferenceSwitch } from './SettingsOverview';
import type { VariableModeSettingsProps } from './VariableModeSettings';
import MvuSettings from './MvuSettings';
import { resolveRoute, type GeneralTab, type SettingsRoute, type StyleTab } from './settingsCatalog';
import './AppearanceSettings.css';
import './SettingsApi.css';
import VariableManager from './VariableManager';
import ApiRoutePicker from './ApiRoutePicker';
import ApiSlotAudit from './ApiSlotAudit';
import { exportGlossary, parseGlossaryImport } from '../i18n/glossaryIO';
import SettingsManagerPage, { isManagerPage } from './SettingsManagerPage';
const StoryMemorySettings = lazy(() => import('./StoryMemorySettings'));

const DesktopUpdatePanel = lazy(() => import('./DesktopUpdatePanel'));
const ClientUpdatesPage = lazy(() => import.meta.env.MODE === 'mobile'
  ? import('./MobileUpdatesPage') : import('./WebUpdatesPage'));
const ResourcePacksPanel = lazy(() => import('./ResourcePacksPanel'));
const PluginSettings = lazy(() => import('./PluginSettings'));

interface SettingsPanelProps {
  webUpdateBlock?: string;
  variableMode: VariableModeSettingsProps;
  onClose: () => void;
  onOpenSaveLoad: () => void;   // 打开存档管理面板（导出/导入/重置游戏数据；逻辑复用 SaveLoadPanel）
  initialPage?: string;         // P4·空态深链：面板经 navBus.openSettingsPage 请求直达的子页（如 'arena-manager'）
}

export default function SettingsPanel({ onClose, onOpenSaveLoad, initialPage, variableMode, webUpdateBlock }: SettingsPanelProps) {
  const [route, setRoute] = useState<SettingsRoute>(() => resolveRoute(initialPage));
  useEffect(() => { if (initialPage) setRoute(resolveRoute(initialPage)); }, [initialPage]);
  const { page, tab } = route;
  function content() {
    if (isManagerPage(page)) return <SettingsManagerPage page={page} />;
    switch (page) {
      case 'general': return <GeneralSettingsSection tab={(tab ?? 'chat') as GeneralTab} variableMode={variableMode} />;
      case 'audio': return <SoundSettings />;
      case 'background-generation': return <BackgroundGenerationSettings />;
      case 'plugins': return <Suspense fallback={<p role="status">正在读取插件设置…</p>}><PluginSettings /></Suspense>;
      case 'appearance': return <AppearanceSettingsSection tab={(tab ?? 'theme') as StyleTab} setTab={next => setRoute({ page, tab: next })} />;
      case 'variables': return <VariableManager onOpen={id => setRoute({ page: id })} />;
      case 'story-memory': return <Suspense fallback={<p role="status">正在读取记忆设置…</p>}><StoryMemorySettings /></Suspense>;
      case 'prompt-center': return <PromptCenterPanel />;
      case 'resource-packs': return <Suspense fallback={<p role="status">正在读取资源清单…</p>}><ResourcePacksPanel /></Suspense>;
      case 'desktop-updates': return <Suspense fallback={<p role="status">正在读取更新设置…</p>}><DesktopUpdatePanel blocked={webUpdateBlock} /></Suspense>;
      case 'web-updates': return <Suspense fallback={<p role="status">正在读取更新设置…</p>}><ClientUpdatesPage blocked={webUpdateBlock} onSave={onOpenSaveLoad} /></Suspense>;
      case 'model-tasks': return <div className="space-y-6"><ModelTaskPanel /><ApiThrottleSection /></div>;
      case 'world-detail':
        if (tab === 'api') return <ApiSection />;
        if (tab === 'prompt') return <PromptSection />;
        return <WorldSection />;
      case 'regex-detail': return tab === 'preset-regex' ? <PresetRegexSection /> : <GlobalRegexSection />;
      case 'textgen-detail':
        if (tab === 'api') return <TextApiSection />;
        if (tab === 'preset') return <TextPresetSection />;
        return <TextWorldSection />;
      case 'home': return null;
    }
  }
  return <SettingsFrame route={route} navigate={setRoute} onClose={onClose} onSave={onOpenSaveLoad}>
    {content()}
  </SettingsFrame>;
}

/* ─── 选择世界 ─── */
function WorldSection() {
  const worldBooks = useSettings((s) => s.worldBooks);
  const importWorldBook = useSettings((s) => s.importWorldBook);
  const toggleWorldBook = useSettings((s) => s.toggleWorldBook);
  const removeWorldBook = useSettings((s) => s.removeWorldBook);
  const dedupeWorldBooks = useSettings((s) => s.dedupeWorldBooks);

  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fileName = file.name.replace(/\.json$/i, '');
    const reader = new FileReader();
    reader.onload = (ev) => {
      const raw = ev.target?.result as string;
      const result = importWorldBook(raw, fileName);
      setMsg(result.message);
      setTimeout(() => setMsg(''), 4000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }

  return (
    <div className="space-y-4">
      <SectionTitle title="世界书" desc="兼容 SillyTavern 世界书 JSON 格式，支持导入与编辑" />

      <div className="pc-book-tools flex items-center gap-3">
        <button
          onClick={() => fileRef.current?.click()}
          className="px-4 py-2 border border-god/40 text-god text-sm rounded hover:bg-god/10 transition-colors font-mono"
        >
          + 导入世界书 (.json)
        </button>
        <button
          onClick={() => { const n = dedupeWorldBooks(); setMsg(n > 0 ? `已清理 ${n} 本重复世界书` : '没有发现重复世界书'); setTimeout(() => setMsg(''), 4000); }}
          className="px-3 py-2 border border-edge text-dim text-sm rounded hover:border-god/40 hover:text-god transition-colors font-mono"
          title="同名世界书只保留一本（优先保留内置），清掉重复堆叠"
        >
          🧹 清理重复
        </button>
        <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFile} />
        {msg && (
          <span className={`text-sm font-mono ${msg.includes('失败') ? 'text-blood' : 'text-god'}`}>
            {msg}
          </span>
        )}
      </div>

      {worldBooks.length === 0 ? (
        <div className="text-dim text-sm font-mono py-8 text-center border border-dashed border-edge rounded-lg">
          暂无世界书，导入 JSON 文件后在此显示
        </div>
      ) : (
        <div className="space-y-3">
          {worldBooks.map((book) => (
            <WorldBookCard
              key={book.id}
              book={book}
              expanded={expanded === book.id}
              onToggleExpand={() => setExpanded(expanded === book.id ? null : book.id)}
              onToggleBook={() => toggleWorldBook(book.id)}
              onRemove={() => removeWorldBook(book.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const POSITION_LABELS: Record<number, string> = {
  0: '角色前', 1: '角色后', 2: '注释上', 3: '注释下', 4: '主提示前', 5: '主提示后',
};
const POSITION_OPTIONS = Object.entries(POSITION_LABELS);

function EntryLamp({ constant, selective, enabled }: { constant: boolean; selective: boolean; enabled: boolean }) {
  if (!enabled) return <span className="w-2 h-2 rounded-full bg-dim/30 shrink-0 mt-1.5" title="已禁用" />;
  if (constant)  return <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0 mt-1.5 shadow-[0_0_4px_#38bdf8]" title="蓝灯：常驻，始终插入" />;
  if (selective) return <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 mt-1.5 shadow-[0_0_4px_#34d399]" title="绿灯：关键词触发" />;
  return <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0 mt-1.5" title="普通：关键词触发" />;
}

// 导出世界书为 SillyTavern 兼容 JSON（entries 为数字键对象，可被本应用或酒馆再导入）
function downloadWorldBook(book: { name: string; entries: any[] }) {
  const entries: Record<string, any> = {};
  book.entries.forEach((e, i) => {
    entries[i] = {
      uid: e.uid ?? i, key: e.key ?? [], keysecondary: e.keysecondary ?? [],
      comment: e.comment ?? '', content: e.content ?? '',
      constant: !!e.constant, selective: !!e.selective, disable: e.enabled === false,
      order: e.order ?? 100, position: e.position ?? 0,
    };
  });
  const blob = new Blob([JSON.stringify({ name: book.name, entries }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(book.name || '世界书').replace(/[\\/:*?"<>|]/g, '_')}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function WorldBookCard({ book, expanded, onToggleExpand, onToggleBook, onRemove, bookIdPrefix = 'wb' }: {
  book: WorldBook;
  expanded: boolean;
  onToggleExpand: () => void;
  onToggleBook: () => void;
  onRemove: () => void;
  bookIdPrefix?: string;
}) {
  const isText = bookIdPrefix === 'twb';
  const renameWorldBook    = useSettings((s) => isText ? s.renameTextWorldBook    : s.renameWorldBook);
  const toggleEntry        = useSettings((s) => isText ? s.toggleTextWorldBookEntry  : s.toggleWorldBookEntry);
  const updateEntry        = useSettings((s) => isText ? s.updateTextWorldBookEntry  : s.updateWorldBookEntry);
  const addEntry           = useSettings((s) => isText ? s.addTextWorldBookEntry     : s.addWorldBookEntry);
  const removeEntry        = useSettings((s) => isText ? s.removeTextWorldBookEntry  : s.removeWorldBookEntry);

  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal] = useState(book.name);
  const [editingUid, setEditingUid] = useState<number | null>(null);
  const [wbPage, setWbPage] = useState(0);
  const [searchQ, setSearchQ] = useState('');

  const enabledCount = book.entries.filter((e) => e.enabled).length;
  const sorted = [...book.entries].sort((a, b) => a.order - b.order);
  const filtered = searchQ.trim()
    ? sorted.filter((e) => {
        const q = searchQ.toLowerCase();
        return (
          e.comment.toLowerCase().includes(q) ||
          e.content.toLowerCase().includes(q) ||
          e.key.some((k) => k.toLowerCase().includes(q)) ||
          e.keysecondary.some((k) => k.toLowerCase().includes(q))
        );
      })
    : sorted;
  const pagedSorted = filtered.slice(wbPage * PAGE_SIZE, (wbPage + 1) * PAGE_SIZE);

  function commitName() {
    if (nameVal.trim()) renameWorldBook(book.id, nameVal.trim());
    else setNameVal(book.name);
    setEditingName(false);
  }

  return (
    <div className={`border rounded-lg overflow-hidden ${book.enabled ? 'border-edge' : 'border-edge/40 opacity-60'}`}>
      {/* 书头 */}
      <div className="pc-book-head flex items-center gap-3 px-4 py-3 bg-panel">
        <Toggle checked={book.enabled} onChange={onToggleBook} />
        <div className="flex-1 min-w-0">
          {editingName ? (
            <input
              autoFocus
              value={nameVal}
              onChange={(e) => setNameVal(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { setNameVal(book.name); setEditingName(false); } }}
              className="input-base py-0.5 text-sm font-semibold"
            />
          ) : (
            <button className="text-left group" onClick={() => setEditingName(true)} title="点击重命名">
              <div className="text-sm font-semibold text-slate-200 group-hover:text-god transition-colors">
                {book.name} <span className="text-dim/40 text-[12px]">✎</span>
              </div>
              <div className="text-sm text-dim font-mono mt-0.5">{enabledCount} / {book.entries.length} 条启用</div>
            </button>
          )}
        </div>
        <button onClick={onToggleExpand} aria-expanded={expanded} className="text-dim hover:text-slate-200 text-sm font-mono px-2">
          {expanded ? '收起 ∧' : '展开 ∨'}
        </button>
        <button onClick={() => downloadWorldBook(book)} className="text-dim hover:text-god text-sm px-2 transition-colors" title="导出为 JSON（可再导入）">导出</button>
        <button onClick={onRemove} className="text-blood/60 hover:text-blood text-sm px-2 transition-colors">删除</button>
      </div>

      {/* 条目列表 */}
      {expanded && (
        <div className="border-t border-edge">
          {/* 工具栏 */}
          <div className="flex flex-wrap items-center gap-3 px-3 py-1.5 bg-void/60 text-[12px] font-mono text-dim border-b border-edge/50">
            <span className="flex items-center gap-1.5 shrink-0"><span className="w-2 h-2 rounded-full bg-sky-400 inline-block" />蓝</span>
            <span className="flex items-center gap-1.5 shrink-0"><span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />绿</span>
            <span className="flex items-center gap-1.5 shrink-0"><span className="w-2 h-2 rounded-full bg-slate-400 inline-block" />普</span>
            {/* 搜索框 */}
            <div className="flex-1 flex items-center gap-1 bg-void border border-edge/60 rounded px-2 py-0.5 focus-within:border-god/40">
              <span className="text-dim/50">🔍</span>
              <input
                value={searchQ}
                onChange={(e) => { setSearchQ(e.target.value); setWbPage(0); setEditingUid(null); }}
                placeholder="搜索标题 / 内容 / 关键词…"
                className="flex-1 bg-transparent text-[13px] text-slate-300 outline-none placeholder:text-dim/40 font-mono"
              />
              {searchQ && (
                <button onClick={() => { setSearchQ(''); setWbPage(0); }} className="text-dim/50 hover:text-blood text-[12px]">✕</button>
              )}
            </div>
            <button
              onClick={() => { addEntry(book.id); }}
              className="shrink-0 text-god hover:text-god/80 font-mono text-[13px] border border-god/30 px-2 py-0.5 rounded hover:bg-god/10 transition-colors"
            >
              + 新建
            </button>
          </div>

          {sorted.length === 0 && <div className="px-4 py-3 text-sm text-dim">无条目</div>}
          {sorted.length > 0 && filtered.length === 0 && (
            <div className="px-4 py-3 text-sm text-dim">无匹配条目</div>
          )}

          <div className="divide-y divide-edge/50">
            {pagedSorted.map((entry) => (
              <div key={entry.uid}>
                {/* 条目行 */}
                <div className={`flex items-start gap-2.5 px-3 py-2 bg-panel2 ${!entry.enabled ? 'opacity-50' : ''}`}>
                  <EntryLamp constant={entry.constant} selective={entry.selective} enabled={entry.enabled} />
                  <Toggle checked={entry.enabled} onChange={() => toggleEntry(book.id, entry.uid)} small />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-300 truncate flex-1">{entry.comment || '(无标题)'}</span>
                      <span className="text-[12px] font-mono text-dim shrink-0">#{entry.order}</span>
                      <span className="text-[12px] font-mono text-dim/60 shrink-0">{POSITION_LABELS[entry.position] ?? `pos${entry.position}`}</span>
                    </div>
                    {entry.key.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {entry.key.map((k, i) => (
                          <span key={i} className="text-[12px] font-mono px-1.5 py-0.5 bg-god/10 text-god/80 rounded border border-god/20">{k}</span>
                        ))}
                        {entry.selective && entry.keysecondary.map((k, i) => (
                          <span key={`s${i}`} className="text-[12px] font-mono px-1.5 py-0.5 bg-sky-900/30 text-sky-400/80 rounded border border-sky-700/30">{k}</span>
                        ))}
                      </div>
                    )}
                    {editingUid !== entry.uid && (
                      <div className="text-[13px] text-dim mt-1 line-clamp-2 leading-relaxed">{entry.content}</div>
                    )}
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button
                      onClick={() => setEditingUid(editingUid === entry.uid ? null : entry.uid)}
                      className={`text-[12px] px-2 py-0.5 rounded border transition-colors font-mono ${editingUid === entry.uid ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:border-god/40 hover:text-god'}`}
                    >
                      {editingUid === entry.uid ? '收起' : '编辑'}
                    </button>
                    <button
                      onClick={() => removeEntry(book.id, entry.uid)}
                      className="text-[12px] px-2 py-0.5 rounded border border-edge text-dim hover:border-blood/40 hover:text-blood transition-colors font-mono"
                    >
                      删除
                    </button>
                  </div>
                </div>

                {/* 内联编辑面板 */}
                {editingUid === entry.uid && (
                  <EntryEditor
                    entry={entry}
                    onChange={(patch) => updateEntry(book.id, entry.uid, patch)}
                    onClose={() => setEditingUid(null)}
                  />
                )}
              </div>
            ))}
          </div>
          <Pagination page={wbPage} total={filtered.length} onChange={(p) => { setWbPage(p); setEditingUid(null); }} />
        </div>
      )}
    </div>
  );
}

function TagInput({ values, onChange, placeholder, color = 'god' }: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  color?: 'god' | 'sky';
}) {
  const [input, setInput] = useState('');
  const colorCls = color === 'sky'
    ? 'bg-sky-900/30 text-sky-400/80 border-sky-700/30'
    : 'bg-god/10 text-god/80 border-god/20';

  function add() {
    const val = input.trim();
    if (val && !values.includes(val)) onChange([...values, val]);
    setInput('');
  }

  return (
    <div>
      <div className="flex flex-wrap gap-1 mb-1.5">
        {values.map((v, i) => (
          <span key={i} className={`flex items-center gap-1 text-[13px] font-mono px-1.5 py-0.5 rounded border ${colorCls}`}>
            {v}
            <button onClick={() => onChange(values.filter((_, j) => j !== i))} className="opacity-60 hover:opacity-100 leading-none">×</button>
          </span>
        ))}
      </div>
      <div className="flex gap-1">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
          placeholder={placeholder ?? '输入后按 Enter 添加'}
          className="input-base text-sm py-1.5 flex-1"
        />
        <button onClick={add} className="px-2 py-1 text-sm border border-edge rounded text-dim hover:text-god hover:border-god/40 transition-colors">+</button>
      </div>
    </div>
  );
}

function EntryEditor({ entry, onChange, onClose }: {
  entry: WorldBookEntry;
  onChange: (patch: Partial<WorldBookEntry>) => void;
  onClose: () => void;
}) {
  return (
    <div className="bg-void border-t border-b border-god/20 px-4 py-4 space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {/* 标题 */}
        <div className="col-span-2 space-y-1">
          <label className="text-[12px] font-mono text-dim">条目标题（备注）</label>
          <input
            value={entry.comment}
            onChange={(e) => onChange({ comment: e.target.value })}
            className="input-base text-sm"
          />
        </div>

        {/* 主关键词 */}
        <div className="col-span-2 space-y-1">
          <label className="text-[12px] font-mono text-dim">主关键词（触发词，Enter 或逗号分隔）</label>
          <TagInput values={entry.key} onChange={(v) => onChange({ key: v })} color="god" />
        </div>

        {/* 二级关键词 */}
        {entry.selective && (
          <div className="col-span-2 space-y-1">
            <label className="text-[12px] font-mono text-emerald-400/80">二级关键词（绿灯触发的附加条件）</label>
            <TagInput values={entry.keysecondary} onChange={(v) => onChange({ keysecondary: v })} color="sky" placeholder="输入后按 Enter 添加" />
          </div>
        )}

        {/* 🎯 激活条件（P1·满足才注入·<if cond> 语法） */}
        <div className="col-span-2 space-y-1">
          <label className="text-[12px] font-mono text-dim">激活条件（可选 · 满足才注入 · 空=不限制 · 语法同 {'<if cond>'}）</label>
          <input
            value={entry.activeWhen ?? ''}
            onChange={(e) => onChange({ activeWhen: e.target.value })}
            placeholder="例：var:主角.HP百分比 < 30 & seed:战斗（var:/seed:/random: 可 &与 ,或 !非 ()组合）"
            className="input-base text-sm font-mono"
          />
          <LintHints text={entry.content || ''} cond={entry.activeWhen} />
        </div>

        {/* 排序 */}
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">排序权重（数字越小越靠前）</label>
          <input
            type="number"
            value={entry.order}
            onChange={(e) => onChange({ order: parseInt(e.target.value) || 0 })}
            className="input-base"
          />
        </div>

        {/* 插入位置 */}
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">插入位置</label>
          <select
            value={entry.position}
            onChange={(e) => onChange({ position: parseInt(e.target.value) })}
            className="input-base"
          >
            {POSITION_OPTIONS.map(([val, label]) => (
              <option key={val} value={val}>{label}</option>
            ))}
          </select>
        </div>

        {/* 灯状态 */}
        <div className="col-span-2 flex gap-6">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <Toggle checked={entry.constant} onChange={() => onChange({ constant: !entry.constant })} />
            <span className="text-sm text-slate-300">
              <span className="w-2 h-2 rounded-full bg-sky-400 inline-block mr-1" />
              蓝灯 · 常驻，始终插入
            </span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <Toggle checked={entry.selective} onChange={() => onChange({ selective: !entry.selective })} />
            <span className="text-sm text-slate-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block mr-1" />
              绿灯 · 关键词触发
            </span>
          </label>
        </div>
      </div>

      {/* 注入位置 / 优先级（深度注入 / 排序） */}
      <div className="space-y-1.5 border-t border-edge/30 pt-3">
        <label className="text-[12px] font-mono text-dim">注入位置（优先级 / 深度）</label>
        <div className="flex items-center gap-3 flex-wrap">
          <select value={entry.position === 4 ? '4' : '0'} onChange={(e) => onChange({ position: Number(e.target.value) })} className="input-base text-sm w-auto">
            <option value="0">普通（拼进 system 顶部）</option>
            <option value="4">⚡深度注入（@D 贴近用户输入＝优先级高）</option>
          </select>
          {entry.position === 4 ? (
            <label className="flex items-center gap-1.5 text-sm text-slate-300">
              深度
              <input type="number" min={0} max={50} value={entry.depth ?? 4} onChange={(e) => onChange({ depth: Number(e.target.value) })} className="input-base text-sm w-16" />
              <span className="text-[11px] text-dim/60">越小越贴近输入＝优先级越高</span>
            </label>
          ) : (
            <label className="flex items-center gap-1.5 text-sm text-slate-300">
              排序
              <input type="number" value={entry.order ?? 100} onChange={(e) => onChange({ order: Number(e.target.value) })} className="input-base text-sm w-20" />
              <span className="text-[11px] text-dim/60">system 块内越大越靠后＝越贴近对话</span>
            </label>
          )}
        </div>
      </div>
      {/* 内容编辑 */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-mono text-dim">内容</label>
          <span className="text-[12px] font-mono text-dim/60">{entry.content.length} 字符</span>
        </div>
        <textarea
          value={entry.content}
          onChange={(e) => onChange({ content: e.target.value })}
          rows={8}
          className="w-full bg-panel border border-edge rounded-lg p-3 text-sm text-slate-200 font-mono leading-relaxed resize-y focus:border-god outline-none"
        />
      </div>

      <div className="flex justify-end">
        <button
          onClick={onClose}
          className="px-4 py-1.5 text-sm border border-god/40 text-god rounded hover:bg-god/10 transition-colors font-mono"
        >
          完成
        </button>
      </div>
    </div>
  );
}

/* ─── API 配置 ─── */
function ApiSection() {
  return (
    <div className="space-y-6 max-w-xl">
      <SectionTitle title="API 配置" desc="从下方「接口路由」勾选「API 接口库」里的接口，按优先级轮流调用（失败自动切下一条）；接口在「综合设置 → API 接口库」里新增 / 编辑" />

      <ApiRoutePicker routeKey="world" />
    </div>
  );
}

/* ─── 提示词 ─── */
function PromptSection() {
  const systemPrompt = useSettings((s) => s.systemPrompt);
  const setSystemPrompt = useSettings((s) => s.setSystemPrompt);
  const [saved, setSaved] = useState(false);

  function save() {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <SectionTitle title="系统提示词" desc="发送给 API 的 system prompt，用于设定世界规则和 AI 行为" />

      <div className="space-y-3">
        <textarea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          placeholder={`你是一个沉浸式文字RPG的游戏主持人（GM）。\n\n世界背景：...\n\n规则：\n- 每次回复控制在200字以内\n- 根据玩家行动推进剧情\n- 保持世界观一致性`}
          rows={18}
          className="w-full bg-panel border border-edge rounded-lg p-4 text-sm text-slate-200 font-mono leading-relaxed resize-y focus:border-god outline-none placeholder:text-dim/40"
        />
        <div className="flex items-center justify-between">
          <span className="text-sm text-dim font-mono">
            {systemPrompt.length} 字符
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setSystemPrompt('')}
              className="px-3 py-1.5 text-sm border border-edge text-dim rounded hover:border-blood/40 hover:text-blood transition-colors"
            >
              清空
            </button>
            <button
              onClick={save}
              className="px-4 py-1.5 text-sm border border-god/40 text-god rounded hover:bg-god/10 transition-colors font-mono"
            >
              {saved ? '✓ 已保存' : '保存'}
            </button>
          </div>
        </div>
      </div>

      <div className="border border-edge/50 rounded-lg p-3 bg-panel text-sm text-dim space-y-1 leading-relaxed">
        <div className="text-god/60 font-mono mb-1">可用变量（将在运行时替换）</div>
        <div><code className="text-god/80">{'{{char_name}}'}</code> — 角色名称</div>
        <div><code className="text-god/80">{'{{world_info}}'}</code> — 激活的世界书条目</div>
        <div><code className="text-god/80">{'{{player_stats}}'}</code> — 当前角色属性</div>
      </div>
    </div>
  );
}

/* ─── 通用组件 ─── */

const PAGE_SIZE = 15;

function Pagination({ page, total, onChange }: { page: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-4 py-2 border-t border-edge/50 bg-void/40 text-[13px] font-mono text-dim">
      <button
        onClick={() => onChange(page - 1)} disabled={page === 0}
        className="px-2 py-0.5 rounded border border-edge hover:border-god/40 hover:text-god disabled:opacity-30 transition-colors"
      >← 上一页</button>
      <span className="text-dim/70">
        {page + 1} / {pages}
        <span className="ml-2 text-dim/40">共 {total} 条</span>
      </span>
      <button
        onClick={() => onChange(page + 1)} disabled={page >= pages - 1}
        className="px-2 py-0.5 rounded border border-edge hover:border-god/40 hover:text-god disabled:opacity-30 transition-colors"
      >下一页 →</button>
    </div>
  );
}

function SectionTitle({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="border-b border-edge pb-3">
      <h2 className="text-base font-bold text-slate-100">{title}</h2>
      <p className="text-sm text-dim mt-0.5">{desc}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm text-dim font-mono">{label}</label>
      {children}
    </div>
  );
}

function Toggle({ checked, onChange, small }: { checked: boolean; onChange: () => void; small?: boolean }) {
  return (
    <button
      onClick={onChange}
      className={`shrink-0 rounded-full border transition-colors ${
        small ? 'w-7 h-4' : 'w-9 h-5'
      } ${checked ? 'bg-god/30 border-god/50' : 'bg-void border-edge'}`}
    >
      <div
        className={`rounded-full bg-white transition-all ${
          small
            ? `w-2.5 h-2.5 mx-0.5 ${checked ? 'translate-x-3' : ''}`
            : `w-3 h-3 mx-1 ${checked ? 'translate-x-4' : ''}`
        }`}
        style={{ transform: checked ? `translateX(${small ? '12px' : '16px'})` : 'none' }}
      />
    </button>
  );
}

/* ════════════════════════════════════════════
   正文生成 — 世界书
════════════════════════════════════════════ */
function TextWorldSection() {
  const textWorldBooks      = useSettings((s) => s.textWorldBooks);
  const importTextWorldBook = useSettings((s) => s.importTextWorldBook);
  const toggleTextWorldBook = useSettings((s) => s.toggleTextWorldBook);
  const removeTextWorldBook = useSettings((s) => s.removeTextWorldBook);
  const dedupeTextWorldBooks = useSettings((s) => s.dedupeTextWorldBooks);

  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg]         = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const fileName = file.name.replace(/\.json$/i, '');
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = importTextWorldBook(ev.target?.result as string, fileName);
      setMsg(result.message);
      setTimeout(() => setMsg(''), 4000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }

  return (
    <div className="space-y-4">
      <SectionTitle title="正文世界书" desc="兼容 SillyTavern 世界书 JSON，独立于世界选择模块" />
      <div className="pc-book-tools flex items-center gap-3">
        <button onClick={() => fileRef.current?.click()} className="px-4 py-2 border border-god/40 text-god text-sm rounded hover:bg-god/10 transition-colors font-mono">
          + 导入世界书 (.json)
        </button>
        <button
          onClick={() => { const n = dedupeTextWorldBooks(); setMsg(n > 0 ? `已清理 ${n} 本重复世界书` : '没有发现重复世界书'); setTimeout(() => setMsg(''), 4000); }}
          className="px-3 py-2 border border-edge text-dim text-sm rounded hover:border-god/40 hover:text-god transition-colors font-mono"
          title="同名世界书只保留一本（优先保留内置），清掉重复堆叠"
        >
          🧹 清理重复
        </button>
        <button
          onClick={() => { const r = seedInitialVars(textWorldBooks); setMsg(r.entryCount === 0 ? '没找到 [初始变量] 条目（条目标题写 [初始变量]，内容放 JSON）' : `🌱 种入 ${r.seeded.length} 个变量` + (r.skipped.length ? `，跳过已有 ${r.skipped.length} 个` : '') + (r.errors.length ? `；${r.errors.length} 条解析失败` : '')); setTimeout(() => setMsg(''), 6000); }}
          className="px-3 py-2 border border-edge text-dim text-sm rounded hover:border-god/40 hover:text-god transition-colors font-mono"
          title="扫描所有世界书里标题为 [初始变量] 的条目（内容=JSON 对象或数组），把变量定义种进「变量管理」；已存在的 key 一律跳过绝不覆盖"
        >
          🌱 提取初始变量
        </button>
        <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFile} />
        {msg && <span className={`text-sm font-mono ${msg.includes('失败') ? 'text-blood' : 'text-god'}`}>{msg}</span>}
      </div>
      {textWorldBooks.length === 0 ? (
        <div className="text-dim text-sm font-mono py-8 text-center border border-dashed border-edge rounded-lg">暂无世界书，导入 JSON 文件后在此显示</div>
      ) : (
        <div className="space-y-3">
          {textWorldBooks.map((book) => (
            <WorldBookCard
              key={book.id}
              book={book}
              expanded={expanded === book.id}
              onToggleExpand={() => setExpanded(expanded === book.id ? null : book.id)}
              onToggleBook={() => toggleTextWorldBook(book.id)}
              onRemove={() => removeTextWorldBook(book.id)}
              bookIdPrefix="twb"
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ════════════════════════════════════════════
   正文生成 — API 配置
════════════════════════════════════════════ */
const promptModes: { id: PromptMode; name: string }[] = [
  { id: 'fast', name: '极速' },
  { id: 'balanced', name: '均衡' },
  { id: 'immersive', name: '沉浸' },
  { id: 'original', name: '原始' },
];

function NarrativePromptSetting() {
  const mode = useSettings(s => s.narrativePromptMode);
  const setMode = useSettings(s => s.setNarrativePromptMode);
  return (
    <fieldset className="min-w-0 space-y-2 p-3 rounded-lg border border-edge bg-panel">
      <legend className="px-1 text-sm font-semibold text-slate-200">正文输入精简</legend>
      <p className="text-xs text-dim">每回合输入目标（1k = 1,000 tokens）</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {promptModes.map(({ id, name }) => (
          <label key={id} className="cursor-pointer">
            <input type="radio" name="narrativePromptMode" className="sr-only peer" value={id}
              checked={mode === id} onChange={() => setMode(id)} />
            <span className="flex flex-col items-center gap-0.5 rounded-md border border-edge bg-void/40 px-1 py-2 text-sm text-dim transition-colors hover:border-god/50 peer-checked:border-god/60 peer-checked:bg-god/10 peer-checked:text-god peer-focus-visible:ring-2 peer-focus-visible:ring-god">
              <span className="font-medium">{name}</span>
              <span className="text-[11px] tabular-nums">{id === 'original' ? '关闭精简' : `基础 ${PROMPT_BUDGETS[id] / 1000}k`}</span>
              <span className="text-[11px] tabular-nums">{id === 'original' ? '不设目标' : `战斗 ${COMBAT_PROMPT_BUDGETS[id] / 1000}k`}</span>
            </span>
          </label>
        ))}
      </div>
      {mode === 'original' ? (
        <p className="text-xs leading-relaxed text-dim">已关闭精简，按原有方式组装提示词，不额外限制输入量。</p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-dim">
            世界书预算已计入总目标，当前档位基础为 {WORLD_BOOK_BUDGETS[mode] / 1000}k，战斗为 {COMBAT_WORLD_BOOK_BUDGETS[mode] / 1000}k。
          </p>
          <p className="text-xs leading-relaxed text-dim">日常、任务、战斗和场景不明的回合都会精简。为保留关键动态数据、最近原文和自定义设置，实际输入可能超过目标。</p>
        </>
      )}
      <p className="text-xs leading-relaxed text-dim">结算、切换世界、细纲等特殊流程沿用原始输入。正文字数和输出上限不变。</p>
    </fieldset>
  );
}

function TextApiSection() {
  const textStream         = useSettings((s) => s.textStream);
  const skipNarrativeThinking = useSettings((s) => s.skipNarrativeThinking);
  const forceNarrativeThinking = useSettings((s) => s.forceNarrativeThinking);
  const thinkDisplay       = useSettings((s) => s.thinkDisplay ?? 'fold');
  const setThinkDisplay    = useSettings((s) => s.setThinkDisplay);
  const plotGuidance       = useSettings((s) => s.plotGuidance);
  const guidancePrompt     = useSettings((s) => s.guidancePrompt);
  const setTextStream      = useSettings((s) => s.setTextStream);
  const setSkipNarrativeThinking = useSettings((s) => s.setSkipNarrativeThinking);
  const setForceNarrativeThinking = useSettings((s) => s.setForceNarrativeThinking);
  const setPlotGuidance    = useSettings((s) => s.setPlotGuidance);
  const planningReview     = useSettings((s) => s.planningReview);
  const setPlanningReview  = useSettings((s) => s.setPlanningReview);
  const castBrief          = useSettings((s) => s.castBrief);
  const setCastBrief       = useSettings((s) => s.setCastBrief);
  const castBriefMax       = useSettings((s) => s.castBriefMax);
  const setCastBriefMax    = useSettings((s) => s.setCastBriefMax);
  const mindflowEnabled    = useSettings((s) => s.mindflowEnabled);
  const setMindflowEnabled = useSettings((s) => s.setMindflowEnabled);
  const mindflowMax        = useSettings((s) => s.mindflowMax);
  const setMindflowMax     = useSettings((s) => s.setMindflowMax);
  const setGuidancePrompt  = useSettings((s) => s.setGuidancePrompt);
  const outlineEnabled     = useSettings((s) => s.outlineEnabled);
  const outlinePrompt      = useSettings((s) => s.outlinePrompt);
  const outlineBias        = useSettings((s) => s.outlineBias);
  const outlineWordTarget  = useSettings((s) => s.outlineWordTarget);
  const setOutlineEnabled  = useSettings((s) => s.setOutlineEnabled);
  const setOutlinePrompt   = useSettings((s) => s.setOutlinePrompt);
  const setOutlineBias     = useSettings((s) => s.setOutlineBias);
  const setOutlineWordTarget = useSettings((s) => s.setOutlineWordTarget);
  const plotChoices        = useSettings((s) => s.plotChoices);
  const setPlotChoices     = useSettings((s) => s.setPlotChoices);
  const fanficMode         = useSettings((s) => s.fanficMode);
  const setFanficMode      = useSettings((s) => s.setFanficMode);
  const factCheck          = useSettings((s) => s.factCheck);
  const setFactCheck       = useSettings((s) => s.setFactCheck);
  const miniTheater        = useSettings((s) => s.miniTheater);
  const setMiniTheater     = useSettings((s) => s.setMiniTheater);
  const choicesPrompt      = useSettings((s) => s.choicesPrompt);
  const setChoicesPrompt   = useSettings((s) => s.setChoicesPrompt);
  const narrativePov       = useSettings((s) => s.narrativePov);
  const setNarrativePov    = useSettings((s) => s.setNarrativePov);

  return (
    <div className="space-y-6 max-w-xl">
      <SectionTitle title="正文 API 配置" desc="用于正文生成请求的语言模型接口" />
      <NarrativePromptSetting />

      {/* 生成相关开关 */}
      <div className="space-y-2">
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={textStream} onChange={() => setTextStream(!textStream)} />
          <div>
            <div className="text-sm text-slate-200">流式输出（Streaming）</div>
            <div className="text-sm text-dim mt-0.5">开启后边接收边显示，关闭后等完整回复再显示。正文预设若指定了流式开关，以预设为准。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={skipNarrativeThinking} onChange={() => setSkipNarrativeThinking(!skipNarrativeThinking)} />
          <div>
            <div className="text-sm text-slate-200">跳过正文思维链</div>
            <div className="text-sm text-dim mt-0.5">适用于旧接口。启用 Gemini 或 DeepSeek 版时自动略过单独的 <code>&lt;/think&gt;</code> 预填。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={forceNarrativeThinking} onChange={() => setForceNarrativeThinking(!forceNarrativeThinking)} />
          <div>
            <div className="text-sm text-slate-200">强制正文思维链（默认开启）</div>
            <div className="text-sm text-dim mt-0.5">适用于旧接口。启用 Gemini 或 DeepSeek 版时自动略过单独的 <code>&lt;think&gt;</code> 预填。模型原生思考由接口控制。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <div className="flex rounded-md overflow-hidden border border-edge shrink-0">
            {([['hidden', '隐藏'], ['fold', '折叠'], ['open', '展开']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setThinkDisplay(k)}
                className={`px-2.5 py-1 text-xs font-mono transition-colors ${thinkDisplay === k ? 'bg-god/20 text-god' : 'text-dim hover:text-slate-300'}`}>{label}</button>
            ))}
          </div>
          <div>
            <div className="text-sm text-slate-200">思维链显示</div>
            <div className="text-sm text-dim mt-0.5">只控制正文中 <code>&lt;think&gt;</code> 段落的显示，隐藏不会缩短推理时间。默认在正文出现后自动折叠。思考内容不进入历史提示词、演化或小说导出。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={plotGuidance} onChange={() => { const v = !plotGuidance; setPlotGuidance(v); if (v) setOutlineEnabled(false); }} />
          <div>
            <div className="text-sm text-slate-200">剧情指导（实验 · 先出建议再写正文）<span className="text-xs text-amber-400/80 ml-1">· 与「细纲」二选一</span></div>
            <div className="text-sm text-dim mt-0.5">开启后：正文生成<b>前</b>先<b>单独跑一遍「剧情指导」</b>——据「最近 5 楼 + 你这步输入 + 当前任务/场景」产出本回合的<b>剧情优化建议</b>（要点式、不写正文），再像<b>叙事回忆</b>那样注入正文，由正文据此写。<b className="text-amber-400/90">每回合 +1 次调用</b>（可在下方挂独立 guidance 路由/便宜模型）。提示词允许它<b>联网搜原作剧情</b>让切入更合理。失败/超时自动跳过、正文照常生成。默认关。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={outlineEnabled} onChange={() => { const v = !outlineEnabled; setOutlineEnabled(v); if (v) setPlotGuidance(false); }} />
          <div>
            <div className="text-sm text-slate-200">细纲（先出细纲 · 编辑后再写正文）<span className="text-xs text-amber-400/80 ml-1">· 与「剧情指导」二选一</span></div>
            <div className="text-sm text-dim mt-0.5">开启后：你每次发送，正文生成<b>前</b>先<b>单独跑一遍「细纲师」</b>——用<b>与正文完全一致的上下文</b>（世界书/记忆/角色档案/最近正文/你这步输入）产出<b>本回合细纲</b>（核心事件/情绪/情节点序列/钩子…），弹窗给你<b>编辑</b>；点「确认并生成正文」后，正文会被要求<b>严格遵循这份细纲</b>来写。<b className="text-amber-400/90">每回合 +1 次调用</b>（可在下方挂独立接口）。<b>重新生成</b>正文时不再弹细纲。默认关。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={castBrief} onChange={() => setCastBrief(!castBrief)} />
          <div>
            <div className="text-sm text-slate-200">角色立场简报<span className="text-xs text-emerald-400/80 ml-1">· 不增加调用次数</span></div>
            <div className="text-sm text-dim mt-0.5">开启细纲时，按角色的性格、原则、关系和动机规划本回合的反应与立场。具体台词由正文结合当下情境生成。
              <span className="block mt-1">最多参考
                <input type="number" min={1} max={12} value={castBriefMax} onChange={(e) => setCastBriefMax(Number(e.target.value))}
                  className="mx-1 w-14 px-1 py-0.5 bg-black/30 border border-edge rounded text-center text-slate-200" />
                位候选角色，最多 12 位。</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={mindflowEnabled} onChange={() => setMindflowEnabled(!mindflowEnabled)} />
          <div>
            <div className="text-sm text-slate-200">🫀 角色心流（逐角色独立推演 · 借鉴SoulLink）<span className="text-xs text-amber-400/80 ml-1">· 每回合 +N 次小调用</span></div>
            <div className="text-sm text-dim mt-0.5">开启后：你每次发送，系统对<b>排序前 N 位在场角色各发一次独立小调用</b>——每个角色<b>只拿到自己的人格档案</b>（信息盲区物理隔离，别人的秘密真给不到它），产出该角色此刻的<b>第一人称心流</b>（情绪 / 对你言行的解读 / 行动倾向），作为「导演注」注入正文：驱动各角色反应、但严禁被当正文素材照抄。与「立场简报」的分工：简报是一次规划调用里的<b>群像意向书</b>（零新增调用），心流是<b>逐人深推演</b>（更贴人格、能演误读）。推演与检定 / 细纲 / 推进的等待窗口<b>并行</b>起跑，不拖慢流程；直发路径最多多等 20 秒，超时 / 失败自动放行不注入。默认关。
              <span className="block mt-1">每回合最多推演
                <input type="number" min={1} max={4} value={mindflowMax} onChange={(e) => setMindflowMax(Number(e.target.value))}
                  className="mx-1 w-14 px-1 py-0.5 bg-black/30 border border-edge rounded text-center text-slate-200" />
                位在场角色（每位 = 一次独立调用；上限 4）。</span>
            </div>
            {mindflowEnabled && (
              <div className="mt-2">
                <div className="text-[12px] text-dim/70 mb-1">心流独立接口（不选 = 沿用 NPC 演化接口链）：</div>
                <ApiRoutePicker routeKey="npcMindflow" />
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={planningReview} onChange={() => setPlanningReview(!planningReview)} />
          <div>
            <div className="text-sm text-slate-200">正文前审核（剧情指导）</div>
            <div className="text-sm text-dim mt-0.5">先查看、编辑或重新生成剧情指导，再确认生成正文。清空指导可跳过本回合建议，取消会撤回本回合行动。重写正文时不弹窗，细纲保留独立审核。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={plotChoices} onChange={() => setPlotChoices(!plotChoices)} />
          <div>
            <div className="text-sm text-slate-200">剧情选项（8 选项）</div>
            <div className="text-sm text-dim mt-0.5">每段正文后额外生成 8 个「主角视角」行动选项，点击填入输入框；八个方向各异（最后 1 个 H 为限制级 18+），至少 5 个会调用主角的技能/天赋/装备/物品；原著世界时还会联网搜原著剧情、让选项接入原著剧情线。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={fanficMode} onChange={() => setFanficMode(!fanficMode)} />
          <div>
            <div className="text-sm text-slate-200">同人增强（防 OOC）</div>
            <div className="text-sm text-dim mt-0.5">识别正文里的已知作品角色 → 输出并锁定其设定/口癖 → 下回合注入正文保持一致。能否「联网搜索」取决于你的模型，否则按模型记忆回忆。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={factCheck} onChange={() => setFactCheck(!factCheck)} />
          <div>
            <div className="text-sm text-slate-200">事实增强（防穿帮）</div>
            <div className="text-sm text-dim mt-0.5">核实正文里的现实可查证元素（年代/真实地名/品牌价格/专业内容）→ 锁定时代与事实锚点 → 下回合注入正文保持一致、不穿帮。同样能否联网取决于你的模型。</div>
          </div>
        </div>
        <div className="flex items-center gap-3 p-3 bg-panel border border-edge rounded-lg">
          <Toggle checked={miniTheater} onChange={() => setMiniTheater(!miniTheater)} />
          <div>
            <div className="text-sm text-slate-200">小剧场（番外彩蛋）</div>
            <div className="text-sm text-dim mt-0.5">每段正文后额外生成 1~3 则与主线无关的<b>番外彩蛋</b>，用 HTML/内联 CSS 美化排版，折叠展示在正文末尾。纯趣味、不影响主线与数值。<br />取材＝每回合从<b>轮回 wiki 人物条目</b>随机抽 1~4 位（多位则同世界、彼此有关联）；写法＝从下面的<b>花样模板</b>里随机抽，两者都不吃你的主线设定。</div>
          </div>
        </div>
        {miniTheater && <TheaterTemplateSection />}
        <div className="p-3 bg-panel border border-edge rounded-lg">
          <div className="text-sm text-slate-200">叙事人称</div>
          <div className="text-sm text-dim mt-0.5 mb-2">强制正文以指定人称叙述主角，最高优先（压过预设文风块与历史惯性，无需依赖预设里的人称块）。「跟随预设」=不干预，由预设/模型决定。仅作用于主角，NPC 始终第三人称；对白不受影响。</div>
          <div className="flex flex-wrap gap-1.5">
            {([['off', '跟随预设'], ['first', '第一人称（我）'], ['second', '第二人称（你）'], ['third', '第三人称（他/她）']] as const).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setNarrativePov(val)}
                className={`px-3 py-1.5 rounded-md text-sm border transition ${narrativePov === val ? 'bg-sky-900/40 text-sky-300 border-sky-600/50' : 'bg-black/20 text-dim border-edge hover:text-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {(plotChoices || fanficMode || factCheck || miniTheater) && (
        <div className="p-3 bg-panel border border-edge rounded-lg space-y-2">
          <div className="text-sm text-slate-200">选项 / 同人 / 事实 / 小剧场 · 共用 API 路由</div>
          <div className="text-xs text-dim">四者共用同一接口、正文生成后只调用一次。留空则复用上面的「正文 API」。</div>
          <ApiRoutePicker routeKey="plot" />
        </div>
      )}

      {plotChoices && (
        <div className="p-3 bg-panel border border-fuchsia-700/40 rounded-lg space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm text-slate-200">🎭 剧情选项提示词（自定义 · 完全覆盖）</div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setChoicesPrompt(PLOT_CHOICES_RULE)}
                className="text-[11px] font-mono px-2 py-1 rounded-md border border-fuchsia-600/40 text-fuchsia-200/90 hover:bg-fuchsia-600/15 transition-colors">
                载入内置默认
              </button>
              {choicesPrompt.trim() && (
                <button
                  onClick={() => setChoicesPrompt('')}
                  className="text-[11px] font-mono px-2 py-1 rounded-md border border-edge text-dim hover:text-slate-200 transition-colors">
                  清空/恢复默认
                </button>
              )}
            </div>
          </div>
          <div className="text-xs text-dim">
            <b>留空 = 用内置默认规则</b>（人设一致性 / 能力运用 / 原著接轨 / 8 选项分工 / H 为 18+ 等）。想自己改选项的口味、数量口径、方向分工、NSFW 尺度就写在这里——<b>填了则整段替换掉内置规则</b>。点「载入内置默认」可先把内置规则填进来再改。
            <br /><span className="text-fuchsia-300/70">注意：自定义时请保留结尾输出 <code>&lt;choices&gt;</code> 块、A~H 逐行的格式，否则前端解析不到选项。</span>
          </div>
          <textarea
            value={choicesPrompt}
            onChange={(e) => setChoicesPrompt(e.target.value)}
            rows={8}
            placeholder="（留空 = 用内置默认剧情选项提示词；点上方「载入内置默认」可载入后再改）"
            className="w-full px-3 py-2 bg-black/30 border border-edge rounded-md text-sm text-slate-200 placeholder:text-dim/40 font-mono resize-y focus:border-fuchsia-600/50 focus:outline-none"
          />
        </div>
      )}

      {plotGuidance && (
        <div className="p-3 bg-panel border border-violet-700/40 rounded-lg space-y-3">
          <div className="text-sm text-slate-200">剧情指导 · 配置</div>
          <div className="text-xs text-dim">正文生成<b>前</b>先据「最近 5 楼 + 你这步输入 + 当前任务/场景」跑一次，产出本回合的<b>剧情优化建议</b>（要点式、不写正文），再像叙事回忆一样注入正文，由正文据此写。世界书/记忆/角色档案仍由正文那遍照常注入。</div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-violet-200">🧭 剧情指导 · 接口路由</div>
            <div className="text-xs text-dim">跑剧情指导用的模型——建议挂一条<b>能联网搜索（Google）</b>的模型，让它据原作剧情给更合理的切入/推进；只出建议、不写正文，挂便宜模型即可。<b>留空则复用上面的正文 API</b>。</div>
            <ApiRoutePicker routeKey="guidance" />
          </div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-slate-200">剧情指导提示词（自定义）</div>
            <div className="text-xs text-dim">留空 = 用内置默认（要点式建议 + 允许联网搜原作剧情 + 禁写正文/对白）。想自己调指导口吻/侧重就写在这里。</div>
            <textarea
              value={guidancePrompt}
              onChange={(e) => setGuidancePrompt(e.target.value)}
              rows={4}
              placeholder="（留空用内置默认剧情指导提示词）"
              className="w-full px-3 py-2 bg-black/30 border border-edge rounded-md text-sm text-slate-200 placeholder:text-dim/40 font-mono resize-y focus:border-violet-600/50 focus:outline-none"
            />
          </div>
        </div>
      )}

      {outlineEnabled && (
        <div className="p-3 bg-panel border border-violet-700/40 rounded-lg space-y-3">
          <div className="text-sm text-slate-200">细纲 · 配置</div>
          <div className="text-xs text-dim">正文<b>前</b>先用<b>与正文一致的上下文</b>跑一遍「职业编剧」，产出本回合细纲弹窗给你编辑；确认后正文严格遵循。内置提示词把 AI 设为<b>资深网文编剧</b>：先做一遍<b>专注剧情合理性</b>的 <code className="text-violet-300">&lt;剧情推演&gt;</code> 思维链（推演不进弹窗、只用来把细纲做扎实），再产出结构化细纲。世界书/记忆/角色档案与正文那遍一致（<b>不带正文预设</b>的写正文/排版指令，产出更干净）。</div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-violet-200">📝 细纲 · 接口路由（独立）</div>
            <div className="text-xs text-dim">跑细纲用的模型。建议挂一条<b>能联网搜索（Google）</b>的模型——提示词会让编剧搜原作剧情/设定/时间线来校准合理性；<b>留空则复用上面的正文 API</b>。</div>
            <ApiRoutePicker routeKey="outline" />
          </div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-slate-200">字数目标</div>
            <div className="text-xs text-dim">写进细纲的「字数目标」，并要求正文贴合。<b>0 = 不限定</b>，由 AI 按本回合体量把握。</div>
            <input
              type="number" min={0} step={100} value={outlineWordTarget}
              onChange={(e) => setOutlineWordTarget(Number(e.target.value) || 0)}
              className="w-32 px-3 py-1.5 bg-black/30 border border-edge rounded-md text-sm text-slate-200 focus:border-violet-600/50 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-emerald-200">🎯 细纲偏好 / 倾向（追加 · 保持格式）</div>
            <div className="text-xs text-dim">在<b>不改变内置格式 / 结构</b>的前提下，指定这一拍的<b>创作倾向</b>——例如"整体调性阴郁压抑""多给感情线笔墨""战斗细写、日常快带过""偏慢热""每回合埋个小伏笔""主角克制隐忍"。它会<b>追加</b>在内置编剧提示词之后，只影响"写什么、往哪偏、什么调性"，<b>不动</b>核心事件 / 情节点序列 / 钩子那套结构。<b className="text-emerald-300/90">想调偏向、优先用这里。</b></div>
            <textarea
              value={outlineBias}
              onChange={(e) => setOutlineBias(e.target.value)}
              rows={3}
              placeholder="例：整体调性偏阴郁；多给主角与 XX 的关系线笔墨；战斗细写、日常快带过；每回合埋一个小伏笔…"
              className="w-full px-3 py-2 bg-black/30 border border-edge rounded-md text-sm text-slate-200 placeholder:text-dim/40 resize-y focus:border-emerald-600/50 focus:outline-none"
            />
          </div>
          <div className="space-y-1.5 pt-1 border-t border-violet-700/20">
            <div className="text-sm text-slate-200">细纲提示词 · <b className="text-amber-400/90">完全覆盖</b>（高级）</div>
            <div className="text-xs text-dim">留空 = 用内置默认（职业编剧人设 + 剧情推演 COT + 对齐示例的固定结构）。<b>一旦填写就整段替换内置提示词</b>——人设 / COT / 输出格式全以你写的为准（只想微调倾向请用上面的「偏好」，别写这里）。<b>{'{{wordTarget}}'}</b> 占位会替换成字数目标。</div>
            <textarea
              value={outlinePrompt}
              onChange={(e) => setOutlinePrompt(e.target.value)}
              rows={4}
              placeholder="（留空用内置默认细纲提示词；填了=整段覆盖内置人设 / COT / 格式）"
              className="w-full px-3 py-2 bg-black/30 border border-edge rounded-md text-sm text-slate-200 placeholder:text-dim/40 font-mono resize-y focus:border-violet-600/50 focus:outline-none"
            />
          </div>
        </div>
      )}

      <ApiRoutePicker routeKey="text" />
    </div>
  );
}

/* ════════════════════════════════════════════
   正文生成 — 🎭 小剧场·花样模板库
   把「这一则该怎么写」从写死在提示词里的一行风格词，变成玩家可增删改的模板。
   生成时只从**启用的**里随机抽 pickCount 条注入；全禁用/删空会回退内置全集（见 pickTemplates 兜底），
   所以怎么改都不会把小剧场弄坏。⚠ 模块级组件，勿内联进父组件（内联=每键重挂，中文输入法断字）。
════════════════════════════════════════════ */
function TheaterTemplateSection() {
  const templates = useTheater((s) => s.templates);
  const pickCount = useTheater((s) => s.pickCount);
  const ensureSeeded = useTheater((s) => s.ensureSeeded);
  const upsert = useTheater((s) => s.upsert);
  const toggle = useTheater((s) => s.toggle);
  const remove = useTheater((s) => s.remove);
  const setPickCount = useTheater((s) => s.setPickCount);
  const restoreBuiltins = useTheater((s) => s.restoreBuiltins);
  const setAllEnabled = useTheater((s) => s.setAllEnabled);

  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => { ensureSeeded(); }, [ensureSeeded]);

  const enabledN = templates.filter((t) => t.enabled).length;
  const startEdit = (id: string | null) => {
    const t = id ? templates.find((x) => x.id === id) : null;
    setEditId(id); setName(t?.name ?? ''); setPrompt(t?.prompt ?? '');
  };
  const save = () => {
    if (!name.trim()) return;
    upsert({ name, prompt }, editId ?? undefined);
    setEditId(null); setName(''); setPrompt('');
  };
  const say = (s: string) => { setNote(s); window.setTimeout(() => setNote(''), 2600); };

  const inputCls = 'w-full bg-void border border-edge rounded px-2.5 py-1.5 text-[13px] text-slate-200 outline-none focus:border-god/50';

  return (
    <div className="p-3 bg-panel border border-edge rounded-lg space-y-2">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 text-left">
        <span className="text-sm text-slate-200">🎭 花样模板</span>
        <span className="px-1.5 rounded bg-void/60 text-[12px] font-mono text-dim/80">{enabledN}/{templates.length} 启用</span>
        <span className="flex-1 text-xs text-dim truncate">每回合从启用的花样里随机抽 {pickCount} 条，决定这一则怎么写</span>
        <span className={`text-dim/60 transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>

      {open && (
        <div className="space-y-2 pt-1">
          <div className="text-xs text-dim leading-relaxed">
            原先「日常碎片 / 搞笑吐槽 / …」那 15 种是写死在提示词里的，改不了也加不了。现在它们成了可编辑的模板：
            <b className="text-slate-300">关掉不爱看的、加上自己想要的</b>。每条除了名字还带一句写法指导，比只给个词更能指挥模型。
            <br /><span className="text-dim/60">全部禁用或删空也没关系——那种情况会自动回退到内置全集，小剧场不会写崩。</span>
          </div>

          <div className="flex items-center gap-2 flex-wrap text-[12px] font-mono">
            <span className="text-dim/60">每次抽</span>
            {[1, 2, 3].map((n) => (
              <button key={n} onClick={() => setPickCount(n)}
                className={`px-2 py-0.5 rounded border transition-colors ${pickCount === n ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:text-slate-200'}`}>{n} 条</button>
            ))}
            <span className="flex-1" />
            <button onClick={() => setAllEnabled(true)} className="text-dim/60 hover:text-god transition-colors">全启用</button>
            <button onClick={() => setAllEnabled(false)} className="text-dim/60 hover:text-god transition-colors">全禁用</button>
            <button onClick={() => { const n = restoreBuiltins(); say(n ? `已补回 ${n} 条内置花样` : '内置花样都在，没有可补的'); }}
              className="text-dim/60 hover:text-god transition-colors">恢复内置</button>
          </div>

          <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
            {templates.length === 0 ? (
              <div className="py-6 text-center text-[12px] font-mono text-dim/40 border border-dashed border-edge rounded">
                一条花样都没有——生成时会回退用内置全集。点「恢复内置」拿回那 15 条。
              </div>
            ) : templates.map((t) => (
              <div key={t.id} className={`rounded border px-2.5 py-1.5 ${t.enabled ? 'border-edge bg-void/30' : 'border-edge/50 bg-void/10 opacity-55'}`}>
                <div className="flex items-center gap-2">
                  <input type="checkbox" checked={t.enabled} onChange={() => toggle(t.id)} className="accent-god w-3.5 h-3.5 shrink-0" />
                  <span className="text-[13px] text-slate-200">{t.name}</span>
                  {!t.builtin && <span className="text-[11px] font-mono text-god/50">自建</span>}
                  <span className="flex-1" />
                  <button onClick={() => startEdit(t.id)} className="text-[12px] font-mono text-dim/55 hover:text-god transition-colors">改</button>
                  <button onClick={() => remove(t.id)} className="text-[12px] font-mono text-blood/45 hover:text-blood transition-colors">删</button>
                </div>
                {t.prompt && <div className="text-[12px] text-dim/60 leading-relaxed pl-6 mt-0.5">{t.prompt}</div>}
              </div>
            ))}
          </div>

          <div className="border-t border-edge pt-2 space-y-1.5">
            <div className="text-[12px] font-mono text-dim/60">{editId ? '编辑花样' : '新增一个花样'}</div>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="花样名（如：便利店打工）" className={inputCls} />
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2}
              placeholder="一句写法指导：这一则该怎么写、重点写什么（越具体，模型越不会敷衍）" className={`${inputCls} leading-relaxed resize-y`} />
            <div className="flex items-center gap-2">
              {note && <span className="text-[12px] font-mono text-god/80">{note}</span>}
              <span className="flex-1" />
              {editId && <button onClick={() => { setEditId(null); setName(''); setPrompt(''); }}
                className="px-2.5 py-1 rounded border border-edge text-dim hover:text-slate-300 text-[12px] font-mono">取消</button>}
              <button onClick={save} disabled={!name.trim()}
                className="px-2.5 py-1 rounded border border-god/40 text-god bg-god/10 hover:bg-god/20 disabled:opacity-40 text-[12px] font-mono transition-colors">
                {editId ? '✓ 保存' : '＋ 添加'}
              </button>
            </div>
          </div>
        </div>
      )}
      {!open && note && <div className="text-[12px] font-mono text-god/80">{note}</div>}
    </div>
  );
}

/* ════════════════════════════════════════════
   正文生成 — 预设（SillyTavern 风格 JSON）
════════════════════════════════════════════ */
function TextPresetSection() {
  const presets            = useSettings((s) => s.textPresets);
  const activeId           = useSettings((s) => s.activeTextPresetId);
  const importTextPreset   = useSettings((s) => s.importTextPreset);
  const removeTextPreset   = useSettings((s) => s.removeTextPreset);
  const setActiveTextPreset= useSettings((s) => s.setActiveTextPreset);

  const [msg, setMsg]       = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const fileName = file.name.replace(/\.json$/i, '');
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = importTextPreset(ev.target?.result as string, fileName);
      setMsg(result.message);
      setTimeout(() => setMsg(''), 3000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }

  return (
    <div className="space-y-4">
      <SectionTitle title="正文预设" desc="SillyTavern 风格角色卡 / 生成配置，支持导入多个预设" />

      <div className="flex items-center gap-3">
        <button onClick={() => importRef.current?.click()} className="px-4 py-2 border border-god/40 text-god text-sm rounded hover:bg-god/10 transition-colors font-mono">
          + 导入预设 (.json)
        </button>
        <input ref={importRef} type="file" accept=".json" className="hidden" onChange={handleImportFile} />
        {msg && <span className={`text-sm font-mono ${msg.includes('失败') ? 'text-blood' : 'text-god'}`}>{msg}</span>}
      </div>

      {presets.length === 0 ? (
        <div className="text-dim text-sm font-mono py-8 text-center border border-dashed border-edge rounded-lg">
          暂无预设，导入 JSON 文件后在此显示
        </div>
      ) : (
        <div className="space-y-3">
          {presets.map((p) => (
            <PresetCard
              key={p.id}
              preset={p}
              active={activeId === p.id}
              expanded={expanded === p.id}
              onToggleExpand={() => setExpanded(expanded === p.id ? null : p.id)}
              onActivate={() => setActiveTextPreset(activeId === p.id ? null : p.id)}
              onRemove={() => removeTextPreset(p.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PresetCard({ preset, active, expanded, onToggleExpand, onActivate, onRemove }: {
  preset: TextGenPreset;
  active: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onActivate: () => void;
  onRemove: () => void;
}) {
  const toggleEntry      = useSettings((s) => s.toggleTextPresetEntry);
  const updateEntry      = useSettings((s) => s.updateTextPresetEntry);
  const addEntry         = useSettings((s) => s.addTextPresetEntry);
  const removeEntry      = useSettings((s) => s.removeTextPresetEntry);
  const moveEntry        = useSettings((s) => s.moveTextPresetEntry);
  const reorderEntry     = useSettings((s) => s.reorderTextPresetEntry);
  const renamePreset     = useSettings((s) => s.renameTextPreset);
  const updatePreset     = useSettings((s) => s.updateTextPreset);

  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal]         = useState(preset.name);
  const [editingId, setEditingId]     = useState<string | null>(null);
  const [pPage, setPPage]             = useState(0);
  const [dragId, setDragId]           = useState<string | null>(null);

  const entries = preset.entries ?? [];
  const pagedEntries = entries.slice(pPage * PAGE_SIZE, (pPage + 1) * PAGE_SIZE);
  const tokenCount = (s: string) => Math.round(s.length / 3.5);

  function commitName() {
    if (nameVal.trim()) renamePreset(preset.id, nameVal.trim());
    else setNameVal(preset.name);
    setEditingName(false);
  }

  function handleExport() {
    // 导出为 SillyTavern 可导入格式（entries→prompts+prompt_order+补齐标准 marker），而非 zhushen 内部 entries 格式
    const blob = new Blob([JSON.stringify(toSTPreset(preset), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${preset.name || 'preset'}.json`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className={`border rounded-lg overflow-hidden ${active ? 'border-god/50' : 'border-edge'}`}>

      {/* ── 预设头部 ── */}
      <div className={`flex items-center gap-3 px-4 py-3 ${active ? 'bg-god/5' : 'bg-panel'}`}>
        <button onClick={onActivate} title={active ? '点击关闭（停用此预设，恢复内置默认）' : '点击启用此预设（会自动停用其它预设）'}
          className={`shrink-0 px-2.5 py-1 rounded text-[12px] font-mono border transition-colors ${active ? 'bg-god/15 border-god/50 text-god' : 'border-dim/40 text-dim hover:border-god/50 hover:text-god'}`}
        >
          {active ? '✓ 启用中' : '启用'}
        </button>
        <div className="flex-1 min-w-0">
          {editingName ? (
            <input autoFocus value={nameVal}
              onChange={(e) => setNameVal(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => { if (e.key === 'Enter') commitName(); if (e.key === 'Escape') { setNameVal(preset.name); setEditingName(false); } }}
              className="input-base py-0.5 text-sm font-semibold w-full"
            />
          ) : (
            <button className="text-left group w-full" onClick={() => setEditingName(true)} title="点击重命名">
              <div className="text-sm font-semibold text-slate-200 group-hover:text-god transition-colors truncate">
                {preset.name} <span className="text-dim/40 text-[12px]">✎</span>
              </div>
            </button>
          )}
          <div className="text-sm text-dim font-mono mt-0.5">
            {entries.length} 条 prompt
            {preset.temperature != null && ` · temp ${preset.temperature}`}
            {preset.top_p != null && ` · top_p ${preset.top_p}`}
          </div>
        </div>
        <button onClick={handleExport} className="text-dim hover:text-god text-sm font-mono px-2 transition-colors">导出</button>
        <button onClick={onToggleExpand} className="text-dim hover:text-slate-200 text-sm font-mono px-2">
          {expanded ? '收起 ∧' : '展开 ∨'}
        </button>
        <button onClick={onRemove} className="text-blood/60 hover:text-blood text-sm px-2 transition-colors">删除</button>
      </div>

      {/* ── 展开：ST 风格 prompt 列表 ── */}
      {expanded && (
        <div className="border-t border-edge">

          {/* 工具栏 */}
          <div className="flex items-center gap-4 px-4 py-1.5 bg-void/60 border-b border-edge/50 text-[12px] font-mono text-dim">
            <span className="flex-1">名称</span>
            <span className="w-10 text-right">词符</span>
            <button
              onClick={() => { addEntry(preset.id); }}
              className="ml-2 text-god hover:text-god/80 border border-god/30 px-2 py-0.5 rounded hover:bg-god/10 transition-colors text-[13px]"
            >+ 新建</button>
          </div>

          {entries.length === 0 && (
            <div className="px-4 py-3 text-sm text-dim">无 prompt 条目，点击「新建」添加</div>
          )}

          <div className="divide-y divide-edge/30">
            {pagedEntries.map((entry, idx) => {
              const idx_real = pPage * PAGE_SIZE + idx;
              const tokens = tokenCount(entry.content);
              const isEditing = editingId === entry.identifier;
              return (
                <div
                  key={entry.identifier}
                  draggable
                  onDragStart={(e) => { setDragId(entry.identifier); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== entry.identifier) reorderEntry(preset.id, dragId, idx_real); setDragId(null); }}
                  onDragEnd={() => setDragId(null)}
                  className={dragId === entry.identifier ? 'opacity-50' : ''}
                >
                  {/* 条目行 */}
                  <div className={`flex items-center gap-2 px-3 py-2 hover:bg-panel2 transition-colors ${!entry.enabled ? 'opacity-40' : ''}`}>
                    <Toggle checked={entry.enabled} onChange={() => toggleEntry(preset.id, entry.identifier)} small />
                    {/* 类型图标 */}
                    {entry.marker ? (
                      <span className="text-[12px] text-dim/60 w-3 shrink-0">▸</span>
                    ) : entry.system_prompt ? (
                      <span className="text-[12px] text-sky-400/60 w-3 shrink-0">S</span>
                    ) : (
                      <span className="text-[12px] text-god/40 w-3 shrink-0">✦</span>
                    )}
                    {/* 名称 */}
                    <span className="flex-1 text-sm text-slate-300 truncate">{entry.name}</span>
                    {entry.injection_position === 1 && (
                      <span className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-900/30 border border-emerald-500/40 text-emerald-400" title="深度注入：贴近当前生成＝高优先级（depth 越小越高）">⚡深{entry.injection_depth ?? 4}</span>
                    )}
                    {/* 词符 */}
                    <span className="w-10 text-right text-[12px] font-mono text-dim shrink-0">
                      {tokens > 0 ? tokens : '—'}
                    </span>
                    {/* 操作按钮 */}
                    <div className="flex items-center gap-1 shrink-0 ml-1">
                      <button onClick={() => moveEntry(preset.id, entry.identifier, -1)} disabled={idx_real === 0}
                        className="text-[12px] px-1 text-dim hover:text-god disabled:opacity-20 transition-colors">↑</button>
                      <button onClick={() => moveEntry(preset.id, entry.identifier, 1)} disabled={idx_real === entries.length - 1}
                        className="text-[12px] px-1 text-dim hover:text-god disabled:opacity-20 transition-colors">↓</button>
                      <button
                        onClick={() => setEditingId(isEditing ? null : entry.identifier)}
                        className={`text-[12px] px-2 py-0.5 rounded border transition-colors font-mono ${isEditing ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:border-god/40 hover:text-god'}`}
                      >{isEditing ? '收起' : '编辑'}</button>
                      <button onClick={() => removeEntry(preset.id, entry.identifier)}
                        className="text-[12px] px-2 py-0.5 rounded border border-edge text-dim hover:border-blood/40 hover:text-blood transition-colors font-mono">删除</button>
                    </div>
                  </div>

                  {/* 内联编辑面板 */}
                  {isEditing && (
                    <PresetEntryEditor
                      entry={entry}
                      onChange={(patch) => updateEntry(preset.id, entry.identifier, patch)}
                      onClose={() => setEditingId(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <Pagination page={pPage} total={entries.length} onChange={(p) => { setPPage(p); setEditingId(null); }} />

          {/* 参数行 */}
          <div className="px-4 py-3 border-t border-edge/50 bg-void/30 space-y-3">
            <span className="text-[12px] font-mono text-dim block">生成参数</span>

            {/* 滑块组 */}
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {([
                { label: 'temperature',       key: 'temperature',       min: 0,  max: 2,    step: 0.01, def: 1 },
                { label: 'top_p',             key: 'top_p',             min: 0,  max: 1,    step: 0.01, def: 1 },
                { label: 'frequency_penalty', key: 'frequency_penalty', min: -2, max: 2,    step: 0.01, def: 0 },
                { label: 'presence_penalty',  key: 'presence_penalty',  min: -2, max: 2,    step: 0.01, def: 0 },
              ] as const).map(({ label, key, min, max, step, def }) => (
                <label key={key} className="flex items-center gap-2 text-[12px] font-mono text-dim">
                  <span className="w-32 shrink-0">{label}</span>
                  <input type="range" min={min} max={max} step={step}
                    value={preset[key] ?? def}
                    onChange={(e) => updatePreset(preset.id, { [key]: parseFloat(e.target.value) })}
                    className="w-24 accent-god"
                  />
                  <span className="w-10 text-right text-slate-400">{(preset[key] ?? def).toFixed(2)}</span>
                </label>
              ))}
            </div>

            {/* 数字输入组 */}
            <div className="flex flex-wrap gap-4">
              {([
                { label: '最大回复长度 (max_tokens)',  key: 'max_tokens',     min: 128,  max: 200000, step: 128,  def: 2048 },
                { label: '上下文长度 (context_length)',key: 'context_length', min: 1024, max: 200000, step: 1024, def: 4096 },
                { label: '种子 (seed, -1=随机)',        key: 'seed',           min: -1,   max: 999999, step: 1,    def: -1   },
                { label: '备选数 (n)',                  key: 'n',              min: 1,    max: 10,     step: 1,    def: 1    },
              ] as const).map(({ label, key, min, max, step, def }) => (
                <label key={key} className="flex flex-col gap-1 text-[12px] font-mono text-dim">
                  <span>{label}</span>
                  <input type="number" min={min} max={max} step={step}
                    value={preset[key] ?? def}
                    onChange={(e) => updatePreset(preset.id, { [key]: parseInt(e.target.value) })}
                    className="input-base w-28 py-0.5 text-sm"
                  />
                </label>
              ))}
            </div>

            {/* 布尔开关 */}
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <Toggle
                checked={preset.stream ?? true}
                onChange={() => updatePreset(preset.id, { stream: !(preset.stream ?? true) })}
              />
              <span className="text-sm text-slate-300">流式传输（stream）</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

function PresetEntryEditor({ entry, onChange, onClose }: {
  entry: STPromptEntry;
  onChange: (patch: Partial<STPromptEntry>) => void;
  onClose: () => void;
}) {
  return (
    <div className="bg-void border-t border-b border-god/20 px-4 py-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {/* 名称 */}
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">名称</label>
          <input value={entry.name} onChange={(e) => onChange({ name: e.target.value })} className="input-base text-sm" />
        </div>
        {/* Role */}
        <div className="space-y-1">
          <label className="text-[12px] font-mono text-dim">role</label>
          <select value={entry.role} onChange={(e) => onChange({ role: e.target.value })} className="input-base text-sm">
            <option value="system">system</option>
            <option value="user">user</option>
            <option value="assistant">assistant</option>
          </select>
        </div>
        {/* 标志位 */}
        <div className="col-span-2 flex gap-6">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <Toggle checked={entry.system_prompt} onChange={() => onChange({ system_prompt: !entry.system_prompt })} />
            <span className="text-sm text-slate-300"><span className="text-sky-400/80 mr-1">S</span>system_prompt</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <Toggle checked={entry.marker} onChange={() => onChange({ marker: !entry.marker })} />
            <span className="text-sm text-slate-300"><span className="text-dim/60 mr-1">▸</span>marker（占位符）</span>
          </label>
        </div>
      </div>
      {/* 注入位置 / 优先级 */}
      <div className="space-y-1.5 border-t border-edge/30 pt-3">
        <label className="text-[12px] font-mono text-dim">注入位置（优先级）</label>
        <div className="flex items-center gap-3 flex-wrap">
          <select value={entry.injection_position === 1 ? '1' : '0'} onChange={(e) => onChange({ injection_position: Number(e.target.value) })} className="input-base text-sm w-auto">
            <option value="0">普通（拼进 system 顶部，按数组顺序）</option>
            <option value="1">⚡深度注入（插到对话末尾、贴近当前生成＝优先级高）</option>
          </select>
          {entry.injection_position === 1 && (
            <label className="flex items-center gap-1.5 text-sm text-slate-300">
              深度
              <input type="number" min={0} max={50} value={entry.injection_depth ?? 4} onChange={(e) => onChange({ injection_depth: Number(e.target.value) })} className="input-base text-sm w-16" />
              <span className="text-[11px] text-dim/60">越小越贴近输入＝优先级越高</span>
            </label>
          )}
        </div>
      </div>
      {/* 内容 */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-mono text-dim">content</label>
          <span className="text-[12px] font-mono text-dim/60">{entry.content.length} 字符 · ~{Math.round(entry.content.length / 3.5)} 词符</span>
        </div>
        <textarea
          value={entry.content}
          onChange={(e) => onChange({ content: e.target.value })}
          rows={8}
          className="w-full bg-panel border border-edge rounded-lg p-3 text-sm text-slate-200 font-mono leading-relaxed resize-y focus:border-god outline-none"
        />
      </div>
      <div className="flex justify-end">
        <button onClick={onClose} className="px-4 py-1.5 text-sm border border-god/40 text-god rounded hover:bg-god/10 transition-colors font-mono">完成</button>
      </div>
    </div>
  );
}

/* ════════════════════════════════════════════
   正则 — 公共组件
════════════════════════════════════════════ */
const PLACEMENT_LABELS: Record<number, string> = { 0: '用户输入', 1: 'AI输出' };

/* 通用：把文本内容作为文件下载 */
function downloadTextFile(name: string, text: string, mime = 'application/octet-stream') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* 下载正则脚本 JSON（ST 原生格式，酒馆可直接导入） */
function downloadRegexJson(name: string, data: unknown) {
  downloadTextFile(`${(name || 'regex').replace(/[\\/:*?"<>|]/g, '_')}.json`, JSON.stringify(data, null, 2), 'application/json');
}

/* 试跑一条脚本（含 App.applyRegex 同款「未命中自动补 s/dotAll 重试」）；宏不展开（以运行时为准） */
function previewRegexRun(script: RegexScript, sample: string): { ok: boolean; out: string; note: string } | null {
  const compiled = compileFindRegex(script.findRegex, script.flags || '');
  if (!compiled) return null;
  let out = runRegexReplace(sample, compiled.re, script);
  let note = '';
  if (out === sample && /\./.test(compiled.pattern) && !compiled.flags.includes('s')) {
    try {
      const reS = new RegExp(compiled.pattern, compiled.flags + 's');
      const retried = runRegexReplace(sample, reS, script);
      if (retried !== sample) { out = retried; note = '（自动补 s/dotAll 后命中）'; }
    } catch { /* 忽略 */ }
  }
  return { ok: out !== sample, out, note };
}

function RegexScriptCard({ script, onToggle, onUpdate, onRemove, onMoveUp, onMoveDown, isFirst, isLast }: {
  script: RegexScript;
  onToggle: () => void;
  onUpdate: (patch: Partial<RegexScript>) => void;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [sample, setSample] = useState('');   // 试跑预览样例文本

  function togglePlacement(p: number) {
    const cur = script.placement;
    onUpdate({ placement: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
  }

  return (
    <div className={`border rounded-lg overflow-hidden ${script.disabled ? 'border-edge/40 opacity-50' : 'border-edge'}`}>
      {/* 行头 */}
      <div className="pref-regex-row flex flex-wrap items-center gap-2 px-3 py-2 bg-panel">
        <Toggle checked={!script.disabled} onChange={onToggle} small />
        <span className="flex-1 min-w-24 text-sm text-slate-300 truncate font-mono" title={script.scriptName}>{script.scriptName || '(未命名)'}</span>
        {script.placement.map((p) => (
          <span key={p} className="text-[12px] font-mono px-1.5 py-0.5 border border-edge text-dim rounded">{PLACEMENT_LABELS[p] ?? p}</span>
        ))}
        {script.markdownOnly && <span className="text-[12px] font-mono px-1.5 py-0.5 border border-sky-700/50 text-sky-300 rounded" title="仅格式化显示：只改屏幕渲染，不进发给AI/演化的文本">仅显示</span>}
        {script.promptOnly && <span className="text-[12px] font-mono px-1.5 py-0.5 border border-amber-700/50 text-amber-300 rounded" title="仅格式化提示词：只作用于发给AI的文本，不影响显示">仅AI</span>}
        <div className="pref-regex-actions flex flex-wrap items-center gap-1">
          <button onClick={onMoveUp} disabled={isFirst} className="text-[12px] px-1 text-dim hover:text-god disabled:opacity-20 transition-colors">↑</button>
          <button onClick={onMoveDown} disabled={isLast} className="text-[12px] px-1 text-dim hover:text-god disabled:opacity-20 transition-colors">↓</button>
          <button onClick={() => setExpanded(!expanded)} className={`text-[12px] px-2 py-0.5 rounded border font-mono transition-colors ${expanded ? 'border-god/50 text-god bg-god/10' : 'border-edge text-dim hover:border-god/40 hover:text-god'}`}>{expanded ? '收起' : '编辑'}</button>
          <button onClick={() => downloadRegexJson(script.scriptName || 'regex', toStRegexScript(script))} title="导出为 SillyTavern 原生格式 JSON（酒馆可直接导入）" className="text-[12px] px-2 py-0.5 rounded border border-edge text-dim hover:border-god/40 hover:text-god transition-colors font-mono">导出</button>
          <button onClick={onRemove} className="text-[12px] px-2 py-0.5 rounded border border-edge text-dim hover:border-blood/40 hover:text-blood transition-colors font-mono">删除</button>
        </div>
      </div>

      {/* 编辑面板 */}
      {expanded && (
        <div className="border-t border-edge bg-void px-4 py-4 space-y-3">
          <Field label="脚本名称">
            <input value={script.scriptName} onChange={(e) => onUpdate({ scriptName: e.target.value })} className="input-base text-sm" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="查找正则（findRegex）">
              <input value={script.findRegex} onChange={(e) => onUpdate({ findRegex: e.target.value })}
                placeholder="/pattern/" className="input-base text-sm font-mono" />
            </Field>
            <Field label={`标志位（flags）`}>
              <input value={script.flags} onChange={(e) => onUpdate({ flags: e.target.value })}
                placeholder="g / gi / gim" className="input-base text-sm font-mono" />
            </Field>
          </div>
          <Field label="替换内容（replaceString，$1 $2 引用捕获组）">
            <textarea value={script.replaceString} onChange={(e) => onUpdate({ replaceString: e.target.value })}
              rows={3} className="w-full bg-panel border border-edge rounded-lg p-3 text-sm text-slate-200 font-mono leading-relaxed resize-y focus:border-god outline-none" />
          </Field>
          <div className="space-y-1">
            <label className="text-[12px] font-mono text-dim">应用位置（placement）</label>
            <div className="flex gap-4">
              {([0, 1] as const).map((p) => (
                <label key={p} className="flex items-center gap-2 cursor-pointer select-none">
                  <Toggle checked={script.placement.includes(p)} onChange={() => togglePlacement(p)} small />
                  <span className="text-sm text-slate-300">{PLACEMENT_LABELS[p]}</span>
                </label>
              ))}
            </div>
          </div>
          {/* ST 视图作用域：美化框务必选「仅显示」，否则「对AI隐藏(删空)」类正则会把正文从屏幕删掉 */}
          <div className="space-y-1">
            <label className="text-[12px] font-mono text-dim">视图作用域（SillyTavern）· 二选一或都不选</label>
            <div className="flex gap-4 flex-wrap">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Toggle checked={!!script.markdownOnly} onChange={() => onUpdate({ markdownOnly: !script.markdownOnly, ...(!script.markdownOnly ? { promptOnly: false } : {}) })} small />
                <span className="text-sm text-slate-300">仅格式化显示<span className="text-dim text-[12px] ml-1">美化框，不进AI/演化</span></span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <Toggle checked={!!script.promptOnly} onChange={() => onUpdate({ promptOnly: !script.promptOnly, ...(!script.promptOnly ? { markdownOnly: false } : {}) })} small />
                <span className="text-sm text-slate-300">仅格式化提示词<span className="text-dim text-[12px] ml-1">对AI隐藏，不影响显示</span></span>
              </label>
            </div>
            <div className="text-[12px] text-dim">都不选 = 显示与发给AI都替换（旧行为）。<span className="text-sky-300">美化/包裹框（如 &lt;htm1fenge&gt;→&lt;div&gt;）务必选「仅格式化显示」</span>，否则配套的「对AI隐藏(删空)」正则会把正文从屏幕删空。</div>
          </div>
          {/* ST 进阶：查找宏展开（substituteRegex）+ 深度范围（Min/Max Depth） */}
          <div className="grid grid-cols-3 gap-3">
            <Field label="查找宏展开（substituteRegex）">
              <select value={script.substituteRegex ?? 0} onChange={(e) => onUpdate({ substituteRegex: Number(e.target.value) })} className="input-base text-sm">
                <option value={0}>不展开（默认）</option>
                <option value={1}>原样展开</option>
                <option value={2}>展开并转义（推荐）</option>
              </select>
            </Field>
            <Field label="最小深度（minDepth）">
              <input type="number" min={0} value={script.minDepth ?? ''} placeholder="不限"
                onChange={(e) => onUpdate({ minDepth: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value)) || 0) })}
                className="input-base text-sm font-mono" />
            </Field>
            <Field label="最大深度（maxDepth）">
              <input type="number" min={0} value={script.maxDepth ?? ''} placeholder="不限"
                onChange={(e) => onUpdate({ maxDepth: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value)) || 0) })}
                className="input-base text-sm font-mono" />
            </Field>
          </div>
          <div className="text-[12px] text-dim">深度照 ST：0=最新一楼，向历史递增；范围外的楼层不跑本条（作用于发给正文 API 的历史与本回合结算）。宏展开：findRegex 里的 {'{{user}}'}/{'{{getvar::x}}'} 等执行时代入——「展开并转义」把宏值当字面文本匹配（安全），「原样」把宏值当正则片段。</div>
          {/* 试跑预览（ST Test Mode 等价）：贴样例文本，实时看本条脚本的替换结果 */}
          <div className="space-y-1">
            <label className="text-[12px] font-mono text-dim">试跑预览（仅本条脚本 · 宏以运行时为准，此处不展开）</label>
            <textarea value={sample} onChange={(e) => setSample(e.target.value)} rows={3}
              placeholder="贴一段样例正文/输入，实时查看本条正则的替换结果"
              className="w-full bg-panel border border-edge rounded-lg p-3 text-sm text-slate-200 font-mono leading-relaxed resize-y focus:border-god outline-none" />
            {sample && (() => {
              const r = previewRegexRun(script, sample);
              if (!r) return <div className="text-[12px] font-mono text-blood">✗ 正则无效（编译失败），检查 findRegex / flags</div>;
              return (
                <div className="space-y-1">
                  <div className={`text-[12px] font-mono ${r.ok ? 'text-god' : 'text-dim'}`}>{r.ok ? `✓ 命中并替换${r.note}` : '✗ 未命中（输出＝输入）'}</div>
                  <pre className="w-full bg-panel border border-edge rounded-lg p-3 text-[13px] text-slate-300 font-mono leading-relaxed whitespace-pre-wrap break-all max-h-48 overflow-y-auto">{r.out || '（输出为空 ＝ 匹配内容被整段删除）'}</pre>
                </div>
              );
            })()}
          </div>
          <div className="flex justify-end">
            <button onClick={() => setExpanded(false)} className="px-4 py-1.5 text-sm border border-god/40 text-god rounded hover:bg-god/10 transition-colors font-mono">完成</button>
          </div>
        </div>
      )}
    </div>
  );
}

function RegexList({ scripts, onToggle, onUpdate, onRemove, onMove, onAdd, onImport, title, desc }: {
  scripts: RegexScript[];
  onToggle: (id: string) => void;
  onUpdate: (id: string, patch: Partial<RegexScript>) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: 1 | -1) => void;
  onAdd: () => void;
  onImport?: (raw: string, fileName: string) => { ok: boolean; message: string };
  title: string;
  desc: string;
}) {
  const [msg, setMsg] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      if (!onImport) return;
      const result = onImport(ev.target?.result as string, file.name.replace(/\.json$/i, ''));
      setMsg(result.message);
      setTimeout(() => setMsg(''), 3000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }

  return (
    <div className="space-y-4">
      <SectionTitle title={title} desc={desc} />
      <div className="flex items-center gap-3">
        <button onClick={onAdd} className="px-4 py-2 border border-god/40 text-god text-sm rounded hover:bg-god/10 transition-colors font-mono">+ 新建脚本</button>
        {onImport && (
          <>
            <button onClick={() => importRef.current?.click()} className="px-4 py-2 border border-edge text-dim text-sm rounded hover:border-god/40 hover:text-god transition-colors font-mono">导入 (.json)</button>
            <input ref={importRef} type="file" accept=".json" className="hidden" onChange={handleFile} />
          </>
        )}
        {scripts.length > 0 && (
          <button onClick={() => downloadRegexJson(`${title}-脚本合集`, toStRegexScripts(scripts))}
            title="导出全部脚本为 SillyTavern 原生格式 JSON 数组（酒馆/本项目均可再导入）"
            className="px-4 py-2 border border-edge text-dim text-sm rounded hover:border-god/40 hover:text-god transition-colors font-mono">导出全部 (ST)</button>
        )}
        {msg && <span className={`text-sm font-mono ${msg.includes('失败') ? 'text-blood' : 'text-god'}`}>{msg}</span>}
      </div>
      {scripts.length === 0 ? (
        <div className="text-dim text-sm font-mono py-8 text-center border border-dashed border-edge rounded-lg">暂无正则脚本</div>
      ) : (
        <div className="space-y-2">
          {scripts.map((s, idx) => (
            <RegexScriptCard
              key={s.id} script={s}
              onToggle={() => onToggle(s.id)}
              onUpdate={(patch) => onUpdate(s.id, patch)}
              onRemove={() => onRemove(s.id)}
              onMoveUp={() => onMove(s.id, -1)}
              onMoveDown={() => onMove(s.id, 1)}
              isFirst={idx === 0} isLast={idx === scripts.length - 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ── 全局正则 ── */
function GlobalRegexSection() {
  const scripts  = useSettings((s) => s.globalRegexScripts);
  const toggle   = useSettings((s) => s.toggleGlobalRegexScript);
  const update   = useSettings((s) => s.updateGlobalRegexScript);
  const remove   = useSettings((s) => s.removeGlobalRegexScript);
  const move     = useSettings((s) => s.moveGlobalRegexScript);
  const add      = useSettings((s) => s.addGlobalRegexScript);
  const importFn = useSettings((s) => s.importGlobalRegex);
  return <RegexList scripts={scripts} onToggle={toggle} onUpdate={update} onRemove={remove} onMove={move} onAdd={add} onImport={importFn} title="全局正则" desc="对所有预设的 AI 输出生效，不区分场景" />;
}

/* ════════════════════════════════════════════
   综合设置
════════════════════════════════════════════ */
/* AI Studio 网关接口的多 key 编辑器：一行一个，可加可删；内部以逗号拼回单串存储（HTTP header 安全，网关按逗号/空格拆分轮换） */
const apiIconPaths = {
  gateway: 'M4 9a8 8 0 0 1 16 0M7.5 9a4.5 4.5 0 0 1 9 0M11 9a1 1 0 1 1 2 0 1 1 0 1 1-2 0ZM12 10v5M3 15h18v6H3zM7 18h1m3 0h1',
  route: 'M5 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM5 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8 6h2l4 6h2m-8 6h2l4-6',
  server: 'M4 4h16v6H4zM4 14h16v6H4ZM7 7h.5M7 17h.5M11 7h5M11 17h5',
  arrow: 'M12 5v14m-6-8 6-6 6 6',
  chevron: 'M6 9l6 6 6-6',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  plus: 'M5 12h14M12 5v14',
};

function ApiIcon({ name }: { name: keyof typeof apiIconPaths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" width="17" height="17"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={apiIconPaths[name]} />
  </svg>;
}

function ApiKeyEditor({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [rows, setRows] = useState<string[]>(() => {
    const p = (value || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    return p.length ? p : [''];
  });
  const commit = (next: string[]) => {
    setRows(next);
    onChange(next.map((r) => r.trim()).filter(Boolean).join(','));
  };
  return (
    <div className="api-stack">
      {rows.map((row, i) => (
        <div key={i} className="api-inline">
          <input type="password" value={row} placeholder={`第 ${i + 1} 个 key`}
            aria-label={`API Key ${i + 1}`} autoComplete="off"
            onChange={(e) => { const r = [...rows]; r[i] = e.target.value; commit(r); }} />
          {rows.length > 1 && (
            <button type="button" onClick={() => commit(rows.filter((_, idx) => idx !== i))}
              aria-label={`删除第 ${i + 1} 个 key`} title="删除这个 key" className="api-tool api-danger"><ApiIcon name="trash" /></button>
          )}
        </div>
      ))}
      <button type="button" onClick={() => commit([...rows, ''])} className="api-link">+ 添加 key</button>
    </div>
  );
}

/* API 接口库：统一维护多条 LLM 接口，各功能可在其 API 设置里「快捷填入」 */
function ApiLibrarySection() {
  const library = useSettings((s) => s.apiLibrary) ?? [];
  const add     = useSettings((s) => s.addApiEndpoint);
  const update  = useSettings((s) => s.updateApiEndpoint);
  const remove  = useSettings((s) => s.removeApiEndpoint);
  const move    = useSettings((s) => s.moveApiEndpoint);
  const addGw   = useSettings((s) => s.addGatewayEndpoints);
  const [gwHint, setGwHint] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [models, setModels] = useState<Record<string, string[]>>({});   // 每条接口的可用模型列表
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [errById, setErrById] = useState<Record<string, string>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testById, setTestById] = useState<Record<string, { ok: boolean; msg: string } | undefined>>({});
  const [vImport, setVImport] = useState<Record<string, { ok: boolean; msg: string } | undefined>>({});
  // 路由方案（整份 apiRoutes 快照一键切换）
  const routeProfiles = useSettings((s) => s.apiRouteProfiles);
  const saveProfile   = useSettings((s) => s.saveApiRouteProfile);
  const applyProfile  = useSettings((s) => s.applyApiRouteProfile);
  const deleteProfile = useSettings((s) => s.deleteApiRouteProfile);
  const [profName, setProfName] = useState('');
  const [profWithPreset, setProfWithPreset] = useState(false);
  const [profSel, setProfSel] = useState('');
  const [profMsg, setProfMsg] = useState('');
  const [gwUrl, setGwUrl] = useState(() => { try { return localStorage.getItem('drpg-gateway-url') || ''; } catch { return ''; } });
  const [gwTesting, setGwTesting] = useState(false);
  const desktop = isDesktop();
  const [gwTest, setGwTest] = useState<{ ok: boolean; msg: string } | null>(null);

  const expandedRow = useRef<HTMLDivElement>(null);
  const revealNewRow = useRef(false);
  useEffect(() => {
    if (!revealNewRow.current || !expandedRow.current) return;
    revealNewRow.current = false;
    expandedRow.current.scrollIntoView({ block: 'nearest' });
  }, [openId]);

  function addAndOpen() {
    add();
    const entry = useSettings.getState().apiLibrary.at(-1);
    if (entry) {
      revealNewRow.current = true;
      setOpenId(entry.id);
    }
  }

  /* 测试本地网关连通：优先 /health（一键脚本有）；老式 wrangler dev worker 无 /health → 探 /api/gw/proxy 空参的 400 特征响应也算活着 */
  async function testLocalGateway() {
    const base = gwUrl.trim().replace(/\/+$/, '').replace(/\/api\/gw\/proxy$/, '');
    if (!base) { setGwTest({ ok: false, msg: '先填地址（本机默认 http://localhost:8787）' }); return; }
    setGwTesting(true); setGwTest(null);
    const timedFetch = async (u: string) => {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), desktop ? 60_000 : 5000);
      try { return await modelFetch(u, { signal: ac.signal }); } finally { clearTimeout(t); }
    };
    try {
      const r = await timedFetch(base + '/health');
      const j = await r.json().catch(() => null);
      if (r.ok && j?.ok) { setGwTest({ ok: true, msg: `✓ 已连通 ${j.service || '网关'} v${j.version || '?'}` + (desktop ? '' : ' —— 代理转发已优先走它（家宽 IP）') }); return; }
      // /health 不存在（老式 worker）→ 探通用代理路由：空 ?url= 会回 400 + 特征报错，仍证明网关活着
      const r2 = await timedFetch(base + '/api/gw/proxy');
      const j2 = await r2.json().catch(() => null);
      if (String(j2?.error?.message || '').includes('代理')) { setGwTest({ ok: true, msg: '✓ 已连通（wrangler dev worker）' + (desktop ? '' : '—— 代理转发已优先走它') }); return; }
      setGwTest({ ok: false, msg: `✗ 有响应但不像网关（HTTP ${r.status}）——地址填对了吗？` });
    } catch (error) {
      setGwTest({ ok: false, msg: desktop ? String(error) : '✗ 连不上——先双击「启动本地网关.bat」（下方可下载），窗口开着别关，再点我' });
    } finally { setGwTesting(false); }
  }

  // Vertex：直接导入服务账号 JSON 文件 → 校验 → 转 base64 存进 apiKey（HTTP header 安全；worker 本地解码用）
  function importVertexJson(epId: string, file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(String(reader.result || ''));
        if (!obj.private_key || !obj.client_email) throw new Error('不像服务账号 JSON（缺 private_key / client_email）');
        update(epId, { apiKey: btoa(JSON.stringify(obj)) });
        setVImport((p) => ({ ...p, [epId]: { ok: true, msg: '已导入：' + obj.client_email } }));
      } catch (e: any) {
        setVImport((p) => ({ ...p, [epId]: { ok: false, msg: '导入失败：' + String(e?.message || e) } }));
      }
    };
    reader.onerror = () => setVImport((p) => ({ ...p, [epId]: { ok: false, msg: '读取文件失败' } }));
    reader.readAsText(file);
  }

  // 测试连接：走与正文/演化完全一致的 apiChatFallback（含流式解析），发一条极短请求，验证 CORS+鉴权+模型+上游全链路
  async function testEndpoint(ep: ApiEndpoint) {
    if (!ep.baseUrl || !ep.apiKey) { setTestById((p) => ({ ...p, [ep.id]: { ok: false, msg: '请先填地址和 Key' } })); return; }
    setTestingId(ep.id); setTestById((p) => ({ ...p, [ep.id]: undefined }));
    const responseCheck = generationScope();
    try {
      const { content } = responseCheck.watch(await apiChatFallback(
        [endpointToConfig(ep)],
        [{ role: 'user', content: '连接测试，请只回复两个字：在的' }],
        { timeoutMs: 60000, extra: { max_tokens: 256 } },   // 短输出够测连通(2xx 兜底覆盖思考模型)；放宽超时给慢中转/推理模型留时间
      ));
      setTestById((p) => ({ ...p, [ep.id]: { ok: true, msg: (content || '').trim().slice(0, 40) || '(通了，空回复)' } }));
    } catch (e: any) {
      responseCheck.fail(e);
      const msg = String(e?.message ?? e);
      if (/HTTP\s*2\d\d/.test(msg)) {
        // 上游已 2xx（连接/鉴权/模型都通），只是没解析出文本（常见于思考模型）→ 仍算连接成功
        setTestById((p) => ({ ...p, [ep.id]: { ok: true, msg: '连接成功（本次无文本输出，思考模型所致，正文不受影响）' } }));
      } else if (e?.name === 'AbortError' || /abort/i.test(msg)) {
        // 超时被中止：多为推理模型/中转太慢，接口本身大概率可用
        setTestById((p) => ({ ...p, [ep.id]: { ok: false, msg: '超时（>60s，模型或中转响应太慢）；接口可能可用，正文用大上下文/换更快模型再试' } }));
      } else if (/localhost|127\.0\.0\.1/.test(ep.baseUrl || '') && /failed to fetch|load failed|networkerror|connection refused/i.test(msg)) {
        setTestById((p) => ({ ...p, [ep.id]: { ok: false, msg: '连不上本地 worker：先在 multiplayer-worker 跑 `npx wrangler dev`（Vertex 仅本地可用）' } }));
      } else {
        setTestById((p) => ({ ...p, [ep.id]: { ok: false, msg: msg.slice(0, 180) } }));
      }
    } finally { setTestingId(null); }
  }

  // 一键把接口「套进网关后端代理」：http 裸 IP / 无 CORS / 无 HTTPS 的中转，经 worker 服务端转发即可用（仿 SillyTavern 后端）。再点一次取消。
  // 用 gwProxyBase()：填了「本地网关地址」就走你本地 worker（你家 IP，可救 IP 锁定的中转），否则走云端。
  function toggleProxy(ep: ApiEndpoint) {
    if ((ep.baseUrl || '').includes('/api/gw/proxy')) {
      try { const orig = new URL(ep.baseUrl).searchParams.get('url'); if (orig) update(ep.id, { baseUrl: orig }); } catch { /* 解析失败就不动 */ }
    } else {
      update(ep.id, { baseUrl: `${gwProxyBase()}?url=${encodeURIComponent((ep.baseUrl || '').replace(/\/+$/, ''))}` });
    }
  }

  async function fetchModels(ep: { id: string; baseUrl: string; apiKey: string }) {
    if (!ep.baseUrl || !ep.apiKey) { setErrById((p) => ({ ...p, [ep.id]: '请先填写地址和 Key' })); return; }
    setLoadingId(ep.id); setErrById((p) => ({ ...p, [ep.id]: '' }));
    try {
      const res = await fetchWithProxy(...modelsFetchArgs(ep, desktop ? AbortSignal.timeout(60_000) : undefined));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const list = (json.data ?? json.models ?? []).map((m: any) => m.id ?? m.name ?? '').filter(Boolean).sort();
      setModels((p) => ({ ...p, [ep.id]: list }));
      if (list.length === 0) setErrById((p) => ({ ...p, [ep.id]: '该接口未返回模型列表' }));
    } catch (e: any) {
      const localDown = /localhost|127\.0\.0\.1/.test(ep.baseUrl || '') && /failed to fetch|load failed|networkerror|connection refused/i.test(String(e?.message || ''));
      setErrById((p) => ({ ...p, [ep.id]: localDown ? '连不上本地 worker：先在 multiplayer-worker 跑 `npx wrangler dev`（Vertex 仅本地可用）' : (e.message ?? '获取失败') }));
    } finally { setLoadingId(null); }
  }

  return (
    <section id="settings-api-library" className="api-library" aria-labelledby="api-library-heading">
      <div className="api-heading">
        <h2 id="api-library-heading">API 接口库</h2>
        <span className="api-count">已启用 {library.filter(ep => ep.enabled).length} / {library.length}</span>
        <button type="button" onClick={addAndOpen} className="api-button api-primary"><ApiIcon name="plus" />添加接口</button>
      </div>
      <p className="api-note">在各功能的 API 设置中选择「接口库快捷填入」即可复用。
        {desktop ? '密钥保存在本机。每次启动后首次直连新地址需确认，失败时不会自动改用云端代理。' : '密钥保存在本地浏览器。'}
      </p>

      <div className="api-list">
        {!library.length && (
          <div className="api-empty">
            <ApiIcon name="server" />
            <div><strong>还没有接口</strong><p>点击「添加接口」，填写接口地址、API Key 和模型 ID。</p></div>
          </div>
        )}
        {library.map((ep, i) => {
          const expanded = openId === ep.id;
          const protocol = ep.protocol === 'anthropic' ? 'Anthropic' : ep.protocol === 'gemini' ? 'Gemini' : 'OpenAI 兼容';
          const vertex = (ep.baseUrl || '').includes('/api/gw/vertex');
          const studio = (ep.baseUrl || '').includes('/api/gw/aistudio');
          return (
            <div key={ep.id} className="api-entry" data-open={expanded}>
              <div className="api-entry-head" ref={expanded ? expandedRow : null}>
                <button className="api-summary" type="button" aria-expanded={expanded}
                  onClick={() => setOpenId(expanded ? null : ep.id)}>
                  <ApiIcon name="chevron" />
                  <span className="api-summary-data">
                    <span className="api-summary-title">
                      <strong>{ep.name || '未命名'}</strong>
                      <span className="api-state" data-enabled={ep.enabled}>{ep.enabled ? '已启用' : '已禁用'}</span>
                    </span>
                    <span className="api-model">{protocol} · {ep.modelId || '未设模型'} · {(ep.baseUrl || '').split('?')[0] || '未设地址'}</span>
                  </span>
                </button>
                <div className="api-tools">
                  <button type="button" className="api-button" onClick={() => update(ep.id, { enabled: !ep.enabled })}>{ep.enabled ? '禁用' : '启用'}</button>
                  <button type="button" className="api-tool" title="上移接口" disabled={!i} onClick={() => move(ep.id, -1)}><ApiIcon name="arrow" /></button>
                  <button type="button" className="api-tool api-down" title="下移接口" disabled={i === library.length - 1} onClick={() => move(ep.id, 1)}><ApiIcon name="arrow" /></button>
                  <button type="button" className="api-tool api-danger" data-confirm={confirmDel === ep.id}
                    title={confirmDel === ep.id ? '确认删除接口' : '删除接口'}
                    onClick={() => { if (confirmDel === ep.id) { remove(ep.id); setConfirmDel(null); } else setConfirmDel(ep.id); }}
                    onBlur={() => setConfirmDel(null)}>
                    {confirmDel === ep.id ? '确认删' : <ApiIcon name="trash" />}
                  </button>
                </div>
              </div>
              {expanded && (
                <div className="api-editor">
                  <div className="api-pair">
                    <label className="api-field">名称
                      <input value={ep.name} onChange={(e) => update(ep.id, { name: e.target.value })} />
                    </label>
                    <label className="api-field">协议
                      <select value={ep.protocol ?? 'openai'} onChange={(e) => update(ep.id, { protocol: e.target.value as ApiEndpoint['protocol'] })}>
                        <option value="openai">OpenAI 兼容（中转 / 聚合站默认）</option>
                        <option value="anthropic">Anthropic 原生（api.anthropic.com 直连）</option>
                        <option value="gemini">Google Gemini 原生（generativelanguage.googleapis.com 直连）</option>
                      </select>
                    </label>
                  </div>
                  <div className="api-field">
                    <label className="api-field">接口地址
                      <input value={ep.baseUrl} onChange={(e) => update(ep.id, { baseUrl: e.target.value })}
                        placeholder={ep.protocol === 'anthropic' ? 'https://api.anthropic.com' : ep.protocol === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://api.openai.com/v1'} />
                    </label>
                    {!!(ep.baseUrl || '').trim() && <div className="api-note">实际请求 → <code>{chatUrlFor(ep)}</code></div>}
                    {(ep.protocol ?? 'openai') === 'openai' && (
                      <>
                        <p className="api-note">结尾加 # 可按原地址调用，跳过自动拼接 /chat/completions。</p>
                        {/^https?:\/\//i.test((ep.baseUrl || '').trim()) && !endsWithVersionSegment(ep.baseUrl) && (
                          <button type="button" className="api-link api-warning" onClick={() => update(ep.id, { baseUrl: normalizeApiBase(ep.baseUrl).base + '/v1' })}>
                            地址没有版本段，点击补上 /v1
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  <div className="api-field">
                    <span>API Key</span>
                    {vertex ? (
                      <>
                        <p className="api-note">线上填写 VERTEX_GATE 口令。本地可导入服务账号 JSON 或填写 base64。</p>
                        <div className="api-inline">
                          <input type="password" aria-label="API Key" autoComplete="off" value={ep.apiKey} onChange={(e) => update(ep.id, { apiKey: e.target.value })} placeholder="线上填口令 / 本地导入服务账号" />
                          {/(localhost|127\.0\.0\.1)/.test(ep.baseUrl || '') && (
                            <label className="api-button">
                              导入 JSON
                              <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) importVertexJson(ep.id, f); e.currentTarget.value = ''; }} />
                            </label>
                          )}
                        </div>
                        {vImport[ep.id] && <p role="status" className="api-result" data-ok={vImport[ep.id]?.ok}>{vImport[ep.id]?.msg}</p>}
                      </>
                    ) : (
                      <>
                        <p className="api-note">{studio ? '每行一个，网关自动轮换，遇到限额时切换。' : '每行一个。遇到 401、403 或 429 时自动轮换，触发 429 的 Key 冷却 60 秒。'}</p>
                        <ApiKeyEditor value={ep.apiKey} onChange={(v) => update(ep.id, { apiKey: v })} />
                      </>
                    )}
                  </div>
                  <div className="api-field">
                    <span>模型 ID</span>
                    <div className="api-inline">
                      {(models[ep.id]?.length ?? 0) > 0 ? (
                        <select aria-label="模型 ID" value={ep.modelId} onChange={(e) => update(ep.id, { modelId: e.target.value })}>
                          {!models[ep.id].includes(ep.modelId) && ep.modelId && <option value={ep.modelId}>{ep.modelId}（当前）</option>}
                          {models[ep.id].map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      ) : (
                        <input aria-label="模型 ID" value={ep.modelId} onChange={(e) => update(ep.id, { modelId: e.target.value })} placeholder="gpt-4o / gemini-..." />
                      )}
                      <button type="button" className="api-button" onClick={() => fetchModels(ep)} disabled={loadingId === ep.id}>
                        {loadingId === ep.id ? '获取中…' : '刷新模型'}
                      </button>
                    </div>
                    {errById[ep.id] && <p className="api-result" data-ok="false" role="alert">{errById[ep.id]}</p>}
                  </div>
                  <div className="api-params">
                    <label className="api-field">温度<input type="number" step={0.05} min={0} max={2} value={ep.temperature} onChange={(e) => update(ep.id, { temperature: parseFloat(e.target.value) || 0 })} /></label>
                    <label className="api-field">Top-P<input type="number" step={0.05} min={0} max={1} value={ep.topP} onChange={(e) => update(ep.id, { topP: parseFloat(e.target.value) || 0 })} /></label>
                    <label className="api-field">Max Tokens<input type="number" step={128} min={128} value={ep.maxTokens} onChange={(e) => update(ep.id, { maxTokens: parseInt(e.target.value) || 512 })} /></label>
                    <label className="api-field">思考强度
                      <select value={ep.reasoningEffort ?? ''} onChange={(e) => update(ep.id, { reasoningEffort: (e.target.value || undefined) as ApiEndpoint['reasoningEffort'] })}>
                        <option value="">不发送（默认）</option>
                        <option value="none">关闭思考（none）</option>
                        <option value="low">低（low）</option>
                        <option value="medium">中（medium）</option>
                        <option value="high">高（high）</option>
                        <option value="max">最大（max）</option>
                      </select>
                    </label>
                  </div>
                  <p className="api-note">思考强度依模型而定。启用适配后，Gemini 3.8 Flash 的最低档为低，最高档为高。DeepSeek 官方接口支持关闭思考。</p>
                  <details className="api-omit">
                    <summary>请求参数排除{(ep.omitParams?.length ?? 0) > 0 ? `（已排除 ${ep.omitParams?.length} 项）` : ''}</summary>
                    <p className="api-note">部分接口不接受某些采样参数，勾选后请求中会省略对应参数。</p>
                    <div className="api-actions">
                      {OMITTABLE_PARAMS.map((k) => (
                        <label key={k} className="api-check">
                          <input type="checkbox" checked={(ep.omitParams ?? []).includes(k)}
                            onChange={(e) => { const cur = ep.omitParams ?? []; update(ep.id, { omitParams: e.target.checked ? [...cur, k] : cur.filter((x) => x !== k) }); }} />
                          {k}
                        </label>
                      ))}
                    </div>
                  </details>
                  <div className="api-actions">
                    <button type="button" onClick={() => testEndpoint(ep)} disabled={testingId === ep.id} className="api-button api-primary">
                      <ApiIcon name="pulse" />{testingId === ep.id ? '测试中…' : '测试连接'}
                    </button>
                    {!studio && !vertex && (
                      <button type="button" onClick={() => toggleProxy(ep)} title="通过网关转发模型请求，代理会收到请求内容及密钥" className="api-button">
                        {(ep.baseUrl || '').includes('/api/gw/proxy') ? '取消代理' : desktop && !gwUrl.trim() ? '经云端代理' : '经网关代理'}
                      </button>
                    )}
                    <p className="api-note">测试会发送一条短消息，可能消耗生成次数。</p>
                  </div>
                  {testById[ep.id] && <p className="api-result" role="status" data-ok={testById[ep.id]?.ok}>
                    {testById[ep.id]?.ok ? '连接成功 · ' : '测试失败 · '}{testById[ep.id]?.msg}
                  </p>}
                </div>
              )}
            </div>
          );
        })}
        <div className="api-gateway-fill">
          <button type="button" className="api-link" onClick={() => { addGw(); setGwHint(true); }} title="添加 AI Studio 和 Vertex 两条网关接口">
            <ApiIcon name="plus" />一键填入 AI Studio / Vertex 网关
          </button>
          {gwHint && (
            <div className="api-note" role="status">
              <p>已加入两条接口。在 AI Studio 中填入密钥并刷新模型。</p>
              <p>Vertex 可在本地填入服务账号，或在云端配置 VERTEX_SA_JSON 与 VERTEX_GATE 后填入口令。</p>
            </div>
          )}
        </div>
      </div>
      <details id="settings-api-profiles" className="api-extra">
        <summary>
          <ApiIcon name="route" />
          <span><strong>路由方案</strong><small>为不同玩法保存、切换整套接口路由</small></span>
          <span className="api-count">{routeProfiles?.length ?? 0} 套</span>
          <ApiIcon name="chevron" />
        </summary>
        <div className="api-extra-body">
          <div className="api-actions">
            <input aria-label="方案名" value={profName} onChange={(e) => setProfName(e.target.value)} placeholder="方案名（如日常探索）" />
            <label className="api-check" title="保存和应用方案时同步切换正文预设">
              <input type="checkbox" checked={profWithPreset} onChange={(e) => setProfWithPreset(e.target.checked)} />联动正文预设
            </label>
            <button type="button" className="api-button api-primary" onClick={() => { saveProfile(profName, profWithPreset); setProfName(''); setProfMsg('已保存当前路由方案'); }}>
              存当前路由
            </button>
          </div>
          {(routeProfiles ?? []).length > 0 && (
            <div className="api-inline">
              <select aria-label="选择方案" value={profSel} onChange={(e) => setProfSel(e.target.value)}>
                <option value="">选择方案…</option>
                {(routeProfiles ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}{(p.presetId !== undefined || p.presetName !== undefined) ? '（联动预设）' : ''}</option>)}
              </select>
              <button type="button" className="api-button" disabled={!profSel} onClick={() => { applyProfile(profSel); setProfMsg('已切换整套接口路由'); }}>应用</button>
              <button type="button" title="删除方案" className="api-tool api-danger" disabled={!profSel} onClick={() => { deleteProfile(profSel); setProfSel(''); setProfMsg('已删除方案'); }}><ApiIcon name="trash" /></button>
            </div>
          )}
          {profMsg && <p role="status" className="api-result">{profMsg}</p>}
        </div>
      </details>

      <details id="settings-api-gateway" className="api-extra">
        <summary>
          <ApiIcon name="gateway" />
          <span><strong>本地网关地址</strong><small>为需要代理的接口指定本地转发地址</small></span>
          <span className="api-count">{gwUrl.trim() ? '已填写' : '选填'}</span>
          <ApiIcon name="chevron" />
        </summary>
        <div className="api-extra-body">
          <p className="api-note">{desktop ? '仅在接口启用代理时使用。' : '网页直连失败时会尝试代理转发。'}代理会收到请求内容和密钥。</p>
          <div className="api-inline">
            <input aria-label="本地网关地址" value={gwUrl}
              onChange={(e) => { const v = e.target.value; setGwUrl(v); setGwTest(null); try { v.trim() ? localStorage.setItem('drpg-gateway-url', v.trim()) : localStorage.removeItem('drpg-gateway-url'); } catch { /* ignore */ } }}
              placeholder="http://localhost:8787" />
            <button type="button" className="api-button" onClick={() => void testLocalGateway()} disabled={gwTesting || !gwUrl.trim()}>
              {gwTesting ? '测试中…' : '测试连通'}
            </button>
          </div>
          {gwTest && <p role="status" className="api-result" data-ok={gwTest.ok}>{gwTest.msg}</p>}
          {!desktop && (
            <>
              <ol className="api-note">
                <li>在电脑上安装 <a href="https://nodejs.org/" target="_blank" rel="noopener noreferrer">Node.js</a>，下载启动器，将两个文件放进同一文件夹。</li>
                <li>双击 <code>启动本地网关.bat</code>，保持窗口开启。也可使用仓库中 <code>tools/local-gateway/</code> 下的同名文件。</li>
                <li>填入 <code>http://localhost:8787</code>，点击「测试连通」。手机与电脑连接同一 Wi-Fi，使用电脑的局域网 IP。部分浏览器会拦截局域网 HTTP 请求。</li>
              </ol>
              <p className="api-note">网页自动转发时，若地址留空或本地网关不可用，可能改用云端网关。</p>
              <button type="button" className="api-button" onClick={() => { downloadTextFile('local-gateway.mjs', localGatewaySrc); setTimeout(() => downloadTextFile('启动本地网关.bat', localGatewayBat), 250); }}
                title="若浏览器询问是否下载多个文件，请允许">下载启动器（脚本+.bat）</button>
            </>
          )}
        </div>
      </details>
      <div className="api-audit"><ApiSlotAudit /></div>
    </section>
  );
}

/* API 请求节流：缓解中转站 429（请求过于频繁）*/
function ApiThrottleSection() {
  const th = useSettings((s) => s.apiThrottle);
  const setTh = useSettings((s) => s.setApiThrottle);
  const numRow = (label: string, key: 'maxConcurrent' | 'minGapMs', hint: string, min: number, fallback: number) => (
    <label className="flex items-center justify-between gap-2 text-sm text-dim">
      <span>{label}<span className="text-dim/40 ml-1 text-[12px]">{hint}</span></span>
      <input type="number" min={min} value={th?.[key] ?? fallback}
        onChange={e => {
          const value = Math.max(min, Number(e.target.value) || min);
          setTh({ [key]: value });
          if (isDesktop() && key === 'maxConcurrent') backgroundQueue.setMaxConcurrent(value);
        }}
        className="w-24 bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god text-right" />
    </label>
  );
  return (
    <div className="space-y-3">
      <SectionTitle title="API 请求节流（缓解 429）" desc="每回合正文后会并发触发多个演化阶段，若都打向同一中转站易触发 429（请求过于频繁）。下面限制全局并发与最小间隔来削峰。中转站限流严→调小并发 / 调大间隔；接口快→可放宽。仅作用于各演化/记忆/频道阶段，不影响主正文流式生成。" />
      <div className="rounded-lg border border-edge bg-panel px-3 py-2.5 space-y-2">
        {numRow('最大并发请求数', 'maxConcurrent', '（同时在飞的请求上限，建议 2~4）', 1, 3)}
        {numRow('请求最小间隔(ms)', 'minGapMs', '（两次请求开始的最小间隔；429 多就调大，如 500~1500）', 0, 250)}
      </div>
    </div>
  );
}

/* 演化调度：每个演化阶段 每N回合调用一次 + 读取最近N回合正文 */
const SCHED_PHASES: { key: string; label: string }[] = [
  { key: 'item', label: '物品演化' },
  { key: 'player', label: '主角演化' },
  { key: 'npc', label: 'NPC 演化' },
  { key: 'pet', label: '宠物演化' },
  { key: 'faction', label: '势力演化' },
  { key: 'territory', label: '领地演化' },
  { key: 'team', label: '冒险团演化' },
  { key: 'cosmos', label: '万族演化' },
  { key: 'subprof', label: '副职业演化' },
  { key: 'misc', label: '杂项演化' },
];
function PhaseSchedSection(variableMode: VariableModeSettingsProps) {
  const sched = useSettings((s) => s.phaseSched);
  const setSched = useSettings((s) => s.setPhaseSched);
  const smart = useSettings(s => s.smartEvolution);
  const setSmart = useSettings(s => s.setSmartEvolution);
  const limit = useSettings(s => s.evolutionCallLimit);
  const setLimit = useSettings(s => s.setEvolutionCallLimit);
  return (
    <div className="pref-stack">
      <MvuSettings {...variableMode} />
      <section className="pref-card">
        <PreferenceSwitch title="按本轮剧情安排演化" checked={smart} onChange={() => setSmart(!smart)}
          desc="优先核对已有结算，按变化更新主角、物品、宠物和任务。NPC 演化同时核对登退场和人物变化。战斗、联机、跨轮读取或信号不明时按常规处理。"/>
      </section>
      <section className="pref-card pref-history">
        <h3>每回合自动演化上限</h3>
        <p>主角、物品、NPC 和宠物共用额度。每发起一个模型任务用一次。</p>
        <div className="pref-history-controls">
          <div role="group" aria-label="自动演化常用上限">
            {[2, 4, 6, 0].map(n => <button key={n} type="button" aria-pressed={limit === n}
              onClick={() => setLimit(n)}>{n ? n + ' 次' : '不限'}</button>)}
          </div>
          <label>自定义<input type="number" aria-label="自动演化调用上限" min={0} max={99} inputMode="numeric"
            value={limit} onFocus={e => e.target.select()} onChange={e => setLimit(Number(e.target.value))}/>次</label>
        </div>
        <p role="status">{limit ? '达到上限后，剩余请求会跳过并提示核对。已结算的变化保留，手动重算不占额度。' : '当前不限次数。设为 0 可恢复不限。'}</p>
        <p>正文、其他模块与接口重试不计入。可在「回合洞察」查看本轮用量。</p>
      </section>
      <section className="pref-card pref-schedule">
        <h3>调用频率与读取范围</h3>
        <p>每隔几回合调用一次，单次读取多少回合的正文？两项都填 3，表示每 3 回合调用一次，读取最近 3 回合。</p>
        <div className="pref-frequencies">
          <div><span>演化阶段</span><span>每几回合</span><span>读几回合</span></div>
          {SCHED_PHASES.map(({ key, label }) => (
            <div key={key}>
              <span>{label}</span>
              {(['every','read'] as const).map(field => (
                <input key={field} type="number" inputMode="numeric" min={1} step={1}
                  aria-label={label + (field === 'every' ? '调用间隔' : '读取回合数')}
                  value={sched?.[key]?.[field] ?? 1} onFocus={e => e.target.select()}
                  onChange={e => setSched(key, { [field]: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
              ))}
            </div>
          ))}
        </div>
        <p>各演化页也设有频率时，按较长的间隔执行。例如 2 和 3 按 3 回合执行。增大间隔可以减少调用次数，增加读取回合数会消耗更多上下文。</p>
      </section>
    </div>
  );
}
function GeneralSettingsSection({ tab, variableMode }: { tab: GeneralTab; variableMode: VariableModeSettingsProps }) {
  switch (tab) {
    case 'api': return <div className="space-y-7"><ApiLibrarySection /><ApiThrottleSection /></div>;
    case 'schedule': return <PhaseSchedSection {...variableMode} />;
    case 'advance': return <AdvancePreferences />;
    case 'opening': return <OpeningPreferences />;
    case 'chat': return <ChatPreferences />;
  }
}

function ChatPreferences() {
  const historyLimit    = useSettings((s) => s.historyLimit);
  const setHistoryLimit = useSettings((s) => s.setHistoryLimit);
  const disableEnterSend    = useSettings((s) => s.disableEnterSend);
  const setDisableEnterSend = useSettings((s) => s.setDisableEnterSend);
  const showNewlineButton    = useSettings((s) => s.showNewlineButton);
  const setShowNewlineButton = useSettings((s) => s.setShowNewlineButton);
  const weatherFx            = useSettings((s) => s.weatherFx);
  const setWeatherFx         = useSettings((s) => s.setWeatherFx);
  const [input, setInput] = useState(String(historyLimit));

  function commit(val: string) {
    const n = parseInt(val);
    setHistoryLimit(isNaN(n) ? 0 : n);
    setInput(String(isNaN(n) ? 0 : Math.max(0, n)));
  }
  return <div className="pref-stack">
    <section className="pref-card pref-history">
      <h3>历史楼层限制</h3>
      <p>聊天默认显示最近的楼层，正文 API 也按这个范围读取。较早的消息仍能搜索和翻阅。</p>
      <div className="pref-history-controls">
        <div role="group" aria-label="常用楼层数">
          {[3, 10, 20, 0].map(n => <button key={n} type="button" aria-pressed={historyLimit === n}
            onClick={() => commit(String(n))}>{n ? n + ' 楼' : '不限'}</button>)}
        </div>
        <label>自定义<input type="number" aria-label="历史楼层限制" min={0} inputMode="numeric" step={1} value={input}
          onChange={e => setInput(e.target.value)} onBlur={e => commit(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') commit(input); }}/>楼</label>
      </div>
      <p role="status">{historyLimit
        ? historyLimit === 10 ? '轻装长跑模式 · 只读取最近 10 楼，总结和索引可在「剧情记忆」中配置。' : '当前使用最近 ' + historyLimit + ' 楼。调小数值可以减少发送的上下文。'
        : '当前聊天不限楼层。正文仍受输入预算和剧情记忆设置影响。'}</p>
    </section>
    <section className="pref-card">
      <h3>输入行为</h3>
      <PreferenceSwitch title="禁用回车发送" desc="回车只换行，点发送按钮发出消息。"
        checked={disableEnterSend} onChange={() => setDisableEnterSend(!disableEnterSend)}/>
      <PreferenceSwitch title="显示换行键" desc="键盘也可以用 Shift + Enter 换行。"
        checked={showNewlineButton} onChange={() => setShowNewlineButton(!showNewlineButton)}/>
    </section>
    <section className="pref-card">
      <h3>界面显示</h3>
      <PreferenceSwitch title="顶栏天气特效（天启）" desc="按任务世界的天气显示雨雪、日光或雾气。关闭可减少动画。"
        checked={weatherFx} onChange={() => setWeatherFx(!weatherFx)}/>
    </section>
  </div>;
}

function SoundSettings() {
  const audio = useSettings(s => s.audio);
  const setAudio = useSettings(s => s.setAudio);
  return <div className="pref-stack">
    <section className="pref-card">
      <PreferenceSwitch title="游戏音效" desc="控制战斗、检定、消息提示、环境音和背景音乐。"
        checked={audio.enabled} onChange={() => setAudio({ enabled: !audio.enabled })}/>
    </section>
    <section className="pref-card pref-mixer">
      {([['volume', '总音量', null], ['ambientVolume', '环境音', 'ambient'], ['musicVolume', '背景音乐', 'music']] as const)
        .map(([volume, title, flag]) => {
          const value = Math.round(audio[volume] * 100);
          return <div key={volume} className="pref-channel">
            {flag ? <PreferenceSwitch title={title} checked={audio[flag]} onChange={() => setAudio({ [flag]: !audio[flag] })}/>
              : <h3>{title}</h3>}
            <div><input aria-label={title + '百分比'} type="range" min={0} max={100} value={value}
              disabled={!audio.enabled || (flag !== null && !audio[flag])}
              onChange={e => setAudio({ [volume]: Number(e.target.value) / 100 })}/>
              <output>{value}%</output>
            </div>
          </div>;
        })}
      {audio.music && <PreferenceSwitch title="随机播放" checked={audio.musicShuffle}
        onChange={() => setAudio({ musicShuffle: !audio.musicShuffle })}/>}
    </section>
  </div>;
}

function AdvancePreferences() {
  const advancePresets       = useSettings((s) => s.advancePresets);
  const advanceSelected      = useSettings((s) => s.advanceSelected);
  const autoAdvance          = useSettings((s) => s.autoAdvance);
  const setAdvancePresets    = useSettings((s) => s.setAdvancePresets);
  const setAdvanceSelected   = useSettings((s) => s.setAdvanceSelected);
  const setAutoAdvance       = useSettings((s) => s.setAutoAdvance);
  return (
    <div className="pref-stack">
      <div className="pref-card pref-advance space-y-3">
        <h3>推进语与循环次数</h3>
        <p>输入框旁的 ⏩ 会推进一拍，🔁 会按下方次数和间隔连续推进。手动发送消息可以停止循环。</p>

        {/* 推进语预设 */}
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-300">推进语预设</span>
            <button onClick={() => setAdvancePresets([...(advancePresets ?? []), { name: '新预设', text: '' }])}
              className="text-[11px] px-2 py-0.5 rounded border border-god/40 text-god hover:bg-god/10">+ 加一条</button>
            <button onClick={() => { setAdvancePresets(ADVANCE_PRESET_BUILTINS.map((p) => ({ ...p }))); setAdvanceSelected(0); }}
              className="text-[11px] px-2 py-0.5 rounded border border-edge text-dim hover:text-god hover:border-god/40">↺ 载入内置</button>
            {(!advancePresets || advancePresets.length === 0) && <span className="text-[11px] text-dim/60">未添加预设时使用内置推进语。</span>}
          </div>
          {(advancePresets ?? []).map((p, i) => (
            <div key={i} className="flex gap-2 items-start border border-edge rounded p-2 bg-panel2/40">
              <input type="radio" name="advSel" checked={advanceSelected === i} onChange={() => setAdvanceSelected(i)}
                className="mt-2 accent-god shrink-0" title="设为 ⏩/🔁 使用的推进语" />
              <div className="flex-1 space-y-1 min-w-0">
                <input value={p.name} onChange={(e) => setAdvancePresets((advancePresets ?? []).map((x, idx) => idx === i ? { ...x, name: e.target.value } : x))}
                  placeholder="预设名" className="w-full bg-panel2 border border-edge rounded px-2 py-1 text-sm text-slate-200 outline-none focus:border-god/50" />
                <textarea value={p.text} onChange={(e) => setAdvancePresets((advancePresets ?? []).map((x, idx) => idx === i ? { ...x, text: e.target.value } : x))}
                  rows={2} placeholder="推进语（作为 OOC 指令随本回合发给正文 AI）"
                  className="w-full bg-panel2 border border-edge rounded px-2 py-1 text-sm text-slate-200 outline-none focus:border-god/50 resize-y" />
              </div>
              <button onClick={() => { setAdvancePresets((advancePresets ?? []).filter((_, idx) => idx !== i)); if (advanceSelected >= i && advanceSelected > 0) setAdvanceSelected(advanceSelected - 1); }}
                className="text-blood/70 hover:text-blood px-1 pt-1.5 shrink-0" title="删除">✕</button>
            </div>
          ))}
        </div>

        {/* 自动推进参数 */}
        <div className="flex items-center gap-4 flex-wrap text-sm text-dim border-t border-edge/60 pt-3">
          <span className="text-xs font-semibold text-slate-300">循环自动推进</span>
          <label className="flex items-center gap-1.5">连推
            <input type="number" min={1} value={autoAdvance?.maxLoops ?? 3}
              onChange={(e) => setAutoAdvance({ maxLoops: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
              className="w-16 bg-panel2 border border-edge rounded px-1.5 py-0.5 text-center text-slate-200 outline-none focus:border-god/50" /> 拍</label>
          <label className="flex items-center gap-1.5">每拍间隔
            <input type="number" min={0} step={100} value={autoAdvance?.delayMs ?? 1500}
              onChange={(e) => setAutoAdvance({ delayMs: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
              className="w-20 bg-panel2 border border-edge rounded px-1.5 py-0.5 text-center text-slate-200 outline-none focus:border-god/50" /> ms</label>
        </div>
      </div>
    </div>
  );
}

function OpeningPreferences() {
  const customOpening    = useSettings((s) => s.customOpening);
  const setCustomOpening = useSettings((s) => s.setCustomOpening);
  return (
    <div className="pref-stack">
      <div className="pref-card pref-opening">
        <h3>自定义开场白</h3>
        <p>创角确认后自动发送这条消息。留空时使用内置开场白。</p>
        <textarea
          aria-label="自定义开场白" value={customOpening}
          onChange={(e) => setCustomOpening(e.target.value)}
          rows={6}
          placeholder={'留空＝使用内置默认开场白（会自动结合姓名/年龄/性格/职业/乐园/天赋/属性，并给主角约一小时熟悉环境的时间）。\n\n示例：\n（角色导入）我是${name}，${age}岁的${prevProfession}，性格${personality}。初入${paradise}，天赋「${talentName}」（${talentEffect}）。请先给我一小时熟悉环境，再缓缓展开剧情。'}
          className="w-full bg-void border border-edge rounded px-3 py-2 text-[14px] text-slate-200 outline-none focus:border-god/50 leading-relaxed resize-y font-mono"
        />
        <div className="flex flex-wrap items-center gap-3 justify-between">
          <span>{customOpening.trim() ? '已启用自定义开场白' : '使用内置默认开场白'}</span>
          {customOpening.trim() && <button type="button" onClick={() => setCustomOpening('')}>恢复默认</button>}
        </div>
        <details>
          <summary>可用占位符</summary>
          <p>发送时按创角资料替换，中英文名均可，如 <code>{'${name}'}</code>。未识别的占位符会原样保留。</p>
          {[
            ['角色', '主角名 年龄 性格 性格描述 入园前职业 乐园 难度 性别 种族 种族详情 外观 契约者ID'],
            ['天赋', '天赋全文 天赋名 天赋效果 天赋评级 天赋类型 天赋等级 天赋来源 天赋属性加成 天赋描述'],
            ['属性', '六维 力 敏 体 智 魅 幸'],
          ].map(([name, tokens]) => <div key={name}><b>{name}</b>
            {tokens.split(' ').map(t => <code key={t}>{'${' + t + '}'}</code>)}
          </div>)}
        </details>
      </div>
    </div>
  );
}

/* ─── 界面外观：正文阅读区字体排版（字号/字间距/行距），写入 settings.reading，正文楼层与此处预览共用 .narrative-content + CSS 变量 ─── */
const READ_FONT_SIZES    = [{ label: '小', v: 15 }, { label: '标准', v: 17 }, { label: '大', v: 19 }, { label: '特大', v: 22 }];
const READ_LETTER_SPACES = [{ label: '标准', v: 0 }, { label: '适中', v: 0.5 }, { label: '宽松', v: 1 }, { label: '超宽', v: 2 }];
const READ_LINE_HEIGHTS  = [{ label: '紧凑', v: 1.6 }, { label: '标准', v: 1.8 }, { label: '宽松', v: 2.1 }, { label: '超宽', v: 2.4 }];
const READ_PARA_SPACES   = [{ label: '紧凑', v: 0.1 }, { label: '标准', v: 0.45 }, { label: '宽松', v: 0.8 }, { label: '超宽', v: 1.2 }];

const APPEARANCE_TABS = [
  ['theme', '主题'], ['reading', '阅读'], ['layout', '布局'], ['language', '语言'], ['advanced', '进阶'],
] as const;
type AppearanceTab = typeof APPEARANCE_TABS[number][0];

function ReadingOptionRow({ title, opts, cur, onPick, fmt }: {
  title: string; opts: { label: string; v: number }[]; cur: number; onPick: (v: number) => void; fmt: (v: number) => string;
}) {
  return (
    <div className="aps-type-row" role="group" aria-label={title}>
      <span>{title}</span>
      <div className="aps-options">
        {opts.map((o) => (
          <button type="button" key={o.v} onClick={() => onPick(o.v)} aria-pressed={cur === o.v}>
            <span>{o.label}</span>
            <small>{fmt(o.v)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function AppearanceSwitch({ title, desc, checked, onChange, disabled }: {
  title: string; desc?: React.ReactNode; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean;
}) {
  return (
    <label className="aps-switch">
      <span>{title}{desc && <small>{desc}</small>}</span>
      <input type="checkbox" aria-label={title} checked={checked} disabled={disabled}
        onChange={e => onChange(e.currentTarget.checked)} />
    </label>
  );
}

const APPEARANCE_TINTS = [
  { key: 'classic', label: '经典', sw: '#bad7f2', desc: '保留原始色调' },
  { key: 'eyecare', label: '柔光护眼', sw: '#f4efe6', desc: '暖白高光，弱化光晕' },
  { key: 'warm', label: '夜读暖光', sw: '#f2c68a', desc: '偏暖的夜间色调' },
] as const;

function AppearanceSettingsSection({ tab, setTab }: { tab: AppearanceTab; setTab(tab: AppearanceTab): void }) {
  const reading    = useSettings((s) => s.reading);
  const setReading = useSettings((s) => s.setReading);
  const storyStrip    = useSettings((s) => s.storyStrip);
  const setStoryStrip = useSettings((s) => s.setStoryStrip);
  const appearance    = useSettings((s) => s.appearance);
  const setAppearance = useSettings((s) => s.setAppearance);
  const uiVignette    = useSettings((s) => s.uiVignette);
  const setUiVignette = useSettings((s) => s.setUiVignette);
  const uiUnify    = useSettings((s) => s.uiUnify);
  const setUiUnify = useSettings((s) => s.setUiUnify);
  const navGrouped    = useSettings((s) => s.navGrouped);
  const setNavGrouped = useSettings((s) => s.setNavGrouped);
  const navCollapsedRaw = useSettings((s) => s.navCollapsed);
  const navCollapsed  = Array.isArray(navCollapsedRaw) ? navCollapsedRaw : [];   // 老存档无此字段
  const setNavCollapsed = useSettings((s) => s.setNavCollapsed);
  const holoCardFx    = useSettings((s) => s.holoCardFx);
  const setHoloCardFx = useSettings((s) => s.setHoloCardFx);
  const uiTheme    = useSettings((s) => s.uiTheme);
  const setUiTheme = useSettings((s) => s.setUiTheme);
  const customCss    = useSettings((s) => s.customCss);
  const setCustomCss = useSettings((s) => s.setCustomCss);
  const renderVars    = useSettings((s) => s.renderVars);
  const setRenderVars = useSettings((s) => s.setRenderVars);
  const renderHtmlSandbox    = useSettings((s) => s.renderHtmlSandbox);
  const setRenderHtmlSandbox = useSettings((s) => s.setRenderHtmlSandbox);
  const htmlExternalMedia    = useSettings((s) => s.htmlExternalMedia);
  const setHtmlExternalMedia = useSettings((s) => s.setHtmlExternalMedia);
  const language    = useSettings((s) => s.language);
  const setLanguage = useSettings((s) => s.setLanguage);
  const autoTranslateOnline    = useSettings((s) => s.autoTranslateOnline);
  const setAutoTranslateOnline = useSettings((s) => s.setAutoTranslateOnline);
  const autoTranslateEngine    = useSettings((s) => s.autoTranslateEngine);
  const setAutoTranslateEngine = useSettings((s) => s.setAutoTranslateEngine);
  const autoTranslateManual    = useSettings((s) => s.autoTranslateManual);
  const setAutoTranslateManual = useSettings((s) => s.setAutoTranslateManual);
  const setUserGlossary        = useSettings((s) => s.setUserGlossary);
  const evolveOutputLang       = useSettings((s) => s.evolveOutputLang);
  const setEvolveOutputLang    = useSettings((s) => s.setEvolveOutputLang);
  const ff = reading.fontFamily || 'default';
  // 导入 ST 主题 .json（取 custom_css + 颜色字段→--SmartTheme* 覆盖块）或纯 .css 文件 → 填进自定义 CSS
  const importThemeFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';   // 允许重复选同一文件
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      let css = raw;
      if (/\.json$/i.test(f.name) || raw.trim().startsWith('{')) {
        try {
          const j = JSON.parse(raw) as Record<string, unknown>;
          const themeCss = String((j.custom_css ?? j.customCSS ?? '') || '');
          const MAP: [string, string][] = [
            ['main_text_color', '--SmartThemeBodyColor'],
            ['italics_text_color', '--SmartThemeEmColor'],
            ['underline_text_color', '--SmartThemeUnderlineColor'],
            ['quote_text_color', '--SmartThemeQuoteColor'],
            ['blur_tint_color', '--SmartThemeBlurTintColor'],
            ['chat_tint_color', '--SmartThemeChatTintColor'],
            ['user_mes_blur_tint_color', '--SmartThemeUserMesBlurTintColor'],
            ['bot_mes_blur_tint_color', '--SmartThemeBotMesBlurTintColor'],
            ['shadow_color', '--SmartThemeShadowColor'],
            ['border_color', '--SmartThemeBorderColor'],
          ];
          const vars = MAP.filter(([k]) => typeof j[k] === 'string' && j[k]).map(([k, v]) => `  ${v}: ${String(j[k])};`);
          css = (vars.length ? `/* ${String(j.name || f.name)} · ST 主题颜色变量 */\n:root{\n${vars.join('\n')}\n}\n\n` : '') + themeCss;
          if (!css.trim()) { alert('这个 JSON 里没有 custom_css / 颜色字段——不是 SillyTavern 主题文件？'); return; }
        } catch { alert('JSON 解析失败：不是合法的 ST 主题文件'); return; }
      }
      setCustomCss({ text: css, enabled: true });
    };
    reader.readAsText(f);
  };
  const currentLabel = themeLabel(uiTheme);
  const readingControls = (
    <div className="aps-card">
      <h3>正文字体</h3>
      <div className="aps-options aps-fonts">
        {(['default', 'kai', 'song'] as const).map((k) => (
          <button type="button" key={k} onClick={() => setReading({ fontFamily: k })} aria-pressed={ff === k}
            title={READING_FONTS[k].desc}>
            <span style={{ fontFamily: readingFontStack(k) }} aria-hidden="true">永恒契约</span>
            <small>{READING_FONTS[k].label}</small>
          </button>
        ))}
      </div>
      <ReadingOptionRow title="字体大小" opts={READ_FONT_SIZES} cur={reading.fontSize} onPick={(v) => setReading({ fontSize: v })} fmt={(v) => `${v}px`} />
      <ReadingOptionRow title="字间距" opts={READ_LETTER_SPACES} cur={reading.letterSpacing} onPick={(v) => setReading({ letterSpacing: v })} fmt={(v) => `${v}px`} />
      <ReadingOptionRow title="行间距" opts={READ_LINE_HEIGHTS} cur={reading.lineHeight} onPick={(v) => setReading({ lineHeight: v })} fmt={(v) => `${v}×`} />
      <ReadingOptionRow title="段落间距" opts={READ_PARA_SPACES} cur={reading.paraSpacing ?? 0.45} onPick={(v) => setReading({ paraSpacing: v })} fmt={(v) => `${v}em`} />
    </div>
  );
  return (
    <div className="aps" data-section={tab}>
      <div className="aps-tabs" role="group" aria-label="外观设置分类">
        {APPEARANCE_TABS.map(([key, name]) => (
          <button key={key} type="button" id={`appearance-${key}`}
            aria-pressed={tab === key} onClick={() => setTab(key)}>{name}</button>
        ))}
      </div>

      {(tab === 'theme' || tab === 'reading') && (
        <div className="aps-grid aps-workspace">
          <div className="aps-stack aps-controls">
            {tab === 'theme' ? (
              <>
                <ParadisePalette theme={uiTheme} choose={setUiTheme} />
                <div className="aps-card">
                  <h3>主题配色</h3>
                  <div className="aps-palette">
                    {UI_THEMES.map(t => (
                      <button key={t.key} type="button" title={t.desc} aria-pressed={uiTheme === t.key}
                        onClick={() => setUiTheme(t.key)}>
                        <span className="aps-swatch" aria-hidden="true" style={{
                          backgroundColor: t.swatch.bg, color: t.swatch.ink,
                          '--sample-accent': t.swatch.accent, '--sample-panel': t.swatch.panel,
                        } as React.CSSProperties}>
                          <b>永</b>Aa<i />
                        </span>
                        <span className="aps-swatch-name">{t.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="aps-card">
                  <h3>护眼色调</h3>
                  <div className="aps-options aps-tints">
                    {APPEARANCE_TINTS.map(o => (
                      <button type="button" key={o.key} onClick={() => setAppearance(o.key)}
                        aria-pressed={appearance === o.key} title={o.desc}>
                        <i style={{ backgroundColor: o.sw }} />{o.label}
                      </button>
                    ))}
                  </div>
                  <AppearanceSwitch title="背景暗角" desc="压暗画面四周，让视线集中在正文。"
                    checked={uiVignette} onChange={setUiVignette} />
                </div>
              </>
            ) : (
              <>
                {readingControls}
                <div className="aps-card">
                  <h3>对话 / 心理美化</h3>
                  <AppearanceSwitch title="对话高亮" desc="用主题强调色标出引号内的对白。"
                    checked={reading.dialogueHl !== false} onChange={dialogueHl => setReading({ dialogueHl })} />
                  <AppearanceSwitch title="心理 · 旁白弱化" desc="调暗心声与括号内的旁白，隐去心声前后的星号。"
                    checked={reading.innerDim !== false} onChange={innerDim => setReading({ innerDim })} />
                </div>
                <div className="aps-card">
                  <h3>关键词悬浮图鉴</h3>
                  <AppearanceSwitch title="名词悬浮卡" desc="悬停或点按带下划线的名称，查看本档人物、物品、能力与世界资料。每楼只标首次出现。"
                    checked={reading.codexHl !== false} onChange={codexHl => setReading({ codexHl })} />
                  <AppearanceSwitch title="并入原著设定（世界档案 + 轮回 wiki）"
                    desc="含原著剧透。首次开启会加载约 2 MB 的人物库。同名时优先显示本档内容。"
                    disabled={reading.codexHl === false} checked={reading.codexWiki === true}
                    onChange={codexWiki => setReading({ codexWiki })} />
                </div>
              </>
            )}
          </div>
          <div className="aps-stack aps-side">
            <div className="aps-card aps-preview">
              <div className="aps-preview-title">
                <h3>实时预览</h3><span>{currentLabel}</span>
              </div>
              <svg className="aps-landscape" aria-hidden="true" viewBox="0 0 360 104" fill="none">
                <g stroke="currentColor">
                  <circle cx="198" cy="72" r="54" strokeDasharray="1 5" opacity=".52" />
                  <circle cx="198" cy="72" r="45" opacity=".7" strokeWidth=".75" />
                  <path d="M12 72h336M198 8v82M146 72l52-52 52 52-52 18Z" opacity=".32" strokeWidth=".65" />
                </g>
                <g fill="currentColor">
                  <circle cx="198" cy="72" r="31" opacity=".18" />
                  <path d="M198 5l2 7 5 2-5 2-2 7-2-7-5-2 5-2Zm78 19 1.5 5.5L283 31l-5.5 1.5L276 38l-1.5-5.5L269 31l5.5-1.5ZM91 12l1.5 4.5L97 18l-4.5 1.5L91 24l-1.5-4.5L85 18l4.5-1.5Z" />
                  <circle cx="124" cy="36" r="1.1" /><circle cx="57" cy="31" r="1.2" /><circle cx="304" cy="14" r="1.3" />
                </g>
                <g fill="rgb(var(--c-god))">
                  <path d="M0 99V53l23 9 20-5 24-13 36 25 8-7 14 5 16-14 45 26 23-9 18 1 29-18 15 7 13-13 16 10 35-8 25-8v58Z" opacity=".14" />
                  <path d="M0 52l19-1 40 22 30-8 33 8 17 10 27-5 23 10 33-1 29-12 32-6 47-24 30 9v50H0Z" opacity=".23" />
                </g>
                <path fill="rgb(var(--c-panel))" d="M0 62l22 15 14-2 16 5 35 2 12-7 49 18 82 2 47-18 23 5 23-16 37-3v41H0Z" />
              </svg>
              <div className="narrative-content aps-sample" data-no-i18n
                data-dlg={reading.dialogueHl === false ? '0' : '1'}
                data-inner={reading.innerDim === false ? '0' : '1'}
                style={{ fontSize: `${reading.fontSize}px`, letterSpacing: `${reading.letterSpacing}px`, fontFamily: readingFontStack(ff),
                  lineHeight: reading.lineHeight, '--narr-lh': String(reading.lineHeight), '--narr-para': `${reading.paraSpacing ?? 0.45}em` } as React.CSSProperties}>
                <span>金色的文字在你面前浮现。</span>
                <span className="narr-dialogue">“欢迎加入，契约者。”</span>
                <span className="narr-inner">（是那道熟悉的声音。）</span>
                <span>光幕上，{reading.codexHl === false ? '绝强' : <span className="zs-ent" data-ek="r:绝强">绝强</span>}二字缓缓亮起。</span>
              </div>
              <div className="aps-preview-foot">
                <span>{READING_FONTS[ff]?.label} · {reading.fontSize}px · {reading.lineHeight}×</span>
                {tab === 'theme'
                  ? <button type="button" onClick={() => {
                      setTab('reading');
                    }}>调整排版 →</button>
                  : <button type="button" title="默认字体 · 17px · 行距 1.8 · 段距 0.45em · 重置对话、心理与悬浮图鉴"
                      onClick={() => setReading({ fontSize: 17, letterSpacing: 0, lineHeight: 1.8, paraSpacing: 0.45, fontFamily: 'default', dialogueHl: true, innerDim: true, codexHl: true, codexWiki: false })}>
                      恢复默认排版
                    </button>}
              </div>
            </div>
          </div>
        </div>
      )}
      {tab === 'layout' && (
        <div className="aps-grid">
          <div className="aps-stack">
            <div className="aps-card">
              <h3>导航布局</h3>
              <AppearanceSwitch title="导航分组（新版）" desc="右侧导航按角色、伙伴、世界等分组，关闭后按原顺序平铺。"
                checked={navGrouped} onChange={setNavGrouped} />
              {navGrouped && (
                <div className="aps-note">
                  <p>点击导航的组标题可以折叠该组。未读数会保留在标题旁。</p>
                  <p>当前折叠　{navCollapsed.length ? navCollapsed.join('、') : '无（全部展开）'}</p>
                  {navCollapsed.length > 0 && (
                    <button type="button" onClick={() => setNavCollapsed([])}>全部展开</button>
                  )}
                </div>
              )}
            </div>
            <div className="aps-card">
              <h3>统一排版</h3>
              <AppearanceSwitch title="统一排版规范" desc="统一面板圆角与描边，增加行距。正文排版仍可单独设置。"
                checked={uiUnify} onChange={setUiUnify} />
              <AppearanceSwitch title="全息卡片特效" desc="放大立绘、物品和装备时显示旋转与箔纸光泽。"
                checked={holoCardFx} onChange={setHoloCardFx} />
            </div>
          </div>
          <div className="aps-card">
            <h3>楼层信息条</h3>
            <AppearanceSwitch title="显示楼层信息条" desc="显示在最新正文末尾，点按展开详情，没有内容时自动隐藏。"
              checked={storyStrip.on !== false} onChange={on => setStoryStrip({ on })} />
            {([['time', '时间 · 天气'], ['quest', '任务'], ['thread', '伏笔'], ['almanac', '历（未来七天）']] as const).map(([key, name]) => (
              <AppearanceSwitch key={key} title={name} checked={storyStrip[key] !== false}
                disabled={storyStrip.on === false} onChange={value => setStoryStrip({ [key]: value })} />
            ))}
            <p>带有警示标记的伏笔，已在本回合提醒 AI 跟进。显示信息条本身不调用接口。</p>
          </div>
        </div>
      )}

      {tab === 'language' && (
        <div className="aps-grid">
          <div className="aps-card">
            <h3>界面语言</h3>
            <p>繁体中文在本地转换。英文和越南语覆盖核心界面，缺少译文时显示中文。</p>
            <div className="aps-options aps-languages" data-no-i18n>
              {([
                ['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['en', 'English'], ['vi', 'Tiếng Việt'],
              ] as const).map(([key, label]) => (
                <button type="button" key={key} onClick={() => setLanguage(key)} aria-pressed={language === key}>{label}</button>
              ))}
            </div>
            {(language === 'en' || language === 'vi') && (
              <AppearanceSwitch title={language === 'vi' ? '内容用当前语言生成（正文＋演化）' : '内容用当前语言生成（演化）'}
                desc={language === 'vi' ? '让 AI 直接用越南语生成正文与物品、人物等内容。' : '只有演化内容使用英文。正文仍用中文，同一名称可能出现两种写法。'}
                checked={evolveOutputLang} onChange={setEvolveOutputLang} />
            )}
            {(language === 'en' || language === 'vi') && (
              <div className="aps-note">
                <p>导出翻译映射表后可自行编辑。导入后优先使用你的译文。</p>
                <div className="aps-actions">
                  <button type="button"
                    onClick={async () => { try { const n = await exportGlossary(language); window.alert(`已导出 ${n} 条翻译表（zhushen-translation-${language}.json）。编辑后从「导入」传回。`); } catch (e: any) { window.alert('导出失败：' + (e?.message || e)); } }}>导出翻译表</button>
                  <label>
                    导入翻译表
                    <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => {
                      const f = e.target.files?.[0]; e.currentTarget.value = ''; if (!f) return;
                      const rd = new FileReader();
                      rd.onload = () => {
                        try {
                          const map = parseGlossaryImport(String(rd.result));
                          if (!Object.keys(map).length) { window.alert('没解析到有效条目（需 {中文:译文} 对象或 [[中文,译文]] 数组，空译文会跳过）。'); return; }
                          setUserGlossary(language, map);
                          window.alert(`已导入 ${Object.keys(map).length} 条译文，即将刷新生效。`);
                          setTimeout(reloadGame, 300);
                        } catch (err: any) { window.alert('导入失败：' + (err?.message || err)); }
                      };
                      rd.readAsText(f);
                    }} />
                  </label>
                </div>
              </div>
            )}
          </div>
          <div className="aps-card">
            <h3>翻译偏好</h3>
            <AppearanceSwitch title="自动机翻补全（界面 + 在线内容）" desc="英文和越南语下，翻译未收录的界面词条及交易行、聊天室里的内容。结果会缓存。"
              checked={autoTranslateOnline} onChange={setAutoTranslateOnline} />
            {autoTranslateOnline && (
              <>
                <div className="aps-options">
                  {([['ai', 'AI 翻译', '使用 API 额度'], ['free', '免费机翻', 'MyMemory']] as const).map(([k, name, note]) => (
                    <button type="button" key={k} onClick={() => setAutoTranslateEngine(k)} aria-pressed={autoTranslateEngine === k}>
                      <span>{name}</span>
                      <small>{note}</small>
                    </button>
                  ))}
                </div>
                <AppearanceSwitch title="仅 AI 翻译手动触发（省额度）" desc="打开后，免费机翻仍自动补全。点击右下角的翻译按钮才会调用 AI。"
                  checked={autoTranslateManual} onChange={setAutoTranslateManual} />
                {autoTranslateEngine === 'ai' && (
                  <div className="aps-note">
                    <p>翻译专用接口可从「综合设置 → API 接口库」中选取。留空时沿用正文或世界接口。</p>
                    <ApiRoutePicker routeKey="autotranslate" />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'advanced' && (
        <div className="aps-grid">
          <div className="aps-card">
            <h3>自定义 CSS · 酒馆美化包</h3>
            <AppearanceSwitch title="启用" checked={customCss.enabled} onChange={enabled => setCustomCss({ enabled })} />
            <div className="aps-options">
              {([['chat', '仅聊天区（推荐）'], ['global', '全局']] as const).map(([k, label]) => (
                <button type="button" key={k} onClick={() => setCustomCss({ scope: k })} aria-pressed={customCss.scope === k}>{label}</button>
              ))}
            </div>
            <p>{customCss.scope === 'global'
              ? '全局样式会影响整个界面。如果显示异常，关闭上方开关即可恢复。'
              : '样式限定在 #chat 内，可用 .mes、.mes_block、.mes_text、.last_mes 与 --SmartTheme* 等选择器或变量。'}</p>
            <textarea aria-label="自定义 CSS" value={customCss.text} onChange={e => setCustomCss({ text: e.target.value })}
              rows={10} spellCheck={false}
              placeholder={'/* #chat { background: #0b0f14 }  .mes_text { line-height: 1.9 } */'} />
            <div className="aps-actions">
              <label>
                导入 .json / .css
                <input type="file" accept=".json,.css,.txt" className="sr-only" onChange={importThemeFile} />
              </label>
              <button type="button" onClick={() => { if (customCss.text && !confirm('清空自定义 CSS？（界面立即还原）')) return; setCustomCss({ text: '' }); }}>清空</button>
            </div>
            <p>导入 SillyTavern 主题或样式表会替换这里的内容并立即启用。</p>
          </div>
          <div className="aps-card">
            <h3>正文渲染</h3>
            <AppearanceSwitch title="渲染期变量" checked={renderVars} onChange={setRenderVars}
              desc={<>显示楼层时，把 <code>{'{{getvar::名}}'}</code>、<code>{'${名}'}</code> 或 <code>{'<if var>'}</code> 替换为当前值。保留原文。</>} />
            <AppearanceSwitch title="允许楼内美化加载外链媒体" checked={htmlExternalMedia !== false} onChange={setHtmlExternalMedia}
              desc="允许美化卡中的图片和 CSS 背景从站外加载，可能向第三方发送请求。" />
            <AppearanceSwitch title="渲染前端卡" checked={renderHtmlSandbox} onChange={setRenderHtmlSandbox}
              desc="实验功能。在沙箱 iframe 中显示正文里的 HTML 代码块与完整文档，允许脚本、动画及交互。" />
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 预设正则 ── */
function PresetRegexSection() {
  const presets        = useSettings((s) => s.textPresets);
  const activeId       = useSettings((s) => s.activeTextPresetId);
  const toggle         = useSettings((s) => s.togglePresetRegexScript);
  const update         = useSettings((s) => s.updatePresetRegexScript);
  const remove         = useSettings((s) => s.removePresetRegexScript);
  const move           = useSettings((s) => s.movePresetRegexScript);
  const add            = useSettings((s) => s.addPresetRegexScript);
  const importPreset   = useSettings((s) => s.importPresetRegex);

  const [openId, setOpenId] = useState<string | null>(activeId ?? presets[0]?.id ?? null);

  if (presets.length === 0) {
    return (
      <div className="space-y-4">
        <SectionTitle title="预设正则" desc="每个预设可绑定独立的正则脚本，仅在该预设激活时生效" />
        <div className="text-dim text-sm font-mono py-8 text-center border border-dashed border-edge rounded-lg">
          暂无预设，请先在「正文生成→预设」中导入
        </div>
      </div>
    );
  }

  const open = presets.find((p) => p.id === openId);

  return (
    <div className="space-y-4">
      <SectionTitle title="预设正则" desc="每个预设可绑定独立的正则脚本，仅在该预设激活时生效" />

      {/* 预设列表 */}
      <div className="space-y-1">
        {presets.map((p) => {
          const count = (p.regexScripts ?? []).length;
          const isOpen = openId === p.id;
          return (
            <button
              key={p.id}
              onClick={() => setOpenId(isOpen ? null : p.id)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-lg border text-left transition-colors ${
                isOpen ? 'border-god/40 bg-god/5 text-god' : 'border-edge bg-panel text-slate-300 hover:border-god/30 hover:bg-panel2'
              }`}
            >
              <span className="flex-1 text-sm font-semibold truncate">{p.name}</span>
              {p.id === activeId && <span className="text-[12px] font-mono text-god">● 启用中</span>}
              <span className="text-sm font-mono text-dim">{count} 条脚本</span>
              <span className="text-dim text-sm">{isOpen ? '∧' : '∨'}</span>
            </button>
          );
        })}
      </div>

      {/* 展开的预设正则列表 */}
      {open && (
        <div className="border border-god/20 rounded-xl p-4 bg-void/40">
          <RegexList
            scripts={open.regexScripts ?? []}
            onToggle={(id) => toggle(open.id, id)}
            onUpdate={(id, patch) => update(open.id, id, patch)}
            onRemove={(id) => remove(open.id, id)}
            onMove={(id, dir) => move(open.id, id, dir)}
            onAdd={() => add(open.id)}
            onImport={(raw, fn) => importPreset(open.id, raw, fn)}
            title={`${open.name} · 正则脚本`}
            desc="仅当此预设激活时对 AI 输出生效"
          />
        </div>
      )}
    </div>
  );
}
