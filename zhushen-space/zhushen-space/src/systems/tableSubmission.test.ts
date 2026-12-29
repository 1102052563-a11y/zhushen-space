import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDice } from '../store/diceStore';
import { useCombat } from '../store/combatStore';
import { useCharacters } from '../store/characterStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import type { ChatMessage } from './chatMessage';
import { commitStoryHistory, finishTable, runAutoDice, type AutoDiceOut } from './autoDice';
import { classifyStoryAI } from './storyIntentAI';
import { dndDraft, readDndChoices } from './dndChoices';
import { finalizeNarrative, parseNarrativeReply, placeNarrative } from './narrativeOutput';
import { inspire, seePlan, throwPlan, type Receipt, type TablePlan } from './tableDesk';
import { submitTurn } from './turnSubmission';
import { createTurnReviews, type TurnReviewProps } from './useTurnReviews';
import { stageRegeneration, readRegeneration } from './turnReplay';
import { getResumeFlag, PENDING_REGEN_KEY } from './resumeFlag';

// 仅替代模型边界。决定性测试的骰点通过正式掷骰入口注入，不替换角色、结算或历史。
vi.mock('./storyIntentAI', () => ({ classifyStoryAI: vi.fn(), storyIntentApiChain: () => [{}] }));
const classify = vi.mocked(classifyStoryAI);
const dice = useDice.getState();
const player = usePlayer.getState();
const characters = useCharacters.getState();
const npc = useNpc.getState();
const combat = useCombat.getState();
const attrs = { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 10 };
const active = () => true;

function floor(history: ChatMessage[], ...options: string[]) {
  const body = '城门前的卫兵正等着答复。\n<dnd-check>\n' + options.join('\n') + '\n</dnd-check>';
  return placeNarrative(history, { id: history.length + 1 }, finalizeNarrative(parseNarrativeReply(body), v => v, () => ''));
}
function select(history: ChatMessage[], at = 0) {
  const options = readDndChoices(history.at(-1)?.dndChoices);
  expect(options.length).toBeGreaterThan(at);
  return dndDraft(options[at]);
}
const choose = (history: ChatMessage[], at = 0, auto = false) => runAutoDice(select(history, at), active, '', history, auto);
async function pending(history: ChatMessage[], at = 0) {
  const draft = await choose(history, at);
  expect(draft?.cards).toEqual([]);
  expect(draft?.block).toBe('');
  expect(draft?.plans).toHaveLength(1);
  return draft!.plans![0];
}
function sent(history: ChatMessage[], decision: AutoDiceOut, text = select(history)): ChatMessage[] {
  return [...history, { id: history.length + 1, role: 'user', content: text, dice: decision.cards, diceBlock: decision.block }];
}
function lock(plan: TablePlan, face: number): AutoDiceOut {
  return finishTable([plan], [throwPlan(plan, {}, [], () => face)]);
}
function learn(id: string, name: string) {
  characters.addSkill(id, { id: name, name, level: '入门', desc: '', effect: '' });
}
beforeEach(() => {
  dice.setSettings({ enabled: true, autoMode: true, tabletop: true, tableManual: true, mode: 'd20', judgeMode: 'ai' });
  player.setProfile({ name: '风见', race: '人类', location: '城门', tier: '一阶', level: 1, attrs, realAttrs: {} });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '洛河', attrs: { ...attrs, agi: 18 }, partyMember: true, realm: '一阶·Lv.1' },
    C2: { ...defaultNpcRecord('C2'), name: '北境领主', attrs, personality: '动机：救济灾民，底线：烧毁粮仓' },
    C3: { ...defaultNpcRecord('C3'), name: '南境领主', attrs },
    C4: { ...defaultNpcRecord('C4'), name: '晴川', attrs, isFriend: true },
  } });
});
afterEach(() => {
  vi.restoreAllMocks();
  classify.mockReset();
  useDice.setState(dice, true);
  usePlayer.setState(player, true);
  useCharacters.setState(characters, true);
  useNpc.setState(npc, true);
  useCombat.setState(combat, true);
  localStorage.clear();
  sessionStorage.clear();
});

