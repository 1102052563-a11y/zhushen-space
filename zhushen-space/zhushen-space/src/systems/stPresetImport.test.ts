import { afterEach, describe, expect, it } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { assemblePresetMessages } from './presetMessages';
import { toSTPreset } from './stPresetExport';

const original = useSettings.getState();
afterEach(() => { useSettings.setState(original); });

function importPreset(data: unknown) {
  const result = useSettings.getState().importTextPreset(JSON.stringify(data), '顺序测试');
  expect(result.ok, result.message).toBe(true);
  return useSettings.getState().textPresets.at(-1)!;
}

const prompts = [
  { identifier: 'tail', content: '历史之后' },
  { identifier: 'chatHistory', marker: true },
  { identifier: 'off', content: '关闭' },
  { identifier: 'head', content: '历史之前', enabled: false },
];
const order = [
  { identifier: 'head', enabled: true }, { identifier: 'off', enabled: false },
  { identifier: 'chatHistory', enabled: true }, { identifier: 'tail', enabled: true },
];

describe('正文预设导入顺序', () => {
  it.each([100001, '100001'])('按默认角色 %s 的顺序与开关组装历史前后的消息', character_id => {
    const preset = importPreset({ prompts, prompt_order: [
      { character_id: 100000, order: [...order].reverse() }, { character_id, order },
    ] });
    expect(preset.entries.map(({ identifier, enabled }) => ({ identifier, enabled }))).toEqual(order);
    const messages = assemblePresetMessages({ preset, worldInfo: '', expand: text => text, rules() {} });
    expect(messages.sysPrompt).toBe('历史之前');
    expect(messages.tail.map(m => m.content)).toEqual(['历史之后']);
  });

  it('裸顺序表跳过失效和重复引用，未列条目按原序保留在末尾', () => {
    const preset = importPreset({ prompts, prompt_order: [
      { identifier: 'off', enabled: false }, { identifier: 'missing' },
      { identifier: 'tail' }, { identifier: 'off', enabled: true },
    ] });
    expect(preset.entries.map(e => [e.identifier, e.enabled])).toEqual([
      ['off', false], ['tail', true], ['chatHistory', true], ['head', false],
    ]);
  });

  it('空的默认顺序表回退到其他有效顺序表', () => {
    const preset = importPreset({ prompts, prompt_order: [
      { character_id: 100001, order: [] }, { character_id: 42, order },
    ] });
    expect(preset.entries.map(e => e.identifier)).toEqual(order.map(e => e.identifier));
  });

  it('没有顺序表的 prompts 和原生 entries 都沿用文件顺序和开关', () => {
    for (const data of [{ prompts }, { entries: prompts }]) {
      expect(importPreset(data).entries.map(e => [e.identifier, e.enabled]))
        .toEqual(prompts.map(p => [p.identifier, p.enabled !== false]));
    }
  });

  it('手动调整后再导出和导入，已有标记的位置和开关保持不变', () => {
    const preset = importPreset({ entries: [
      { identifier: 'head' }, { identifier: 'tail' }, { identifier: 'chatHistory', marker: true },
      { identifier: 'worldInfoAfter', marker: true, enabled: false },
    ] });
    useSettings.getState().moveTextPresetEntry(preset.id, 'chatHistory', -1);
    const edited = useSettings.getState().textPresets.at(-1)!;
    const reimported = importPreset(toSTPreset(edited));
    const ids = new Set(edited.entries.map(e => e.identifier));
    expect(reimported.entries.filter(e => ids.has(e.identifier)).map(e => [e.identifier, e.enabled]))
      .toEqual([['head', true], ['chatHistory', true], ['tail', true], ['worldInfoAfter', false]]);
  });
});
