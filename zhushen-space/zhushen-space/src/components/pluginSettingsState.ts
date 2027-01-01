import { create } from 'zustand';
import { isDesktop } from '../platform';
import {
  checkPlugin, listPlugins, reloadPlugin, setPluginEnabled, showPlugin, showTwintail, updatePlugin, type PluginInfo,
} from '../plugins/host';

type Action = { id: string; type: 'toggle' | 'show' | 'twintail' | 'reload' | 'check' | 'update' };
type MetheusAction = { type: 'open' } | { type: 'connect' } | { type: 'import'; files: File[] };
type Check = { installed: string; current: boolean; version?: string };
type State = {
  plugins: PluginInfo[];
  loaded: boolean;
  readError?: string;
  checks: Map<string, Check>;
  busy?: Action | { id: 'metheus'; type: MetheusAction['type'] };
  metheusMessage?: { type: MetheusAction['type']; text: string; error?: boolean };
  failure?: { id: string; message: string };
  updatedId?: string;
};

export const usePluginSettings = create<State>(() => ({
  plugins: [], loaded: false, checks: new Map(),
}));
const { setState, getState } = usePluginSettings;
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);
let revision = 0;

// 进入设置和接到宿主状态通知时只读本地列表，保留同一版本的手动检查结果。
export async function refreshPlugins() {
  const started = ++revision;
  try {
    const plugins = await listPlugins();
    if (started !== revision) return;
    const checks = new Map(getState().checks);
    for (const [id, check] of checks) {
      if (!plugins.some(p => p.id === id && p.version === check.installed)) checks.delete(id);
    }
    setState({ plugins, checks, loaded: true, readError: undefined });
  } catch (error) {
    if (started === revision) setState({ loaded: true, readError: describe(error) });
  }
}

// Both settings pages share this lock, including when switching pages mid-request.
export async function runMetheusAction(action: MetheusAction) {
  if (getState().busy) return false;
  setState({ busy: { id: 'metheus', type: action.type }, metheusMessage: undefined });
  try {
    if (action.type === 'import' && (action.files.length < 1 || action.files.length > 2)) {
      throw Error('请一次选择 1 个脚本或正则 JSON，也可同时选择这 2 个文件。');
    }
    const api = await import('../plugins/metheus');
    if (action.type !== 'import' && !api.metheusVersion()) {
      throw Error('请先点「导入脚本 / 正则」，选择手机本地生图脚本 JSON。配套正则可选。');
    }
    if (action.type === 'open') await api.showMetheus();
    else {
      const text = action.type === 'connect' ? await api.connectMetheus() : await api.updateMetheus(action.files);
      setState({ metheusMessage: { text, type: action.type } });
    }
    return true;
  } catch (error) {
    setState({ metheusMessage: { text: describe(error), type: action.type, error: true } });
    return false;
  } finally {
    await refreshPlugins();
    setState({ busy: undefined });
  }
}

// 打开设置和切换标签都不会发起更新。操作只由用户触发，离开设置时仍会完成。
export async function runPluginAction(action: Action) {
  const { id, type } = action;
  const { busy, plugins, checks } = getState();
  const plugin = plugins.find(p => p.id === id);
  if (busy || !plugin?.builtin) return;
  if (type === 'twintail' && (id !== 'JS-Slash-Runner' || !plugin.enabled || plugin.state !== 'active' || !plugin.twintailActive)) return;
  if (type === 'show' && (!plugin.enabled || plugin.state === 'loading' || plugin.state === 'error')) return;
  if (type === 'reload' && (!plugin.enabled || plugin.state === 'loading')) return;
  if ((type === 'check' || type === 'update') && !isDesktop()) return;
  if (type === 'update' && checks.get(id)?.current !== false) return;

  setState({ busy: action, failure: undefined, updatedId: undefined });
  try {
    switch (type) {
      case 'toggle': await setPluginEnabled(id, !plugin.enabled); break;
      case 'show': await showPlugin(id); break;
      case 'twintail': await showTwintail(); break;
      case 'reload': await reloadPlugin(id); break;
      case 'check': {
        const pending = new Map(checks);
        pending.delete(id);
        setState({ checks: pending });
        const result = await checkPlugin(id);
        setState(s => ({ checks: new Map(s.checks).set(id, { ...result, installed: plugin.version }) }));
        break;
      }
      case 'update':
        await updatePlugin(id);
        setState(s => ({
          updatedId: id,
          checks: new Map(s.checks).set(id, { installed: plugin.version, current: true }),
        }));
        break;
    }
  } catch (error) {
    setState({ failure: { id, message: describe(error) } });
  } finally {
    await refreshPlugins();
    setState({ busy: undefined });
  }
}
