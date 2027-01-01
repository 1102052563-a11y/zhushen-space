import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isDesktop } from '../platform';
import {
  checkPlugin, listPlugins, reloadPlugin, setPluginEnabled, showPlugin,
  showTwintail, updatePlugin, type PluginInfo,
} from '../plugins/host';
import { describePage, resolveRoute, searchSettings } from './settingsCatalog';
import { connectMetheus, metheusVersion, showMetheus, updateMetheus } from '../plugins/metheus';
import { refreshPlugins, runMetheusAction, runPluginAction, usePluginSettings } from './pluginSettingsState';

vi.mock('../platform', () => ({ isDesktop: vi.fn() }));
vi.mock('../plugins/metheus', () => ({
  showMetheus: vi.fn(), connectMetheus: vi.fn(), updateMetheus: vi.fn(), metheusVersion: vi.fn(),
}));
vi.mock('../plugins/host', () => ({
  checkPlugin: vi.fn(), listPlugins: vi.fn(), reloadPlugin: vi.fn(),
  setPluginEnabled: vi.fn(), showPlugin: vi.fn(), showTwintail: vi.fn(), updatePlugin: vi.fn(),
}));

const helper: PluginInfo = {
  id: 'JS-Slash-Runner', name: '酒馆助手', version: '1.0', builtin: true, enabled: false, state: 'inactive',
};
const template: PluginInfo = { ...helper, id: 'ST-Prompt-Template', name: '提示词模板' };
const { getState, setState, getInitialState } = usePluginSettings;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isDesktop).mockReturnValue(true);
  setState(getInitialState(), true);
  vi.mocked(listPlugins).mockResolvedValue([helper, template]);
});

