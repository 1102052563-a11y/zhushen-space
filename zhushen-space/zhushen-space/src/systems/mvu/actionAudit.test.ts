import { beforeEach, describe, expect, it } from 'vitest';
import { lkPlayerField, useLocks } from '../../store/lockStore';
import { usePlayer } from '../../store/playerStore';
import { useGame } from '../../store/gameStore';
import { applyActionCost, fixedActionCost, costCheck, checkSource } from './actionAudit';
import type { MvuSettlement } from './narrative';

const task = { id: 'T_1', name: '断桥第三段回铃', worldName: '云苔荒原', status: '完成' };
const story = '<世界之源>本回合获得：支线「断桥第三段回铃」完成=+5%、关键剧情推进=+3%；本回合无击杀。｜当前世界之源：8%</世界之源>';
const state = (done = false) => ({
  worldName: task.worldName, tasks: done ? [] : [task], archivedTasks: done ? [task] : [],
  profile: { worldSource: 0 }, player: { mp: 134 },
  characters: { B1: { traits: [{ name: '听潮', effect: '消耗 2 点能量' }], skills: [] } },
}) as unknown as Parameters<typeof checkSource>[0];
const plan = (): MvuSettlement => ({ commands: '', plan: { native: true } });

describe('核对剧情消耗与世界之源', () => {

  it.each([
    ['发动听潮','你发动听潮。',true],
    ['江渡：发动【听潮】。','江渡随即发动了“听潮”。',true],
    ['不发动听潮','你发动听潮。',false],
    ['如果安全，发动听潮','你发动听潮。',false],
    ['请小满发动听潮','小满发动听潮。',false],
    ['发动听潮','小满发动听潮。',false],
    ['发动听潮','你发动听潮失败。',false],
    ['发动听潮','你发动听潮，随后恢复了2点能量。',false],
    ['发动听潮','你发动听潮。你发动听潮。',false],
    ['发动听潮','你发动听潮，免耗。',false],
    ['先去救人','江渡把匣贴到耳边——这是“听潮”。',false],
    ['对照刚才贴匣听潮消耗后的能量读数','江渡先以听潮贴地。',false],
    ['发动听潮','客人说：“我发动听潮。”',false],
  ])('精确匹配确定的固定消耗 %s / %s',(input,text,yes)=>{
    const value=state(); value.profile.name='江渡';
    expect(fixedActionCost(value,value,input,text)).toEqual(yes?{name:'听潮',cost:2}:undefined);
  });
  it('行动消耗按原能量核销一次，不补不明消耗、锁定或未应用的指令',()=>{
    const initial=useGame.getState();
    try {
      useGame.getState().setPlayerField('mp',34);
      const base=state();base.player.mp=34;
      const commit=(mvu:MvuSettlement) => applyActionCost(base,base,'发动听潮','你发动听潮。',mvu);
      commit({...plan(),energyWritten:true});commit({...plan(),plan:{pending:'未结算'}});
      useLocks.getState().lock(lkPlayerField('mp'),34);commit(plan());
      expect(useGame.getState().player.mp).toBe(34);
      useLocks.getState().clearLocks();
      const entry=plan();commit(entry);commit(entry);commit(plan());
      expect(entry.repairs).toHaveLength(1);
      expect(useGame.getState().player.mp).toBe(32);
      const after=state(); after.player.mp=30;
      expect(fixedActionCost(base,after,'发动听潮','你发动听潮。')).toBeUndefined();
      for (const effect of ['被动消耗2点能量','每秒消耗2点能量','消耗2点能量或生命','消耗55点能量']) {
        base.characters.B1.traits![0].effect=effect;
        expect(fixedActionCost(base,base,'发动听潮','你发动听潮。')).toBeUndefined();
      }
    } finally { useGame.setState(initial,true); }
  });

  beforeEach(() => {
    usePlayer.getState().setProfile({ worldSource: 0 });
    useLocks.getState().clearLocks();
  });

  it('同一任务的首笔补记有依据，追账不再加', () => {
    const mvu = plan();
    expect(checkSource(state(), state(true), story, mvu)).toBeUndefined();
    expect(usePlayer.getState().profile.worldSource).toBe(8);
    expect(mvu.repairs?.[0]).toContain('断桥第三段回铃');
    const after = state(true);
    after.profile.worldSource = 8;
    expect(checkSource(after, after, story, mvu)).toBeUndefined();
    expect(mvu.repairs).toHaveLength(1);
    expect(usePlayer.getState().profile.worldSource).toBe(8);
  });
  it('公示单重复、预告、算错、任务不符、跨世界或已写入都不擅自补记', () => {
    const mvu = plan();
    for (const s of [story + story, story.replace('8%', '10%'), story.replace('完成', '待结算'), story.replace('第三段', '第二段')]) {
      checkSource(state(), state(true), s, mvu);
    }
    checkSource(state(), state(), story, mvu);
    checkSource(state(true), state(true), story, mvu);
    checkSource({ ...state(), worldName: '白塔群岛' }, state(true), story, mvu);
    checkSource(state(), state(true), story, { ...mvu, sourceWritten: true });
    useLocks.getState().lock(lkPlayerField('worldSource'), 0);
    checkSource(state(), state(true), story, mvu);
    expect(usePlayer.getState().profile.worldSource).toBe(0);
    expect(mvu.repairs).toBeUndefined();
  });
  it('能量只提醒，不因提到技能就扣蓝', () => {
    const after = state();
    expect(costCheck(state(), after, '你发动听潮。')[0]).toContain('2 点能量');
    for (const line of ['你没发动听潮。', '要不要使用听潮？', '打算使用听潮。', '听潮未发动。']) {
      expect(costCheck(state(), after, line)).toEqual([]);
    }
    expect(after.player.mp).toBe(134);
    after.player.mp = 132;
    expect(costCheck(state(), after, '你发动听潮。')).toEqual([]);
  });
});
