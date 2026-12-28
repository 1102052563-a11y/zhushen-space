import { afterEach, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useMvuContextStats } from '../../store/mvuContextStats';
import * as api from '../apiChat';
import { captureContext, previewMvuContext, projectMvuContext } from './context';
import { buildMvuSnapshot } from './snapshot';
import { findMvuPrompt, insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';
import { turnNumberRule } from './loadoutDetails';
import { builtinMvuMessages } from './builtinBreak';
import { loadoutNumberCue } from './loadoutGuide';

const original = [useSettings, useNpc, useMisc, useMvuContextStats].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
afterEach(() => { vi.restoreAllMocks(); original.forEach(reset => reset()); });
const rest = '原地休息。';
const fullExample = '"path":"/NPC/林川"';
const longGuides = /药剂示例 \{|物品示例 \{|装备示例 \{|技能示例 \{|天赋示例 \{|称号示例 \{|出售示例 \{|"path":"\/NPC\/林川"/;
const table = (s: string) => s.split('<status_current_variable>\n')[1].split('\n</status_current_variable>')[0];
const apiConfig = { ...useSettings.getState().api, baseUrl: 'test', apiKey: 'local', modelId: 'deepseek-chat' };
const messages = (input: string, separate = false) => insertMvuPrompt([
  { role: 'system', content: '剧情' }, { role: 'user', content: input },
], input, separate);

it.each(['# 轮回乐园·开局', '# 天启乐园・开局', '自定开场白'])('联合开局在正文出现前保留完整建档规则 %s', input => {
  const base = buildMvuSnapshot(input);
  Object.assign(base.data.杂项 as object, { _累计回合: 1 });
  if (input === '自定开场白') {
    Object.assign(base.data.主角档案 as object, { 背景: '【开局设定】所属乐园：天启乐园' });
    Object.assign(base.data.世界 as object, { 时间: '', 名称: '' });
  }
  const policy = captureContext(base.data);
  const view = projectMvuContext(base, input, '', '随正文', policy);
  const fixed = projectMvuContext(base, input, '', '随正文',
    { ...policy, options: { ...policy.options, dynamicRules: false } });
  expect(view.prompt).toBe(fixed.prompt);
  expect(view.prompt).toContain(fullExample);
  expect(view.prompt).not.toContain('"/NPC/原编号/在场"');
  Object.assign(base.data.杂项 as object, { _累计回合: 2 });
  expect(projectMvuContext(base, rest, '', '随正文').prompt).not.toContain(fullExample);
});

it.each([0, 2000])('日常规则不改变量表，不受数据预算 %i 影响，固定版可复现', budget => {
  const base = buildMvuSnapshot(rest);
  const snap = structuredClone(base.data);
  const policy = { ...captureContext(base.data), budget };
  const fixed = projectMvuContext(base, rest, '', '随正文',
    { ...policy, options: { ...policy.options, dynamicRules: false, compactProtocol: false } });
  const view = projectMvuContext(base, rest, '', '随正文', policy);
  expect(table(view.prompt)).toBe(table(fixed.prompt));
  expect(view.stats.original).toBe(fixed.stats.original);
  expect(fixed.prompt).toContain(fullExample);
  expect(view.prompt).not.toMatch(longGuides);
  expect(view.prompt).toContain('/交易事件/-');
  expect(view.prompt).toContain('insert /NPC/中文姓名');
  expect(view.prompt).toContain(loadoutNumberCue);
  expect(view.prompt).not.toContain('末尾示例');
  expect(view.stats.sent).toBeLessThan(fixed.stats.sent - 4000);
  expect(view.stats.sent).toBe(view.prompt.length);
  const parsed = (s: string) => Object.keys(object(object(load(s.split(/^---\n/m)[2])).变量更新规则));
  expect(parsed(view.prompt)).toEqual(parsed(fixed.prompt));
  expect(base.data).toEqual(snap);
  expect(projectMvuContext(base, rest, '', '独立更新', policy, { restoreRules: true }).prompt).toBe(fixed.prompt);
  const built = builtinMvuMessages({ prompt: view.prompt, input: rest, story: '休息。', world: '', randomHeader: false });
  expect(built(apiConfig).map(m => m.content).join('')).toContain('效果必须有数字');
});

it('默认第六回合精简人物资料，点名和战斗中的人物继续展示详情', () => {
  useMisc.setState({ turnCount: 5 });
  useNpc.setState({ npcs: {} });
  for (let i = 1; i <= 6; i++) useNpc.getState().upsertNpc('C' + i, {
    name: '向导' + i, lastSeenTurn: 5, onScene: true, background: '独有档案' + i, inCombat: i === 6,
  });
  const base = buildMvuSnapshot(rest);
  const full = projectMvuContext(base, rest, '', '随正文');
  expect(full.stats.full).toBe(true);
  expect(full.prompt.match(/独有档案/g)).toHaveLength(6);
  const view = previewMvuContext(rest);
  expect(view.stats).toMatchObject({ full: false, turn: 6 });
  expect(view.prompt.match(/独有档案/g)).toHaveLength(4);
  expect(view.prompt).toContain('独有档案6');
  expect(view.prompt).not.toContain('独有档案5');
  expect(previewMvuContext('询问向导5路况').prompt).toContain('独有档案5');
  expect(useNpc.getState().npcs.C5.background).toBe('独有档案5');
});

it('联合更新只向接口发送当前规则，保留完整基准并能正常结算', () => {
  const prepared = messages(rest);
  const split = splitMvuRequest(prepared, rest);
  expect(split.mvuOriginal?.prompt).toContain(fullExample);
  expect(findMvuPrompt(split.story)).not.toMatch(longGuides);
  const text = '天色转阴。<UpdateVariable><Analysis>Cloudy.</Analysis><JSONPatch>' +
    '[{"op":"replace","path":"/世界/天气","value":"阴"}]</JSONPatch></UpdateVariable>';
  const result = prepareMvuSettlement(text, split.mvuOriginal!, rest);
  expect(result.plan.pending).toBeUndefined();
  result.apply!();
  expect(useMisc.getState().weather).toBe('阴');
  expect(findMvuPrompt(splitMvuRequest(messages('我获得一把新长剑。'), '我获得一把新长剑。').story))
    .toContain('装备示例');
});

it.each([false, true])('分离更新、重算和预览根据当轮内容恢复对应示例，JSON %s', variableJson => {
  useSettings.setState({ mvuSeparate: true, variableJson, mvuContext: readMvuContext() });
  const base = buildMvuSnapshot(rest);
  expect(previewMvuContext(rest).prompt).not.toMatch(longGuides);
  for (const phase of ['独立更新','重算'] as const) {
    for (const [story, sample] of [
      ['你安静地休息。', ''], ['你拾取了两瓶药剂。', '物品示例'], ['你学会了技能寒霜术。','技能示例'],
      ['新人物正式登场，自称孟白。', fullExample], ['你向商家支付了十枚金币。','出售示例'],
      ['你获得新装备雷霆长刀。', '装备示例'], ['你觉醒了天赋共鸣。', '天赋示例'],
    ]) {
      const { prompt } = projectMvuContext(base, rest, story, phase, undefined, { json: variableJson });
      if (sample) expect(prompt).toContain(sample);
      else expect(prompt).not.toMatch(longGuides);
      expect(prompt.includes(fullExample)).toBe(sample === fullExample);
      const [, , rules, output] = prompt.split(/^---\n/m);
      expect(load(rules)).toHaveProperty('变量更新规则');
      const template = String(object(object(load(output)).变量输出格式).format);
      const ops = variableJson ? JSON.parse(template).更新 : JSON.parse(template.split('<JSONPatch>')[1].split('</JSONPatch>')[0]);
      expect(ops).toHaveLength(1);
      if (sample === fullExample) expect(ops[0].value.技能).toHaveLength(3);
      expect(prompt.split(turnNumberRule).length).toBeLessThanOrEqual(2);
    }
  }
});

it('独立 JSON 的实际请求与预览一致，正文不会收到规则，当前剧情可以补发新人示例', async () => {
  useSettings.setState({ mvuSeparate: true, variableJson: true });
  useSettings.getState().setMvuBreak({ strategy: 'off' });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: '{"更新":[]}', api: apiConfig });
  const split = splitMvuRequest(messages(rest, true), rest, [apiConfig]);
  expect(split.story.map(m => m.content).join('')).not.toContain('变量更新规则:');
  for (const story of ['你安静地休息。','新人物正式登场，自称孟白。'])
    await requestMvuUpdate(split.mvuUpdate!, story, new AbortController().signal);
  expect(send).toHaveBeenCalledTimes(2);
  const prompts = send.mock.calls.map(call => call[1].find(m => m.content.includes('<status_current_variable>'))!.content);
  expect(prompts[0]).toContain(previewMvuContext(rest).prompt);
  expect(prompts[0]).not.toMatch(longGuides);
  expect(prompts[1]).toContain(fullExample);
  for (const p of prompts) {
    expect(p).not.toContain('UpdateVariable');
    expect(p).toContain('{"更新":[');
  }
});
