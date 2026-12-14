import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackCatalog, PackInfo } from './resourcePacks';

const host = vi.hoisted(() => ({ invoke: vi.fn(), desktop: vi.fn() }));
vi.mock('./index', () => ({ isDesktop: host.desktop }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: host.invoke,
  Channel: class { constructor(public onmessage: (data: unknown) => void) {} },
}));

const manager = async () => (await import('./resourcePacks')).resourcePacks;
const render = async () => renderToStaticMarkup(createElement((await import('../components/ResourcePacksPanel')).default));
const commands = () => host.invoke.mock.calls.map(([name]) => name);
const actions = () => host.invoke.mock.calls.filter(([name]) => name === 'manage_resource_pack').map(([, args]) => args);
const result = { damaged: false, reused: 0 };
function entry(id: string, options: Partial<PackInfo> = {}): PackInfo {
  return {
    id, files: 3, size: 2048, version: '0123456789abcdef', installedSize: 0, installedVersion: null,
    local: false, damaged: false, partial: 0, ...options,
  };
}
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { resolve, reject, promise };
}
let catalog: PackCatalog;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  host.desktop.mockReturnValue(true);
  catalog = {
    release: '0.5.0', inbox: 'offline/local',
    packs: [
      entry('wiki', { local: true }),
      entry('worlddetail', { partial: 111 }),
      entry('novel-vectors', { installedVersion: '1111111111111111', installedSize: 2010, local: true }),
      entry('portraits', { installedVersion: '0123456789abcdef', installedSize: 2048, damaged: true }),
      entry('wiki-shenmi', { installedVersion: '0123456789abcdef', installedSize: 2048 }),
    ],
  };
  host.invoke.mockImplementation(async command => {
    if (command === 'resource_packs' || command === 'check_resource_packs') return catalog;
    if (command === 'manage_resource_pack') return result;
    return undefined;
  });
});

