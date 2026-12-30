import { useEffect, useId } from 'react';
import { isDesktop } from '../platform';
import { onPluginChange, type PluginInfo } from '../plugins/host';
import { refreshPlugins, runPluginAction, usePluginSettings } from './pluginSettingsState';
import Icon from './SettingsIcon';
import MetheusControls from './MetheusControls';
import './PluginSettings.css';

const builtins = new Map([
  ['JS-Slash-Runner', { name: '酒馆助手', detail: '运行本地脚本，读取游戏消息和变量。' }],
  ['ST-Prompt-Template', { name: '提示词模板', detail: '用 EJS 处理提示词中的变量、条件和循环。' }],
]);

function PluginRow({ plugin, desktop }: { plugin: PluginInfo; desktop: boolean }) {
  const { id, enabled, state, version } = plugin;
  const info = builtins.get(id);
  const title = useId();
  const { busy, failure, checks, updatedId } = usePluginSettings();
  const running = enabled && state === 'active';
  const pending = busy?.id === id ? busy.type : undefined;
  const check = checks.get(id);
  const error = failure?.id === id ? failure.message : plugin.error;
  const loading = state === 'loading' || pending === 'toggle' || pending === 'reload';
  const status = loading ? '加载中…' : state === 'error' ? '加载失败' : running ? '运行中' : enabled ? '已启用' : '已禁用';

  return <li aria-labelledby={title}>
    <div className="plugin-line">
      <div className="plugin-copy">
        <div className="plugin-label">
          <b id={title}>{info?.name || plugin.name}</b>
          {version && <code>{version}</code>}
          <span className={running ? 'is-active' : undefined}>{status}</span>
        </div>
        {info && <p>{info.detail}</p>}
      </div>
      <button type="button" role="switch" className="pref-switch" aria-checked={enabled}
        aria-labelledby={title} disabled={!!busy} onClick={() => void runPluginAction({ type: 'toggle', id })}>
        <i aria-hidden="true"/>
      </button>
    </div>
    {(desktop || enabled || id === 'JS-Slash-Runner') && <div className="plugin-buttons">
      {id === 'JS-Slash-Runner' && <button type="button" className="plugin-action primary"
        disabled={!!busy || loading} onClick={() => void runPluginAction({ type: 'twintail', id })}>
        {pending === 'twintail' ? '正在打开…' : enabled ? '双马尾插件' : '启用并打开双马尾插件'}
        <Icon name="arrow" size={15}/>
      </button>}
      {enabled && <>
        <button type="button" className="plugin-action primary" disabled={!!busy || loading || state === 'error'}
          onClick={() => void runPluginAction({ type: 'show', id })}>插件界面<Icon name="arrow" size={15}/></button>
        <button type="button" className="plugin-action" disabled={!!busy || loading}
          onClick={() => void runPluginAction({ type: 'reload', id })}>重新加载</button>
      </>}
      {desktop && <>
        <button type="button" className="plugin-action" disabled={!!busy}
          onClick={() => void runPluginAction({ type: 'check', id })}>
          {pending === 'check' ? '正在检查…' : '检查更新'}
        </button>
        {check?.current === false && <button type="button" className="plugin-action primary" disabled={!!busy}
          onClick={() => void runPluginAction({ type: 'update', id })}>
          <Icon name="update" size={15}/>{pending === 'update' ? '更新中…' : '更新'}
          {check.version && check.version !== version && <code>{check.version}</code>}
        </button>}
        <span className="plugin-result" role="status">
          {updatedId === id ? '更新完成' : check?.current ? '已是最新版本' : check ? '有新版本' : null}
        </span>
      </>}
    </div>}
    {id === 'JS-Slash-Runner' && <div className="plugin-copy"><p>
      首次打开自动导入双马尾插件 v5.6.53。以后在插件的「设置 → 版本更新」输入频道标注的口令，点「验证并更新」。
    </p></div>}
    {error && <p className="plugin-message" role="alert">{error}</p>}
    {id === 'JS-Slash-Runner' && <MetheusControls enabled={enabled} loading={loading}/>}
  </li>;
}

export default function PluginSettings() {
  const desktop = isDesktop();
  const { plugins, loaded, readError, busy } = usePluginSettings();
  useEffect(() => {
    const unsubscribe = onPluginChange(refreshPlugins);
    void refreshPlugins();
    return () => { unsubscribe(); };
  }, []);

  return <div className="pref-stack pref-plugins">
    <section className="pref-card">
      <h3><Icon name="plugins"/>内置插件</h3>
      <p>插件默认关闭。启用后可读取当前对话和角色信息，并处理单机纯文字正文提示词。请只运行可信脚本。</p>
      {!loaded && <p role="status">正在读取插件设置…</p>}
      {readError && <div className="plugin-buttons">
        <p className="plugin-message" role="alert">{readError}</p>
        <button type="button" className="plugin-action" disabled={!!busy} onClick={() => void refreshPlugins()}>重试</button>
      </div>}
      <ul className="plugin-list">
        {plugins.filter(p => p.builtin).map(p => <PluginRow key={p.id} plugin={p} desktop={desktop}/>)}
      </ul>
      <p>{desktop ? '检查内置插件更新时会访问 GitHub。更新前请先保存进度。' : '酒馆助手和提示词模板随前端版本一起更新。'}</p>
    </section>
  </div>;
}
