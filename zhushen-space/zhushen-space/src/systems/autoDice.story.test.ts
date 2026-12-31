import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useDice } from '../store/diceStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { commitStoryHistory, readStoryActor, runAutoDice } from './autoDice';
import { classifyStoryAI } from './storyIntentAI';
import type { StoryIntent } from './storyTypes';

// 只替换模型边界，实际读取角色、NPC 和骰子设置，经过完整的本地分类、计算与结果注入。
vi.mock('./storyIntentAI', () => ({ classifyStoryAI: vi.fn(), storyIntentApiChain: () => [{}] }));
const classify = vi.mocked(classifyStoryAI);
const dice = useDice.getState();
const player = usePlayer.getState();
const characters = useCharacters.getState();
const npc = useNpc.getState();
const bargain = '我向霜白砍价';
const command: StoryIntent = {
  kind: 'check', attr: 'cha', difficulty: '普通', skill: '谈判', action: bargain, target: '霜白',
  reason: '商人可以自行定价', good: '获得折扣', bad: '坚持原价', cost: '只有订购整箱才有折扣',
};

function merchant(favor: number, onScene = true) {
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '霜白', realm: '七阶·Lv.65|商人', onScene, favor },
  } });
}
function learn(name: string, level = 'Lv.2') {
  characters.addSkill('B1', { id: name, name, level, desc: '', effect: '' });
}

beforeEach(() => {
  dice.setSettings({
    enabled: true, autoMode: true, tabletop: false, mode: 'd20', judgeMode: 'frontend', strict: false, diffOverride: {},
  });
  player.setProfile({
    name: '青叶', tier: '一阶', level: 1, attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 10 },
    realAttrs: {},
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  classify.mockReset();
  useDice.setState(dice, true);
  usePlayer.setState(player, true);
  useCharacters.setState(characters, true);
  useNpc.setState(npc, true);
  localStorage.clear();
  sessionStorage.clear();
});

describe('行动输入与本地判定', () => {
  it('整段日常静默，混合风险或有危险前文仍按原流程分类', async () => {
    dice.setSettings({ judgeMode:'ai', tabletop:true });
    for (const text of ['坐下来喝杯水，休息一下','我先回房喝茶休息','我和她聊天','我抱抱她，轻轻亲吻她的额头。'])
      expect(await runAutoDice(text,()=>true,'专属房间',[])).toBeNull();
    expect(await runAutoDice('我在乐园的专属房间里喝杯水，休息一下。',()=>true,'乐园专属房间',[],true)).toBeNull();
    expect(await runAutoDice('我回到轮回乐园自己的专属房间内睡觉。',()=>true,'乐园专属房间',[],true)).toBeNull();
    expect(classify).not.toHaveBeenCalled();
    classify.mockResolvedValue([]);
    for (const text of ['先喝水，然后拆陷阱','休息一下，接着偷袭守卫','先拥抱一下，再胁迫他交出钥匙'])
      await runAutoDice(text,()=>true,'',[]);
    await runAutoDice('我喝水',()=>true,'面前的杯子被人下毒。',[]);
    await runAutoDice('喝口水，再谨慎拆除门框上的机关陷阱。',()=>true,'锁与机关完好，身后有巡逻队靠近。',[],true);
    expect(classify).toHaveBeenCalledTimes(5);
  });
  it('确实具有灵魂免疫时跳过投骰，未激活时不接受自述', async () => {
    dice.setSettings({ judgeMode:'frontend', tabletop:true, tableManual:false });
    const roll=vi.spyOn(crypto,'getRandomValues');
    player.setStatusEffects([{id:'a', name:'灵魂免疫', tone:'buff', startTurn:1, addedAt:1}]);
    const first=await runAutoDice('我抵抗灵魂冲击',()=>true,'',[]);
    expect(first?.cards[0].story).toMatchObject({outcome:'直接成功',dice:[]});
    expect(roll).not.toHaveBeenCalled();
    player.setStatusEffects([]);
    const next=await runAutoDice('凭借灵魂免疫抵抗灵魂冲击',()=>true,'',[]);
    expect(next?.cards[0].story?.dice.length).toBeGreaterThan(0);
  });
  it('砍价仅掷一次魅力，长刀专精不生效，学会谈判后才获得加值', async () => {
    learn('长刀专精', '极道');
    const rng = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const simple = await runAutoDice(bargain);
    expect(simple?.cards).toHaveLength(1);
    expect(simple?.cards[0]).toMatchObject({
      attrLabel: '魅力', source: 'local', modsTotal: 0, chosen: 11, dc: 13,
      story: { outcome: '有代价的成功', chance: 55, cleanChance: 40 },
    });
    expect(rng).toHaveBeenCalledOnce();
    learn('谈判术');
    const trained = await runAutoDice(bargain);
    expect(trained?.cards[0]).toMatchObject({ modsTotal: 2, chosen: 11, story: { outcome: '成功', total: 13 } });
    expect(classify).not.toHaveBeenCalled();
  });
  it('同样的动作和场景，无论手写还是带建议标记，沿用同一判定', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.45);
    const scene = '门前有一把精密的锁，四周一片安静。';
    const typed = await runAutoDice('撬开门锁', undefined, scene);
    const suggested = await runAutoDice('撬开门锁 🎲[力量·简单]', undefined, scene);
    expect(suggested).toEqual(typed);
    expect(typed?.cards[0]).toMatchObject({ attrLabel: '敏捷', dc: 16, source: 'local' });
    expect(typed?.block).toContain('检定结果');
    expect(typed?.block).not.toContain('🎲');
  });
  it('按面板计入真实属性加点，不把战斗乘数带入剧情', async () => {
    player.setProfile({ tier: '四阶', level: 31, realAttrs: { agi: 10 } });
    expect(readStoryActor().attrs.agi).toBe(20);
    expect((await runAutoDice('潜行'))?.cards[0].story?.cleanChance).toBe(60);
  });
  it('关闭总开关或自动模式后，发送时跳过检定', async () => {
    for (const enabled of [true, false]) {
      dice.setSettings({ enabled, autoMode: !enabled, judgeMode: 'ai' });
      expect(await runAutoDice(bargain)).toBeNull();
    }
    expect(classify).not.toHaveBeenCalled();
  });
});