describe('行动栏与盲掷台联动', () => {
  const history = floor([],
    '风见 | 隐匿 | DC 17 | 普通 | 偷偷绕过守卫',
    '洛河 | 巧手 | DC 14 | 优势 | 用撬针撬开箱锁',
    '风见 | 行动 | 无 | 普通 | 支付过桥费',
    '风见 | 直接开战 | 战斗 | 普通 | 拔刀抢先动手');
  it('选项跳过 AI，预览不取随机数、不写记录，免检和开战不弹掷骰台', async () => {
    const rng = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const plan = await pending(history);
    expect(plan).toMatchObject({ source: 'choice', name: '风见', intent: { pool: 'P', skill: '隐匿', dcOverride: 17 } });
    expect(seePlan(plan)).toMatchObject({ dc: 17, outcome: 'pending', dice: [], chance: 20 });
    const paid = await choose(history, 2);
    expect(paid?.plans).toBeUndefined();
    expect(paid?.cards[0].table).toMatchObject({ result: { outcome: '直接成功' }, draws: [] });
    expect(await choose(history, 3)).toBeNull();
    expect(classify).not.toHaveBeenCalled();
    expect(rng).not.toHaveBeenCalled();
    expect(useDice.getState().history).toHaveLength(0);
  });
  it('只用声明队友的面板和熟练，优势从友方池连续掷两颗，提交前结果不进历史', async () => {
    learn('C1', '开锁');
    const plan = await pending(history, 1);
    expect(plan).toMatchObject({ name: '洛河', intent: { pool: 'A' }, inspiration: false });
    expect(seePlan(plan)).toMatchObject({ score: 18, ability: 'dex', proficiency: 2, modifier: 6, edge: 'adv' });
    const faces = [2, 9];
    const receipt = throwPlan(plan, {}, [], () => faces.shift()!);
    expect(receipt.draws.map(d => d.label)).toEqual(['A1', 'A2']);
    const final = finishTable([plan], [receipt]);
    expect(final.cards[0]).toMatchObject({ actorName: '洛河', chosen: 9, source: 'choice', success: true, dc: 14 });
    expect(final.block).toContain('A1=2 A2=9');
    expect(final.block).toContain('系统盲骰仲裁最终裁决');
    expect(useDice.getState().history).toHaveLength(0);
    commitStoryHistory(final.cards);
    expect(useDice.getState().history).toHaveLength(1);
    expect(useDice.getState().history[0].table).toEqual(receipt);
    expect(classify).not.toHaveBeenCalled();
  });
  it('离场队友不能套用主角面板，无权控制的 NPC 只能被动豁免', async () => {
    const prior = useNpc.getState().npcs;
    useNpc.setState({ npcs: { ...prior, C1: { ...prior.C1, onScene: false } } });
    expect((await choose(history, 1))?.cards[0].story).toMatchObject({ outcome: '无法完成', dice: [] });
    const hostile = floor([], '北境领主 | 游说 | DC 13 | 普通 | 敦促使者让步', '北境领主 | 感知豁免 | DC 12 | 普通 | 抵抗幻术');
    expect((await choose(hostile))?.cards[0].story?.outcome).toBe('无法完成');
    const plan = await pending(hostile, 1);
    expect(seePlan(plan)).toMatchObject({ ability: 'wis', skill: '感知豁免' });
    expect(throwPlan(plan, {}, [], () => 9).draws[0]).toMatchObject({ label: 'E1', purpose: '豁免' });
  });
  it('自动推进、关闭手动和无聊天的试掷都能直接完成，不等待弹窗', async () => {
    const auto = await choose(history, 0, true);
    expect(auto?.plans).toBeUndefined();
    expect(auto?.cards[0].table?.draws).toHaveLength(1);
    dice.setSettings({ tableManual: false });
    expect((await choose(history, 1))?.cards[0].table?.draws).toHaveLength(2);
    dice.setSettings({ tableManual: true, judgeMode: 'frontend' });
    expect((await runAutoDice('撬锁'))?.cards[0].table?.draws).toHaveLength(1);
    expect(useDice.getState().history).toHaveLength(0);
  });
  it('战斗开始后，之前选中的非战斗草稿不再调用检定或分类', async () => {
    combat.setBattle({ ...combat.battle, active: true, stage: 'awaiting_player' });
    expect(await choose(history)).toBeNull();
    expect(await runAutoDice('我调查四周', active, '', history)).toBeNull();
    expect(classify).not.toHaveBeenCalled();
  });
  it('手动计划打开专用审核，取消后不出牌，旧回调也无法重掷', async () => {
    dice.setSettings({ diceReview: false });
    const rng = vi.spyOn(globalThis.crypto, 'getRandomValues');
    let view!: TurnReviewProps;
    const review = createTurnReviews(row => { view = row; });
    const result = (await choose(history))!;
    const decision = review.reviewDice(select(history), result);
    expect(view.diceReviewModal?.result.plans).toHaveLength(1);
    const opened = view;
    expect(await opened.rerollDice()).toBeNull();
    review.cancel();
    expect(await decision).toBeNull();
    expect(view.diceReviewModal).toBeNull();
    expect(await opened.rerollDice()).toBeNull();
    expect(rng).not.toHaveBeenCalled();
    expect(useDice.getState().history).toHaveLength(0);
  });
  it('旧存档保留审核开关时，桌面自动结算和免检行动都不再弹旧审核', async () => {
    dice.setSettings({ diceReview: true });
    const show = vi.fn();
    const review = createTurnReviews(show);
    for (const at of [0, 2]) {
      const result = (await choose(history, at, true))!;
      const decision = review.reviewDice(select(history, at), result);
      expect(show).not.toHaveBeenCalled();
      expect(await decision).toEqual(result);
    }
  });
  it('改写选项后重新识别，不沿用旧 DC 或上一楼的免检声明', async () => {
    classify.mockResolvedValue(null);
    const modified = await runAutoDice(select(history, 2) + '，撬锁', active, '', history);
    expect(classify).toHaveBeenCalledOnce();
    expect(modified?.plans?.[0].source).toBe('fallback');
    expect(modified?.plans?.[0].intent.dcOverride).toBeUndefined();
    await runAutoDice(select(history), active, '', [...history, { role: 'assistant', id: 3, content: '新的场景' }]);
    expect(classify).toHaveBeenCalledTimes(2);
  });
  it('同伴协助、神导和英雄激励只影响对应的骰子，重放复用原裁定，长休后恢复激励', async () => {
    learn('C1', '潜行');
    learn('C4', '神导术');
    const plan = await pending(history);
    expect(plan).toMatchObject({ helper: '洛河', guide: '晴川', inspiration: true });
    const faces = [3, 6, 2];
    const before = throwPlan(plan, { help: true, guidance: true }, [], () => faces.shift()!);
    expect(before.result).toMatchObject({ dice: [3, 6], chosen: 6, guidanceRoll: 2, success: false });
    const after = inspire(plan, before, 0, before.draws, () => 17);
    expect(after.result).toMatchObject({ dice: [17, 6], chosen: 17, guidanceRoll: 2, total: 19, success: true });
    expect(after.draws.map(x => x.label)).toEqual(['P1', 'P2', 'Pd4-1', 'P3']);
    expect(() => inspire(plan, after, 1, after.draws, () => 20)).toThrow();
    const locked = finishTable([plan], [after]);
    const committed = sent(history, locked);
    const next = '主角 | 运动 | DC 13 | 普通 | 翻过矮墙';
    expect((await pending(floor(committed, next))).inspiration).toBe(false);
    const rested: ChatMessage = { role: 'assistant', id: 3, content: '你完成了一次长休。' };
    expect((await pending(floor([...committed, rested], next))).inspiration).toBe(true);
    stageRegeneration(4, committed.at(-1))();
    const replay = readRegeneration(getResumeFlag(PENDING_REGEN_KEY)!, 3);
    expect(replay.decision).toEqual(locked);
    const roll = vi.fn(), reviewDice = vi.fn(), append = vi.fn(() => 2), generate = vi.fn(async () => '正文');
    await submitTurn({
      text: replay.input, prompt: replay.input, history, images: [], startedAt: 1, connected: false,
      current: active, decision: replay.decision, roll, reviewDice, append, generate,
      withdraw: vi.fn(), checkpoint: async () => true,
    });
    expect(roll).not.toHaveBeenCalled();
    expect(reviewDice).not.toHaveBeenCalled();
    expect(append).toHaveBeenCalledExactlyOnceWith(locked.cards, locked.block);
    expect(generate).toHaveBeenCalledWith(replay.input + '\n' + locked.block, history, expect.anything());
  });
});

