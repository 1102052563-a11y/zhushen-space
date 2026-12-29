import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useSettings } from '../../store/settingsStore';
import { usePlayer } from '../../store/playerStore';
import * as api from '../apiChat';
import { prepareMvuRefinement, readRefinements } from './refine';

const settings = useSettings.getState();
const player = usePlayer.getState();
const characters = useCharacters.getState();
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
  usePlayer.setState(player, true);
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
