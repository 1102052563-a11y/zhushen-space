import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useSettings, parseWorldBook, type TextGenPreset, type WorldBook } from '../store/settingsStore';
import { loadNarrativeSources, planNarrative } from './narrativeSources';
import { buildNarrativePreset } from './narrativePreset';
import { narrativeRealm, realmBookEntries, realmPreset } from './realmNarrative';
import { realmIdentity } from './realmIdentity';

vi.mock('./novelVec', () => ({ retrieveNovel: async () => [] }));
let book: WorldBook;
const presets = new Map<string, TextGenPreset>();
const settings = useSettings.getState(), player = usePlayer.getState(), misc = useMisc.getState();
beforeAll(async () => {
  const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
  const read = (id: string) => fs.readFile('public/presets/' + id + '.json', 'utf8');
  book = { ...parseWorldBook(await read('novel')), enabled:true, builtin:true, builtinKey:'twb-novel', id:'novel', createdAt:0 };
  for (const name of ['claude', 'gemini', 'deepseek', 'alu']) {
    expect(settings.importTextPreset(await read('zhushen-' + name), name, true, false).ok).toBe(true);
    presets.set(name,useSettings.getState().textPresets.at(-1)!);
  }
  useSettings.setState(settings,true);
});
afterEach(() => {
  usePlayer.setState(player,true);
  useMisc.setState(misc,true);
  useSettings.setState(settings,true);
});

async function render(homeParadise: string, mode: '常规' | '随正文' | '独立', budget: 'original' | 'balanced' | 'immersive',
  userText = '【结算任务】', lazySystemPrompt = false) {
  const signal = new AbortController().signal;
  const mvu = mode !== '常规';
  useSettings.setState({ mvuSeparate:mode === '独立' });
  usePlayer.setState({profile:{...player.profile,homeParadise,location:'轮回乐园·专属房间'}});
  useMisc.setState({ worldName:'轮回乐园', paradiseTime:'轮回乐园适应期 第六日 08:05' });
  const sources = await loadNarrativeSources(userText, [{role:'assistant',content:'此前在轮回乐园街道跟苏晓见面。'}],
    10, [book], signal, mvu ? {separate:mode === '独立'} : undefined);
  const plan = planNarrative({
    userText, signal, sources, narrateOnly:false, opts:{ordinary:true}, preset:presets.get('deepseek'),
    settings:{narrativePromptMode:budget,storyConfig:{lazySystemPrompt}}, separateMvu:mode==='独立',
    buildPresetMessages:(preset,worldInfo,userInput,budget) =>
      buildNarrativePreset({preset,worldInfo,userInput,budget,mvu,seedContent:'',questKillTierRule:''}),
  });
  return {sources,plan};
}

it.each(['常规','随正文','独立'] as const)('旧档改属曙光，%s 的当前地点、出厂世界书、深度条目和回归目标一致',async mode => {
  const {sources,plan} = await render('曙光乐园',mode,'original');
  expect(sources.worldInfoText).not.toMatch(/主角默认所属母园|三天之内回归轮回乐园/);
  expect(sources.mvuWorld ?? '').not.toMatch(/主角默认所属母园|三天之内回归轮回乐园/);
  expect(plan.worldInfoText).toContain('三天之内回归曙光乐园');
  expect(plan.worldInfoText).toContain('进入轮回乐园');
  expect(plan.wbDepthInjections.map(x=>x.content).join('')).toContain('曙光联络站');
  expect(plan.blocks.sysPrompt).toContain('完成回归后地点为曙光乐园·隐蔽休眠舱');
  expect(plan.blocks.sysPrompt).toContain('被曙光乐园不断投入');
  expect(plan.blocks.sysPrompt).not.toContain('冷漠的提示音');
  expect(sources.lastAssistant).toContain('此前在轮回乐园街道');
  expect(book.entries.find(e=>e.uid===254)?.content).toContain('三天之内回归轮回乐园');
});

