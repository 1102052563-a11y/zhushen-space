import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentSkills } from '../store/agentSkillStore';
import { useSettings } from '../store/settingsStore';
import { compressWithMark, decompressMaybe, flushPersistWrites, isCompressed } from './compressedStorage';
import * as wbDb from './wbDb';
import * as chatDb from './chatDb';
import * as folder from './folderBackup';
import { saveDb } from './saveDb';
import { backupCurrentToFolder, externalSlot, importSlot, type SaveSlot } from './saveManager';
import { importMigration, migrationBlob, readMigration } from './portableMigration';
import { stripKeys } from './portableSecrets';

function sample(): SaveSlot {
  const stores = {
    'drpg-misc': compressWithMark(JSON.stringify({
      state: { miscApi: { apiKey: 'secret-main' }, turnCount: 45, key: '金币' }, version: 0,
    })),
    'drpg-settings': JSON.stringify({ state: { vectorMemory: { rerankKey: 'secret-rerank' } } }),
    'drpg-agentskills': JSON.stringify({ state: { writerNotes: { X: 'private notes' } } }),
    'unknown-field': 'unrelated',
  };
  const messages = [{ id: 1, role: 'assistant', content: '剧情' }];
  return {
    id: 'autosave', name: '主线', appVersion: '1', createdAt: 1, updatedAt: 1,
    preview: { turn: 45, playerName: '主角', location: '地点', lastText: '剧情' },
    data: { stores, messages, undo: { stores, messages }, images: { player: 'avatar' },
      narrativeArchive: [{ role: 'user', content: '上一世界' }] },
  };
}

const initial = useSettings.getState();
const noExtras = { config: false, agents: false };
const all = { config: true, agents: true };

// 仅模拟事务生命周期，手动触发 complete / abort，确保不会在请求排队后提前报成功。
function stubTransaction() {
  const add = vi.fn();
  const tx = {
    objectStore: () => ({ add }), abort: vi.fn(), error: new Error('quota'),
    oncomplete: () => {}, onabort: () => {},
  };
  const db = { transaction: vi.fn(() => tx), close: vi.fn() };
  vi.stubGlobal('indexedDB', {
    open() {
      const request = { result: db, onsuccess: () => {} };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  });
  return { tx, db, add };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSettings.setState(initial);
  useAgentSkills.setState({ skills: [], subagents: [], writerNotes: {} });
  flushPersistWrites();
  localStorage.clear();
});

