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
    canUndo: true, onReRoll: vi.fn(), onRepairMvu: vi.fn(), onFillMvuProfiles: vi.fn(),
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  state.failure = undefined;
  state.fill = undefined;
});

it('仅末楼可重 Roll，操作忙碌时禁用，缺少更新块也能发起重算', () => {
  const props = { id: 10, story, result: { code: '' }, latest: true, canUndo: true, onReRoll: vi.fn() };
  const html = renderToStaticMarkup(createElement(MvuCode, props));
  expect(html).toContain('重 Roll MVU');
  expect(html).not.toContain('disabled=""');
  expect(renderToStaticMarkup(createElement(MvuCode, { ...props, onReRoll: undefined }))).toContain('disabled=""');
  const noUndo = renderToStaticMarkup(createElement(MvuCode, { ...props, canUndo: false }));
  expect(noUndo).toContain('disabled=""');
  expect(noUndo).toContain('没有与本楼匹配的重算快照或回退点，无法重 Roll MVU。');
  expect(render({ code }, false)).not.toContain('重 Roll MVU');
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
  expect(html).toContain('补全档案');
  expect(html).toContain('补录 NPC');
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

it('无回退点时直接说明原因，补全入口独立于重 Roll 和展开状态，仅限最新回复', () => {
  const props = { id: 10, story, result: { code }, mvuBlockReason: '读档后缺少行动前变量。', onFillMvuProfiles: vi.fn() };
  const html = renderToStaticMarkup(createElement(MvuCode, { ...props, latest: true }));
  expect(html).toContain('aria-expanded="false"');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="[^"]+"[^>]*>重 Roll MVU<\/button>/);
  expect(html).toMatch(/<p[^>]*role="status"[^>]*>读档后缺少行动前变量。<\/p>/);
  expect(html).toContain('自动为在场 NPC 补至 3 件装备、3 个技能、2 个天赋');
  expect(html).toContain('跳过锁定项，不额外请求 AI');
  expect(html).toContain('补录 NPC 技能与装备');
  expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>补全档案<\/button>/);
  expect(render({ code })).not.toContain('补全档案');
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

it('补全回执可独立展开并保留初次生成的原始代码，零项时不声称有变更', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  state.fill = { id: 10, code: '<补全代码>', count: 3 };
  const html = render({ code });
  expect(html).toContain('&lt;UpdateVariable&gt;');
  expect(html).toContain('已写入本局');
  expect(html).toContain('建议另存');
  expect(html).toMatch(/<details><summary[^>]*>查看本次补全代码<\/summary>/);
  expect(html).toContain('&lt;补全代码&gt;');
  expect(render({ code }, false)).not.toContain('已写入本局');
  state.fill.count = 0;
  expect(render({ code })).toContain('本次没有补入内容，原档案未变');
  expect(render({ code })).not.toContain('已写入本局');
  state.fill.id = 11;
  expect(render({ code })).not.toContain('查看本次补全代码');
});

it('同一次补全分列文字、模型和本地补齐数量，显示达标人数及锁定缺口，原始代码不变', () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  state.fill = { id: 10, code: '<补全原文>', count: 12,
    loadout: { generated: 7, local: 3, completed: 1, missing: ['<叶青> · 技能已锁定，缺 1 项'] } };
  const html = render({ code });
  for (const line of ['文字与新人物 2 项', 'AI 补录 7 项', '本地补齐 3 项', '三类均达标的在场 NPC 1 人',
    '未额外请求 AI', '仍有缺口', '&lt;叶青&gt; · 技能已锁定', '&lt;UpdateVariable&gt;', '&lt;补全原文&gt;'])
    expect(html).toContain(line);
  expect(render({ code }, false)).not.toContain('仍有缺口');
  state.fill = { id: 10, code: '', count: 0,
    loadout: { generated: 0, local: 0, completed: 2, missing: [] } };
  const noChange = render({ code });
  expect(noChange).toContain('三类均达标的在场 NPC 2 人');
  expect(noChange).not.toMatch(/仍有缺口|未额外请求 AI|已写入本局/);
});

it('补全失败时展示返回内容及原因，与重 Roll 失败区分', () => {
  state.failure = { id: 10, code: '<不完整>', reason: '补全数据未通过校验', action: 'fill' };
  const html = render({ code });
  expect(html).toContain('补全档案失败，已保留原资料');
  expect(html).toContain('补全数据未通过校验');
  expect(html).toContain('&lt;不完整&gt;');
  expect(html).not.toContain('重 Roll 失败');
});

it('最新楼层的单人补录未能自动处理时，保留人物编号、原始返回和复制入口', () => {
  const raw = '<JSONPatch>\n  [1,]\n</JSONPatch>';
  state.failure = { id: 10, code: raw, reason: 'JSON 格式错误', action: 'fill', npcId: 'C7' };
  const html = pendingFloor(story, code);
  expect(html).toContain('人物 C7');
  expect(html).toContain('JSON 格式错误');
  expect(html).not.toMatch(/本地修复补全档案|编辑补全副本|补全返回副本|预览副本修复/);
  expect(html).toContain('补全档案未应用的 MVU 代码');
  expect(html).toContain('复制代码');
  expect(state.failure.code).toBe(raw);
  expect(html).not.toContain('仅修复本次批量补全');
  const locked = render({ code });
  expect(locked).toContain('补全档案未应用的 MVU 代码');
  expect(locked).not.toMatch(/本地修复补全档案|编辑补全副本|粘贴补全返回/);
});

