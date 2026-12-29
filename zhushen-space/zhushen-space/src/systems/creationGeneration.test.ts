import { PRIVATE_ARCHIVE_FIELDS } from './privateArchive';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraft, resolveCreation } from './characterCreation';
import { genCreationCompanions, genCreationItems } from './creationGeneration';

const api = vi.hoisted(() => ({
  route: vi.fn(), send: vi.fn(),
  settings: { textUseSharedApi: true, api: 'shared', textApi: 'text' },
  items: { itemUseSharedApi: true, itemApi: 'items' },
}));
vi.mock('../promptRules', () => ({ ITEM_FIXED_FORMAT_RULE: '物品格式', AFFIX_EFFECT_RULE: '词缀效果' }));
vi.mock('../store/itemStore', () => ({ useItems: { getState: () => api.items } }));
vi.mock('../store/settingsStore', () => ({
  useSettings: { getState: () => api.settings }, resolveApiChain: api.route,
  resolveFeatureApiChain: (key: string, shared: boolean, own: string, settings: typeof api.settings) =>
    api.route(key, shared ? (settings.textUseSharedApi ? settings.api : settings.textApi) : own),
}));
vi.mock('./npcEvolutionHelpers', () => ({ getNpcApi: () => 'npc' }));
vi.mock('./apiChat', () => ({ apiChatFallback: api.send }));

const hero = resolveCreation({
  ...createDraft(), name: '蓝山', race: '精灵', raceDetail: '森之民', talentName: '巧匠',
});
const chain = [{ baseUrl: 'mock', apiKey: 'mock' }];
const named = Array.from({ length: 15 }, (_, i) => ({ name: String(i) }));
const parse = vi.fn(() => [null, {}, { name: '' }, ...named]);

describe('开局物品和随从预览', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.route.mockReturnValue(chain);
    api.send.mockResolvedValue({ content: '模型原始内容' });
  });

  it('物资和随从各自接收取消信号，取消一个不影响另一个', async () => {
    const items = new AbortController();
    const allies = new AbortController();
    await genCreationItems('普通干粮', hero, parse, items.signal);
    await genCreationCompanions('小满', hero, parse, allies.signal);
    items.abort();
    expect(api.send.mock.calls[0][2].signal.aborted).toBe(true);
    expect(api.send.mock.calls[1][2].signal).toBe(allies.signal);
    expect(allies.signal.aborted).toBe(false);
  });

  it.each([
    [false, true, 'items'],
    [true, false, 'text'],
    [true, true, 'shared'],
  ] as const)('物品路由继承设置（物品共享 %s，正文共享 %s），只保留前 12 件有名称的物品', async (itemShared, textShared, expected) => {
    api.items.itemUseSharedApi = itemShared;
    api.settings.textUseSharedApi = textShared;
    const items = await genCreationItems('  木工工具  ', hero, parse);
    expect(api.route).toHaveBeenCalledWith('item', expected);
    expect(api.send).toHaveBeenCalledWith(chain, [
      { role: 'system', content: expect.stringContaining('物品格式\n词缀效果') },
      { role: 'user', content: expect.stringMatching(/种族:精灵\(森之民\).*天赋:巧匠\n\n【玩家想要的携带物品】\n木工工具\n/) },
    ], { promptTask: 'creationItems', timeoutMs: 120000 });
    expect(parse).toHaveBeenCalledWith('模型原始内容');
    expect(items).toEqual(named.slice(0, 12));
  });

  it('随从走 NPC 路由，提示模型跳过六维，只保留前 4 名有姓名的随从', async () => {
    const companions = await genCreationCompanions(' 队友 ', hero, parse);
    expect(api.route).toHaveBeenCalledWith('npc', 'npc');
    expect(api.send).toHaveBeenCalledWith(chain, [
      { role: 'system', content: expect.stringContaining('不要手写六维数值') },
      { role: 'user', content: expect.stringContaining('【玩家想要的随行人物】\n队友\n') },
    ], { promptTask: 'creationCompanions', timeoutMs: 120000 });
    expect(companions).toEqual(named.slice(0, 4));
  });

  it('空提示直接返回，路由缺失时交给创角页显示配置错误', async () => {
    for (const generate of [genCreationItems, genCreationCompanions]) {
      expect(await generate('  ', hero, parse)).toEqual([]);
    }
    expect(api.route).not.toHaveBeenCalled();
    api.route.mockReturnValue([]);
    await expect(genCreationItems('木工工具', hero, parse)).rejects.toThrow('物品演化 API 未配置');
    await expect(genCreationCompanions('队友', hero, parse)).rejects.toThrow('NPC 演化 API 未配置');
    expect(api.send).not.toHaveBeenCalled();
  });

  it('请求失败不覆盖预览，保留原错误供界面处理', async () => {
    api.send.mockRejectedValueOnce(new Error('请求超时'));
    await expect(genCreationItems('木工工具', hero, parse)).rejects.toThrow('请求超时');
    expect(parse).not.toHaveBeenCalled();
  });
});

it('开局随从首次调用必须提交完整私密档案，漏项直接报错，零值保留，非适用角色不接收', async () => {
  const profile = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, k === '处女' ? '是' : /次数|人数/.test(k) ? 0 : '春晓的' + k]));
  const ally = { name: '春晓', gender: '女性', age: 25 };
  api.route.mockReturnValue(chain);
  api.send.mockReset().mockResolvedValue({ content: '数据' });
  const result = await genCreationCompanions('随从', hero, () => [
    { ...ally, privateArchive: profile }, { ...ally, name: '阿明', gender: '男', privateArchive: profile },
  ]);
  expect(api.send).toHaveBeenCalledTimes(1);
  expect(api.send.mock.calls[0][1][0].content).toContain(JSON.stringify(PRIVATE_ARCHIVE_FIELDS));
  expect(result[0]).toMatchObject({ gender: '女', privateArchive: profile });
  expect(result[1]).not.toHaveProperty('privateArchive');
  for (const privateArchive of [undefined, { ...profile, 关系定位: '待补录' }, { ...profile, 关系定位: '' }, { ...profile, 关系定位: '未知' },
    Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k,'未知']))]) {
    api.send.mockClear();
    await expect(genCreationCompanions('随从', hero, () => [{ ...ally, privateArchive }])).rejects.toThrow(/私密档案首建/);
    expect(api.send).toHaveBeenCalledTimes(1);
  }
});
