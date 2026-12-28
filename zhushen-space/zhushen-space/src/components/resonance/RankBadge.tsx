import { useState, type CSSProperties } from 'react';
import { useSettings } from '../../store/settingsStore';
import { TIERS, normalizeTier } from '../../systems/derivedStats';
import { BIO_TIER_NAMES, parseBioChips } from '../../systems/bioStrength';
import BioBadge from '../BioBadge';
import { Resonance } from './Resonance';
import { AtlasButton } from './AtlasButton';
import { tierColor } from './palette';

function tierIndex(tier: string) {
  return TIERS.indexOf(normalizeTier(tier) as typeof TIERS[number]) + 1;
}

function TierMedal({ level }: { level: number }) {
  const count = Math.min(level, 9);
  return (
    <svg aria-hidden="true" className="rank-glyph" viewBox="-17 -17 34 34" fill="currentColor" strokeWidth="1.45">
      {Array.from({ length: count }, (_, i) =>
        <path key={i} d="M-1-11 0-16 1-11 0-9Z" transform={`rotate(${(i - (count - 1) / 2) * 25})`} />)}
      {level >= 10 && <path d="M-14-7-12 8 0 16 12 8 14-7 5 6 0 10-5 6Z" />}
      {[11, 13, 14].includes(level) && <path d="M-16-9-14 2-8 4 M16-9 14 2 8 4" stroke="var(--rank-soft)" fill="none" />}
      {level >= 12 && <circle r="9" stroke="currentColor" fill="none" />}
      {level === 14 && <path d="M-12 0H12M0-13V11" stroke="var(--rank-soft)" />}
      <path d="M0-10 6 0 0 9-6 0Z" stroke="currentColor" fill="none" />
      <path d="M0-6 1 0 4 1 1 2 0 6-1 2-4 1-1 0Z" fill="var(--rank-soft)" />
    </svg>
  );
}

/** 列表可放在人物卡片按钮里，保持为纯展示节点。无法识别的旧档仍显示原文。 */
export function TierBadge({ tier, compact = true }: { tier: string; compact?: boolean }) {
  const fx = useSettings(s => s.holoCardFx);
  const level = tierIndex(tier);
  if (!level) return <span>{tier}</span>;
  return (
    <span className="rank-mark rank-tier" data-compact={compact} data-fx={fx} style={{ '--rank-tone': tierColor[level] } as CSSProperties}>
      <TierMedal level={level} /><b className="rank-letter">{tier}</b>
    </span>
  );
}

export function TierTrigger({ tier, open, onToggle, title }: { tier: string; open: boolean; onToggle: () => void; title?: string }) {
  const fx = useSettings(s => s.holoCardFx);
  const badge = <TierBadge tier={tier} compact={false} />;
  if (!fx || !tierIndex(tier)) return badge;
  return (
    <button type="button" className="rank-trigger" aria-expanded={open} onClick={onToggle}
      aria-label={`${open ? '收起' : '查看'}${tier}的阶位特效`} title={title ?? (open ? '收起阶位特效' : '查看阶位特效')}>
      {badge}
    </button>
  );
}

/** 仅在选中徽记时挂载大图。首屏和人物列表不创建画布。 */
export function RankPreview({ tier, bio, onClose }: { tier?: string; bio?: number; onClose: () => void }) {
  const fx = useSettings(s => s.holoCardFx);
  const tierNum = tierIndex(tier ?? '');
  if (!fx || (bio == null ? !tierNum : !BIO_TIER_NAMES[bio])) return null;
  const kind = bio == null ? 'tier' : 'bio';
  const level = bio ?? tierNum;
  return (
    <div className="rank-illustration">
      <Resonance key={`${kind}-${level}`} kind={kind} level={level} />
      <div className="rank-illustration-actions">
        <AtlasButton kind={kind} level={level} />
        <button type="button" onClick={onClose}>收起</button>
      </div>
    </div>
  );
}

/** 主角与 NPC 共用一块画面，资质和战力展开各自实际档位。 */
export function RankDetails({ tier, strength, player = false }: { tier: string; strength: string; player?: boolean }) {
  const [selected, select] = useState<'tier' | number | null>(null);
  const toggle = (next: 'tier' | number) => select(previous => previous === next ? null : next);
  const bio = typeof selected === 'number' && parseBioChips(strength).some(chip => chip.num === selected) ? selected : undefined;
  if (!tier && !strength && !player) return null;
  return (
    <div className="rank-details">
      <div className="rank-fields">
        {tier && <div className="rank-field">
          <span>阶位</span>
          <TierTrigger tier={tier} open={selected === 'tier'} onToggle={() => toggle('tier')} />
        </div>}
        {(strength || player) && <div className="rank-field">
          <span>生物强度{player && <small>自动计算</small>}</span>
          <BioBadge text={strength} title="资质按基础六维计算，战力计入装备、技能和天赋加成"
            fallback="（六维待定）" expanded={bio} onToggle={toggle} />
        </div>}
      </div>
      {(selected === 'tier' || bio != null) && <RankPreview tier={tier} bio={bio} onClose={() => select(null)} />}
    </div>
  );
}
