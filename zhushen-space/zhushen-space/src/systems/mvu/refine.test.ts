import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useFaction } from '../../store/factionStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { usePlayer } from '../../store/playerStore';
import * as api from '../apiChat';
import { prepareMvuRefinement, readRefinements } from './refine';

const settings = useSettings.getState();
const player = usePlayer.getState();
const misc = useMisc.getState();
const npc = useNpc.getState();
const characters = useCharacters.getState();
const factions = useFaction.getState();
const ep = { ...settings.api, baseUrl: 'https://example.test/v1', apiKey: 'fictional-key', modelId: 'mvu' };
const custom = '补写动作细节，切勿复述。';
const text = '压低重心，借对方招架的空隙让过来势，顺势撤步。';
const entry = { 编号: 3, 目标: '主角 · 技能「卸力」', 原文: '让开对方的刀锋，趁机退步。', 依据: {}, 最多字数: 180 };
const response = (id: number, value = text) => JSON.stringify({ 细化: [{ 编号: id, 补充: value }] });
const current = () => true;
const signal = new AbortController().signal;

beforeEach(() => {
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep, apiRoutes: {}, mvuRefinePrompt: custom, variableJson: true });
  useCharacters.setState({ characters: { B1: { id: 'B1', traits: [], skills: Array.from({ length: 25 }, (_, i) => ({
    id: 'S_' + i, name: '卸力' + i, effect: '引开来势', desc: '', addedAt: 1, level: 'Lv.1',
  })) } } });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
  useCharacters.setState(characters, true);
  useFaction.setState(factions, true);
  usePlayer.setState(player, true);
  useMisc.setState(misc, true);
  useNpc.setState(npc, true);
});

it('只接受本批编号和新增文字，防止路径越权、指令、重复键和重复提交', () => {
  const read = (content: string) => readRefinements(content, [entry]);
  expect(read(response(3)).additions.get(3)).toBe(text);
  for (const bad of [response(2), response(3).slice(0, -1), '{"细化":[],"细化":[]}',
    '{"细化":[{"编号":3,"补充":"无","path":"/主角/生命值"}]}', '{"更新":[]}',
    '{"细化":[{"编号":3,"补充":"内容"},{"编号":3,"补充":"内容"}]}',
    response(3, '在这段话里夹带 addSkill(主角) 指令'), response(3, '混入恶意标签 <script>'),
  ]) expect(() => read(bad)).toThrow();
  for (const invalid of [entry.原文, entry.原文 + text, '略', '额外提升力量５点，直到战斗结束。', '重复'.repeat(120)]) {
    expect(read(response(3, invalid)).additions.size).toBe(0);
  }
});

it('按整份存档分批，独立预设和 MVU 专用路由生效，预览无写入且只可提交一次', async () => {
  const ids: number[] = [];
  const spy = vi.spyOn(api, 'apiChatFallback').mockImplementation(async (chain, messages, options) => {
    expect(chain[0].modelId).toBe('mvu');
    expect(options?.extraForApi?.(ep)).toMatchObject({ response_format: { type: 'json_object' } });
    expect(messages[0].content).toContain(custom);
    expect(JSON.stringify(messages)).not.toContain(ep.apiKey);
    const entries = JSON.parse(messages[1].content).条目 as typeof entry[];
    ids.push(...entries.map(e => e.编号));
    return { api: ep, content: response(entries[0].编号) };
  });
  const plan = prepareMvuRefinement();
  const progress = vi.fn();
  const result = await plan.request(signal, current, progress);
  expect(plan.batches).toBeGreaterThan(1);
  expect(progress).toHaveBeenCalledTimes(plan.batches);
  expect(spy).toHaveBeenCalledTimes(plan.batches);
  expect(ids).toEqual(Array.from({ length: plan.count }, (_, i) => i + 1));
  const skills = () => useCharacters.getState().characters.B1.skills;
  expect(skills()[0].effectDetail).toBeUndefined();
  expect(result.preview.updates[0]).toContain(text);
  expect(result.commit().checked).toBe(plan.count);
  expect(skills()[0].effectDetail).toBe(text);
  expect(() => result.commit()).toThrow();
  expect(spy).toHaveBeenCalledTimes(plan.batches);
});

