/* 🩺 运行概览：失败归因分桶 + 健康行聚合。 */
import { describe, it, expect } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { useVariableMode } from '../store/variableMode';
import { classifyFailures, buildHealthRows } from './healthOverview';

describe('classifyFailures 失败归因', () => {
  it('按特征词分桶：API 连接 / 输出格式 / 指令被拦 / 其他', () => {
    const r = classifyFailures([
      'embedding 接口 401: unauthorized',
      '物品数据无效',
      '参数无效，未找到 NPC 编号',
      '角色字段已被玩家锁定',
      '角色未命中白名单',
      '完全莫名其妙的失败',
    ]);
    const byBucket = Object.fromEntries(r.map((x) => [x.bucket, x.count]));
    expect(byBucket).toEqual({ api: 1, format: 2, apply: 2, other: 1 });
    expect(r[0].count).toBe(2);                       // 按数量降序
    expect(r.find((x) => x.bucket === 'api')!.hint).toContain('接口');
    expect(r.find((x) => x.bucket === 'apply')!.hint).toContain('锁定');
  });
  it('空输入 → 空数组（面板不渲染归因块）', () => {
    expect(classifyFailures([])).toEqual([]);
  });
});

describe('buildHealthRows 健康行', () => {
  it('按 MVU 模式和生效路由检查合并、分开生成所需的接口', () => {
    const settings = useSettings.getState();
    const mode = useVariableMode.getState().mode;
    try {
      useVariableMode.getState().setMode('mvu');
      useSettings.setState({
        mvuSeparate: false, mvuUseSharedApi: false, textUseSharedApi: true,
        api: { ...settings.api, apiKey: '' },
        mvuApi: { ...settings.api, baseUrl: 'https://example.invalid', modelId: 'combined', apiKey: 'mock' },
        apiRoutes: {},
      });
      expect(buildHealthRows().filter(r => r.title.includes('接口'))).toEqual([
        expect.objectContaining({ title: '正文与 MVU 接口', level: 'ok', text: expect.stringContaining('combined') }),
      ]);
      useSettings.setState({ mvuSeparate: true });
      expect(buildHealthRows().slice(0, 2)).toMatchObject([
        { title: '正文接口', level: 'bad' }, { title: 'MVU 接口', level: 'ok' },
      ]);
      useSettings.setState({
        mvuUseSharedApi: true, apiRoutes: { text: ['main'] },
        apiLibrary: [{ ...useSettings.getState().mvuApi, modelId: 'routed', name: '正文', enabled: true, id: 'main' }],
      });
      expect(buildHealthRows().slice(0, 2).map(r => r.text)).toEqual(['已配置（routed）。', '已配置（routed）。']);
    } finally {
      useSettings.setState(settings, true);
      useVariableMode.getState().setMode(mode);
    }
  });

  it('接口、状态指令和一致性检查齐全，各带行动文案', () => {
    const rows = buildHealthRows();
    const titles = rows.map((r) => r.title);
    expect(titles).toEqual(['正文接口', '状态指令', '一致性']);
    for (const r of rows) {
      expect(['ok', 'warn', 'bad']).toContain(r.level);
      expect(r.text.length).toBeGreaterThan(4);       // 每行都有可读文案，不是裸徽标
    }
  });
});
