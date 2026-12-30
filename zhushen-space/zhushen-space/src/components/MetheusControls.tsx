import { useEffect, useRef, useState } from 'react';
import { effectiveEquipService, useImageGen } from '../store/imageGenStore';
import { runMetheusAction, usePluginSettings } from './pluginSettingsState';
import Icon from './SettingsIcon';

const channel = 'https://discord.com/channels/1134557553011998840/1515044498647023706';

type Props = { enabled?: boolean; loading?: boolean; onConnected?: () => void };

export default function MetheusControls({ enabled, loading, onConnected }: Props) {
  const inApi = !!onConnected;
  const { busy, metheusMessage: message } = usePluginSettings();
  const pending = busy?.id === 'metheus' ? busy.type : null;
  const disabled = !!busy || loading;
  const fileInput = useRef<HTMLInputElement>(null);
  const [{ version, rules }, setInstalled] = useState({ version: '', rules: 0 });
  const uses = useImageGen(s => [s.portraitService, effectiveEquipService(s), s.storyService]
    .filter(service => service === 'metheus').length);

  useEffect(() => {
    if (pending === 'import') return;
    let current = true;
    void import('../plugins/metheus').then(api => {
      if (current) setInstalled({ version: api.metheusVersion(), rules: api.metheusRuleCount() });
    }).catch(() => { /* Opening the plugin reports any loading error. */ });
    return () => { current = false; };
  }, [pending]);

  async function connect() {
    if (await runMetheusAction({ type: 'connect' })) onConnected?.();
  }

  function choose(files: File[]) {
    if (!files.length || disabled) return;
    if (files.length > 2) {
      usePluginSettings.setState({ metheusMessage: { type: 'import', text: '一次最多选择 1 个脚本和 1 个正则 JSON。', error: true } });
      return;
    }
    const names = files.map(file => '「' + file.name + '」').join('、');
    if (window.confirm('导入' + names + '？脚本可读取当前对话和角色信息。请确认文件来自可信作者。')) {
      void runMetheusAction({ type: 'import', files });
    }
  }

  function button(primary: boolean) {
    if (!inApi) return primary ? 'plugin-action primary' : 'plugin-action';
    return 'inline-flex items-center justify-center gap-1.5 min-h-10 px-3 text-[13px] border rounded-lg disabled:opacity-50 ' +
      (primary ? 'border-god/50 bg-god/10 text-god' : 'border-edge text-slate-200 hover:text-god');
  }
  const open = <button type="button" className={button(!!version && !inApi)}
    aria-label={inApi || enabled ? '打开手机本地生图插件' : '启用并打开手机本地生图插件'}
    disabled={disabled} onClick={() => void runMetheusAction({ type: 'open' })}>
    {pending === 'open' ? '正在打开…' : inApi || enabled ? '打开插件' : '启用并打开插件'}<Icon name="arrow" size={15}/>
  </button>;
  const link = <button type="button" className={button(!!version && inApi)}
    disabled={disabled} onClick={() => void connect()}>
    <Icon name="api" size={15}/>{pending === 'connect' ? '正在检测…' : '一键连接'}
  </button>;
  const stale = message?.type === 'connect' && !message.error && uses !== 3;
  const feedback = message && !stale && <p role={message.error ? 'alert' : 'status'} className={inApi
    ? 'text-xs break-words ' + (message.error ? 'text-amber-300' : 'text-god')
    : message.error ? 'plugin-message' : 'plugin-result'}>{message.text}</p>;
  const hint = '先在同一台设备的 Metheus 开启本地图片 API（8081）。连接后，肖像、装备和正文配图改用本机生成，自动开关不变。缺少提示词时仍会使用游戏的提词模型。';
  const status = (version ? 'v' + version : '未导入脚本') + (rules ? ' · ' + rules + ' 条正则' : '');
  const source = <a href={channel} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">作者频道</a>;
  const note = version
    ? <>从{source}下载新版 JSON 后，在此更新脚本或补充配套正则。</>
    : <>请从{source}获取文件，先导入手机本地生图脚本。配套正则可选，两个 JSON 可一起导入，也可分别导入。</>;
  const upload = <button type="button" className={button(!version)}
    disabled={disabled} onClick={() => fileInput.current?.click()}>
    <Icon name="update" size={15}/>{pending === 'import' ? '正在导入…' : version ? '本地更新' : '导入脚本 / 正则'}
  </button>;
  const actions = <div className={inApi ? 'flex flex-wrap gap-2' : 'plugin-buttons'}>
    {!version && upload}
    {inApi ? <>{link}{open}</> : <>{open}{link}</>}
    {version && upload}
    <input ref={fileInput} type="file" hidden multiple accept=".json,application/json" aria-label="选择生图脚本或配套正则 JSON"
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        choose(files);
      }}/>
  </div>;

  if (inApi) return <section className="rounded-lg border border-edge bg-panel p-3 space-y-2">
    <div className="flex items-center justify-between flex-wrap gap-1">
      <b className="text-sm font-medium text-god">手机本地生图插件</b>
      <span className="text-xs text-dim">{uses ? '已选用 ' + uses + ' / 3 项' : '尚未选用'}</span>
    </div>
    <p className="text-xs text-dim">{status} · @清风携语至</p>
    <p className="text-xs text-dim leading-relaxed">{note} {hint}</p>
    {actions}
    {feedback}
  </section>;

  return <section className="plugin-metheus plugin-copy" aria-label="手机本地生图插件">
    <div className="plugin-label">
      <b>手机本地生图插件</b><code>{status}</code>
      <a href={channel} target="_blank" rel="noopener noreferrer" title="查看作者的 Discord 频道">@清风携语至</a>
    </div>
    <p>{note}</p>
    {actions}
    {feedback}
    <p>{hint}</p>
  </section>;
}
