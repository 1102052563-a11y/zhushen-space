import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { lkCharTrait, useLocks } from '../store/lockStore';
import { buildPlayerSystemPrompt, extractPlayerPresetFromJson, usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { playerTalentGrowth } from './driftGuard';
import { completeEvolutionCommands } from './evolutionRequest';
import { createEvolutionBudget } from './evolutionSchedule';
import { useLedger } from './ledger/ledgerStore';
import { createPlayerEvolution } from './playerEvolution';
import { clearTurnChanges } from './turnChanges';
import { enforceTurnConsistency } from './turnConsistency';
import { TurnSettlement } from './turnSettlement';

const restore = [useCharacters, usePlayer, useSettings, useLocks, useLedger].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const endpoint = { ...useSettings.getState().api, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };
const original = extractPlayerPresetFromJson(readFileSync('public/presets/player.json', 'utf8'))!.entries;
const talent = { name: '听潮', category: '技巧类', level: 'Lv.1', rarity: 'D', source: '开局自带',
  effect: '听出十米内的脚步', desc: '潮声回响', attrBonus: '敏捷+1' };
const talents = () => useCharacters.getState().characters.B1.traits;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useSettings.setState({ api: endpoint, apiRoutes: {}, textUseSharedApi: true, phaseSched: {} });
  usePlayer.setState(s => ({ playerUseSharedApi: true, settings: { ...s.settings, enabled: true, entries: original } }));
  useCharacters.getState().addTrait('B1', talent);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearTurnChanges();
  restore.forEach(reset => reset());
  localStorage.clear();
});

async function run(story: string, content: string) {
  const book = new TurnSettlement(4);
  const current = () => true;
  const baseline = { turn: 4, ts: Date.now(), stores: {
    'drpg-characters': JSON.stringify({ state: { characters: useCharacters.getState().characters } }),
  } };
  const player = createPlayerEvolution({
    currentTurn: () => 4, eventBook: () => book, evolutionTurn: () => ({ turn: 4, current, latest: current }),
    setPlayerPhaseRunning: vi.fn(), setPlayerPhaseLog: vi.fn(),
  });
  const request = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ api: endpoint, content });
  const { controls } = createEvolutionBudget(4, 0, vi.fn(), current);
  expect(await player(story, false, { ...controls, smart: true, raw: story, latest: story, plan: new Set(['player']) })).toBe(true);
  enforceTurnConsistency(story, baseline);
  expect(request).toHaveBeenCalledTimes(1);
  return request.mock.calls[0][1][0].content;
}

it('原版预设在发送时解除旧上限，用户改过的同名条目不被替换', () => {
  const prompt = buildPlayerSystemPrompt(original);
  expect(prompt).not.toMatch(/最多\s*3\s*个|不可重复类型|三重硬约束|未达3个上限|先校验3个上限/);
  const guard = original.find(e => e.identifier === 'standalone-player-trait-write-guard')!;
  const custom = { ...guard, content: guard.content + '\n自订天赋规则' };
  expect(buildPlayerSystemPrompt([custom])).toBe(custom.content);
});

it('旧预设无档案占位符时仍发送天赋细节，中文同名升级在回合收尾后保留原评级和锁定字段', async () => {
  usePlayer.setState(s => ({ settings: { ...s.settings, entries: [{ ...original[0], content: '按本轮剧情维护档案', enabled: true }] } }));
  useLocks.getState().lock(lkCharTrait('B1', '听潮', 'attrBonus'), '敏捷+1');
  const prompt = await run('你的「听潮」由 Lv.1 升至 Lv.2。', '<upstore>addTalent("B1",{"名称":"听潮","等级":"Lv.2","效果":"听出二十米内的脚步","属性加成":"敏捷+2"})</upstore>');
  for (const text of Object.values(talent)) expect(prompt).toContain(text);
  expect(talents()).toMatchObject([{ ...talent, level: 'Lv.2', effect: '听出二十米内的脚步' }]);
});

it('已持有同类型三个天赋时，结构化回复仍能新增第四个，并保留原有天赋', async () => {
  for (const name of ['寻迹', '识路']) useCharacters.getState().addTrait('B1', { ...talent, name });
  const next = { ...talent, name: '夜视', effect: '辨别暗处轮廓' };
  useSettings.setState({ variableJson: true });
  await run('你觉醒了新天赋「夜视」，能够辨别暗处轮廓。', JSON.stringify({ 更新: [{ op: 'call', name: 'addTrait', args: ['B1', next] }] }));
  expect(talents().map(t => t.name)).toEqual(['听潮', '寻迹', '识路', '夜视']);
  expect(talents()[3]).toMatchObject(next);
});

it.each(['你用天赋「听潮」辨别脚步。', '你用「听潮」后，武器升级了。', '天赋「听潮」升级失败。', '队友的天赋「听潮」完成二次觉醒。'])('收尾回退无依据的天赋改写 %s', async story => {
  await run(story, '<upstore>addTalent("B1",{"name":"听潮","level":"Lv.9"})</upstore>');
  expect(talents()).toMatchObject([talent]);
});

it('本轮天赋受到封印时仍能更新效果', async () => {
  await run('你的「听潮」被封印。', '<upstore>addTalent("B1",{"name":"听潮","effect":"封印中"})</upstore>');
  expect(talents()).toMatchObject([{ ...talent, effect: '封印中' }]);
});

it('不接受无名或字段冲突的主角天赋', () => {
  expect(() => completeEvolutionCommands('<upstore>addTalent("B1",{"效果":"微光"})</upstore>', '主角')).toThrow('天赋名称');
  expect(() => completeEvolutionCommands('<upstore>addTrait("B1",{"name":"听潮","名称":"夜视"})</upstore>', '主角')).toThrow('冲突');
});

it.each(['你使用「听潮」后，短刀升级了。', '你还未升级天赋「听潮」。', '「听潮」升级失败。', '如果「听潮」升至A级，就能谛听远方。', '队友的「听潮」等级提高到了二级。', '你回忆起此前升级天赋「听潮」的经历。'])('不会因无关或未成真的叙述要求升级 %s', story => {
  expect(playerTalentGrowth('听潮', story)).toBe(false);
});
it.each(['你的「听潮」由 Lv.1 升至 Lv.2。', '天赋听潮完成二次觉醒。', '你升级了天赋「听潮」。', '【听潮：C → B】', '「听潮」Lv.1 → Lv.2。', '「听潮」Lv.2 -> Lv.3。', '听潮 B ⇒ A。'])('识别正文明确的天赋成长 %s', story => {
  expect(playerTalentGrowth('听潮', story)).toBe(true);
});
