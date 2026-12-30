import { afterEach, describe, expect, it } from 'vitest';
import { flushPersistWrites } from '../systems/compressedStorage';
import { useSettings } from './settingsStore';

const initial = useSettings.getState();
const key = 'drpg-settings';

describe('阅读排版升级', () => {
  const legacy = { ...initial.reading, fontFamily: 'default', paraSpacing: 0.45 };
  it.each([
    [5, legacy, { ...legacy, fontFamily: 'song', paraSpacing: 0.8 }],
    [5, { ...legacy, fontSize: 22 }, { ...legacy, fontSize: 22 }],
    [5, { ...legacy, fontFamily: 'kai' }, { ...legacy, fontFamily: 'kai' }],
    [5, { ...legacy, dialogueHl: false }, { ...legacy, dialogueHl: false }],
    [6, legacy, legacy],
  ] as const)('v%i 仅替换整套旧默认值，保留个人选项 %#', async (version, reading, expected) => {
    localStorage.setItem(key, JSON.stringify({ version, state: { reading } }));
    await useSettings.persist.rehydrate();
    expect(useSettings.getState().reading).toEqual(expected);
  });
});

afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

it.each([
  [4, 'lenient', 'relaxed'], [4, 'manual', 'manual'], [5, 'lenient', 'lenient'],
  [5, 'native', 'native'], [5, 'relaxed', 'relaxed'], [5, 'manual', 'manual'],
] as const)('MVU 校验策略仅迁移一次 · v%s %s', async (version, mvuGuardMode, expected) => {
  localStorage.setItem(key, JSON.stringify({ version, state: { mvuGuardMode, systemPrompt: '保留原设置' } }));
  await useSettings.persist.rehydrate();
  expect(useSettings.getState()).toMatchObject({ mvuGuardMode: expected, systemPrompt: '保留原设置' });
  useSettings.getState().setMvuGuardMode('lenient');
  flushPersistWrites();
  await useSettings.persist.rehydrate();
  expect(useSettings.getState().mvuGuardMode).toBe('lenient');
});

it('紧凑叙事默认关闭，开关持久化并保留玩家前置提示词', async () => {
  expect(initial.compactNarrative).toBe(false);
  initial.setPreludePrompt('保留原文');
  useSettings.getState().setCompactNarrative(true);
  flushPersistWrites();
  await useSettings.persist.rehydrate();
  expect(useSettings.getState()).toMatchObject({ compactNarrative: true, preludePrompt: '保留原文' });
  useSettings.getState().setCompactNarrative(false);
  expect(useSettings.getState().preludePrompt).toBe('保留原文');
});

describe('全局模型提示词', () => {

  it('旧配置只移除废弃的规划和工具，保留正文、参谋与共用的番外接口', async () => {
    const routes = {
      text: ['main'], advisor: ['notes'], stateDoctor: ['check'], plot: ['extras'],
      guidance: ['a'], outline: ['b'], npcMindflow: ['c'], storyArc: ['d'], polish: ['e'],
    };
    const state = {
      apiRoutes: routes, apiRouteProfiles: [{ id: 'saved', name: '本地方案', routes }],
      plotGuidance: true, outlineEnabled: true, plotChoices: true, mindflowEnabled: true,
      planningReview: true, castBrief: true, fanficMode: true, preludePrompt: '沿着河岸走',
      worldDetailInject: { mode: 'layered', budget: 'standard', outlineFull: true },
    };
    localStorage.setItem(key, JSON.stringify({ version: 4, state }));
    await useSettings.persist.rehydrate();
    const restored = useSettings.getState();
    const kept = { text: ['main'], advisor: ['notes'], stateDoctor: ['check'], plot: ['extras'] };
    expect(restored.apiRoutes).toEqual(kept);
    expect(restored.apiRouteProfiles[0].routes).toEqual(kept);
    expect(restored.worldDetailInject).toEqual({ mode: 'layered', budget: 'standard' });
    expect(restored).toMatchObject({ fanficMode: true, preludePrompt: state.preludePrompt });
    for (const field of ['plotGuidance', 'outlineEnabled', 'plotChoices', 'mindflowEnabled', 'planningReview', 'castBrief']) {
      expect(restored).not.toHaveProperty(field);
    }
  });

  it.each(['auto', 'gemini', 'deepseek', 'off'] as const)('切换并恢复 %s 时保留原接口与自定义提示词', async profile => {
    expect(initial.promptProfile).toBe('auto');
    useSettings.setState({ systemPrompt: '玩家模板', textApi: { ...initial.textApi, modelId: 'custom-relay' } });
    const before = useSettings.getState();
    before.setPromptProfile(profile);
    expect(useSettings.getState()).toEqual({ ...before, promptProfile: profile });
    flushPersistWrites();
    const saved = localStorage.getItem(key)!;
    expect(JSON.parse(saved).state.promptProfile).toBe(profile);
    useSettings.getState().setPromptProfile(profile === 'auto' ? 'off' : 'auto');
    flushPersistWrites();
    localStorage.setItem(key, saved);
    await useSettings.persist.rehydrate();
    expect(useSettings.getState()).toMatchObject({ promptProfile: profile, systemPrompt: '玩家模板', textApi: before.textApi });
  });

  it.each([undefined, 'other', null])('旧存储或未知值 %s 回到自动匹配', async promptProfile => {
    useSettings.getState().setPromptProfile('deepseek');
    flushPersistWrites();
    localStorage.setItem(key, JSON.stringify({ version: 4, state: { promptProfile } }));
    await useSettings.persist.rehydrate();
    expect(useSettings.getState().promptProfile).toBe('auto');
  });
});

describe('普通正文输入档位', () => {
  it('新用户默认均衡，切换只修改输入档位', () => {
    expect(initial.narrativePromptMode).toBe('balanced');
    for (const mode of ['fast', 'immersive', 'original', 'balanced'] as const) {
      useSettings.getState().setNarrativePromptMode(mode);
      expect(useSettings.getState()).toEqual({ ...initial, narrativePromptMode: mode });
    }
  });

  it.each(['fast', 'balanced', 'immersive', 'original'] as const)('重载保留 %s 档', async mode => {
    useSettings.getState().setNarrativePromptMode(mode);
    flushPersistWrites();
    const saved = localStorage.getItem(key)!;
    expect(JSON.parse(saved).state.narrativePromptMode).toBe(mode);
    useSettings.getState().setNarrativePromptMode(mode === 'fast' ? 'original' : 'fast');
    flushPersistWrites();
    localStorage.setItem(key, saved);
    await useSettings.persist.rehydrate();
    expect(useSettings.getState().narrativePromptMode).toBe(mode);
  });

  it.each([
    [1, {}], [2, {}], [2, { narrativePromptMode: 'unknown' }], [2, { narrativePromptMode: null }],
  ] as const)('旧配置或未知档位回到均衡，保留玩家的生成设置（v%i）', async (version, extra) => {
    useSettings.getState().setNarrativePromptMode('fast');
    flushPersistWrites();
    const state = { ...extra, textApi: { ...initial.textApi, maxTokens: 3720 }, textStream: false, preludePrompt: '保留我的前置提示' };
    localStorage.setItem(key, JSON.stringify({ version, state }));
    await useSettings.persist.rehydrate();
    expect(useSettings.getState()).toMatchObject({
      narrativePromptMode: 'balanced', textApi: state.textApi, textStream: false, preludePrompt: '保留我的前置提示',
    });
  });
});
