import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiDebugLog, useApiDebugLog } from './apiDebugLog';
import { createConversationPreview } from './conversationPreview';

const prompt = [{ role: 'user', content: '探索码头' }];
afterEach(() => {
  useApiDebugLog.getState().clear();
  useApiDebugLog.getState().setCapturing(true);
});

describe('对话诊断快照', () => {
  it('桌面重启后直接续写可单独查看新返回，无需重新生成提示词', () => {
    const ui = createConversationPreview();
    ui.setRawResponse('断点续写');
    ui.select('raw');
    expect(ui.getState()).toMatchObject({ active: 'raw', raw: '断点续写', prompt: '', memory: null });
  });

  it('新请求只通知一次，等候返回时不再显示旧回复', () => {
    const ui = createConversationPreview();
    ui.setNarrativePreview(prompt, () => '上回合');
    ui.setRawResponse('上回合返回');
    ui.select('raw');
    const listener = vi.fn();
    const off = ui.subscribe(listener);
    const memory = vi.fn(() => '新回合');
    ui.setNarrativePreview(prompt, memory);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(memory).not.toHaveBeenCalled();
    expect(ui.getState()).toMatchObject({ raw: '', active: null, memory });
    ui.select('raw');
    expect(ui.getState().active).toBeNull();
    off();
    ui.setRawResponse('新回合返回');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(ui.getState().raw).toBe('新回合返回');
  });

  it('选择世界和正文不串用回复，独立任务另标明来源', () => {
    const ui = createConversationPreview();
    ui.setNarrativePreview(prompt, () => '上回合');
    ui.select('memory');
    ui.setWorldPrompt('选取世界');
    ui.setRawResponse('正文晚到');
    expect(ui.getState()).toMatchObject({ raw: '', active: null, memory: null });
    ui.setWorldResponse('世界一');
    expect(ui.getState().raw).toBe('世界一');
    ui.setNarrativePreview(prompt, () => '新回合');
    ui.setWorldResponse('世界二');
    expect(ui.getState().raw).toBe('');
    ui.setAuxiliaryResponse('世界总结');
    expect(ui.getState()).toMatchObject({ auxiliary: true, raw: '世界总结', prompt });
    ui.setRawResponse('新回合正文');
    expect(ui.getState()).toMatchObject({ auxiliary: false, raw: '新回合正文' });
  });

  it('重置关闭开发者视图并清空内存日志，保留捕获偏好，迟到日志不可复活', () => {
    const ui = createConversationPreview();
    const old = apiDebugLog.push('正文', prompt);
    expect(useApiDebugLog.getState().calls).toHaveLength(1);
    useApiDebugLog.getState().setCapturing(false);
    ui.setNarrativePreview(prompt, () => '前局');
    ui.openDebug();
    ui.resetConversationPreview();
    ui.setRawResponse('前局正文');
    ui.setWorldResponse('前局世界');
    apiDebugLog.finish(old, '迟到', true);
    expect(ui.getState()).toMatchObject({ source: null, raw: '', prompt: '', memory: null, debugOpen: false, hasDebug: false });
    expect(useApiDebugLog.getState()).toMatchObject({ calls: [], capturing: false });
    ui.setNarrativePreview(prompt, () => '新局');
    expect(ui.getState()).toMatchObject({ debugOpen: false, hasDebug: true, raw: '' });
  });
});
