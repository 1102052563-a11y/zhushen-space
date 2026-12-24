import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import VariableModeSettings from '../components/VariableModeSettings';
import { searchSettings } from '../components/settingsCatalog';
import { useMp } from './multiplayerStore';
import { beginGameVariableMode, isMvuMode, useNextGameVariableMode, useVariableMode, VARIABLE_MODE_KEY } from './variableMode';

afterEach(() => {
  useMp.setState({ status: 'idle' });
  useVariableMode.getState().setMode('standard');
  useNextGameVariableMode.getState().setMode('standard');
  useNextGameVariableMode.persist.clearStorage();
  localStorage.removeItem(VARIABLE_MODE_KEY);
});

describe('单机变量模式', () => {
  it('默认常规演化，旧版和无法识别的值不启用 MVU', async () => {
    expect(useVariableMode.getInitialState().mode).toBe('standard');
    useVariableMode.getState().setMode('mvu');
    expect(isMvuMode()).toBe(true);
    localStorage.setItem(VARIABLE_MODE_KEY, JSON.stringify({ state: { mode: 'future' }, version: 0 }));
    await useVariableMode.persist.rehydrate();
    expect(isMvuMode()).toBe(false);
  });

  it('封面明确选择后仅下一次新游戏沿用，当前进度与后续新游戏不受影响', async () => {
    useNextGameVariableMode.getState().setMode('mvu');
    await useNextGameVariableMode.persist.rehydrate();
    expect(isMvuMode()).toBe(false);
    expect(localStorage.getItem(VARIABLE_MODE_KEY)).toBeNull();
    const cover = renderToStaticMarkup(createElement(VariableModeSettings, { busy: false, forNewGame: true }));
    expect(cover).toContain('仅用于下一次新游戏');
    beginGameVariableMode();
    expect(isMvuMode()).toBe(true);
    await useNextGameVariableMode.persist.rehydrate();
    expect(useNextGameVariableMode.getState().mode).toBe('standard');
    beginGameVariableMode();
    expect(isMvuMode()).toBe(false);
  });

  it('联机和连接过程中暂停 MVU，离开房间后恢复单机选择', () => {
    useVariableMode.getState().setMode('mvu');
    for (const status of ['connecting', 'connected'] as const) {
      useMp.setState({ status });
      expect(isMvuMode()).toBe(false);
    }
    useMp.setState({ status: 'closed' });
    expect(isMvuMode()).toBe(true);
  });

  it('设置搜索直达演化调度，生成时两种模式均禁止切换', () => {
    expect(searchSettings('mvu')).toContainEqual(expect.objectContaining({ page: 'general', tab: 'schedule' }));
    const page = (busy: boolean) => renderToStaticMarkup(createElement(VariableModeSettings, { busy, forNewGame: false }));
    expect(page(false)).not.toContain('disabled=');
    const busy = page(true);
    expect(busy.match(/disabled=/g)).toHaveLength(2);
    expect(busy).toContain('请等待当前操作结束');
    const waiting = renderToStaticMarkup(createElement(VariableModeSettings, {
      busy: true, forNewGame: false, reason: '本回合正在结算',
    }));
    expect(waiting).toContain('本回合正在结算');
    expect(waiting.match(/disabled=/g)).toHaveLength(2);
  });

  it('中断记录保留时能切换模式，并提供返回对话核对入口', () => {
    const html = renderToStaticMarkup(createElement(VariableModeSettings, {
      busy: false, forNewGame: false, recovery: '第 1 回合结算中断', review: () => {},
    }));
    expect(html).not.toContain('disabled=');
    expect(html).toContain('第 1 回合结算中断');
    expect(html).toContain('返回对话核对');
    expect(html).toContain('保留现状并继续');
  });
});