it('跟随正文路由，后批截断、取消和请求失败均不写入前批，错误不泄漏密钥', async () => {
  useSettings.setState({ mvuUseSharedApi: true, textUseSharedApi: false, textApi: { ...ep, modelId: 'text' } });
  const spy = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: response(1) })
    .mockResolvedValueOnce({ api: ep, content: '{"细化":[]}', finish: 'length' })
    .mockRejectedValueOnce(Error(ep.apiKey));
  const plan = prepareMvuRefinement();
  await expect(plan.request(signal, current, vi.fn())).rejects.toThrow('第 2 批细化结果被截断');
  expect(spy.mock.calls[0][0][0].modelId).toBe('text');
  await expect(plan.request(signal, current, vi.fn())).rejects.toThrow('第 1 批 MVU 请求失败');
  const controller = new AbortController();
  controller.abort();
  await expect(plan.request(controller.signal, current, vi.fn())).rejects.toThrow('已停止');
  expect(spy).toHaveBeenCalledTimes(3);
  expect(useCharacters.getState().characters.B1.skills[0].effectDetail).toBeUndefined();
});

it('预览后变更角色或回合即失效，无法覆盖新存档', async () => {
  vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: ep, content: response(1) })
    .mockResolvedValue({ api: ep, content: '{"细化":[]}' });
  const result = await prepareMvuRefinement().request(signal, current, vi.fn());
  usePlayer.getState().setProfile({ name: '新角色' });
  expect(() => result.commit()).toThrow('已变化');
  expect(useCharacters.getState().characters.B1.skills[0].effectDetail).toBeUndefined();
});

it('旧档空势力资料可查原作补齐，原作实权负责人优先于现场队长，预览确认后才写入', async () => {
  useCharacters.setState({ characters: {} });
  useMisc.setState({ worldName: '生化危机1', worldTime: '2002年9月26日 00:26' });
  usePlayer.getState().setProfile({ location: '蜂巢地下站台' });
  factions.upsertFaction('F1', { name: '保护伞公司', worldName: '生化危机1', relations: '警局：中立', favorToPlayer: -12 });
  const original = useFaction.getState().factions.F1;
  const before = useNpc.getState().npcs;
  const spy = vi.spyOn(api, 'apiChatFallback').mockImplementation(async (_chain, messages) => {
    const batch = JSON.parse(messages[1].content).条目 as typeof entry[];
    const rows = batch.filter(e => e.目标.startsWith('势力「保护伞公司」'));
    const values: Record<string, string> = { 首领: '詹姆斯·薛德', 资产: '蜂巢地下研究设施', 类型: '跨国制药企业', 地盘: '浣熊市' };
    return { api: ep, content: JSON.stringify({ 细化: rows.flatMap(e => {
      const value = values[e.目标.split(' · ')[1]];
      return value ? [{ 编号: e.编号, 补充: value }] : [];
    }) }) };
  });
  const result = await prepareMvuRefinement().request(signal, current, vi.fn());
  const messages = spy.mock.calls.find(([, rows]) => rows[1].content.includes('保护伞公司'))![1];
  expect(messages[0].content).toContain(custom);
  expect(messages[0].content).toContain('可靠的原作设定');
  expect(messages[0].content).toContain('整个组织');
  expect(messages[1].content).not.toMatch(/factionValue|警局：中立|对主角态度/);
  expect(JSON.parse(messages[1].content).条目).toContainEqual(expect.objectContaining({
    目标: '势力「保护伞公司」 · 首领', 原文: '',
    依据: expect.objectContaining({ 世界: '生化危机1', 地点: '蜂巢地下站台', 原作参考: '亚历山大·艾萨克斯' }),
  }));
  expect(result.preview.updates).toContain('势力「保护伞公司」 · 首领\n＋亚历山大·艾萨克斯');
  expect(useFaction.getState().factions.F1).toBe(original);
  result.commit();
  expect(useFaction.getState().factions.F1).toEqual({ ...original, leader: '亚历山大·艾萨克斯', assets: '蜂巢地下研究设施',
    type: '跨国制药企业', territory: '浣熊市' });
  expect(useNpc.getState().npcs).toBe(before);
  expect((await prepareMvuRefinement().request(signal, current, vi.fn())).preview.updates).toEqual([]);
});

