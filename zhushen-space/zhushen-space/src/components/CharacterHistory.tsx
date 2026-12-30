import { FineGlyph } from './FineGlyph';
import { useCharacters, type Deed } from '../store/characterStore';

export function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <div className="flex items-baseline justify-between mb-2">
        <h3 className="text-sm font-mono text-god/70 uppercase tracking-widest">{title}</h3>
        {hint && <span className="text-[12px] text-dim/50">{hint}</span>}
      </div>
      <div className="rounded-xl border border-edge bg-panel/60 p-4 space-y-3">{children}</div>
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="py-16 text-center text-dim/40 text-sm font-mono border border-dashed border-edge rounded-xl">{text}</div>;
}

/* ────────── 经历时间线（NPC/主角共用） ────────── */
export function DeedTimeline({
  log, legacy, onRemove, npc,
}: { npc?: boolean; log?: Deed[]; legacy?: string; onRemove?: (index: number) => void }) {
  const items: Deed[] = log && log.length > 0
    ? log
    // 兜底：把旧字符串 deeds 解析成 Deed（识别 "[时间@地点] 描述" 前缀）
    : (legacy || '').split('\n').filter(Boolean).map((line) => {
        const m = /^\[([^@]*)@([^\]]*)\]\s*(.*)$/.exec(line);
        return m
          ? { time: m[1].trim(), location: m[2].trim(), description: m[3].trim() }
          : { time: '', location: '', description: line };
      });
  // 仅当数据来自结构化 log 时才允许删除（兜底解析出的不可删）
  const canRemove = !!onRemove && !!log && log.length > 0;
  if (items.length === 0) return <Empty text="尚无经历记录" />;
  return (
    <ol className="relative border-l border-edge/60 ml-2 space-y-4">
      {items.map((d, i) => (
        <li key={i} className="ml-4 group">
          <span className="absolute -left-[5px] mt-1.5 w-2.5 h-2.5 rounded-full bg-god/60 border border-void" />
          {(d.time || d.location) && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] font-mono text-dim/60 mb-1">
              {d.time && <span className="px-1.5 py-0.5 rounded border border-edge">{npc ? <FineGlyph mark="🕒"/> : '🕒'} {d.time}</span>}
              {d.location && <span className="px-1.5 py-0.5 rounded border border-edge">{npc ? <FineGlyph mark="📍"/> : '📍'} {d.location}</span>}
            </div>
          )}
          <div className="flex items-start gap-2">
            <div className="flex-1 text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">{d.description}</div>
            {canRemove && (
              <button
                onClick={() => onRemove!(i)}
                className="shrink-0 opacity-0 group-hover:opacity-100 text-[12px] font-mono text-blood/50 hover:text-blood transition-opacity"
              >删</button>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ────────── 记忆（生平压缩 short/long）NPC/主角共用 ────────── */
export function CharMemoryView({ charId, npc }: { charId: string; npc?: boolean }) {
  const mem = useCharacters((s) => s.characters[charId]?.memory);
  const removeMemoryEntry = useCharacters((s) => s.removeMemoryEntry);
  const short = mem?.shortTerm ?? [];
  const long = mem?.longTerm ?? [];
  if (short.length === 0 && long.length === 0) return null;
  const row = (kind: 'short' | 'long', e: { time: string; location: string; content: string }, i: number) => (
    <div key={i} className="rounded-lg bg-void/40 border border-edge/60 px-3 py-2 flex items-start gap-2">
      <div className="flex-1 min-w-0">
        {(e.time || e.location) && (
          <div className="flex flex-wrap gap-2 text-[12px] font-mono text-dim/50 mb-0.5">
            {e.time && <span>{npc ? <FineGlyph mark="🕒"/> : '🕒'} {e.time}</span>}
            {e.location && <span>{npc ? <FineGlyph mark="📍"/> : '📍'} {e.location}</span>}
          </div>
        )}
        <div className="text-[14px] text-slate-300 leading-relaxed whitespace-pre-wrap">{e.content}</div>
      </div>
      <button
        onClick={() => removeMemoryEntry(charId, kind, i)}
        title="删除这条记忆"
        className="shrink-0 text-[12px] font-mono text-blood/50 hover:text-blood transition-colors"
      >删</button>
    </div>
  );
  return (
    <Section title="记忆" hint="生平压缩自动整理">
      {short.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-mono text-god/50">近期记忆 · {short.length}</div>
          {short.map((e, i) => row('short', e, i))}
        </div>
      )}
      {long.length > 0 && (
        <div className="space-y-1.5 mt-3">
          <div className="text-[12px] font-mono text-dim/50">长期记忆 · {long.length}</div>
          {long.map((e, i) => row('long', e, i))}
        </div>
      )}
    </Section>
  );
}