describe('便携存档', () => {
  it('一次写事务只执行 add，直到事务完成才报告成功', async () => {
    const { db, tx, add } = stubTransaction();
    const done = vi.fn();
    const pending = saveDb.addMany([{ id: '1' }, { id: '2' }]).then(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(add.mock.calls).toEqual([[{ id: '1' }], [{ id: '2' }]]);
    expect(done).not.toHaveBeenCalled();
    tx.oncomplete();
    await pending;
    expect(done).toHaveBeenCalledTimes(1);
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it('事务因配额中止时不应用可选技能，不覆盖本地内容', async () => {
    const { db, tx } = stubTransaction();
    const file = readMigration(JSON.stringify({ kind: 'zhushen-migration', formatVersion: 1, slots: [sample()],
      agents: { skills: [], subagents: [], writerNotes: { A: '来自迁移包' } } }));
    const pending = importMigration(file, all);
    await new Promise((resolve) => setTimeout(resolve, 0));
    tx.onabort();
    await expect(pending).rejects.toThrow('quota');
    expect(useAgentSkills.getState().writerNotes).toEqual({});
    expect(db.close).toHaveBeenCalledTimes(1);
  });

  it('同步插入异常时主动回滚此前的请求并关闭连接', async () => {
    const { db, tx, add } = stubTransaction();
    add.mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw new Error('bad record'); });
    await expect(saveDb.addMany([{}, {}])).rejects.toThrow('bad record');
    expect(tx.abort).toHaveBeenCalledOnce();
    expect(db.close).toHaveBeenCalledOnce();
  });

  it('过滤嵌套凭据和 URL，保留游戏字段与关键字', () => {
    const result = stripKeys({
      apiToken: 'secret-nai', localOpenaiKey: 'secret-tts', depthKey: 'secret-depth',
      rerankKey: 'secret-rerank', adminKey: 'secret-admin', token: 'secret-session',
      baseUrl: 'https://user:secret@example.org/v1?key=secret&model=keep',
      apiBase: 'https://example.org/?api_key=secret', headers: { Authorization: 'Bearer secret' },
      workflowJson: JSON.stringify({ api_key: 'secret', model: 'keep' }),
      key: ['变量'], builtinKey: 'world', maxTokens: 123,
    });
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(result).toMatchObject({ key: ['变量'], builtinKey: 'world', maxTokens: 123, baseUrl: 'https://example.org/v1?model=keep' });
    expect(JSON.parse(result.workflowJson).model).toBe('keep');
  });

  it('移除地址凭据时保留字面量模式和生图代理占位符', () => {
    expect(stripKeys({ baseUrl: 'https://model.test/chat?key=private&v=1#', corsProxy: 'https://svc.test/?url={url}&token=secret' }))
      .toEqual({ baseUrl: 'https://model.test/chat?v=1#', corsProxy: 'https://svc.test/?url={url}' });
  });

  it('递归清除代理查询中的上游凭据，保留路径和普通参数', () => {
    const upstream = 'https://name:secret@api.example/v1?api_key=secret&model=keep';
    const inner = 'https://gw.example/api/gw/proxy?url=' + encodeURIComponent(upstream);
    const proxy = '/api/gw/proxy?token=secret&url=' + encodeURIComponent(inner);
    const clean = stripKeys({ baseUrl: proxy }).baseUrl;
    expect(clean).not.toContain('secret');
    expect(clean).toBe('/api/gw/proxy?url=' + encodeURIComponent(
      'https://gw.example/api/gw/proxy?url=' + encodeURIComponent('https://api.example/v1?model=keep')));
  });

  it('兼容旧版主角自定义存储、交易托管、压缩事件核心，未知键不解析', async () => {
    const data = sample();
    const stores = {
      'zhushen-save-v1': JSON.stringify({ version: 1, player: { hp: 23 }, enhanceLevels: {} }),
      'drpg-trade-escrow': JSON.stringify({ listing: { item: 'abc' } }),
      'drpg-trade-coin-escrow': JSON.stringify({ bid: { price: 12 } }),
      'drpg-wallet': compressWithMark(JSON.stringify({ balance: 12, events: [] })),
    };
    data.data.stores = { ...stores, 'drpg-unknown': 'legacy' };
    expect((await externalSlot(data)).data.stores).toEqual(stores);
  });

  it('单档和 undo 都按白名单过滤、解压脱敏、恢复原格式，原槽仍可用', async () => {
    const source = sample();
    const safe = await externalSlot(source);
    for (const stores of [safe.data.stores, safe.data.undo!.stores]) {
      expect(stores).not.toHaveProperty('unknown-field');
      expect(isCompressed(stores['drpg-misc'])).toBe(true);
      expect(JSON.parse(decompressMaybe(stores['drpg-misc'])!)).toEqual({
        state: { miscApi: { apiKey: '' }, turnCount: 45, key: '金币' }, version: 0,
      });
      expect(stores['drpg-settings']).not.toContain('secret-rerank');
    }
    expect(decompressMaybe(source.data.stores['drpg-misc'])).toContain('secret-main');
    const add = vi.spyOn(saveDb, 'addMany').mockResolvedValue(undefined);
    const id = await importSlot(JSON.stringify(source));
    expect(id).not.toBe('autosave');
    expect(add.mock.calls[0][0]).toEqual([{ ...safe, id, updatedAt: expect.any(Number) }]);
  });

  it('文件夹备份在开始界面取持久化对话，写入前完成脱敏', async () => {
    vi.spyOn(saveDb, 'get').mockResolvedValue(sample());
    vi.spyOn(chatDb, 'loadAll').mockResolvedValue([{ id: 1, role: 'user', content: '开场' }]);
    vi.spyOn(chatDb, 'loadArchive').mockResolvedValue([]);
    const write = vi.spyOn(folder, 'writeFile').mockResolvedValue();
    localStorage.setItem('drpg-settings', sample().data.stores['drpg-settings']);
    await backupCurrentToFolder([]);
    const text = write.mock.calls[0][1];
    expect(text).not.toContain('secret-rerank');
    const data = JSON.parse(text).data;
    expect(data.messages[0].content).toBe('开场');
    expect(decompressMaybe(data.undo.stores['drpg-misc'])).not.toContain('secret-main');
  });

  it('批量迁移整包预览无副作用，导入新 ID，不默认覆盖本机配置和技能库', async () => {
    const add = vi.spyOn(saveDb, 'addMany').mockResolvedValue(undefined);
    vi.spyOn(saveDb, 'get').mockResolvedValue(sample());
    useAgentSkills.getState().setWriterNotes('预设', '作者指令');
    useSettings.setState({ systemPrompt: '来源配置' });
    const file = readMigration(await (await migrationBlob(['A', 'B'], [], all)).text());
    expect(file.slots[0].data.undo?.stores).not.toHaveProperty('drpg-agentskills');
    expect(file.slots[0].data.stores).not.toHaveProperty('drpg-settings');
    useAgentSkills.setState({ writerNotes: {} });
    useSettings.setState({ systemPrompt: '本机配置' });
    expect(add).not.toHaveBeenCalled();
    const { ids } = await importMigration(file, noExtras);
    expect(new Set(ids).size).toBe(2);
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toHaveLength(2);
    expect(add.mock.calls[0][0][0]).toMatchObject({ data: { images: { player: 'avatar' }, narrativeArchive: sample().data.narrativeArchive } });
    expect(useSettings.getState().systemPrompt).toBe('本机配置');
    expect(useAgentSkills.getState().writerNotes).toEqual({});
  });

  it('可独立迁移用户世界书、预设和 Agent，保留本机有密钥的连接', async () => {
    const write = vi.spyOn(wbDb, 'saveWb').mockResolvedValue();
    const book = { id: 'book', name: '自制', entries: [], enabled: true, createdAt: 1 };
    const preset = { id: 'preset', name: '自制预设', entries: [], regexScripts: [] };
    useSettings.setState({ worldBooks: [book, { ...book, id: 'builtin', builtin: true }], textPresets: [preset],
      api: { ...initial.api, apiKey: 'secret-main', baseUrl: 'https://source.test' } });
    useAgentSkills.setState({ skills: [{ name: '技能', files: [{ path: 'SKILL.md', content: '说明' }] }],
      subagents: [{ id: 'agent', name: '审校', desc: '检查' }], writerNotes: { '自制预设': '作者指令' } });
    const text = await (await migrationBlob([], [], all)).text();
    expect(text).not.toContain('secret-main');
    const file = readMigration(text);
    expect(file.config?.stores['drpg-settings'].worldBooks).toEqual([book]);
    useSettings.setState({ worldBooks: [], textPresets: [], api: { ...initial.api, apiKey: 'local-key', baseUrl: 'https://local.test' } });
    useAgentSkills.setState({ skills: [], subagents: [], writerNotes: {} });
    await expect(importMigration(file, noExtras)).rejects.toThrow('请选择');
    await importMigration(file, all);
    expect(useSettings.getState().api).toMatchObject({ apiKey: 'local-key', baseUrl: 'https://local.test' });
    expect(write).toHaveBeenCalledWith({ worldBooks: [book], textWorldBooks: [], textPresets: [preset] });
    expect(useAgentSkills.getState()).toMatchObject({ skills: [{ name: '技能' }], subagents: [{ id: 'agent' }], writerNotes: { '自制预设': '作者指令' } });
  });

  it('拒绝坏压缩串、未知版本和无进度的包，失败时不新增部分存档', async () => {
    const add = vi.spyOn(saveDb, 'addMany').mockResolvedValue(undefined);
    const broken = sample();
    broken.data.stores['drpg-misc'] = 'LZ';
    await expect(externalSlot(broken)).rejects.toThrow('脱敏');
    expect(() => readMigration('{"kind":"zhushen-migration","formatVersion":42,"slots":[]}')).toThrow('版本');
    await expect(externalSlot({ ...sample(), data: { stores: {}, messages: [] } })).rejects.toThrow('存档');
    const file = readMigration(JSON.stringify({ kind: 'zhushen-migration', formatVersion: 1, slots: [sample(), broken] }));
    await expect(importMigration(file, noExtras)).rejects.toThrow('脱敏');
    expect(add).not.toHaveBeenCalled();
  });
});
