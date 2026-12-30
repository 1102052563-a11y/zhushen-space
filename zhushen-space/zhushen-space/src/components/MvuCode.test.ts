import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { useMvuRollFailure } from '../store/mvuRollFailure';
import { storyRefusalReason } from '../systems/mvu/refusal';
import MvuCode from './MvuCode';
import TurnConfirmationDialog from './TurnConfirmationDialog';

// 静态渲染只检查预览内容与按钮提示，不执行原生对话框的聚焦逻辑。
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const state = vi.hoisted((): ReturnType<typeof useMvuRollFailure.getState> => ({}));
vi.mock('../store/mvuRollFailure', () => ({
  useMvuRollFailure: (selector: (s: typeof state) => unknown) => selector(state),
}));

const code = '<UpdateVariable>\n  <JSONPatch>[]</JSONPatch>\n</UpdateVariable>';
const story = '你在接引厅核对了名册。';
const render = (result: ComponentProps<typeof MvuCode>['result'], latest = true) =>
  renderToStaticMarkup(createElement(MvuCode, { id: 10, story, result, latest }));

function pendingFloor(body: string, raw: string, separate = true, latest = true) {
  return renderToStaticMarkup(createElement(MvuCode, {
    id: 10, story: body, latest, result: { code: raw, separate, pending: '缺少唯一完整的 UpdateVariable 更新块' },
    canUndo: true, onReRoll: vi.fn(), onRepairMvu: vi.fn(),
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  state.failure = undefined;
});

it('仅结算后的末楼显示细化，支持无回退点、联合、独立与人工修正，细化记录可回看', () => {
  const props = { id: 10, story, result: { code }, latest: true, onRefine: vi.fn() };
  for (const result of [{ code }, { code, separate: true }, { code: '', appliedCode: code, edited: true }]) {
    const html = renderToStaticMarkup(createElement(MvuCode, { ...props, result }));
    expect(html).toMatch(/<button[^>]*title="使用 MVU API[^>]*>细化<\/button>/);
  }
  expect(render({ code, pending: '未应用' })).not.toContain('>细化</button>');
  expect(render({ code: '' })).not.toContain('>细化</button>');
  const old = render({ code, refinement: { checked: 2, revision: 1, updates: ['格挡补充说明'] } }, false);
  expect(old).not.toContain('>细化</button>');
  expect(old).toContain('格挡补充说明');
});

it('仅末楼可重 Roll，操作忙碌时禁用，缺少更新块也能发起重算', () => {
  const props = { id: 10, story, result: { code: '' }, latest: true, canUndo: true, onReRoll: vi.fn() };
  const html = renderToStaticMarkup(createElement(MvuCode, props));
  expect(html).toContain('重 Roll MVU');
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>重 Roll MVU<\/button>/);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>AI 修复<\/button>/);
  expect(renderToStaticMarkup(createElement(MvuCode, { ...props, onReRoll: undefined })))
    .toMatch(/<button[^>]*disabled=""[^>]*>重 Roll MVU<\/button>/);
  const noUndo = renderToStaticMarkup(createElement(MvuCode, { ...props, canUndo: false }));
  expect(noUndo).toMatch(/<button[^>]*disabled=""[^>]*>重 Roll MVU<\/button>/);
  expect(noUndo).toContain('没有与本楼匹配的重算快照或回退点，无法重 Roll MVU。');
  expect(render({ code }, false)).not.toContain('重 Roll MVU');
});

const badCode = code.replace('[]', '[{"op":"replace","path":"/主角/生命值","value":"未知"}]');
const failed = { code: badCode, separate: true, pending: '主角生命值必须为数字' };
const repair = (props: Partial<ComponentProps<typeof MvuCode>> = {}) =>
  renderToStaticMarkup(createElement(MvuCode, {
    id: 10, story, latest: true, canUndo: true, onReRoll: vi.fn(), result: failed, ...props,
  }));
const disabledRepair = /<button[^>]*disabled=""[^>]*>AI 修复<\/button>/;

it('AI 修复紧邻重 Roll，需有可用的代码、对应报错与回退点', () => {
  const html = repair();
  expect(html).toMatch(/>重 Roll MVU<\/button><button[^>]*>AI 修复<\/button>/);
  expect(html).not.toMatch(disabledRepair);
  expect(repair({ latest: false })).not.toContain('>AI 修复</button>');
  expect(repair({ story: '抱歉，我无法回应这个请求。' })).not.toContain('>AI 修复</button>');
  for (const props of [{ canUndo: false }, { onReRoll: undefined }, { mvuBlockReason: '正文已编辑' },
    { result: { code: badCode } }, { result: { ...failed, code: '' } }]) {
    expect(repair(props)).toMatch(disabledRepair);
  }
});

it('本楼上次重算失败可修复，记录清除、楼号不符或恢复不完整时不再使用那份代码', () => {
  const props = { result: { code } };
  state.failure = { id: 10, code: badCode, reason: failed.pending };
  expect(repair(props)).not.toMatch(disabledRepair);
  state.failure.recoveryIncomplete = true;
  expect(repair(props)).toMatch(disabledRepair);
  state.failure = { id: 11, code: badCode, reason: failed.pending };
  expect(repair(props)).toMatch(disabledRepair);
  state.failure = undefined;
  expect(repair(props)).toMatch(disabledRepair);
});

it('重算整楼后标明最新代码来源，不能按旧楼序号修复，分组重算则保留对应组入口', () => {
  const result = { code, separate: true, issues: [
    { code: 'MVU-210', module: '生命与能量', level: '跳过' as const, reason: failed.pending, indices: [0] },
  ] };
  const disabled = /<button[^>]*disabled=""[^>]*>AI 修复此组<\/button>/;
  state.failure = { id: 10, code: badCode, reason: failed.pending };
  expect(repair({ result })).toContain('AI 修复将使用最近一次重 Roll 的整楼代码');
  expect(repair({ result })).toMatch(disabled);
  expect(repair({ result })).not.toMatch(disabledRepair);
  state.failure = { id: 10, code: badCode, reason: failed.pending, group: '0' };
  expect(repair({ result })).toContain('AI 修复将使用最近一次重 Roll 的分组代码');
  expect(repair({ result })).not.toMatch(disabled);
});

it('不完整的旧档或损坏的分组诊断不会阻断楼层渲染或发起修复', () => {
  for (const raw of [{ pending: '未应用', separate: true }, { code: badCode, issues: {} },
    { code: badCode, issues: [null] }, { code: badCode, issues: [{ reason: '格式有误', indices: '1' }] }]) {
    const html = repair({ result: raw as unknown as ComponentProps<typeof MvuCode>['result'] });
    expect(html).toMatch(disabledRepair);
    expect(html).not.toContain('>AI 修复此组</button>');
  }
});

it('可定位的失败组有独立 AI 修复按钮，沿用本楼的忙碌保护', () => {
  const result = { code: badCode, separate: true, issues: [
    { code: 'MVU-210', module: '生命与能量', level: '跳过' as const, reason: failed.pending, indices: [0] },
    { code: 'MVU-420', module: '人物子项', level: '保留' as const, reason: '装备类型冲突' },
  ] };
  const html = repair({ result });
  expect(html.match(/>AI 修复此组<\/button>/g)).toHaveLength(1);
  expect(html).toMatch(/>只重算此组<\/button><button[^>]*>AI 修复此组<\/button>/);
  const disabled = /<button[^>]*disabled=""[^>]*>AI 修复此组<\/button>/;
  expect(html).not.toMatch(disabled);
  expect(repair({ result, mvuBlockReason: '上次操作还未完成' })).toMatch(disabled);
  expect(repair({ result, latest: false })).not.toContain('>AI 修复此组</button>');
});

it('AI 修复的结果单独标明原文和已应用代码，自动纠错的旧记录仍按原样显示', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  const correction = { accepted: true, kind: 'AI 修复' as const, reason: failed.pending, original: badCode };
  const result = { code: badCode.replace('"未知"', '50'), correction };
  const html = repair({ result });
  expect(html).toContain('已应用 · AI 修复');
  expect(html).toContain('AI 修复前的原始代码');
  expect(html).toContain('AI 修复后的 MVU 代码');
  expect(html).toContain('未知');
  expect(html).not.toMatch(/自动修复|自动修正|AI AI 修复/);
  const auto = repair({ result: { ...result, correction: { ...correction, kind: '纠错' } } });
  expect(auto).toContain('查看自动纠错前的原始代码');
  expect(auto).toContain('MVU 自动修正代码');
});

