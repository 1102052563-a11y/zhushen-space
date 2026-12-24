import { useSettings } from '../store/settingsStore';
import { resolveActivePreset } from '../systems/presetStartup';
import { mvuBreakLicense } from '../systems/mvu/builtinHeads';
import './MvuBreakSettings.css';

const strategies = [
  ['builtin', '使用内置破限'],
  ['current', '使用当前预设'],
  ['other', '使用其他预设'],
  ['off', '关闭'],
] as const;

function PresetSource({ current }: { current: boolean }) {
  const presets = useSettings(s => s.textPresets);
  const active = useSettings(resolveActivePreset);
  const selected = useSettings(s => s.mvuBreak.presetId);
  const patch = useSettings(s => s.setMvuBreak);
  // 内置预设和个人副本可能同号，优先展示已编辑的副本，与正文选择一致。
  const choices = new Map<string, typeof presets[number]>();
  for (const p of presets) {
    if (!choices.has(p.id) || choices.get(p.id)?.builtin) choices.set(p.id, p);
  }
  const missing = selected && !choices.has(selected);
  return <>
    {current
      ? active ? <p>跟随正文预设「{active.name}」。</p> : <p role="status">当前没有可用的正文预设。</p>
      : <>
        <label className="pref-mvu-preset">变量更新预设
          <select value={missing ? '' : selected} disabled={!choices.size}
            onChange={e => patch({ presetId: e.target.value })}>
            <option value="" disabled>请选择已保存的预设</option>
            {Array.from(choices.values(), p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {!choices.size ? <p role="status">暂无可用预设，可在「正文生成」中导入预设。</p>
          : missing ? <p role="status">原预设已不可用，请重新选择。</p>
          : !selected && <p role="status">请先选择预设，再发起独立更新或重 Roll。</p>}
      </>}
    <p>只读取预设提示词，沿用 MVU 接口，不切换正文预设或运行预设脚本。请确保预设有已启用的提示词。写作类预设可能让模型续写剧情。</p>
  </>;
}

export default function MvuBreakSettings({ disabled }: { disabled: boolean }) {
  const { strategy, randomHeader } = useSettings(s => s.mvuBreak);
  const patch = useSettings(s => s.setMvuBreak);
  return <fieldset className="pref-card pref-variable-mode pref-mvu-break" disabled={disabled}>
    <h3>MVU 破限方案</h3>
    <p>只用于正文后的独立变量更新和「重 Roll MVU」。一起生成正文与变量时不生效，不增加请求次数。</p>
    <div className="pref-history-controls" role="group" aria-label="MVU 破限方案">
      {strategies.map(([key, label]) => <button key={key} type="button"
        aria-pressed={strategy === key} onClick={() => patch({ strategy: key })}>{label}</button>)}
    </div>
    {strategy === 'builtin' && <button type="button" role="switch" className="pref-switch"
      aria-label="随机头部" aria-checked={randomHeader} onClick={() => patch({ randomHeader: !randomHeader })}>
      <span>随机头部<small>仅对 Gemini 模型生效。</small></span><i aria-hidden="true"/>
    </button>}
    {(strategy === 'current' || strategy === 'other') && <PresetSource current={strategy === 'current'}/>}
    {strategy === 'off' && <p>不附加破限提示词，变量仍按 MVU 规则更新。</p>}
    <details>
      <summary>世界书如何分流</summary>
      <p>分开生成时，标有 <code translate="no">[mvu_plot]</code> 的条目只用于正文，
        标有 <code translate="no">[mvu_update]</code> 的条目只用于变量更新。同一本 MVU 世界书内，未标记或同时带两种标记的命中条目两边共用。普通世界书只发正文。</p>
      <p>一起生成时，剧情和更新规则随同一次请求提交。重 Roll 沿用该轮命中的变量资料。</p>
    </details>
    <details>
      <summary>内置方案来源与许可</summary>
      <p>移植自 TauriTavern 角色卡引用的 MagVarUpdate 0.201.0。内置提示词由 @离 提供，已按本前端的变量格式调整。</p>
      <pre translate="no" className="whitespace-pre-wrap">{mvuBreakLicense}</pre>
    </details>
  </fieldset>;
}
