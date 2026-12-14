import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { StorageInfo } from '../platform/sqlite';
import { StorageStatusView } from './StorageStatus';

vi.mock('../platform/sqlite', () => ({ sqlite: vi.fn() }));

const info: StorageInfo = {
  path: 'C:\\游戏\\game.sqlite3', version: 3, migrated: true,
  slots: 12, messages: 81, archive: 655, states: 26,
};

function render(result: StorageInfo | string | null) {
  return renderToStaticMarkup(createElement(StorageStatusView, { result, refresh: () => {} }));
}

describe('桌面存档库状态', () => {
  it('显示数据库位置、版本、迁移状态和各项记录数', () => {
    const output = render(info);
    expect(output).toContain(info.path);
    expect(output).toContain('结构版本 3');
    expect(output).toContain('迁移检查已完成');
    for (const count of [12, 81, 655, 26]) expect(output).toContain(`>${count}</dd>`);
    expect(render({ ...info, migrated: false })).toContain('迁移未完成');
  });

  it('读取过程中不显示空库，查询失败可重试', () => {
    expect(render(null)).toContain('正在读取');
    expect(render(null)).not.toContain('<dd');
    const output = render('磁盘错误 <error>');
    expect(output).toContain('role="alert"');
    expect(output).toContain('磁盘错误 &lt;error&gt;');
    expect(output).toContain('重试');
    expect(output).not.toContain('可读取');
  });
});