describe('设置中的独立插件页', () => {
  it('从设置目录和搜索直达插件页', () => {
    expect(resolveRoute('plugins')).toEqual({ page: 'plugins' });
    expect(describePage('plugins')).toMatchObject({ parent: 'home', name: '插件' });
    for (const query of ['插件更新', '酒馆助手', '提示词助手', 'ST-Prompt-Template', '重新加载', '双马尾', '手机本地生图插件', '一键连接', '导入脚本', '外部脚本']) {
      expect(searchSettings(query).map(item => item.page)).toContain('plugins');
    }
    for (const query of ['Metheus', '手机本地生图']) {
      expect(searchSettings(query).map(item => item.page)).toEqual(expect.arrayContaining(['plugins', 'image-gen']));
    }
  });

  it('打开插件页和收到状态变化时只读本地列表', async () => {
    await refreshPlugins();
    await refreshPlugins();
    expect(listPlugins).toHaveBeenCalledTimes(2);
    expect(getState().plugins.map(p => p.enabled)).toEqual([false, false]);
    for (const action of [checkPlugin, updatePlugin, setPluginEnabled, showPlugin, showTwintail, reloadPlugin, showMetheus, connectMetheus, updateMetheus]) {
      expect(action).not.toHaveBeenCalled();
    }
  });

  it('手机生图入口可独立打开，连接失败后可重试，两个页面共用操作锁', async () => {
    vi.mocked(isDesktop).mockReturnValue(false);
    vi.mocked(metheusVersion).mockReturnValue('7.9.1');
    await runMetheusAction({ type: 'open' });
    expect(showMetheus).toHaveBeenCalledOnce();
    expect(connectMetheus).not.toHaveBeenCalled();
    vi.mocked(connectMetheus).mockRejectedValueOnce(Error('尚未开启本机接口')).mockResolvedValueOnce('已接通');
    const probing = runMetheusAction({ type: 'connect' });
    expect(await runMetheusAction({ type: 'connect' })).toBe(false);
    await runPluginAction({ type: 'twintail', id: helper.id });
    expect(showTwintail).not.toHaveBeenCalled();
    expect(await probing).toBe(false);
    expect(getState().metheusMessage).toMatchObject({ error: true, text: '尚未开启本机接口' });
    expect(getState().busy).toBeUndefined();
    expect(await runMetheusAction({ type: 'connect' })).toBe(true);
    expect(connectMetheus).toHaveBeenCalledTimes(2);
    expect(getState().metheusMessage).toEqual({ type: 'connect', text: '已接通' });
  });

  it('未导入手机生图脚本时明确提示，不启动插件也不请求本机接口', async () => {
    vi.mocked(metheusVersion).mockReturnValue('');
    expect(await runMetheusAction({ type: 'open' })).toBe(false);
    expect(await runMetheusAction({ type: 'connect' })).toBe(false);
    expect(getState().metheusMessage?.text).toContain('导入脚本 / 正则');
    expect(showMetheus).not.toHaveBeenCalled();
    expect(connectMetheus).not.toHaveBeenCalled();
  });

  it('手机生图可单独导入脚本或正则，也能一并导入，不触发其他检查或连接', async () => {
    vi.mocked(isDesktop).mockReturnValue(false);
    const script = { name: 'script.json' } as File;
    const rules = { name: 'regex.json' } as File;
    vi.mocked(updateMetheus).mockResolvedValue('导入完成');
    for (const files of [[script], [rules], [rules, script]]) {
      expect(await runMetheusAction({ type: 'import', files })).toBe(true);
      expect(updateMetheus).toHaveBeenLastCalledWith(files);
      expect(getState().metheusMessage).toEqual({ type: 'import', text: '导入完成' });
    }
    expect(await runMetheusAction({ type: 'import', files: [script, rules, script] })).toBe(false);
    expect(updateMetheus).toHaveBeenCalledTimes(3);
    expect(checkPlugin).not.toHaveBeenCalled();
    expect(connectMetheus).not.toHaveBeenCalled();
  });

  it('仅打开已在酒馆助手中运行的外部双马尾脚本，不代为启用或安装', async () => {
    vi.mocked(isDesktop).mockReturnValue(false);
    await refreshPlugins();
    await runPluginAction({ type: 'twintail', id: template.id });
    await runPluginAction({ type: 'twintail', id: helper.id });
    const active = { ...helper, enabled: true, state: 'active' as const };
    vi.mocked(listPlugins).mockResolvedValue([active]);
    await refreshPlugins();
    await runPluginAction({ type: 'twintail', id: helper.id });
    expect(showTwintail).not.toHaveBeenCalled();
    vi.mocked(listPlugins).mockResolvedValue([{ ...active, twintailActive: true }]);
    await refreshPlugins();
    await runPluginAction({ type: 'twintail', id: helper.id });
    expect(showTwintail).toHaveBeenCalledOnce();
    expect(setPluginEnabled).not.toHaveBeenCalled();
    expect(updatePlugin).not.toHaveBeenCalled();
  });

  it('启用后才可打开插件界面和重新加载', async () => {
    const id = helper.id;
    await refreshPlugins();
    await runPluginAction({ type: 'show', id });
    await runPluginAction({ type: 'reload', id });
    expect(showPlugin).not.toHaveBeenCalled();
    expect(reloadPlugin).not.toHaveBeenCalled();
    vi.mocked(listPlugins).mockResolvedValue([{ ...helper, enabled: true, state: 'active' }, template]);
    await runPluginAction({ type: 'toggle', id });
    expect(setPluginEnabled).toHaveBeenCalledWith(id, true);
    await runPluginAction({ type: 'show', id });
    await runPluginAction({ type: 'reload', id });
    expect(showPlugin).toHaveBeenCalledWith(id);
    expect(reloadPlugin).toHaveBeenCalledWith(id);
    await runPluginAction({ type: 'toggle', id });
    expect(setPluginEnabled).toHaveBeenLastCalledWith(id, false);
    expect(checkPlugin).not.toHaveBeenCalled();
  });

  it('单独检查并更新对应的内置插件，保留检查结果且避免重复提交', async () => {
    const id = helper.id;
    await refreshPlugins();
    await runPluginAction({ type: 'update', id });
    expect(updatePlugin).not.toHaveBeenCalled();
    vi.mocked(checkPlugin).mockResolvedValue({ current: false, version: '1.1' });
    await runPluginAction({ type: 'check', id });
    await refreshPlugins();
    expect(checkPlugin).toHaveBeenCalledTimes(1);
    expect(checkPlugin).toHaveBeenCalledWith(id);
    expect(getState().checks.get(id)?.current).toBe(false);
    await runPluginAction({ type: 'update', id: template.id });
    await Promise.all([runPluginAction({ type: 'update', id }), runPluginAction({ type: 'update', id })]);
    expect(updatePlugin).toHaveBeenCalledTimes(1);
    expect(updatePlugin).toHaveBeenCalledWith(id);
    expect(getState().updatedId).toBe(id);
  });

  it('网页版使用内置版本，不能在线检查或下载插件', async () => {
    const id = helper.id;
    await refreshPlugins();
    vi.mocked(isDesktop).mockReturnValue(false);
    await runPluginAction({ type: 'check', id });
    setState({ checks: new Map([[id, { installed: helper.version, current: false }]]) });
    await runPluginAction({ type: 'update', id });
    expect(checkPlugin).not.toHaveBeenCalled();
    expect(updatePlugin).not.toHaveBeenCalled();
    await runPluginAction({ type: 'toggle', id });
    expect(setPluginEnabled).toHaveBeenCalledWith(id, true);
  });

  it('重新检查失败时显示错误并移除旧的更新按钮', async () => {
    const id = helper.id;
    await refreshPlugins();
    vi.mocked(checkPlugin).mockResolvedValueOnce({ current: false }).mockRejectedValueOnce(new Error('网络异常'));
    await runPluginAction({ type: 'check', id });
    expect(getState().failure).toBeUndefined();
    await runPluginAction({ type: 'check', id });
    expect(getState().failure).toEqual({ id, message: '网络异常' });
    expect(getState().checks.has(id)).toBe(false);
    expect(getState().busy).toBeUndefined();
  });

  it('忽略迟到的状态，已更换版本的插件需重新检查', async () => {
    await refreshPlugins();
    vi.mocked(checkPlugin).mockResolvedValue({ current: false });
    await runPluginAction({ type: 'check', id: helper.id });
    let finish!: (data: PluginInfo[]) => void;
    vi.mocked(listPlugins).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const oldRead = refreshPlugins();
    vi.mocked(listPlugins).mockResolvedValueOnce([{ ...helper, version: '2.0' }, template]);
    await refreshPlugins();
    finish([helper, template]);
    await oldRead;
    expect(getState().plugins[0].version).toBe('2.0');
    expect(getState().checks.size).toBe(0);
  });
});
