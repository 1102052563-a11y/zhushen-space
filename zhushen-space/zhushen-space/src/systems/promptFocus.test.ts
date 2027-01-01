import { beforeAll, describe, expect, it } from 'vitest';
import { parseWorldBook, type WorldBook } from '../store/settingsStore';
import { classifyScene, NarrativeBudget } from './promptBudget';
import { focusWorldEntries, promptFocus } from './promptFocus';

let novel: WorldBook;
const scene = (s: string, prev = '', active = false) =>
  promptFocus(s, prev, classifyScene('original', s, prev, active), active);
const recall = scene('只回忆摊主的旧事，不行动，不结算。')!;
beforeAll(async () => {
  const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
  novel = { ...parseWorldBook(await fs.readFile('public/presets/novel.json','utf8')),
    id: 'novel', enabled: true, createdAt: 0, builtin: true, builtinKey: 'twb-novel' };
});

describe('独立正文按需加载', () => {
  it.each(['只回忆，不行动，不结算。','只回忆，不走动，不发生新交易。','我在心里复盘上次组队为什么没谈拢，不联络任何人。','只回顾当时的事实，不推演后续，不替我指图。'])('判定纯回忆 %s', s=>{
    expect(scene(s)?.kind).toBe('recall');
  });
  it.each(['确认回归','强行回归！','【结算任务】','继续','接着说','开枪后坐下','聊聊接取的任务','问价并购买','只回忆，然后发动技能','听听敌人的动静','笑着问他，随后挥刀','说话时抽出长剑','聊聊防具强化','查看面板','打开宝箱','只回忆，立刻交付'])('保留全量 %s', s=>{
    expect(scene(s)).toBeUndefined();
  });
  it('战斗中与可能续战始终保留原路径',()=>{
    expect(scene('只回忆，不行动。','',true)).toBeUndefined();
    expect(scene('微笑着回答他。','敌人正在交战，迎面袭来。')).toBeUndefined();
    expect(scene('问候同行的人')).toMatchObject({kind:'quiet',itemIndex:true});
    expect(scene('问他随身都带了些什么')?.itemIndex).toBe(false);
  });
  it('仅过滤已核签名，不动基础设定、称谓、任务边界、用户条目和深度注入',()=>{
    const wanted = [2,4,10,11,14,15,18,19,22,23,25,29,60,82,102,126,127,132,175,176,177,178,179,251,252,253,254,300];
    const hits = novel.entries.filter(e=>wanted.includes(e.uid));
    const before = JSON.stringify(hits);
    const selected=focusWorldEntries([novel], hits, recall);
    expect(selected.map(e=>e.uid).sort((a,b)=>a-b)).toEqual([2,4,18,176,177,179,254]);
    expect(JSON.stringify(hits)).toBe(before);
    const original=hits.find(e=>e.uid===300)!;
    for(const change of [{userAdded:true},{userEdited:true},{baseSig:'history'},{position:4},{activeWhen:'seed:yes'},
        {content:original.content+'手改'}, {comment:'同编号'}, {key:['我']}]){
      const copy={...original,...change};
      expect(focusWorldEntries([{...novel,entries:[copy]}],[copy],recall)).toEqual([copy]);
    }
    const external={...original};
    expect(focusWorldEntries([novel],[external],recall)).toEqual([external]);
    expect(focusWorldEntries([{...novel,builtin:false}],[original],recall)).toEqual([original]);
  });
  it('讨论商盟、权限和势力时加载关联条目，保持原有顺序',()=>{
    const focus=scene('问问他商盟的权限和其他势力')!;
    const ids=[132,14,15,82,102];
    const hits=novel.entries.filter(e=>ids.includes(e.uid));
    expect(focusWorldEntries([novel],hits,focus)).toEqual(hits);
    expect(focusWorldEntries([novel],hits,recall)).toEqual([]);
  });
  it('不影响其他提示词预算与手写规则',()=>{
    const ctx=classifyScene('original','问候');
    const old=new NarrativeBudget(ctx);
    const now=new NarrativeBudget(ctx,true);
    const long='原规则'.repeat(500);
    expect(now.active).toBe(false);
    expect(now.rule('战斗技能与数值',long).length).toBeLessThan(long.length);
    expect(old.rule('战斗技能与数值',long)).toBe(long);
    expect(now.rule('战斗技能与数值',long,true)).toBe(long);
    expect(now.rule('主角会死亡',long)).toBe(long);
    expect(now.rule('在场角色编号表',long)).toBe(long);
  });
});