it('旧楼正文明确拒答时优先引导重写正文，原样显示独立返回，隐藏各项变量操作', () => {
  const refusal = '抱歉，我无法回应这个请求或按此设定生成内容。';
  const raw = '请提供角色资料 <角色表>。';
  const html = pendingFloor(refusal, raw);
  expect(html).toContain(storyRefusalReason);
  expect(html).toContain('「重新生成正文」');
  expect(html).toContain('「本回合操作」');
  expect(html).toContain('请提供角色资料 &lt;角色表&gt;。');
  expect(html).toContain('复制代码');
  expect(html).not.toMatch(/重 Roll MVU|修复并重新应用 MVU|补全档案|补录 NPC|缺少唯一完整/);
  const history = pendingFloor(refusal, raw, true, false);
  expect(history).toContain(storyRefusalReason);
  expect(history).not.toMatch(/本回合操作|<pre/);
});

it('无补丁、截断或多块时给出具体原因，保留原文和独立重算入口，隐藏本地修复', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  for (const [raw, reason] of [
    ['请提供本轮人物和任务资料。', '补充资料'],
    ['[{"op":"replace","path":"/世界/地点","value":"未填', '截断'],
    [code + '\n' + code, '多个更新块'],
  ]) {
    const html = pendingFloor(story, raw);
    expect(html).toContain(reason);
    expect(html).toContain('重 Roll MVU');
    expect(html).toContain('MVU 原始代码');
    expect(html).toContain('复制代码');
    expect(html).not.toMatch(/修复并重新应用 MVU|<button[^>]*disabled=""[^>]*>重 Roll MVU|正文模型拒绝/);
  }
});

