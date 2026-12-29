import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { recordMvuContext, useMvuContextStats, type MvuContextStats } from '../store/mvuContextStats';
import MvuContextSettings, { ContextUsage } from './MvuContextSettings';
import { searchSettings } from './settingsCatalog';

// 让服务端渲染读到修改后的实际偏好，验证完整模式和关闭压缩时仍可单独切换规则。
vi.mock('../store/settingsStore', async importOriginal => {
  const actual = await importOriginal<typeof import('../store/settingsStore')>();
  type Settings = ReturnType<typeof actual.useSettings.getState>;
  const read = (selector: (s: Settings) => unknown) => selector(actual.useSettings.getState());
  return { ...actual, useSettings: Object.assign(read, actual.useSettings) };
});

const initial = useSettings.getState();
const stats: MvuContextStats = {
  turn: 101, phase: '独立更新', full: false, original: 50000, sent: 43001, budget: 42000,
  sections: { 主角: 4301, 人物: 36500, 规则: 2200 }, sleeping: 6, awakened: 1,
};
afterEach(() => {
  useSettings.setState(initial, true);
  useMvuContextStats.setState({ latest: undefined });
});

it('最近一次实际请求仅记录统计值，预览不会覆盖；超出软上限时注明保护原因', () => {
  const request = { ...stats, prompt: '不应进入统计的数据' };
  recordMvuContext(request);
  const latest = useMvuContextStats.getState().latest;
  expect(latest).toEqual(stats);
  expect(latest?.sections).not.toBe(stats.sections);
  const actual = renderToStaticMarkup(createElement(ContextUsage, { stats }));
  for (const word of ['最近一次请求', '第 101 回合', '独立更新', '43,001', '节省 6,999', '超出 1,001 字符',
    '休眠 6 人', '唤醒 1 人', '主角', '4,301', '36,500', '2,200']) expect(actual).toContain(word);
  const preview = renderToStaticMarkup(createElement(ContextUsage, {
    stats: { ...stats, full: true, budget: 0, original: 43001 }, preview: true,
  }));
  expect(preview).toContain('本地预览');
  expect(preview).not.toMatch(/节省|超出|NaN|Infinity|tokens?/i);
  expect(useMvuContextStats.getState().latest).toBe(latest);
});

it('封面可配置但不读取存档；忙时禁用编辑，设置搜索能定位此页', () => {
  const render = (disabled: boolean) => renderToStaticMarkup(createElement(MvuContextSettings, { disabled, forNewGame: true }));
  const html = render(false);
  expect(html).not.toContain('生成预览');
  expect(html).not.toMatch(/<fieldset[^>]+disabled/);
  expect(render(true)).toMatch(/<fieldset[^>]+disabled/);
  for (const word of ['智能压缩', '经济', '均衡', '精细', '完整', '第 6 回合', '自定义软上限',
    'NPC 详情', '重要经历与近期记忆', '副职业和势力按本轮剧情发送', '未召唤宠物只显示基本资料', '物品与装备详情', '技能详情', '支线任务', '保留完整存档']) expect(html).toContain(word);
  expect(html).toMatch(/aria-label="开局完整发送变量"[^>]*value="5"/);
  initial.setMvuContext({ fullTurns: 0 });
  expect(render(false)).toContain('从第 2 回合起压缩变量');
  expect(html).toMatch(/aria-label="NPC 详情"[^>]*value="3"/);
  expect(html).toContain('aria-label="按需发送更新规则" aria-checked="true"');
  expect(html).toContain('aria-label="按场景调整规则详略" aria-checked="true"');
  expect(html).toContain('aria-label="NPC 分级建档" aria-checked="true"');
  expect(html).toContain('aria-label="非战斗精简 NPC 装备与技能" aria-checked="true"');
  expect(html).toContain('aria-label="精简 NPC 空字段与重复内容" aria-checked="true"');
  expect(html).toContain('aria-label="精简主角档案与物品字段" aria-checked="true"');
  expect(html).toContain('aria-label="精简 MVU 更新协议" aria-checked="true"');
  for (const query of ['MVU 上下文', '智能压缩', '变量预算', '动态规则', '按需发送更新规则',
    '按场景调整规则详略', '场景规则', '精简主角档案与物品字段', '主角装备', '精简 MVU 更新协议', '路径说明',
    'NPC 分级建档', '非战斗精简 NPC 装备与技能', 'NPC 技能', '精简 NPC 空字段与重复内容', '重复内容', '在场宠物']) {
    expect(searchSettings(query)[0]).toMatchObject({ page: 'general', tab: 'schedule' });
  }
});