describe('目标与风险', () => {
  it('优先对实际受话人游说，引语中的长姓名不会覆盖目标及态度', async () => {
    useNpc.setState({ npcs: {
      C1: { ...defaultNpcRecord('C1'), name: '梅尔薇', onScene: true, favor: 70 },
      C2: { ...defaultNpcRecord('C2'), name: '卡兰', onScene: true, favor: 10 },
    } });
    const result = await runAutoDice('游说卡兰：“带上原账出来，梅尔薇和列车长都能保你先把话说清。”');
    expect(result?.cards[0].story).toMatchObject({ intent: { target: '卡兰', skill: '游说' }, edge: 'norm' });
    useNpc.setState({ npcs: { C1: useNpc.getState().npcs.C1 } });
    const outside = await runAutoDice('游说卡兰：“梅尔薇能保你先把话说清。”', () => true, '卡兰把自己反锁在值班室。');
    expect(outside?.cards[0].story).toMatchObject({ intent: { target: '卡兰', skill: '游说' }, edge: 'norm' });
  });
  it('区分设备、交通接管、真实急救、委派调查和自行搜查', async () => {
    for (const line of ['现场按紧急救援接管', '留给本地人排查', '由当地卫队继续调查', '检查双手活动和实际生命、能量读数', '我检查自己的状态栏']) {
      expect(await runAutoDice(line)).toBeNull();
    }
    expect((await runAutoDice('我用巧手尽全力把私制改拍副齿盘完整抢救出来'))?.cards[0].story?.intent.skill).toBe('巧手');
    expect((await runAutoDice('我立刻抢救失血的伤员'))?.cards[0].story?.intent.skill).toBe('医疗');
    expect((await runAutoDice('我亲自排查这间密室'))?.cards[0].story?.intent.skill).toBe('调查');
  });
  it('商人好感影响优劣势，六阶差不改变社交结果，离场后不再计入', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    merchant(60);
    const friendly = (await runAutoDice(bargain))?.cards[0];
    expect(friendly).toMatchObject({
      targetTier: '七阶', mode: 'd20', dc: 13, P: 79.75,
      story: { edge: 'adv', dice: [6, 6], cleanChance: 64, outcome: '失败' },
    });
    merchant(-40);
    expect((await runAutoDice(bargain))?.cards[0].story)
      .toMatchObject({ edge: 'dis', chance: 30.25, cleanChance: 16 });
    merchant(-40, false);
    expect((await runAutoDice(bargain))?.cards[0].story).toMatchObject({ edge: 'norm', chance: 55 });
  });
  it('纯力量较量能读取在场角色的阶位并免骰', async () => {
    merchant(80);
    const rng = vi.spyOn(Math, 'random');
    const result = await runAutoDice('试图用蛮力制服霜白');
    expect(result?.cards[0].story).toMatchObject({ outcome: '无法完成', dice: [], chance: 0 });
    expect(result?.block).toContain('无法完成');
    expect(rng).not.toHaveBeenCalled();
  });
  it('战报、战斗、强化和系统回合均不二次结算，明确可行或不可能的动作免骰', async () => {
    dice.setSettings({ judgeMode: 'ai' });
    const rng = vi.spyOn(Math, 'random');
    for (const text of ['【战斗结果】击败了守卫', '已结算并写入面板', '【回归乐园】', '向守卫挥刀', '强化武器']) {
      expect(await runAutoDice(text)).toBeNull();
    }
    expect((await runAutoDice('我用钥匙开门'))?.cards[0].story?.outcome).toBe('直接成功');
    expect((await runAutoDice('徒手摘下月亮'))?.cards[0].story?.outcome).toBe('无法完成');
    expect(classify).not.toHaveBeenCalled();
    expect(rng).not.toHaveBeenCalled();
  });
});