it('人物台词不视为正文拒答，独立接口的完整数组保留修复入口，随正文的裸数组不能修复', () => {
  const dialogue = '接待员摇头说：“抱歉，我无法回应这个请求或按此设定生成内容。”';
  const raw = '[{"op":"replace","path":"/杂项/契约者人数","value":"12"}]';
  const html = pendingFloor(dialogue, raw);
  expect(html).toContain('修复并重新应用 MVU');
  expect(html).toContain('重 Roll MVU');
  expect(html).not.toMatch(/补全档案|补录 NPC/);
  expect(pendingFloor(story, raw, false)).not.toContain('修复并重新应用 MVU');
});

it('最新楼层临时展示未应用的代码与原因，不替换原来的结果或影响其他楼层', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  state.failure = { id: 10, code: '<bad>', reason: '校验失败 <img>' };
  const html = render({ code });
  expect(html).toContain('已应用');
  expect(html).toContain('&lt;UpdateVariable&gt;');
  expect(html).toContain('重 Roll 失败，已保留原结果');
  expect(html).toContain('校验失败 &lt;img&gt;');
  expect(html).toContain('&lt;bad&gt;');
  expect(render({ code }, false)).not.toContain('重 Roll 失败');
  state.failure.id = 11;
  expect(render({ code })).not.toContain('重 Roll 失败');
});