describe('长交涉跟踪', () => {
  const first = '风见 | 游说 | DC 14 | 普通 | 说服北境领主出兵保护村落';
  const again = '洛河 | 游说 | DC 14 | 优势 | 说服北境领主出兵保护村落';
  const second = '风见 | 游说 | DC 14 | 普通 | 向北境领主展示邻国援军的信件';
  const last = '风见 | 游说 | DC 14 | 普通 | 向北境领主承诺开放商道';
  async function step(history: ChatMessage[], option: string, face: number) {
    const options = floor(history, option);
    const plan = await pending(options);
    const result = lock(plan, face);
    return { history: sent(options, result), receipt: result.cards[0].table as Receipt };
  }
  it('同一目标记住兴趣与耐心，不能换人重投；另一个目标不继承进度', async () => {
    const one = await step([], first, 12);
    expect(one.receipt.result.social).toMatchObject({ kind: 'long', grade: '失败', after: { interest: 2, patience: 2 } });
    const duplicate = await choose(floor(one.history, again));
    expect(duplicate?.cards[0].story).toMatchObject({ outcome: '无法完成', dice: [] });
    expect(duplicate?.cards[0].table?.draws).toEqual([]);
    const independent = await step(one.history, first.replace('北境', '南境'), 15);
    expect(independent.receipt.talkId).not.toBe(one.receipt.talkId);
    expect(independent.receipt.result.social?.before?.patience).toBe(3);
    const two = await step(independent.history, second, 15);
    expect(two.receipt.talkId).toBe(one.receipt.talkId);
    expect(two.receipt.result.social).toMatchObject({ before: { interest: 2, patience: 2 }, after: { interest: 3, patience: 1 } });
    const three = await step(two.history, last, 15);
    expect(three.receipt.result.social).toMatchObject({ after: { interest: 4, patience: 0 }, ending: '爽快相助' });
    const ended = await choose(floor(three.history, '风见 | 游说 | DC 14 | 普通 | 向北境领主提出新的交换方案'));
    expect(ended?.cards[0].story).toMatchObject({ outcome: '无法完成', dice: [] });
    expect(classify).not.toHaveBeenCalled();
  });
  it('明确动机给优势，触及底线直接否决，不浪费随机点数', async () => {
    const motive = await pending(floor([], '风见 | 游说 | DC 14 | 普通 | 说服北境领主救济灾民'));
    expect(seePlan(motive)).toMatchObject({ edge: 'adv', social: { hitMotive: true } });
    const taboo = await choose(floor([], '风见 | 威吓 | DC 14 | 普通 | 威胁北境领主烧毁粮仓'));
    expect(taboo?.cards[0].story).toMatchObject({ dice: [], outcome: '无法完成', social: { hitTaboo: true, after: { patience: 1, interest: 1 } } });
  });
});

