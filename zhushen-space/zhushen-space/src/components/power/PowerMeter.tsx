import type { CSSProperties } from 'react';
import './PowerMeter.css';

export const STYLE_NAMES = [
  '01 釉面细线', '02 斜切栅格', '03 菱晶折面', '04 月相星轨', '05 鎏金卷叶',
  '06 浮光水纹', '07 精密刻度', '08 飞白墨痕', '09 双轨脉冲', '10 羽翼星芒',
] as const;

export interface PowerMeterProps {
  styleId: number;
  kind: 'hp' | 'ep' | 'resource';
  label: string;
  value: number;
  max: number;
  color?: string;
  active?: boolean;
  mark?: number;
  compact?: boolean;
}

// 单侧端饰。与轨道分开绘制，空槽、满槽、窄容器都不必拉伸纹样。
const ornaments = [
  <><circle cx="9" cy="9" r="5" /><circle cx="9" cy="9" r="2.5" fill="currentColor" stroke="none" /></>,
  <path d="M1 15 6 3h3L4 15Zm5 0 5-12h2L8 15Z" stroke="none" fill="currentColor" />,
  <><path d="M1 9 8 1l7 8-7 8Z" /><path d="M3 9h10L8 3Zm5 0v6l5-6Z" fill="currentColor" stroke="none" /></>,
  <><path d="M11 2a7 7 0 1 0 0 14A8 8 0 0 1 11 2Z" fill="currentColor" stroke="none" />
    <path d="m11 5 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" stroke="none" fill="currentColor" /></>,
  <><path d="M18 9C10 9 13 2 8 2Q4 2 7 5q5 4 11 4Zm0 0C10 9 13 16 8 16q-4 0-1-3 5-4 11-4Z" />
    <path d="M14 9Q5 5 1 9q4 4 13 0Z" fill="currentColor" stroke="none" /></>,
  <><path d="M9 1C7 6 3 8 3 11a6 6 0 0 0 12 0C15 8 11 6 9 1Z" />
    <path d="M5 10q3-3 8 0a4 4 0 0 1-8 1Z" stroke="none" fill="currentColor" /></>,
  <path d="M11 2H4v14h7M1 6v6M8 6v6" fill="none" strokeWidth="1.6" />,
  <path d="M18 3 2 6l7 1-9 3 9-1-6 3 12-1-9 4 12-2ZM4 3l-3 1 2-2Z" stroke="none" fill="currentColor" />,
  <><path d="M16 5h-5L7 9l4 4h5M3 5H1m2 8H1" fill="none" strokeWidth="1.5" />
    <circle cx="6" cy="9" r="2.4" fill="currentColor" stroke="none" /></>,
  <><path d="M18 5C8 6 5 3 1 1q2 6 10 7L4 7q3 4 10 4l-6 1q4 3 10 1Z" fill="currentColor" stroke="none" />
    <path d="m17 2 3 7-3 7-3-7Z" /></>,
];

function styleIndex(id: number) {
  return Number.isInteger(id) && id >= 0 && id < STYLE_NAMES.length ? id : 0;
}

export function PowerMeter({ styleId, kind, label, value, max, color, active, mark, compact }: PowerMeterProps) {
  const id = styleIndex(styleId);
  const capacity = Number.isFinite(max) && max > 0 ? max : 0;
  const current = Number.isFinite(value) ? Math.max(0, value) : 0;
  const pct = capacity ? Math.min(1, current / capacity) * 100 : 0;
  const low = capacity > 0 && pct <= 20;
  const threshold = capacity > 0 && typeof mark === 'number' && mark >= 0 && mark <= capacity ? mark : undefined;
  const amount = current + ' / ' + capacity;
  const description = [amount, threshold != null && '阈值 ' + threshold, active && '已激活', low && '余量低']
    .filter(Boolean).join('，');
  const style = {
    '--pwm-level': pct + '%',
    '--pwm-input': color && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined,
  } as CSSProperties;

  return (
    <div className="pwm-meter" data-skin={id} data-kind={kind} data-active={active || undefined}
      data-low={low || undefined} data-compact={compact || undefined} style={style}
      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={capacity || 1}
      aria-valuenow={Math.min(current, capacity)} aria-valuetext={description}>
      {!compact && <div className="pwm-caption">
        <span className="pwm-label" title={label}>{label}</span>
        {active && <span className="pwm-active" aria-hidden="true" title="已激活" />}
        <span className="pwm-amount" title={description}>
          {low && <span className="pwm-alert" aria-hidden="true" title="余量低">!</span>}
          {current}<span className="pwm-total"> / {capacity}</span>
        </span>
      </div>}
      <span className="pwm-rail" aria-hidden="true">
        <span className="pwm-track">
          <span className="pwm-fill" />
          <span className="pwm-etch" />
        </span>
        {pct > 0 && <span className="pwm-tip" />}
        <svg viewBox="0 0 18 18" className="pwm-cap">{ornaments[id]}</svg>
        <svg viewBox="0 0 18 18" className="pwm-cap pwm-end">{ornaments[id]}</svg>
        {threshold != null && <span className="pwm-mark" title={'阈值 ' + threshold}
          style={{ left: (threshold / capacity * 100) + '%' }} />}
      </span>
    </div>
  );
}

export function PowerStyles({ value, onChange }: { value: number; onChange: (id: number) => void }) {
  return (
    <div className="pwm-picker" role="group" aria-label="资源条样式">
      {STYLE_NAMES.map((name, id) => (
        <button key={name} className="pwm-choice" type="button" aria-pressed={value === id}
          aria-label={name} onClick={() => onChange(id)}>
          <span className="pwm-swatch-name"><span>{name.slice(0, 2)}</span>{name.slice(3)}
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="m2 7 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </span>
          <div className="pwm-samples" aria-hidden="true">
            <PowerMeter styleId={id} kind="hp" label="" value={82} max={100} compact />
            <PowerMeter styleId={id} kind="ep" label="" value={57} max={100} compact />
          </div>
        </button>
      ))}
    </div>
  );
}