it('无回退点时仅向最新回复说明原因，各楼层均不再提供档案补录', () => {
  const props = { id: 10, story, result: { code }, mvuBlockReason: '读档后缺少行动前变量。' };
  const html = renderToStaticMarkup(createElement(MvuCode, { ...props, latest: true }));
  expect(html).toContain('aria-expanded="false"');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="[^"]+"[^>]*>重 Roll MVU<\/button>/);
  expect(html).toMatch(/<p[^>]*role="status"[^>]*>读档后缺少行动前变量。<\/p>/);
  expect(html).not.toMatch(/补全档案|补录 NPC|另行请求一次/);
  const history = renderToStaticMarkup(createElement(MvuCode, { ...props, latest: false }));
  expect(history).not.toContain(props.mvuBlockReason);
  expect(history).not.toContain('补全档案');
  expect(history).not.toContain('补录 NPC 技能与装备');
});

it('只给完整空补丁显示无变更，未通过校验和非空补丁保留原状态', () => {
  expect(render({ code: code.replace('[]', '[ \n ]') })).toContain('已应用 · 无变更');
  expect(render({ code, pending: '更新块不完整' })).not.toContain('无变更');
  expect(render({ code: code.replace('[]', '[{"op":"replace","value":[]}]') })).not.toContain('无变更');
  expect(render({ code: code.slice(0, -1) })).not.toContain('无变更');
});

it('独立变量请求中断可从折叠卡直接重试，旧楼、无快照、已有代码和拒答不显示快捷操作', () => {
  const interrupted = { code: '', separate: true, pending: '独立 MVU 接口未返回有效内容',
    issues: [{ code: 'MVU-101', module: '变量接口', reason: '未返回有效内容', level: '拦截' as const }] };
  const testCard = (props: Partial<ComponentProps<typeof MvuCode>>) =>
    renderToStaticMarkup(createElement(MvuCode, { id: 10, story, result: interrupted,
      latest: true, canUndo: true, onReRoll: vi.fn(), ...props })).split('<div hidden=""')[0];
  expect(testCard({})).toContain('只重试变量');
  expect(testCard({})).toContain('重试会再次请求模型');
  const joint = { ...interrupted, separate:false, pending:'没有收到 JSONPatch 操作数组',
    issues:[{...interrupted.issues[0], code:'MVU-100'}] };
  expect(testCard({result:joint})).toContain('只重试变量');
  expect(testCard({result:joint, latest:false})).not.toContain('只重试变量');
  expect(testCard({result:{...joint,code}})).not.toContain('只重试变量');
  expect(testCard({ canUndo: false })).not.toContain('只重试变量');
  expect(testCard({ latest: false })).not.toContain('只重试变量');
  expect(testCard({ story: '抱歉，我无法回应这个请求。' })).not.toContain('只重试变量');
  expect(testCard({ result: { ...interrupted, code } })).not.toContain('只重试变量');
});

it('结算区默认整体收起，待处理状态可见，代码及操作位于收起区域内', () => {
  const html = pendingFloor(story, code);
  const [bar, content] = html.split('<div hidden=""');
  expect(bar).toMatch(/aria-expanded="false" aria-label="展开 MVU 结算"/);
  expect(bar).toContain('未应用 · 待核对');
  expect(content).toContain('MVU 代码');
  expect(content).toContain('重 Roll MVU');
  expect(html).not.toContain('粘贴补全返回');
});

it('默认折叠，显示代码入口、应用状态和请求来源', () => {
  const html = render({ code });
  expect(html).toContain('MVU 代码');
  expect(html).toContain('已应用');
  expect(html).toContain('随正文生成');
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain('<pre');
});

it('只在最新楼层自动展开，保留原始标签及换行缩进', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  const html = render({ code, separate: true });
  expect(html).toContain('独立请求');
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain('&lt;UpdateVariable&gt;\n  &lt;JSONPatch&gt;[]&lt;/JSONPatch&gt;\n&lt;/UpdateVariable&gt;');
  expect(html).toContain('复制代码');
  expect(html).toContain('展开结算时自动显示代码');
  expect(render({ code }, false)).not.toContain('<pre');
});

it('无效代码可查看和复制，失败原因与内容均按纯文本显示', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  const html = render({ code: '<script>alert(1)</script>', pending: '未知路径 <img>' });
  expect(html).toContain('未应用');
  expect(html).toContain('未知路径 &lt;img&gt;');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('复制代码');
});

