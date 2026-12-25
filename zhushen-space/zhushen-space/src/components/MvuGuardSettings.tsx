import { useSettings, type MvuGuardMode } from '../store/settingsStore';
import './MvuContextSettings.css';

const modes: { key: MvuGuardMode; title: string; detail: string }[] = [
  {
    key: 'lenient',
    title: '自动放行',
    detail: '数值先自动夹取；仍无法自动修正的字段、条目或分组只记为跳过，不再把整轮 MVU 挂起。可用更新继续生效。',
  },
  {
    key: 'manual',
    title: '保留拦截 · 人工修正',
    detail: '数值先自动夹取；仍有错误时暂停应用并自动定位到原始 MVU 代码的出错位置，修改、核对通过后再应用。',
  },
];

export default function MvuGuardSettings({ disabled }: { disabled: boolean }) {
  const mode = useSettings(s => s.mvuGuardMode);
  const update = useSettings(s => s.setMvuGuardMode);
  return <fieldset className="pref-card mvc-panel" disabled={disabled} aria-label="MVU 本地校验模式">
    <h3>MVU 本地校验模式</h3>
    <p>两种模式都会先自动修正越界数值。只有自动修正后仍有本地校验错误时，才按下面的方式处理。</p>
    <div role="group" aria-label="MVU 本地校验模式" className="pref-history-controls">
      {modes.map(item => <button key={item.key} type="button" aria-pressed={mode === item.key}
        data-mvu-guard={item.key} onClick={() => update(item.key)}>{item.title}</button>)}
    </div>
    <p role="status" data-mvu-guard-status={mode}>{modes.find(item => item.key === mode)?.detail}</p>
    <p className="text-dim">当前策略会随设置自动保存，并同时用于新回合、重 Roll 与本地修复。模型请求本身不会因切换模式而多调用一次。</p>
  </fieldset>;
}