it('仅同楼展示补档失败，重 Roll、空返回、其他楼层及拒答正文都不提供误操作入口', () => {
  const failure = { id: 10, code: '<不完整>', reason: '无法解析', action: 'fill' as const };
  state.failure = failure;
  expect(pendingFloor(story, code)).toContain('补档失败');
  expect(pendingFloor('抱歉，我无法回应这个请求。', code)).not.toMatch(/本地修复补全档案|编辑补全副本|粘贴补全返回/);
  for (const item of [{ ...failure, action: undefined }, { ...failure, code: ' \n' }, { ...failure, id: 11 }]) {
    state.failure = item;
    expect(pendingFloor(story, code)).not.toMatch(/本地修复补全档案|编辑补全副本/);
  }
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

it('本地修复回执分别展示修复项、格式化代码与原文，用户内容按纯文本显示', () => {
  state.fill = { id: 10, code: '<原始返回>', count: 2, localRepair: true, repairs: ['移除尾逗号', '校正 <标签>'],
    repairedCode: '[\n  "修复结果"\n]' };
  const html = render({ code });
  for (const label of ['自动修复完成 · 未追加 AI 请求', '修复记录 · 2 项', '移除尾逗号', '校正 &lt;标签&gt;',
    '查看修复后代码', '修复后的补全档案代码', '[\n  &quot;修复结果&quot;\n]', '查看本次补全代码', '&lt;原始返回&gt;'])
    expect(html).toContain(label);
  expect(html.match(/复制代码/g)).toHaveLength(2);
  expect(render({ code }, false)).not.toContain('查看修复后代码');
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
  const rejected = render({ code, receipt, pending: '交易未到账' });
  expect(rejected).toContain('交易未到账');
  expect(rejected).not.toContain('乐园币 +100');
});

it('说明与新条目分开计数，列出过短字段实际字数和模型遗漏，旧回复不显示新结果', () => {
  state.fill = { id: 10, code, count: 4,
    loadout: { generated: 1, local: 1, completed: 1, missing: [] },
    detail: { expanded: 1, skipped: ['向导 · 性格 2/30 字'], pending: ['<林川> · 技能「拦路刺」补充说明'] } };
  const html = render({ code });
  for (const text of ['文字与新人物 1 项', '为已有条目补充说明 1 项', '向导 · 性格 2/30 字',
    '模型未补充的旧条目 1 项', '&lt;林川&gt; · 技能「拦路刺」补充说明']) expect(html).toContain(text);
  expect(render({ code }, false)).not.toContain('字数不足');
});

it('只保留可选 AI 补档操作，不再要求手动本地补齐', () => {
  const html = pendingFloor(story, code);
  expect(html).toContain('返回有误会自动在本地校验');
  expect(html).not.toMatch(/仅本地补齐装备和能力|粘贴补全返回|本地修复补全档案/);
});

it.each([undefined, 'C1'])('本地补齐完成时保留上次补录返回供复制，不再对过期档案提供修复 %s', npcId => {
  state.failure = { id: 10, code: '<旧返回>', reason: '缺失更新标签', action: 'fill', npcId };
  state.fill = { id: 10, code: '', count: 3, minimumOnly: true, localRepair: true,
    loadout: { generated: 0, local: 3, completed: 2, missing: ['沈姝 · 装备锁定'] } };
  const html = pendingFloor(story, code);
  for (const line of ['本地补齐完成 · 未调用 AI', '按职业补齐装备、技能与天赋 3 项', '三类均达标的在场 NPC 2 人',
    '沈姝 · 装备锁定', '上次补录失败，已保留原始返回', '&lt;旧返回&gt;', '复制代码']) expect(html).toContain(line);
  expect(html).not.toMatch(/原始代码仅含模型返回|文字与新人物|本地修复完成|本地修复补全档案|编辑补全副本|查看本次补全代码/);
});

it('已有校验行的拒答或截断一次播报原因，不留下空白提醒', () => {
  const reason = '更新块不完整或标签错位，未执行任何操作。';
  const html = render({ code: '<UpdateVariable>', pending: reason, separate: true,
    issues: [{ code: 'MVU-101', module: '变量接口', reason, level: '拦截' }] });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
  expect(html).not.toMatch(/role="alert"[^>]*>\s*<\/div>/);
  expect(html).toContain(reason);
});

it('确认框和回执逐项展示未应用原因，长路径可换行，只有预览提醒确认范围', () => {
  const long = '/在场NPC/C1/' + '补充说明'.repeat(30);
  const skipped = [long + ' · 缺少权限', '第 6 条 · <人物> 已锁定'];
  function dialog(rows: string[]) {
    return renderToStaticMarkup(createElement(TurnConfirmationDialog, {
      action: { title: '本地修复补全档案', desc: '预览本楼补全', turn: 3, current: () => true, run: vi.fn(),
        preview: { fixes: ['数组修复'], updates: ['写入职业'], skipped: rows } },
      onClose: vi.fn(),
    }));
  }
  state.fill = { id: 10, code, count: 1, localRepair: true, skipped };
  const receipt = render({ code }), preview = dialog(skipped);
  for (const html of [receipt, preview]) {
    expect(html).toMatch(/<details open=""><summary[^>]*>已跳过 · 2 项<\/summary>/);
    expect(html).toContain('overflow-wrap:anywhere');
    expect(html).toContain(long.replace('/在场NPC/', '/NPC/') + ' · 缺少权限');
    expect(html).toContain('&lt;人物&gt; 已锁定');
    expect(html).not.toContain('<人物>');
  }
  expect(preview).toContain('确认后仅应用可用项');
  expect(preview).toContain('查看待应用的操作 · 1 条');
  expect(preview).toMatch(/<button[^>]*aria-describedby="[^"]+-skipped"[^>]*>确认应用<\/button>/);
  expect(receipt).not.toContain('确认后仅应用可用项');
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
