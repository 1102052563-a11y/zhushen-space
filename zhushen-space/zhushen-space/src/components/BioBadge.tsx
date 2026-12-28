import type { CSSProperties } from 'react';
import { parseBioChips, bioVarClass } from '../systems/bioStrength';
import { useSettings } from '../store/settingsStore';
import { bioIcon } from './resonance/bioIcon';
import { bioColor } from './resonance/palette';
import './resonance/RankBadge.css';

// 只使用本地绘制的固定 SVG。存档文字始终作为 React 文本节点渲染。
const glyphs = bioColor.map((_, i) => ({ __html: bioIcon(i) }));

/** 使用生物强度原有判档。旧档中无法识别的段落保留原文，只有详情页传入 onToggle 后可展开。 */
export default function BioBadge({ text, size = 'sm', title, className = '', fallback, expanded, onToggle }: {
  text?: string; size?: 'sm' | 'xs'; title?: string; className?: string; fallback?: string;
  expanded?: number; onToggle?: (level: number) => void;
}) {
  const fx = useSettings(s => s.holoCardFx);
  const chips = parseBioChips(text);
  const fbSize = size === 'xs' ? 'text-[10px]' : 'text-[12px]';
  if (!chips.length) return fallback ? <span className={`${fbSize} font-mono text-dim/40 ${className}`}>{fallback}</span> : null;
  const nameSize = size === 'xs' ? 'text-[11px]' : 'text-[12.5px]';
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 min-w-0 max-w-full ${className}`} title={title}>
      {chips.map((c, i) => {
        if (c.num < 0) return <span key={i} className={`${nameSize} font-mono text-amber-300/70`}>{c.raw}</span>;
        const chip = (
          <span key={i} className={`bio-chip rank-mark rank-bio ${bioVarClass(c.num)}`} data-compact={size === 'xs'} data-fx={fx}
            style={{ '--rank-tone': bioColor[c.num] } as CSSProperties}>
            <svg aria-hidden="true" className="rank-glyph" viewBox="0 0 32 32" dangerouslySetInnerHTML={glyphs[c.num]} />
            {c.kind && <span className="bio-chip-k">{c.kind}</span>}
            <span className="bio-chip-t">{c.code}</span>
            <b className="rank-letter">{c.name}</b>
          </span>
        );
        if (!onToggle || !fx) return chip;
        return (
          <button key={i} type="button" className="rank-trigger" aria-expanded={expanded === c.num} onClick={() => onToggle(c.num)}
            aria-label={`${expanded === c.num ? '收起' : '查看'}${c.kind}${c.code}·${c.name}的生物强度特效`}>
            {chip}
          </button>
        );
      })}
    </span>
  );
}
