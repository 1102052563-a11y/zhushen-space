import { useSettings } from '../store/settingsStore';

export default function NarrativePaceOption() {
  const compact = useSettings(s => s.compactNarrative);
  return <label className="flex gap-2 items-start text-xs leading-relaxed cursor-pointer py-1">
    <input type="checkbox" className="mt-1 shrink-0 accent-god" checked={compact}
      onChange={e => useSettings.getState().setCompactNarrative(e.currentTarget.checked)} />
    <span><strong className="text-god font-medium">紧凑叙事</strong>
      <span className="text-dim">　正文目标 800～1200 字，简单行动可更短。保留选项和结算，具体长度由模型决定。</span>
    </span>
  </label>;
}
