import { useState, type ReactNode } from 'react';
import { PanelMark } from './PanelChrome';
import './ForgeSettings.css';

export function ForgeHead({ id, title, children, action }: {
  id: 'craft' | 'skillUp' | 'enhance' | 'arena' | 'chest'; title: string; children: ReactNode; action?: ReactNode;
}) {
  return <header className="fs-head">
    <PanelMark id={id} />
    <div><h2>{title}</h2><p>{children}</p></div>
    {action}
  </header>;
}

export function ForgeSwitch({ checked, onChange, label }: {
  checked: boolean; onChange: () => void; label: string;
}) {
  return <button type="button" className="fs-switch" role="switch" aria-checked={checked}
    onClick={onChange} aria-label={label}>{checked ? '已开启' : '已关闭'}<i /></button>;
}

// 输入负数或小数的过程中保留草稿。只提交有限数值，失焦时展示最终值。
export function ForgeNumber({ label, value, onChange, min, max, step = 1, unit }: {
  label: string; value: number; onChange: (value: number) => void;
  min?: number; max?: number; step?: number; unit?: string;
}) {
  const [draft, setDraft] = useState<string>();
  const clamp = (v: number) => Math.max(min ?? -Infinity, Math.min(max ?? Infinity, step === 1 ? Math.round(v) : v));
  return <label className="fs-field">
    <span>{label}</span>
    <span className="fs-value">
      <input type="number" step={step} min={min} max={max} value={draft ?? value}
        onChange={e => {
          const n = e.currentTarget.valueAsNumber;
          setDraft(e.currentTarget.value);
          if (Number.isFinite(n)) onChange(clamp(n));
        }} onBlur={() => setDraft(undefined)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {unit && <small>{unit}</small>}
    </span>
  </label>;
}

export const coinText = (n: number) => Number.isFinite(n) ? n.toLocaleString('zh-CN') : '超出范围';
