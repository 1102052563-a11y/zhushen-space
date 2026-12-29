import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters, type CharacterData } from '../../store/characterStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc, defaultNpcRecord } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { storyCatalog } from './storyCatalog';
import { buildStoryContext } from './contextBuilder';
import { cancelBackground } from '../backgroundTasks';
import { previewRecall, recallNarrative, type NarrativeRecall } from '../narrativeRecall';
import { PromptHistoryCache } from '../promptHistory';
import { buildPlayerCoreInjection } from '../promptInjections';
import { collectCastHints } from '../castHint';
import { buildNarrativePreset } from '../narrativePreset';
import { generationLog } from '../generationDiagnostics';
import { requestStory } from './api';
import { defaultStoryConfig, emptyStory, type StorySummary } from './types';

vi.mock('./api', () => ({ requestStory: vi.fn() }));
const request = vi.mocked(requestStory);
const reset = [useSettings, useMisc, useCharacters, useNpc, usePlayer, useItems, useVariableMode].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const summary = (id: string, title: string, text: string): StorySummary => ({
  id, title, text, world: '雾港', characters: ['沈棠'], items: ['潮纹铜铃'], rowIds: [], threadIds: [],
  from: 1, to: 5,
});
const fixture = () => ({
  ...emptyStory(), turn: 101,
  small: [{ ...summary('S0001', '旧约', '主角向沈棠借了铜铃。'), threadIds: ['F0001'] }],
  large: [{ ...summary('L0001', '故地', '主角向沈棠借了铜铃。雾港最初是渔村。'), children: ['S0001'] }],
  threads: [
    { id: 'F0001', status: 'open' as const, text: '重逢时归还铜铃', source: 'S0001' },
    { id: 'F0002', status: 'done' as const, text: '早已完成', source: 'S0001' },
  ],
});
const npc = (id: string, name: string) => ({ ...defaultNpcRecord(id), name, onScene: false });
const item = (id: string, name: string): InventoryItem => ({ id, name, category: '武器', gradeDesc:'普通',
  effect:'', quantity:1, equipped:true, tags:[], addedAt:1 });
const configure = (patch: Partial<typeof defaultStoryConfig>) => useSettings.getState().setStoryConfig(patch);
const scene = '沈棠向行囊看了一眼。';
function recall(userText: string, opts: Partial<Parameters<typeof recallNarrative>[0]> = {}) {
  const rows = [{ role: 'assistant' as const, content: scene, id: 202 }];
  const promptHistory = new PromptHistoryCache().open(rows, {
    global: [], locked: false, dynamic: false, depthSensitive: false,
  }, text => text);
  return recallNarrative({
    userText, promptHistory, allHistory: rows, historyLimit: 2, signal: new AbortController().signal,
    notice: vi.fn(), recalling: vi.fn(), ...opts,
  });
}
const preview = (recall?: NarrativeRecall) => previewRecall(recall!)();
const endpoint = { ...useSettings.getState().nmApi, baseUrl: 'https://local.test', apiKey: 'mock', modelId: 'test' };