it('独立变量的回忆场景保留按需筛选，正文和变量共同沿用实际归属', async () => {
  const {plan,sources}=await render('天启乐园','独立','original','只回忆，不行动，不结算。',true);
  expect(plan.focus).toMatchObject({kind:'recall',itemIndex:true});
  expect(plan.wbEntries.length).toBeLessThan(sources.wbHits.length);
  expect(plan.worldInfoText).toContain('三天之内回归天启乐园');
  expect(sources.mvuWorld ?? '').not.toContain('三天之内回归轮回乐园');
  expect(plan.blocks.sysPrompt).toContain('天启终端');
  expect(book.entries.find(e=>e.uid===254)?.content).toContain('三天之内回归轮回乐园');
});

it.each(['balanced','immersive'] as const)('预算 %s 缩写或换回全文均不复活母园默认值',async mode => {
  const {plan} = await render('天启乐园','随正文',mode,mode === 'balanced' ? '我看看广场' : '询问主线任务');
  expect(plan.budget?.active).toBe(true);
  expect(plan.worldInfoText).not.toMatch(/主角默认所属母园|三天之内回归轮回乐园/);
  expect(plan.worldInfoText).toContain('三天');
  expect(plan.blocks.sysPrompt).toContain('天启终端');
});

it.each(['claude','gemini','deepseek','alu'])('%s 内置预设只改原块，保留开关和自定义内容', id => {
  const original = presets.get(id)!;
  const scene = narrativeRealm('圣光乐园','白沙港','码头',false);
  const localized = realmPreset(original,scene)!;
  const key = (p: TextGenPreset) => p.entries.find(e=>e.content.includes('【世界框架·'))!;
  const frame = key(original);
  expect(frame.content).toContain('冷漠的提示音');
  expect(key(localized).content).toContain('圣光公证');
  expect(key(localized).content).toContain('平静温和');
  expect(realmPreset({...original, builtin:false, id:'copy'},scene)?.entries).toBe(original.entries);
  for (const entry of [{...frame,enabled:false},{...frame,content:frame.content+'玩家自订'}])
    expect(realmPreset({...original,entries:[entry]},scene)?.entries[0]).toBe(entry);
});

it('外园访问只换本地设施，汇报与回归仍指向所属乐园，旧世界口令的权限和语气随本园',() => {
  const scene = narrativeRealm('天启乐园','圣光乐园·圣祈恩典殿','接待处',false);
  const localized = realmBookEntries([book],book.entries,scene);
  const read = (id:number) => localized.find(e=>e.uid===id)!.content;
  expect(read(9)).toContain('净光静修室');
  expect(read(57)).toContain('圣光公证');
  expect(read(149)).toContain('必须在圣光乐园枢纽（圣歌广场');
  expect(read(254)).toContain('三天之内回归天启乐园');
  expect(read(72)).toContain('天启乐园·个人云端舱');
  for (const uid of [8,83,109,138,139,140,141,142,143,144]) {
    expect(read(uid).includes('天启终端'),String(uid)).toBe(true);
    expect(read(uid).includes('个人云端舱'),String(uid)).toBe(true);
  }
});
it('未编辑的原文跟随归属，重复 uid、自建、编辑、停用和后续版本不受影响',() => {
  const entry = book.entries.find(e=>e.uid===254)!;
  const variants = [{...entry,userEdited:true},{...entry,userAdded:true},{...entry,enabled:false},
    {...entry,baseSig:'旧版'},{...entry,content:entry.content+'修订版'}];
  const other = {...entry};
  const scene = narrativeRealm('死亡乐园','旧港','',false);
  const selected = realmBookEntries([{...book,entries:variants}], [...variants,other], scene);
  selected.forEach((e,i) => expect(e).toBe([...variants,other][i]));
  expect(realmBookEntries([{...book,enabled:false}],[entry],scene)[0]).toBe(entry);
  for (const r of ['天启','圣光','死亡','圣域','守望','曙光']) {
    const target = narrativeRealm(r,'旧港','',false);
    expect(realmBookEntries([book],[entry],target)[0].content).toContain('回归'+realmIdentity(r).name);
  }
  expect(realmBookEntries([book],[entry],narrativeRealm('轮回','旧港','',false))[0]).toBe(entry);
});