it('接口未返回代码时展示原因，不提供空白复制按钮', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  const html = render({ code: '', pending: '本轮请求失败', separate: true });
  expect(html).toContain('无更新块');
  expect(html).toContain('本轮请求失败');
  expect(html).not.toContain('复制代码');
  expect(html).not.toContain('已应用');
});

it('回执分开显示实际写入、疑似漏项和档案空白，未通过的补丁不展示成功摘要', () => {
  const receipt = { changes: ['卖出 · 青剑', '乐园币 +100'], checks: ['请核对 <叶青> 返场'], gaps: ['叶青 · 外观'] };
  const html = render({ code, receipt });
  expect(html).toContain('结算报告');
  expect(html).toContain('乐园币 +100');
  expect(html).toContain('请核对 &lt;叶青&gt; 返场');
  expect(html).toContain('叶青 · 外观');
  expect(html).not.toContain('未知信息可以留空');
  const rejected = render({ code, receipt, pending: '交易未到账' });
  expect(rejected).toContain('交易未到账');
  expect(rejected).not.toContain('乐园币 +100');
});

it('已有校验行的拒答或截断一次播报原因，不留下空白提醒', () => {
  const reason = '更新块不完整或标签错位，未执行任何操作。';
  const html = render({ code: '<UpdateVariable>', pending: reason, separate: true,
    issues: [{ code: 'MVU-101', module: '变量接口', reason, level: '拦截' }] });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
  expect(html).not.toMatch(/role="alert"[^>]*>\s*<\/div>/);
  expect(html).toContain(reason);
});

it('确认框逐项展示未应用原因，长路径可换行，预览提醒确认范围', () => {
  const long = '/在场NPC/C1/' + '补充说明'.repeat(30);
  const skipped = [long + ' · 缺少权限', '第 6 条 · <人物> 已锁定'];
  function dialog(rows: string[]) {
    return renderToStaticMarkup(createElement(TurnConfirmationDialog, {
      action: { title: '修复并重新应用 MVU', desc: '预览本楼修正', turn: 3, current: () => true, run: vi.fn(),
        preview: { fixes: ['数组修复'], updates: ['写入职业'], skipped: rows } },
      onClose: vi.fn(),
    }));
  }
  const preview = dialog(skipped);
  expect(preview).toMatch(/<details open=""><summary[^>]*>已跳过 · 2 项<\/summary>/);
  expect(preview).toContain('overflow-wrap:anywhere');
  expect(preview).toContain(long.replace('/在场NPC/', '/NPC/') + ' · 缺少权限');
  expect(preview).toContain('&lt;人物&gt; 已锁定');
  expect(preview).not.toContain('<人物>');
  expect(preview).toContain('确认后仅应用可用项');
  expect(preview).toContain('查看待应用的操作 · 1 条');
  expect(preview).toMatch(/<button[^>]*aria-describedby="[^"]+-skipped"[^>]*>确认应用<\/button>/);
  expect(render({ code }, false)).not.toContain('已跳过 ·');
  expect(dialog([])).not.toMatch(/已跳过 ·|确认后仅应用可用项/);
});

it('部分结算展开后展示分组原因、原操作序号，只有末楼的整组拒绝可单独重算', () => {
  const result: ComponentProps<typeof MvuCode>['result'] = { code, issues: [
    { code: 'MVU-500', module: '任务', level: '跳过', reason: '缺少任务证据', indices: [3, 5] },
    { code: 'MVU-420', module: '人物子项', level: '保留', reason: '装备类型冲突' },
  ] };
  const html = render(result);
  for (const text of ['部分应用', '2 项待核对', 'MVU-500', '缺少任务证据', '4、6', '保留档案', '装备类型冲突'])
    expect(html).toContain(text);
  expect(html.match(/只重算此组/g)).toHaveLength(1);
  expect(render(result, false)).not.toContain('只重算此组');
});