beforeEach(() => {
  useSettings.setState({ storyConfig: { ...defaultStoryConfig }, nmUseSharedApi: false, nmApi: endpoint, apiRoutes: {} });
  useMisc.setState({ worldName: '雾港', storyMemory: fixture() });
  usePlayer.setState({ profile: { ...usePlayer.getState().profile, name: '云舒', profession: '铸造师', status: '疲劳', location: '桥头' } });
  useCharacters.setState({ characters: { B1: {
    skills: [{ id: 'S1', name: '鉴定术', effect: '辨认符文' }], traits: [{ name: '龙血', effect: '火焰抵抗' }],
    subProfessions: [{ name: '药剂师', recipes: [] }], titles: [{ name: '剑豪', equipped: false }],
  } as unknown as CharacterData } });
  useNpc.setState({ npcs: { C1: npc('C1','沈棠'), C2: npc('C2','白帆') } });
  useItems.setState({ items: [item('I1','潮纹铜铃'),item('I2','斩月长刀')] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  cancelBackground();
  reset.forEach(restore => restore());
  request.mockReset();
  generationLog.clear();
});

it('相同备注不合并不同人物、物品或主角档案，同一编号和重复总结仍只发一次', () => {
  const row = (id: string) => ({ id, name: id, hint: '', detail: () => id + '｜已签收' });
  const result = buildStoryContext({
    characters: [row('C1'), row('C2')], items: [row('I1'), row('I2')], player: [row('P1')],
    largeSummaries: [], smallSummaries: [row('S1'), row('S2')],
  }, {
    characters: ['C1', 'C1', 'C2'], items: ['I1', 'I2'], player: ['P1'],
    largeSummaries: [], smallSummaries: ['S1', 'S2'],
  }, defaultStoryConfig, new Set());
  expect([...result.npcIds]).toEqual(['C1', 'C2']);
  expect(result.structRest[0].content.match(/已签收/g)).toHaveLength(4);
  expect(result.structPlayer[0].content).toContain('P1｜已签收');
  expect(result.memory[0].content.match(/已签收/g)).toHaveLength(1);
});

it('MVU 索引保留离场人物与在场宠物，跳过未召唤宠物详情、副职业目录和日常经历', () => {
  const deedLog = ['与旧友决裂', '午后散步'].map(description => ({ description, location: '', time: '' }));
  useNpc.setState({ npcs: {
    C1: { ...npc('C1', '沈棠'), deedLog },
    G1: { ...npc('G1', '云雀'), npcTag: '宠物', onScene: false },
    G2: { ...npc('G2', '月犬'), npcTag: '召唤物', onScene: true },
  } });
  const read = () => storyCatalog({ ...defaultStoryConfig, maxNpcs: 3, maxPlayer: 3 });
  useVariableMode.getState().setMode('mvu');
  const mvu = read();
  expect(mvu.characters.map(r => r.id)).toEqual(['C1', 'G2']);
  expect(mvu.characters[0].detail()).toContain('与旧友决裂');
  expect(mvu.characters[0].detail()).not.toContain('午后散步');
  expect(mvu.player.map(r => r.name)).not.toContain('药剂师');
  useVariableMode.getState().setMode('standard');
  const normal = read();
  expect(normal.characters.map(r => r.id)).toContain('G1');
  expect(normal.characters[0].detail()).toContain('午后散步');
  expect(normal.player.map(r => r.name)).toContain('药剂师');
});

it('按需消解指代时五类只发一次请求，目录不发总结正文，结果去重且读取真实值', async () => {
  request.mockImplementationOnce(async (task, _system, user) => {
    expect(task).toBe('index');
    const data = JSON.parse(user);
    expect(data).toMatchObject({ input:'把她当年的信物还给她', scene, world:'雾港', location:'桥头' });
    expect(user).not.toContain('雾港最初是渔村');
    const id = data.candidates.player.find((r: {label:string}) => r.label.includes('鉴定术')).id;
    return { content: JSON.stringify({
      largeSummaries: ['L0001'], smallSummaries: ['S0001','S0001','L0001'],
      characters: ['C999','C1','C1'], items: ['I1','C1'], player: [id],
    }) };
  });
  const res = await recall('把她当年的信物还给她');
  expect(request).toHaveBeenCalledTimes(1);
  expect(res?.route).toBe('ai');
  const text = preview(res);
  expect(text.match(/主角向沈棠借了铜铃。/g)).toHaveLength(1);
  expect(text).toContain('雾港最初是渔村');
  expect(text).toContain('沈棠 · 离场');
  expect(text).toContain('重逢时归还铜铃');
  expect(text).toContain('主角持有');
  expect(text).toContain('辨认符文');
  expect(text).not.toMatch(/C999|早已完成|白帆|斩月长刀|龙血|铸造师/);
});

it('自动索引在新开局和开局重试时只用本地资料，不因模板中的指代多发请求', async () => {
  useMisc.setState({ storyMemory: emptyStory() });
  const input = '你伸手触碰那枚印记。沈棠带着潮纹铜铃走来。';
  for (const allHistory of [[], [{ role: 'user' as const, id: 1, content: input }]]) {
    const result = await recall(input, { allHistory });
    expect(result?.route).toBe('local');
    expect(preview(result)).toContain('潮纹铜铃');
    expect(result?.npcIds.has('C1')).toBe(true);
  }
  expect(request).not.toHaveBeenCalled();
});

it('没有最近正文时保留玩家强制 AI 的选择，也允许自动索引已有总结', async () => {
  request.mockResolvedValue({ content: '{"characters":["C1"]}' });
  expect((await recall('把那枚铜铃还给她', { allHistory: [] }))?.route).toBe('ai');
  useMisc.setState({ storyMemory: emptyStory() });
  configure({ mode: 'always' });
  expect((await recall('找沈棠', { allHistory: [] }))?.route).toBe('ai');
  expect(request).toHaveBeenCalledTimes(2);
});

it('自动索引在首次回复后仍能按指代请求 AI，不必等到第一份总结', async () => {
  useMisc.setState({ storyMemory: emptyStory() });
  request.mockResolvedValueOnce({ content: '{"characters":["C1"]}' });
  expect((await recall('我把铜铃交给她'))?.route).toBe('ai');
  expect(request).toHaveBeenCalledTimes(1);
});

it('单名与紧接的代词本地命中，旧约和强制索引仍消歧', async () => {
  request.mockResolvedValue({content:'{"characters":["C1"]}'});
  expect((await recall('我向沈棠询问她的计划'))?.route).toBe('local');
  expect(request).not.toHaveBeenCalled();
  expect((await recall('我向沈棠询问她当年的计划'))?.route).toBe('ai');
  configure({mode:'always'});
  expect((await recall('我向沈棠询问她的计划'))?.route).toBe('ai');
  expect(request).toHaveBeenCalledTimes(2);
});

it('明确输入和普通休息不调用 AI，历史细节能命中归档的原始小总结', async () => {
  const text = preview(await recall('请沈棠用鉴定术检查潮纹铜铃'));
  expect(text).toContain('S0001');
  expect(text).toContain('鉴定术');
  expect(text).toContain('人物 C1');
  const rest = await recall('关窗睡觉');
  expect([rest?.memory, rest?.structPlayer, rest?.structRest]).toEqual([[],[],[]]);
  expect(request).not.toHaveBeenCalled();
});

it('设置为零时没有目录和额外资料，基础状态和近期原文仍在', async () => {
  configure({ mode:'always', maxLarge:0, maxSmall:0, maxNpcs:0, maxItems:0, maxPlayer:0 });
  const res = await recall('沈棠拿着潮纹铜铃');
  expect([res?.memory, res?.structPlayer, res?.structRest]).toEqual([[],[],[]]);
  expect(res?.recent[0]?.content).toBe(scene);
  const core = buildPlayerCoreInjection()[0].content;
  for (const s of ['桥头','疲劳','当前HP','当前EP','云舒']) expect(core).toContain(s);
  expect(core).not.toMatch(/铸造师|鉴定术|潮纹铜铃/);
  expect(request).not.toHaveBeenCalled();
});

it('一类一个上限，装备、点名、随行、回忆都不能突破', async () => {
  configure({ mode:'local', maxNpcs:1, maxItems:1, maxPlayer:1, maxLarge:0, maxSmall:0 });
  const text = preview(await recall('沈棠与白帆拿潮纹铜铃和斩月长刀。用鉴定术、龙血，询问药剂师、剑豪和铸造师'));
  for (const type of ['人物','物品','主角资料']) expect(text.split('['+type+' ')).toHaveLength(2);
  expect(text).not.toMatch(/S0001|L0001|F0001/);
  expect(request).not.toHaveBeenCalled();
});

it('AI 返回空数组或编造的编号时不自动补入任何档案', async () => {
  configure({ mode:'always' });
  request.mockResolvedValueOnce({ content: '{"items":[],"characters":["不存在"],"player":[],"smallSummaries":[],"largeSummaries":[]}' });
  const res = await recall('沈棠查询潮纹铜铃');
  expect(res?.route).toBe('ai');
  expect([res?.memory, res?.structPlayer, res?.structRest]).toEqual([[],[],[]]);
});

it.each([
  ['auto', 'apiKey'], ['always', 'apiKey'], ['always', 'baseUrl'], ['always', 'modelId'],
] as const)('%s 索引未配置 %s 时直接使用本地匹配，说明原因且不报告失败', async (mode, missing) => {
  configure({ mode });
  const fetch = vi.fn(), notice = vi.fn();
  vi.stubGlobal('fetch', fetch);
  useSettings.setState({ nmApi: { ...endpoint, [missing]: mode === 'auto' ? '' : '  ' } });
  const res = await recall('把沈棠当年的信物还给她', { notice });
  expect(request).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(res?.route).toBe('local');
  expect(preview(res)).toContain('人物 C1');
  expect(notice.mock.calls.at(-1)?.[0]).toContain('未配置可用接口，已使用本地匹配');
  expect(generationLog.snapshot()).toHaveLength(0);
});

it.each(['auto', 'always'] as const)('%s 仅配置正文时直接本地匹配，不创建索引倒计时', async mode => {
  configure({ mode, indexModel:'   ' });
  useSettings.setState({ nmUseSharedApi:true, apiRoutes:{ text:['text'] },
    apiLibrary:[{ ...endpoint, enabled:true, name:'正文', id:'text' }] });
  const timer = vi.spyOn(globalThis, 'setTimeout');
  try {
    const result = await recall('把沈棠当年的信物还给她');
    expect(result?.route).toBe('local');
    expect(preview(result)).toContain('人物 C1');
    useMisc.setState({ storyMemory: emptyStory() });
    expect((await recall('找沈棠', { allHistory: [] }))?.route).toBe('local');
    expect(timer).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(generationLog.snapshot()).toHaveLength(0);
  } finally { timer.mockRestore(); }
});

it.each([true, false])('指定的记忆路由不可用时不借用其他接口，共用正文 %s', async shared => {
  configure({ mode:'always', indexModel:'index-model' });
  useSettings.setState({ nmUseSharedApi:shared, apiRoutes:{ nm:['missing','disabled'], text:['text'] },
    apiLibrary:[{ ...endpoint, enabled:true, name:'正文', id:'text' }, { ...endpoint, enabled:false, name:'停用', id:'disabled' }] });
  expect((await recall('找沈棠'))?.route).toBe('local');
  expect(request).not.toHaveBeenCalled();
});

it('显式索引模型可以借用正文连接，指定记忆路由后优先选择首个有效端点', async () => {
  configure({ mode:'always', indexModel:'  index-model  ' });
  const text = { ...endpoint, enabled:true, name:'正文', id:'text' };
  const valid = { ...text, id:'valid', modelId:'index-default', baseUrl:'https://index.test' };
  useSettings.setState({ nmUseSharedApi:true, apiRoutes:{ text:['text'] },
    apiLibrary:[text, { ...text, id:'invalid', modelId:' ' }, valid] });
  request.mockResolvedValue({ content: '{"characters":["C1"]}' });
  expect((await recall('找沈棠'))?.route).toBe('ai');
  expect(request.mock.calls[0][4]).toMatchObject({ baseUrl:text.baseUrl, modelId:'index-model' });
  configure({ indexModel:'' });
  useSettings.setState({ apiRoutes:{ nm:['invalid','valid','text'] } });
  expect((await recall('找沈棠'))?.route).toBe('ai');
  expect(request.mock.calls[1][4]).toMatchObject({ baseUrl:valid.baseUrl, modelId:valid.modelId });
  expect(request).toHaveBeenCalledTimes(2);
});

it('专用索引模型补齐接口模型名，真实请求失败保留诊断，不轮换路由', async () => {
  configure({ mode:'always', indexModel:'index-demo' });
  const real = await vi.importActual<typeof import('./api')>('./api');
  const entry = { ...useSettings.getState().nmApi, baseUrl:'https://local.test', apiKey:'mock', modelId:'', enabled:true };
  useSettings.setState({ apiRoutes: { nm:['one', 'two'] },
    apiLibrary:['one', 'two'].map(id => ({ ...entry, id, name:id })) });
  const fetch = vi.fn().mockResolvedValue(new Response('Unavailable', { status:503 }));
  vi.stubGlobal('fetch', fetch);
  request.mockImplementationOnce(real.requestStory);
  const res = await recall('找沈棠');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe('index-demo');
  expect(res?.route).toBe('fallback');
  expect(preview(res)).toContain('人物 C1');
  expect(generationLog.snapshot()).toMatchObject([{ label:'剧情索引', status:503 }]);
});

it.each(['无法解析', '{"characters":"C1"}', '网络错误'])('请求出错只在本地降级，无第二次 AI 调用 %s', async failure => {
  configure({ mode:'always' });
  if (failure === '网络错误') request.mockRejectedValueOnce(new Error(failure));
  else request.mockResolvedValueOnce({ content: failure });
  const res = await recall('请求沈棠的帮助');
  expect(res?.route).toBe('fallback');
  const failures = generationLog.snapshot().filter(e => e.problem);
  if (failure === '网络错误') expect(failures).toHaveLength(0);
  else expect(failures).toMatchObject([{ label: '剧情索引', reply: failure, stage: '校验' }]);
  expect(preview(res)).toContain('人物 C1');
  expect(request).toHaveBeenCalledTimes(1);
});

it('索引收不到完整答复时停止等待，单次调用转本地匹配，不取消正文', async () => {
  vi.useFakeTimers();
  try {
    configure({ mode: 'always', indexWait: 5 });
    const notice = vi.fn(), ac = new AbortController();
    request.mockImplementationOnce(() => new Promise(() => {}));
    const pending = recall('找沈棠归还铜铃', { notice, signal: ac.signal });
    await vi.advanceTimersByTimeAsync(5001);
    const res = await pending;
    expect(res?.route).toBe('fallback');
    expect(preview(res)).toContain('人物 C1');
    expect(notice.mock.calls.at(-1)?.[0]).toContain('5 秒');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][3]?.aborted).toBe(true);
    expect(ac.signal.aborted).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('不发送归档、冻结、死亡角色，等待时归档、丢弃、设置缩小和重新计算的数值立即生效', async () => {
  configure({ mode:'always' });
  const { npcs } = useNpc.getState();
  useNpc.setState({ npcs: { ...npcs, C3:{ ...npc('C3','已死'),isDead:true }, C4:{ ...npc('C4','其他世界'),frozenAt:5 },
    C5:{ ...npc('C5','已封存'),archived:true } } });
  request.mockImplementationOnce(async (_task,_system,user) => {
    expect(user).not.toMatch(/已死|其他世界|已封存/);
    useNpc.setState({ npcs: { ...npcs, C1:{...npcs.C1,archived:true}, C2:{...npcs.C2,status:'刚刚负伤'} } });
    useItems.setState({ items: [item('I2','火焰短剑')] });
    configure({ maxLarge:0 });
    return { content: '{"items":["I1","I2"],"characters":["C1","C2","C3","C4","C5"],"largeSummaries":["L0001"]}' };
  });
  const result = await recall('检查背包');
  expect(result?.route).toBe('ai');
  const text = preview(result);
  expect(text).toContain('刚刚负伤');
  expect(text).not.toMatch(/沈棠|潮纹铜铃|火焰短剑|L0001|C3|C4|C5/);
});

it('读档时取消旧选择，模型返回也不能继续生成', async () => {
  configure({ mode:'always' });
  request.mockImplementationOnce(async () => {
    cancelBackground();
    return { content: '{"characters":["C1"]}' };
  });
  expect(await recall('找沈棠')).toBeUndefined();
  expect(request.mock.calls[0][3]?.aborted).toBe(true);
});

it('长存档候选有限，失效大总结和无关旧档不会重发，注入量遵守字符上限', async () => {
  const story = fixture();
  story.large[0].stale = true;
  story.small[0].text += '重要细节'.repeat(300);
  for (let i = 2; i <= 200; i++) {
    story.small.push({ ...summary('S'+String(i).padStart(4,'0'), '游记'+i, '无关记录'), characters:[], items:[] });
  }
  useMisc.setState({storyMemory:story});
  configure({mode:'always',budget:500});
  request.mockImplementationOnce(async (_task,_system,user) => {
    const { candidates } = JSON.parse(user);
    expect(candidates.smallSummaries.length).toBeLessThanOrEqual(10);
    expect(candidates.largeSummaries).toBeUndefined();
    return { content: '{"smallSummaries":["S0001","S0135"],"items":["I1"],"characters":["C1"]}' };
  });
  const res = await recall('询问沈棠的旧约');
  expect(res?.route).toBe('ai');
  const text = [...res!.memory,...res!.structPlayer,...res!.structRest].map(b=>b.content).join('');
  expect(text).toContain('S0001');
  expect(text).not.toMatch(/S0135|L0001/);
  expect(text.length).toBeLessThanOrEqual(500);
});

it('未总结的上轮原文只保留一份，窗口外的间隔有短过渡', async () => {
  useMisc.setState({ storyMemory:{ ...fixture(), pending:[
    {turn:100, rowId:200, world:'雾港', input:'打开门', text:'旅店熄灯了'},
    {turn:101, rowId:202, world:'雾港', input:'去渡口', text:scene},
  ]}});
  const text = preview(await recall('关窗睡觉'));
  expect(text).not.toContain(scene);
  expect(text).toContain('旅店熄灯了');
});

it('旧事实关键词可定位原文，已归档子项的关联人物会优先进入有限目录', async () => {
  const story = fixture();
  story.small[0].legacyFact = { id:'old-id', keywords:['风雪渡'], addedAt:1 };
  useMisc.setState({ storyMemory:story });
  const people = Array.from({ length: 50 }, (_,i) => npc('C'+(10+i), '其他人'+i));
  useNpc.setState({ npcs:Object.fromEntries([...people, npc('C1','沈棠')].map(n => [n.id,n])) });
  configure({ mode:'local' });
  expect(preview(await recall('去风雪渡'))).toContain('S0001');
  configure({ mode:'always' });
  request.mockImplementationOnce(async (_task,_system,user) => {
    const candidates = JSON.parse(user).candidates;
    expect(candidates.characters[0].id).toBe('C1');
    return { content: '{"characters":["C1"]}' };
  });
  expect((await recall('去风雪渡'))?.route).toBe('ai');
});

it('动向提示沿用索引名单，不为点名者重复补入；在场结算编号独立保留', async () => {
  useNpc.setState({ npcs:{
    C1:{...npc('C1','沈棠'),onScene:true,hp:6,maxHp:7},
    C2:{...npc('C2','白帆'),auto:{phase:'hub',turns:1,readyToEnter:true}},
    C3:{...npc('C3','离场灵狐'),npcTag:'宠物',ownerId:'B1'},
    C4:{...npc('C4','冻结灵鹿'),npcTag:'宠物',onScene:true,frozenAt:1},
  }});
  configure({mode:'local',maxNpcs:1});
  const res = await recall('询问沈棠');
  expect(res?.npcIds).toEqual(new Set(['C1']));
  expect(collectCastHints(3,res!.npcIds).entering).toHaveLength(0);
  configure({maxNpcs:0});
  const { sysPrompt } = buildNarrativePreset({userInput:'问路',worldInfo:'',seedContent:'',questKillTierRule:''});
  expect(sysPrompt).toContain('沈棠 当前HP：6/7');
  expect(sysPrompt).not.toMatch(/白帆|离场灵狐|冻结灵鹿/);
});