it('只在技能或天赋明确赋值时分离感知和智力',async()=>{
  characters.addSkill('B1',{id:'keen',name:'灵视',level:'入门',desc:'',effect:'感知值：16；感知豁免熟练'});
  const check=await pending(floor([],'主角 | 感知豁免 | DC 12 | 普通 | 抵抗魅惑'));
  expect(seePlan(check)).toMatchObject({score:16,proficiency:2,modifier:5});
  const other=await pending(floor([],'主角 | 智力豁免 | DC 12 | 普通 | 抵御心智压力'));
  expect(seePlan(other)).toMatchObject({score:10,proficiency:0});
});
it('自由文本中的旧版标记不能强制制造一次判定',async()=>{
  dice.setSettings({judgeMode:'frontend'});
  expect(await runAutoDice('向东看 🎲[力量·简单]',active,'',[])).toBeNull();
});

it('分开识别请求对象、受派队友和独立行动者',async()=>{
  dice.setSettings({judgeMode:'frontend'});
  const request=await runAutoDice('请北境领主出兵',active,'',[]);
  expect(request?.plans?.[0]).toMatchObject({name:'风见',intent:{target:'北境领主',pool:'P'}});
  const split=await runAutoDice('我让洛河潜行，另一处我向商人砍价',active,'',[]);
  expect(split?.plans?.map(plan=>plan.name)).toEqual(['洛河','风见']);
});