it.each([{ enabled: false }, { mode: 'full' as const }])('不限预算时仍可切换规则，保留原偏好 %j', options => {
  const render = () => renderToStaticMarkup(createElement(MvuContextSettings, { disabled: false, forNewGame: false }));
  const saved = { ...options, fullTurns: 100, npcDetail: 8 };
  initial.setMvuContext({ ...saved, dynamicRules: false });
  const fixed = render();
  expect(fixed).toContain('aria-label="按需发送更新规则" aria-checked="false"');
  expect(fixed).not.toContain('按场景调整规则详略');
  expect(fixed).not.toContain('自定义软上限');
  for (const word of ['第 1 回合', '建档示例', '独立于智能压缩', '关闭后恢复固定规则']) expect(fixed).toContain(word);
  for (const word of ['至少有 2 件不同名的可穿戴装备', '至少 3 件装备、3 项技能和 2 项天赋', '宠物和召唤物按实际情况登记', '战斗或明确查看', '恢复详情',
    '以上三项 NPC 设置不影响主角', 'NPC 和在场宠物', '省略空白字段',
    '保留 0、false、锁定信息和可用的更新入口', '其他设置不变']) expect(fixed).toContain(word);
  initial.setMvuContext({ tieredNpcs: false });
  const compact = render();
  expect(compact).toContain('aria-label="NPC 分级建档" aria-checked="false"');
  expect(compact).toContain('aria-label="非战斗精简 NPC 装备与技能" aria-checked="true"');
  initial.setMvuContext({ tieredNpcs: true, compactNpcLoadout: false });
  const detailed = render();
  expect(detailed).toContain('aria-label="NPC 分级建档" aria-checked="true"');
  expect(detailed).toContain('aria-label="非战斗精简 NPC 装备与技能" aria-checked="false"');
  expect(detailed).toContain('aria-label="按需发送更新规则" aria-checked="false"');
  expect(detailed).toContain('aria-label="精简 NPC 空字段与重复内容" aria-checked="true"');
  initial.setMvuContext({ compactNpcFields: false });
  const untrimmed = render();
  expect(untrimmed).toContain('aria-label="精简 NPC 空字段与重复内容" aria-checked="false"');
  expect(untrimmed).toContain('aria-label="NPC 分级建档" aria-checked="true"');
  expect(untrimmed).toContain('aria-label="非战斗精简 NPC 装备与技能" aria-checked="false"');
  expect(untrimmed).toContain('aria-label="按需发送更新规则" aria-checked="false"');
  initial.setMvuContext({ dynamicRules: true });
  expect(render()).toContain('aria-label="按需发送更新规则" aria-checked="true"');
  expect(render()).toContain('aria-label="按场景调整规则详略" aria-checked="true"');
  expect(useSettings.getState().mvuContext).toMatchObject({ ...saved, compactNpcFields: false });
});

it('按需发送开启才展示场景子项，隐藏后保留上次选择', () => {
  const render = () => renderToStaticMarkup(createElement(MvuContextSettings, { disabled: false, forNewGame: false }));
  initial.setMvuContext({ sceneRules: false });
  const html = render();
  expect(html.indexOf('按场景调整规则详略')).toBeGreaterThan(html.indexOf('按需发送更新规则'));
  expect(html.indexOf('按场景调整规则详略')).toBeLessThan(html.indexOf('精简 MVU 更新协议'));
  for (const word of ['明确的日常场景', '战斗、任务、交易', '第六轮精简版', '不改变变量或字符预算']) expect(html).toContain(word);
  initial.setMvuContext({ dynamicRules: false });
  expect(render()).not.toContain('按场景调整规则详略');
  initial.setMvuContext({ dynamicRules: true });
  expect(render()).toContain('aria-label="按场景调整规则详略" aria-checked="false"');
});

it.each([{ enabled: false }, { mode: 'full' as const }])('不限预算时仍可分别切换主角字段和更新协议 %j', options => {
  const render = () => renderToStaticMarkup(createElement(MvuContextSettings, { disabled: false, forNewGame: false }));
  const saved = { ...options, fullTurns: 99, dynamicRules: false, tieredNpcs: false, compactNpcFields: false };
  initial.setMvuContext({ ...saved, compactHeroFields: false });
  const protocolOnly = render();
  expect(protocolOnly).toContain('aria-label="精简主角档案与物品字段" aria-checked="false"');
  expect(protocolOnly).toContain('aria-label="精简 MVU 更新协议" aria-checked="true"');
  for (const word of ['第 1 回合完整发送主角和 NPC 档案', '从第 2 回合起生效', '独立于智能压缩、字符预算', '主角档案、装备、背包和技能',
    '重复的数值与描述', '保留 0、false、锁定信息和资源条件', '不改动存档', '结构和路径说明',
    '保留约束与更新示例', '不改变校验', '自动纠错和分组重试仍使用完整协议']) expect(protocolOnly).toContain(word);
  initial.setMvuContext({ compactHeroFields: true, compactProtocol: false });
  const heroOnly = render();
  expect(heroOnly).toContain('aria-label="精简主角档案与物品字段" aria-checked="true"');
  expect(heroOnly).toContain('aria-label="精简 MVU 更新协议" aria-checked="false"');
  expect(useSettings.getState().mvuContext).toMatchObject(saved);
});