it('自定义预设下为旧档补原著关系，过滤别名、自指和伪编号，预览后只追加缺失目标', async () => {
  useCharacters.setState({ characters: {} });
  useMisc.setState({ worldName: '雾港', worldTime: '入港前夜' });
  usePlayer.getState().setProfile({ name: '叶舟' });
  const original = 'B1:初见；C2:已决裂;青·石:失联';
  npc.upsertNpc('C1', { name: '罗青', npcTag: '土著', onScene: true, relations: original, background: '原著中的守灯人' });
  npc.upsertNpc('C2', { name: '桐舟', onScene: false, extra: { 别名: '阿桐' }, relations: 'B1:熟人' });
  npc.upsertNpc('C3', { name: '周平', onScene: false, relations: '' });
  const before = useNpc.getState().npcs;
  const proposals: Record<string, string> = {
    'NPC「罗青」 · 关系图谱': '桐舟:好友;阿桐:好友;青石:同门;罗青:自己;叶舟:兄长;C999:学生;林烛：师父；林烛:仇人',
    'NPC「桐舟」 · 关系图谱': '夏沐:同门',
    'NPC「周平」 · 关系图谱': '许暮:宿敌',
  };
  const spy = vi.spyOn(api, 'apiChatFallback').mockImplementation(async (_chain, messages) => {
    const batch = JSON.parse(messages[1].content).条目 as typeof entry[];
    const rows = batch.filter(e => proposals[e.目标]);
    return { api: ep, content: JSON.stringify({ 细化: rows.map(e => ({ 编号: e.编号, 补充: proposals[e.目标] })) }) };
  });
  const result = await prepareMvuRefinement().request(signal, current, vi.fn());
  const messages = spy.mock.calls[0][1];
  expect(messages[0].content).toContain(custom);
  expect(messages[0].content).toMatch(/关系图谱.*姓名:关系.*原著.*从未登场.*未来/);
  expect(messages[1].content).not.toContain('newRelations');
  expect(JSON.parse(messages[1].content).条目).toContainEqual(expect.objectContaining({
    目标: 'NPC「罗青」 · 关系图谱', 原文: original,
    依据: expect.objectContaining({ 世界: '雾港', 当前时间: '入港前夜', 背景: '原著中的守灯人', 已有编号: 'C2=桐舟' }),
  }));
  expect(result.preview.updates).toEqual([
    'NPC「罗青」 · 关系图谱\n＋林烛:师父', 'NPC「桐舟」 · 关系图谱\n＋夏沐:同门', 'NPC「周平」 · 关系图谱\n＋许暮:宿敌',
  ]);
  expect(useNpc.getState().npcs).toBe(before);
  result.commit();
  expect(useNpc.getState().npcs).toEqual({
    C1: { ...before.C1, relations: original + ';林烛:师父' },
    C2: { ...before.C2, relations: 'B1:熟人;夏沐:同门' },
    C3: { ...before.C3, relations: '许暮:宿敌' },
  });
  const again = await prepareMvuRefinement().request(signal, current, vi.fn());
  expect(again.preview.updates).toEqual([]);
  expect(again.preview.skipped).toHaveLength(3);
});
