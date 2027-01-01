import { describe, expect, it } from 'vitest';
import { currentPrompts, currentSettings } from '../retiredConfig';
import { clearMissingStory } from '../oldStory';
import { migrateStoryMemory, migrateMiscData, readStoryConfig } from './migration';
import { defaultStoryConfig, emptyStory } from './types';
import { applySummary, nextSmall, nextLarge, recordTurn } from './summaryManager';

describe('剧情记忆迁移与回退', () => {
  it('旧设置默认按需加载内置规则，保留用户关闭选择且不受连续性或索引模式影响', () => {
    expect(defaultStoryConfig.lazySystemPrompt).toBe(true);
    expect(currentSettings({ narrativeMemory: {} })).toMatchObject({ storyConfig: { lazySystemPrompt: true } });
    expect(readStoryConfig({ continuity: false, mode: 'off' }))
      .toMatchObject({ continuity: false, mode: 'off', lazySystemPrompt: true });
    expect(readStoryConfig({ lazySystemPrompt: 'false' }).lazySystemPrompt).toBe(true);
    const old = { continuity: true, lightRecall: false, lazySystemPrompt: false, maxNpcs: 0 };
    expect(currentSettings({ storyConfig: old })).toMatchObject({ storyConfig: old });
  });

  it('保留旧事实的关键词，重复正文只保留一份，缺失的回合不能编造', () => {
    const raw = { turnCount:52, smallSummaries:['守门人归来','守门人归来','雨夜'],
      largeSummaries:['绿谷旧事'], narrativeFacts:[{id:'F_3',title:'信物',text:'一枚铜铃',keywords:['铜铃'],addedAt:190}],
      summaryRound:8, storyThreads:[{id:'keep'}],truths:['城门落锁'] };
    const m = migrateMiscData(raw);
    expect(m).toMatchObject({storyThreads:raw.storyThreads,truths:raw.truths});
    expect(m).not.toHaveProperty('summaryRound');
    expect(m).not.toHaveProperty('narrativeFacts');
    expect(m.storyMemory.turn).toBe(52);
    expect(m.storyMemory.small.map(s=>s.id)).toEqual(['S0001','S0002','S0003']);
    expect(m.storyMemory.small[2]).toMatchObject({ from:0,to:0,legacy:true,legacyFact:{keywords:['铜铃']} });
    expect(migrateStoryMemory(JSON.parse(JSON.stringify(m)))).toEqual(m.storyMemory);
    expect(nextLarge(m.storyMemory,{...defaultStoryConfig,largeEvery:2})).toBeUndefined();
    const staged = recordTurn(m.storyMemory,{turn:53,rowId:1,world:'新世界',input:'出发',text:'抵达'});
    expect(nextSmall(staged,defaultStoryConfig,true)?.id).toBe('S0004');
    expect(raw.smallSummaries).toHaveLength(3);
  });

  it('同文不同编号的旧档事实保留各自检索线索，只合并完全相同的重复记录', () => {
    const old = {id:'F_1',title:'守卫',text:'抵达',keywords:['北岸']};
    const m = migrateStoryMemory({smallSummaries:['抵达'],narrativeFacts:[old,old,{...old,id:'F_2',keywords:['南岸']}]});
    expect(m.small.map(s=>s.legacyFact?.keywords)).toEqual([undefined,['北岸'],['南岸']]);
    expect(migrateStoryMemory({storyMemory:m,narrativeFacts:[old]})).toEqual(m);
  });

  it('回退至归档前的快照只恢复当时的故事，重生成重新使用正确编号和原文', () => {
    const cfg = {...defaultStoryConfig,smallEvery:2,largeEvery:2};
    let m = emptyStory();
    const reply = JSON.stringify({title:'港口',text:'尚未交付'});
    for(let turn=1;turn<=3;turn++){
      m = recordTurn(m,{turn,rowId:turn*2,input:'行动',text:'新剧情'+turn,world:'海港'});
      const plan = nextSmall(m,cfg);
      if(plan) m = applySummary(m,plan,reply);
    }
    const saved = JSON.stringify({turnCount:3,storyMemory:m});
    m = recordTurn(m,{turn:4,rowId:8,input:'交剑',text:'已交付',world:'海港'});
    m = applySummary(m,nextSmall(m,cfg)!,JSON.stringify({title:'旧结局',text:'已交付'}));
    m = applySummary(m,nextLarge(m,cfg)!,reply);
    expect(m.large[0].children).toEqual(['S0001','S0002']);
    const restored = migrateStoryMemory(JSON.parse(saved));
    expect(restored.large).toHaveLength(0);
    expect(restored.pending.map(t=>t.turn)).toEqual([3]);
    const replay = recordTurn(restored,{turn:4,rowId:8,input:'离开',text:'没有交付',world:'海港'});
    const plan = nextSmall(replay,cfg)!;
    expect(plan.id).toBe('S0002');
    expect(JSON.stringify(plan)).not.toContain('已交付');
    const absent = { storyMemory:m,worldRevision:4,turnCount:3 };
    clearMissingStory(absent);
    expect(migrateStoryMemory(absent).small).toHaveLength(0);
  });

  it('旧配置剔除检索接口和提示词。保留自选模型、有效的零上限与其他阶段', () => {
    const settings = currentSettings({narrativeMemory:{compileModelId:'索引模型',ingestModelId:'总结模型'},
      vectorMemory:{apiKey:'ignored'},phaseSched:{nm:{every:3},misc:{every:1}}});
    expect(settings).toMatchObject({storyConfig:{indexModel:'索引模型',summaryModel:'总结模型'}, phaseSched:{misc:{every:1}}});
    expect(JSON.stringify(settings)).not.toContain('ignored');
    expect(settings.phaseSched).not.toHaveProperty('nm');
    const old = { NM_STRUCT_SELECT_PROMPT: 'old', ADVISOR_SYSTEM_RULE: 'old', ARENA_MANUAL_NARRATE_RULE: 'old',
      ARENA_AUTO_NARRATE_RULE: 'old', ARENA_DUEL_JUDGE_RULE: 'old', ARENA_LADDER_RULE: '保留' };
    expect(currentPrompts({ overrides: old, sigs: old })).toEqual({
      overrides: { ADVISOR_SYSTEM_RULE: 'old', ARENA_LADDER_RULE: '保留' },
      sigs: { ADVISOR_SYSTEM_RULE: 'old', ARENA_LADDER_RULE: '保留' },
    });
    expect(readStoryConfig({mode:'wrong', smallEvery:0,largeEvery:-1,maxNpcs:0,maxItems:18, budget:NaN}))
      .toMatchObject({mode:'auto',smallEvery:1,largeEvery:2,maxNpcs:0,maxItems:15,budget:6000});
  });
});