describe('模拟 AI 行为识别', () => {
  it('AI 与旧 ai-full 仅提供分类，实际点数、通过线与后果由所选骰制计算', async () => {
    merchant(10);
    classify.mockResolvedValue([command]);
    const rng = vi.spyOn(Math, 'random').mockReturnValue(0.45);
    for (const judgeMode of ['ai', 'ai-full'] as const) {
      dice.setSettings({ judgeMode, strict: true, rerollOnFail: 2 });
      const result = await runAutoDice(bargain, undefined, '霜白负责经营商会。');
      expect(result?.cards[0]).toMatchObject({
        source: 'ai', targetTier: '七阶', mode: 'd20', chosen: 10, success: false, P: 40, dc: 13,
      });
      expect(result?.block).toContain('坚持原价');
    }
    expect(classify).toHaveBeenCalledWith(bargain, '霜白负责经营商会。', expect.stringContaining('青叶'), expect.any(Array), expect.any(Array));
    expect(rng).toHaveBeenCalledTimes(2);
    dice.setSettings({ mode: 'd100' });
    const alt = await runAutoDice(bargain);
    expect(alt?.cards[0]).toMatchObject({ mode: 'd100', chosen: 46, dc: 65, success: true });
    expect(useDice.getState().history).toHaveLength(0);
    commitStoryHistory(alt!.cards);
    expect(useDice.getState().history).toHaveLength(1);
    expect(useDice.getState().history[0].story).toEqual(alt?.cards[0].story);
  });
  it('无关键词也能识别，不使用旧关键词门，模型明确免检时不再回退', async () => {
    dice.setSettings({ judgeMode: 'ai' });
    const action = '我把两份报价单递给柜台，指了指差额';
    classify.mockResolvedValueOnce([{ ...command, action }]).mockResolvedValueOnce([]);
    const rng = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    expect((await runAutoDice(action))?.cards[0]).toMatchObject({ attrLabel: '魅力', source: 'ai' });
    expect(await runAutoDice(bargain)).toBeNull();
    expect(rng).toHaveBeenCalledOnce();
  });
  it('模型异常与空响应均回退到同一套本地规则', async () => {
    dice.setSettings({ judgeMode: 'ai' });
    classify.mockRejectedValueOnce(new Error('离线')).mockResolvedValueOnce(null);
    vi.spyOn(Math, 'random').mockReturnValue(0.45);
    for (let i = 0; i < 2; i++) {
      const result = await runAutoDice(bargain);
      expect(result?.cards).toHaveLength(1);
      expect(result?.cards[0]).toMatchObject({
        source: 'fallback', usedAI: false, attrLabel: '魅力', chosen: 10, story: { outcome: '有代价的成功' },
      });
    }
  });
  it('取消后丢弃延迟返回的分类，既不投骰也不写历史', async () => {
    dice.setSettings({ judgeMode: 'ai' });
    let live = true;
    classify.mockImplementationOnce(async () => { live = false; return [command]; });
    const rng = vi.spyOn(Math, 'random');
    expect(await runAutoDice(bargain, () => live)).toBeNull();
    expect(rng).not.toHaveBeenCalled();
    expect(useDice.getState().history).toEqual([]);
  });
});