describe('资源管理中心', () => {
  it('网页不显示、不调用桌面接口', async () => {
    host.desktop.mockReturnValue(false);
    const packs = await manager();
    await packs.refresh();
    await packs.openInbox();
    await packs.check();
    await packs.installAll();
    await packs.verifyAll();
    await packs.cancel();
    expect(await render()).toBe('');
    expect(host.invoke).not.toHaveBeenCalled();
  });

  it('本地读取不联网，版本、来源、断点和修复入口均可见，移除需要额外确认', async () => {
    const packs = await manager();
    await Promise.all([packs.refresh(), packs.refresh()]);
    const html = await render();
    for (const label of ['轮回乐园百科', '世界详情', '原著向量库', '人物立绘', '神秘复苏百科',
      '离线安装', '离线更新', '下载并修复', '继续下载', '清除断点', '已安装', '1111111111111111',
      '0123456789abcdef', 'offline/local', '2.0 KiB', '校验全部已安装包', '检查资源更新']) expect(html).toContain(label);
    expect(html).not.toContain('确认移除');
    expect(html).not.toContain('确认下载并安装');
    expect(commands()).toEqual(['resource_packs']);
    await packs.openInbox();
    await packs.check();
    expect(commands()).toEqual(['resource_packs', 'open_pack_inbox', 'check_resource_packs']);
  });

  it('检查失败保留已有清单且错误文本安全转义，失败后依旧可以刷新', async () => {
    const packs = await manager();
    await packs.refresh();
    host.invoke.mockRejectedValueOnce(new Error('<i>清单验签失败</i>'));
    await packs.check();
    expect((await render())).toContain('&lt;i&gt;清单验签失败&lt;/i&gt;');
    expect(packs.snapshot().catalog?.release).toBe('0.5.0');
    expect(packs.snapshot().phase).toBe('idle');
    await packs.refresh();
    expect(packs.snapshot().error).toBeUndefined();
  });

  it('批量离线安装始终禁止改走网络，独立任务失败不耽误其他包，完成后重读目录', async () => {
    const packs = await manager();
    await packs.refresh();
    host.invoke.mockRejectedValueOnce(new Error('离线文件已移走')).mockResolvedValueOnce({ ...result, reused: 1300 });
    await packs.installAll(true);
    expect(actions().map(({ id, localOnly, action }) => [id, localOnly, action]))
      .toEqual([['wiki', true, 'install'], ['novel-vectors', true, 'install']]);
    expect(packs.snapshot().notice).toContain('复用 1.3 KiB');
    expect((await render())).toContain('离线文件已移走');
    expect(commands().at(-1)).toBe('resource_packs');
  });

  it('全部安装只处理新增、变更和损坏项，明确下载才放行非本地包', async () => {
    const packs = await manager();
    await packs.refresh();
    await packs.installAll();
    expect(actions().map(({ id, localOnly, action }) => [id, localOnly, action])).toEqual([
      ['wiki', true, 'install'], ['worlddetail', false, 'install'],
      ['novel-vectors', true, 'install'], ['portraits', false, 'repair'],
    ]);
    expect(actions().every(args => Object.keys(args).sort().join() === 'action,id,localOnly,onProgress')).toBe(true);
  });

  it('校验只读取已安装包，损坏结果会在列表刷新后显示', async () => {
    const packs = await manager();
    await packs.refresh();
    host.invoke.mockResolvedValueOnce({ damaged: true, reused: 0 });
    await packs.verifyAll();
    expect(actions().map(({ id, action, localOnly }) => [id, action, localOnly])).toEqual([
      ['novel-vectors', 'verify', true], ['portraits', 'verify', true], ['wiki-shenmi', 'verify', true],
    ]);
    expect(packs.snapshot().notice).toContain('1 个需要修复');
    expect(packs.snapshot().phase).toBe('idle');
  });

  it('下载互斥并跟踪进度，取消后等待原生任务结束，批量队列也会停止', async () => {
    const packs = await manager();
    await packs.refresh();
    const task = pending<typeof result>();
    host.invoke.mockReturnValueOnce(task.promise);
    const download = packs.installAll();
    await packs.installAll();
    await packs.check();
    await packs.refresh();
    expect(actions()).toHaveLength(1);
    const channel = actions()[0].onProgress;
    channel.onmessage({ done: 1012, total: 2048, reused: 20 });
    channel.onmessage({ done: 3400, total: 2048, reused: 0 });
    expect(packs.snapshot().progress?.done).toBe(1012);
    expect(await render()).toContain('取消批量任务');
    await packs.cancel();
    expect(packs.snapshot().phase).toBe('cancelling');
    channel.onmessage({ done: 2000, total: 2048, reused: 0 });
    expect(packs.snapshot().progress?.done).toBe(1012);
    task.reject(new Error('资源任务已取消'));
    await download;
    expect(commands()).toEqual(['resource_packs', 'manage_resource_pack', 'cancel_resource_pack', 'resource_packs']);
    expect(packs.snapshot().notice).toContain('取消');
    expect(packs.snapshot().error).toBeUndefined();
    expect(packs.snapshot().phase).toBe('idle');
    expect(packs.snapshot().progress).toBeUndefined();
  });

  it('串行传输不受前一个包的迟到事件影响', async () => {
    const packs = await manager();
    await packs.refresh();
    const first = pending<typeof result>();
    const second = pending<typeof result>();
    host.invoke.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const download = packs.installAll(true);
    expect(actions()).toHaveLength(1);
    first.resolve(result);
    await vi.waitFor(() => expect(actions()).toHaveLength(2));
    actions()[0].onProgress.onmessage({ done: 1999, total: 2048, reused: 0 });
    expect(packs.snapshot().progress?.done).toBe(0);
    expect(packs.snapshot().current?.id).toBe('novel-vectors');
    second.resolve(result);
    await download;
    expect(packs.snapshot().notice).toContain('已安装 2 个包');
  });

  it('清除断点和移除均按包 ID 操作，不传文件路径', async () => {
    const packs = await manager();
    await packs.refresh();
    await packs.manage('worlddetail', 'clearPartial');
    await packs.manage('portraits', 'remove');
    expect(actions().map(args => [args.id, args.action, args.localOnly]))
      .toEqual([['worlddetail', 'clearPartial', true], ['portraits', 'remove', true]]);
    expect(commands().filter(name => name === 'resource_packs')).toHaveLength(3);
  });
});
