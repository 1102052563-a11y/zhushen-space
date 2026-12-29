import { useSettings, type MvuGuardMode } from '../store/settingsStore';
import './MvuContextSettings.css';

const modes: { key: MvuGuardMode; title: string; detail: string }[] = [
  {
    key: 'native',
    title: '原生',
    detail: '除首轮建档完整性检查外，不审核模型给出的变量，忽略字段锁、数值上下限和剧情冲突，不自动纠错。可能覆盖手动修改、重复扣款或删除记录，建议先另存。无法解析的指令会保留原文。',
  },
  {
    key: 'relaxed',
    title: '原生宽松',
    detail: '按明确的变量指令结算，无须正文逐项佐证。生成期间无关字段变化不影响写入。仍保护已锁定字段、防止重复结算，冲突项保留原值。',
  },
  {
    key: 'lenient',
    title: '自动放行',
    detail: '对照正文核对交易、物品和人物变化。无法修正的条目或关联组会跳过，其他可用更新继续生效。',
  },
  {
    key: 'manual',
    title: '保留拦截 · 人工修正',
    detail: '对照正文核对。仍有错误时暂停整批更新，打开原始代码并定位到出错位置，修改并核对通过后再应用。',
  },
];

export default function MvuGuardSettings({ disabled }: { disabled: boolean }) {
  const mode = useSettings(s => s.mvuGuardMode);
  const update = useSettings(s => s.setMvuGuardMode);
  return <MvuGuardControls mode={mode} update={update} disabled={disabled} />;
}

export function MvuGuardControls({ mode, update, disabled }: {
  mode: MvuGuardMode; update: (value: MvuGuardMode) => void; disabled: boolean;
}) {
  return <fieldset className="pref-card mvc-panel" disabled={disabled} aria-label="MVU 本地校验模式">
    <h3>MVU 本地校验模式</h3>
    <p>默认使用原生宽松。所有模式都会检查首轮档案是否完整。除「原生」外，其他三档还会检查字段权限和数值。</p>
    <div role="group" aria-label="MVU 本地校验模式" className="pref-history-controls">
      {modes.map(item => <button key={item.key} type="button" aria-pressed={mode === item.key}
        data-mvu-guard={item.key} onClick={() => update(item.key)}>{item.title}</button>)}
    </div>
    <p role="status" className={mode === 'native' ? 'text-amber-300' : undefined} data-mvu-guard-status={mode}>{modes.find(item => item.key === mode)?.detail}</p>
    <p className="text-dim">当前策略会随设置自动保存，并同时用于新回合、重 Roll 与本地修复。模型请求本身不会因切换模式而多调用一次。</p>
  </fieldset>;
}
