import { useMemo, useState } from 'react';
import { useCosmos } from '../store/cosmosStore';
import { useCosmosRunning } from '../systems/cosmosActions';
import { channelBriefs } from '../systems/channelCosmos';

/** 与聊天记录分开渲染。同一事件更新原简报，不发帖、不累加未读、不进热帖。 */
export default function ChannelCosmosBrief({ onOpen }: { onOpen: (id: string) => void }) {
  const events = useCosmos(s => s.events);
  const news = useCosmos(s => s.news);
  const running = useCosmosRunning();
  const [expanded, setExpanded] = useState(false);
  const briefs = useMemo(() => running ? channelBriefs(events, news) : [], [events, news, running]);
  if (!briefs.length) return null;
  return (
    <section aria-label="虚空简报" className="rounded-lg border border-god/30 bg-god/5 overflow-hidden">
      <header className="flex items-center justify-between gap-2 px-3 min-h-9 text-xs text-god">
        <span className="font-semibold tracking-widest">虚空简报</span>
        {briefs.length > 1 && (
          <button type="button" aria-expanded={expanded} className="min-h-9 px-1 hover:underline"
            onClick={() => setExpanded(value => !value)}>
            {expanded ? '收起' : `另有 ${briefs.length - 1} 条`} <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
          </button>
        )}
      </header>
      {(expanded ? briefs : briefs.slice(0, 1)).map(b => (
        <button type="button" key={b.id} aria-label={`查看虚空事件「${b.name}」详情`} onClick={() => onOpen(b.id)}
          className="w-full text-left px-3 pb-3 pt-2 block border-t border-god/15 hover:bg-god/5 transition-colors">
          <span className="flex items-baseline gap-2 flex-wrap">
            <strong className="text-sm font-semibold">{b.name}</strong>
            <span className="text-xs text-dim">{b.stage}{b.stage !== '已结束' && ` · 风险${b.danger}`}</span>
            <span className="ml-auto text-xs text-god">详情 <span aria-hidden="true">›</span></span>
          </span>
          <span className="text-[13px] leading-relaxed line-clamp-2 mt-1">{b.text}</span>
          <span className="block truncate text-xs text-dim mt-1">
            {[`第 ${b.lastTurn} 回合`, ...b.factions, ...b.worlds].join(' · ')}
          </span>
        </button>
      ))}
    </section>
  );
}
