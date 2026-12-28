import { useState } from 'react';
import Toggle from './Toggle';

interface PresetEntry {
  identifier: string;
  name: string;
  content: string;
  enabled: boolean;
  source?: string;
}

interface Props {
  entries: readonly PresetEntry[];
  toggleEntry: (identifier: string) => void;
  updateEntry: (identifier: string, patch: Pick<PresetEntry, 'name' | 'content'>) => void;
  filterTitle?: string;
}

/* ── 条目行 ── */
function EntryRow({
  entry,
  onToggle,
  updateEntry,
}: {
  entry: PresetEntry;
  updateEntry: Props['updateEntry'];
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editName, setEditName] = useState(entry.name);
  const [editContent, setEditContent] = useState(entry.content);

  function saveEdit() {
    updateEntry(entry.identifier, { name: editName, content: editContent });
    setOpen(false);
  }

  return (
    <div className={`px-3 py-2 ${!entry.enabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center gap-2">
        <Toggle checked={entry.enabled} onChange={onToggle} />
        <span className="flex-1 text-sm text-slate-300 truncate font-mono">{entry.name}</span>
        {entry.source && (
          <span className="text-[11px] font-mono text-dim/40 shrink-0 hidden sm:inline">
            {entry.source.replace('prompts.', '')}
          </span>
        )}
        <span className="text-[11px] font-mono text-dim/40 shrink-0 w-12 text-right">
          {Math.round(entry.content.length / 3.5)}t
        </span>
        <button
          onClick={() => { setOpen(!open); setEditName(entry.name); setEditContent(entry.content); }}
          className="text-[12px] font-mono text-dim/50 hover:text-god transition-colors shrink-0"
        >
          {open ? '收起' : '编辑'}
        </button>
      </div>

      {open && (
        <div className="mt-2 space-y-2">
          <input
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            className="w-full bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god"
            placeholder="条目名称"
          />
          <textarea
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
            rows={6}
            className="w-full bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god resize-y"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setOpen(false)}
              className="px-4 py-1.5 text-sm border border-edge text-dim rounded-lg hover:border-blood/40 hover:text-blood transition-colors font-mono"
            >
              取消
            </button>
            <button
              onClick={saveEdit}
              className="px-5 py-1.5 text-sm border border-god/50 text-god rounded-lg hover:bg-god/10 transition-colors font-mono"
            >
              保存
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 条目列表（带搜索 / 只看已启用 / 分页） ── */
const PAGE_SIZE = 10;

export default function PresetEntryList({ entries, toggleEntry, updateEntry, filterTitle }: Props) {
  const [page,          setPage]          = useState(0);
  const [searchQ,       setSearchQ]       = useState('');
  const [enabledOnly,   setEnabledOnly]   = useState(false);

  const q = searchQ.toLowerCase();
  const filtered = entries.filter((e) => {
    if (enabledOnly && !e.enabled) return false;
    if (!searchQ) return true;
    return e.name.toLowerCase().includes(q) || e.content.toLowerCase().includes(q);
  });

  const enabled = entries.filter((e) => e.enabled);
  const enabledLength = enabled.reduce((sum, entry) => sum + entry.content.length, 0);
  const totalPages   = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage     = Math.min(page, totalPages - 1);
  const paged        = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  function handleSearch(v: string) { setSearchQ(v); setPage(0); }
  function handleEnabledOnly()     { setEnabledOnly((p) => !p); setPage(0); }

  return (
    <div className="border border-edge rounded-xl overflow-hidden">
      {/* 搜索 + 筛选栏 */}
      <div className="flex items-center gap-2 px-3 py-2 bg-panel2 border-b border-edge">
        <input
          value={searchQ}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="搜索条目名称或内容…"
          className="flex-1 bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god placeholder:text-dim/30"
        />
        <button
          onClick={handleEnabledOnly}
          title={filterTitle}
          className={`shrink-0 px-2 py-1 rounded border text-[12px] font-mono transition-colors ${
            enabledOnly
              ? 'border-god/50 text-god bg-god/10'
              : 'border-edge text-dim hover:border-god/40 hover:text-god'
          }`}
        >
          {enabledOnly ? '✓ 仅启用' : '全部'}
        </button>
      </div>

      {/* 列表头 */}
      <div className="flex items-center gap-4 px-3 py-2 bg-panel2 border-b border-edge text-[12px] font-mono text-dim">
        <span className="flex-1">条目名称</span>
        <span>来源</span>
        <span className="w-12 text-right">词符</span>
        <span className="w-10" />
      </div>

      {/* 条目行 */}
      <div className="divide-y divide-edge/30 bg-panel">
        {paged.length === 0 ? (
          <div className="py-8 text-center text-dim/30 text-sm font-mono">无匹配条目</div>
        ) : (
          paged.map((entry) => (
            <EntryRow
              key={entry.identifier}
              entry={entry}
              updateEntry={updateEntry}
              onToggle={() => toggleEntry(entry.identifier)}
            />
          ))
        )}
      </div>

      {/* 底部：统计 + 翻页 */}
      <div className="flex items-center justify-between px-3 py-2 bg-panel2 border-t border-edge text-[12px] font-mono text-dim">
        <span className="text-dim/60">
          {searchQ || enabledOnly
            ? `${filtered.length} / ${entries.length} 条`
            : `共 ${entries.length} 条`}
          {' · '}已启用 {enabled.length} 条
          {enabled.length > 0 && (
            <span className={`ml-2 ${
              enabledLength > 8000
                ? 'text-blood/70'
                : 'text-god/50'
            }`}>
              · 约 {Math.round(enabledLength / 3.5)} tokens
              {enabledLength > 8000 && ' ⚠ 过长'}
            </span>
          )}
        </span>
        {totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={safePage === 0}
              className="px-2 py-0.5 border border-edge rounded hover:border-god/40 hover:text-god disabled:opacity-30 transition-colors"
            >
              ←
            </button>
            <span className="text-dim/70">{safePage + 1} / {totalPages}</span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={safePage >= totalPages - 1}
              className="px-2 py-0.5 border border-edge rounded hover:border-god/40 hover:text-god disabled:opacity-30 transition-colors"
            >
              →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
