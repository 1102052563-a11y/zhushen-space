import { afterEach, describe, expect, it } from 'vitest';
import { flushPersistWrites } from '../systems/compressedStorage';
import { useSettings } from './settingsStore';

const initial = useSettings.getState();
const key = 'drpg-settings';

afterEach(() => {
  useSettings.setState(initial, true);
  flushPersistWrites();
  localStorage.removeItem(key);
});

describe('全局模型提示词', () => {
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
    const state = { ...extra, textApi: { ...initial.textApi, maxTokens: 3720 }, textStream: false, outlineWordTarget: 1150 };
    localStorage.setItem(key, JSON.stringify({ version, state }));
    await useSettings.persist.rehydrate();
    expect(useSettings.getState()).toMatchObject({
      narrativePromptMode: 'balanced', textApi: state.textApi, textStream: false, outlineWordTarget: 1150,
    });
  });
});
