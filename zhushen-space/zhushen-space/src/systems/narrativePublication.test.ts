import { afterEach, expect, it, vi } from 'vitest';
import { useSettings } from '../store/settingsStore';
import { cancelBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { parseNarrativeReply } from './narrativeOutput';
import { createNarrativePublication } from './narrativePublication';
import { useSkillTree } from '../store/skillTreeStore';
import { MIEFA_TREE_ID } from './miefaTree';
import { miefaDesk, runMiefaAction } from './miefaRuntime';
import { replayNarrative } from './replayNarrative';
import { createNarrativeState } from './narrativeState';
import * as coordinator from './turnCoordinator';
import { TurnManager } from './turnManager';
import { useNpc } from '../store/npcStore';
import { useFaction } from '../store/factionStore';
import { useNpcEvo } from '../store/npcEvoStore';
import { useCharacters } from '../store/characterStore';
import { captureMvuOpening } from './saveManager';
import { useMisc } from '../store/miscStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { buildNarrativePreset } from './narrativePreset';
import { useGame } from '../store/gameStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import { activateWorldCard, worldEntryText } from './worldEntry';
import { worldNarrative } from './worldSummaries';
import type { WorldOption } from '../components/WorldSelector';
import { useResource } from '../store/resourceStore';
import { emptyPower } from './powerRules';
import { useVariables } from '../store/variableStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { buildMvuSnapshot } from './mvu/snapshot';
import { resumeMvuReplay } from './mvu/replayStore';
import { retrySelection } from './mvu/moduleRetry';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import { MvuValidationError } from './mvu/validation';
import { playerMaxHp } from './playerVitals';
import { useLedger } from './ledger/ledgerStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';
import { walletReset, seedWalletIfEmpty } from './ledger/walletCore';

const initialGuard = useSettings.getState().mvuGuardMode;
afterEach(() => {
  useSettings.setState({ mvuGuardMode: initialGuard });
  useMvuRollFailure.setState({ failure: undefined });
  vi.restoreAllMocks();
  useLedger.getState().clear();
  itemCoreReset();
  walletReset();
  useNpc.setState(useNpc.getInitialState());
  useFaction.setState(useFaction.getInitialState());
  useNpcEvo.setState(useNpcEvo.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useGame.setState(useGame.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useWorldRecord.setState(useWorldRecord.getInitialState());
  useResource.setState(useResource.getInitialState());
  useVariables.setState(useVariables.getInitialState());
  useTurnChanges.setState(useTurnChanges.getInitialState());
  localStorage.clear();
});

function setup(combat = false) {
  const state = createNarrativeState();
  state.turnCountRef.current = 1;
  state.lastUserInputRef.current = '推门';
  const turns = new TurnManager();
  turns.beginTurn(1, 1);
  const messagesRef = { current: [{ id: 1, role: 'user', content: '推门' }] as ChatMessage[] };
  const saves = { waitForReply: vi.fn(), arm: vi.fn(), turnPoint: { current: undefined }, undoTurn: { current: 1 } };
  const start = vi.spyOn(coordinator, 'coordinateTurn').mockImplementation(async ctx => {
    if (ctx.currentBook()) ctx.complete(ctx.book.turn, ctx.assistantMsgId);
  });
  const error = vi.fn();
  const stop = vi.fn();
  const itemNotice = vi.fn();
  const publish = createNarrativePublication({
    state, turns, messagesRef, saves, combatSettledRef: { current: combat ? { hp: {}, ep: {} } : null }, facilityGrantedRef: { current: [] },
    narrativeFilter: () => text => text, itemPhaseWillRunThisTurn: () => false, runners: vi.fn(),
    setMessages: update => { messagesRef.current = update(messagesRef.current); },
    setPhaseFail: vi.fn(), setCanonSettleNotice: vi.fn(), setItemRecoverNotice: itemNotice,
    setGenError: error, setTerritoryPhaseLog: vi.fn(), stopAutoAdvance: stop,
  });
  const submit = (id = 2, done?: () => void, signal = new AbortController().signal) =>
    publish.publishNarrative(parseNarrativeReply(state.lastUserInputRef.current === '【结算任务】'
      ? '<system-warning>主线未完成</system-warning>' : '门外是石桥。'), undefined, { id }, done, [], signal);
  return { state, turns, saves, start, messagesRef, submit, publish, error, stop, itemNotice };
}

it('灭法试炼只接收正式正文的本次凭据，发表不代交付，玩家读不到内部编号', () => {
  const before = useSkillTree.getState();
  try {
    useSkillTree.setState({ progress: {} });
    useMisc.setState({ turnCount: 0 });
    usePlayer.getState().setProfile({ profession: '未转职' });
    before.setActiveTree('B1', MIEFA_TREE_ID);
    expect(before.rankUpNode('B1','A0')).toBe(true);
    runMiefaAction('blue.1', miefaDesk().s.revision);
    const { s } = miefaDesk();
    const session = setup();
    session.state.lastUserInputRef.current = '我继续进行灭法试炼，修习青钢影';
    const text = '遗迹中的传承意识确认你通过考验。\n【试炼通过·' + s.trial!.token + '】';
    session.publish.publishNarrative(parseNarrativeReply(text), undefined, { id: 2 });
    const saved = session.messagesRef.current.at(-1)!;
    expect(saved.content).toContain('请回传承页交付');
    expect(saved.content).not.toContain(s.trial!.token);
    expect(miefaDesk().ready).toBe(true);
    expect(miefaDesk().s.qStage).toBe(0);
    runMiefaAction('blue.1', miefaDesk().s.revision);
    expect(miefaDesk().s.done).toEqual(['blue.1']);
    expect(miefaDesk().s.qStage).toBe(1);
  } finally {
    useSkillTree.setState(before, true);
  }
});

it.each(['剧情', '战报', '清算', '停止'])('正式发表才推进力量体系，%s', kind => {
  useMisc.setState({ turnCount: 1 });
  useResource.setState({ power: emptyPower(), resources: [{ id: 'fire', name: '烛火', cur: 4, max: 10, perStory: 2 }] });
  const { submit, state } = setup(kind === '战报');
  if (kind === '清算') state.lastUserInputRef.current = '【结算任务】';
  if (kind === '停止') {
    const abort = new AbortController();
    abort.abort();
    expect(() => submit(2, undefined, abort.signal)).toThrow('已停止');
  } else submit();
  expect(useResource.getState().resources[0].cur).toBe(kind === '剧情' ? 6 : 4);
});

const card = '<世界结算>【传送完成，已回归专属房间】\n获得货币：**7000** 乐园币</世界结算>\n' +
  '<state>乐园币 += 7000\ncharacter.B1.attrPoints += 3</state>\n' +
  '<upstore>createItem({"name":"雾港宝箱","category":"重要物品","quantity":1})</upstore>';

function atDeparture() {
  const session = setup();
  session.state.lastUserInputRef.current = '【结算任务】';
  const recordId = activateWorldCard({ name:'雾港', tier:'一阶', identity:'账房' } as WorldOption, 1,
    { profTasks: [{name:'查明真相'}, {name:'收集石头'}] });
  useMisc.getState().settleTask('T_1', '已完成');
  useMisc.setState({ worldTime:'三日 14:00', paradiseTime:'一日 10:00', localCurrency:17, localCurrencyName:'铜币',
    weather:'浓雾', lastWorldSettleAt: 1, contractors:{ count:5, note:'码头' } });
  usePlayer.getState().setProfile({ location:'码头', worldSource:62 });
  useItems.setState({ currency: { ...useItems.getState().currency, 乐园币:8 } });
  seedWalletIfEmpty({ ...useItems.getState().currency });
  useNpc.getState().upsertNpc('C1', { name:'工头', npcTag:'土著', worldName:'雾港', onScene:true });
  useNpc.getState().upsertNpc('C2', { name:'同行者', npcTag:'随从', worldName:'雾港', onScene:true });
  useFaction.getState().upsertFaction('F1', { name:'港务署', worldName:'雾港', inCurrentWorld:true });
  const send = (text: string) => session.publish.publishNarrative(parseNarrativeReply(text), undefined, { id:2 });
  return { ...session, recordId, send };
}

it.each(['mvu','standard'] as const)('世界结算 %s 落地即回归，下一副本不会接续旧钱包、人物或任务', mode => {
  useVariableMode.getState().setMode(mode);
  const { send, recordId, saves } = atDeparture();
  send(card);
  expect(saves.arm).toHaveBeenCalledOnce();
  expect(useMisc.getState()).toMatchObject({ worldName:'轮回乐园', worldTime:'一日 10:00', localCurrency:0, localCurrencyName:'',
    weather:'', worldTier:'', contractors:{count:0}, tasks:[], archivedTasks:[{ id:'T_1', status:'已完成' }],
    frozenTasks:[{ id:'T_2', frozenByRecord:recordId }] });
  expect(useMisc.getState().lastWorldSettleAt).toBeGreaterThan(1);
  expect(usePlayer.getState().profile).toMatchObject({ worldSource:0, identity:'', location:'轮回乐园·专属房间', attrPoints:3 });
  expect(useNpc.getState().npcs.C1).toMatchObject({ onScene:false, frozenByRecord:recordId });
  expect(useNpc.getState().npcs.C2).toMatchObject({ onScene:true });
  expect(useFaction.getState().factions.F1.inCurrentWorld).toBe(false);
  expect(useItems.getState().currency.乐园币).toBe(7008);
  expect(useItems.getState().items.filter(i=>i.name === '雾港宝箱')).toMatchObject([{ quantity:1 }]);
  expect(useWorldRecord.getState().activeId).toBeNull();
  const last = useWorldRecord.getState().getById(recordId)!;
  expect(last).toMatchObject({ status:'left', leftAt:{ worldTime:'三日 14:00' }, departureMessageId:2 });
  const rows: ChatMessage[] = [{id:1,role:'user',content:'【进入世界：雾港】'}, {id:2,role:'assistant',content:card},
    {id:3,role:'user',content:'乐园购物'}];
  expect(worldNarrative(rows, last, [last])).toContain('传送完成');
  expect(worldNarrative(rows, last, [last])).not.toContain('乐园购物');
  const again = setup();
  again.state.lastUserInputRef.current = '【结算任务】';
  expect(() => again.publish.publishNarrative(parseNarrativeReply(card), undefined, { id:2 })).toThrow('没有待结算');
  expect(useItems.getState().currency.乐园币).toBe(7008);
  const next = { name:'大漠',tier:'二阶',identity:'旅客' } as WorldOption;
  useWorldRecord.getState().setSummary(recordId, { 综合评价:'A' });
  expect(worldEntryText(next)).toContain('【雾港】评价 A');
  activateWorldCard(next, 5, { profTasks:[{name:'找水'}] });
  expect(useMisc.getState().tasks).toMatchObject([{id:'T_3',worldName:'大漠'}]);
  expect(usePlayer.getState().profile).toMatchObject({location:'大漠',identity:'旅客'});
  expect(useItems.getState().currency.乐园币).toBe(7008);
});

it.each([
  ['<世界结算>【最终清算】</世界结算>', '缺少实际奖励'],
  ['<世界结算>【最终清算】\n获得货币：{总额} 乐园币</世界结算>', '占位符'],
  ['<世界结算>【最终清算】\n获得货币：-700 乐园币</世界结算>', '非负整数'],
  ['<世界结算>【最终清算】</世界结算><state>character.B1.worldSource = 0</state>', '缺少实际奖励'],
  ...['乐园币 = 7000', 'currency.灵魂钱币 -= 1', '魂币 += "-5"', 'character.B1.attrPoints = 10',
    '黄金技能点 += -4', 'pp.B1 = 2'].map(line => [card.replace('乐园币 += 7000',line), '非负奖励']),
])('世界结算拒绝无结论或覆盖余额的卡 #%#', (text, reason) => {
  const { send, saves } = atDeparture();
  expect(() => send(text)).toThrow(reason);
  expect(useMisc.getState()).toMatchObject({ worldName:'雾港',localCurrency:17,lastWorldSettleAt:1 });
  expect(useItems.getState().currency.乐园币).toBe(8);
  expect(saves.arm).not.toHaveBeenCalled();
});

it.each([
  ['<世界结算>**获得货币**：**7,000** 乐园币\n========\n</世界结算>', 7008],
  ['<世界结算>【最终清算】</世界结算><state>乐园币 += 20\ncharacter.B1.worldSource = 0</state>', 28],
  ['<世界结算>【最终清算】\n综合评价：E，无奖励</世界结算>', 8],
  ['<世界结算>【最终清算】\n获得货币：0 乐园币</世界结算>', 8],
] as const)('世界结算接受面板补发、有效指令和明确零收益 #%#', (text, expected) => {
  const { send } = atDeparture();
  send(text);
  expect(useMisc.getState().worldName).toBe('轮回乐园');
  expect(useItems.getState().currency.乐园币).toBe(expected);
});

it('结算警告不触发回归，截断或重复的卡片不能发奖', () => {
  const { send, recordId } = atDeparture();
  for (const text of [card.split('</世界结算>')[0], card + card, card.slice(0,-5),
    '已回归专属房间。\n【世界结算】\n- **乐园币**：+5,200 乐园币\n<世界之源>0%</世界之源>',
    '普通叙事', '<system-warning>未完成</system-warning><state>乐园币 += 500</state>',
  ]) expect(() => send(text)).toThrow();
  send('<system-warning>主线未完成</system-warning>');
  expect(useMisc.getState()).toMatchObject({worldName:'雾港',lastWorldSettleAt:1,localCurrency:17});
  expect(useWorldRecord.getState().activeId).toBe(recordId);
  expect(useItems.getState().currency.乐园币).toBe(8);
});

it.each(['mvu','standard'] as const)('世界结算 %s 可识别实物命名参数和中文点数，不重复发货', mode => {
  useVariableMode.getState().setMode(mode);
  const { send } = atDeparture();
  usePlayer.getState().setProfile({ brandLevel:'1', attrPoints:0 });
  const result = '<世界结算>最终清算\n获得货币：6000 乐园币</世界结算>\n' +
    '<state>\n乐园币 += 6000\n自由属性点 += 5\n技能点 += 2\n烙印等级 += 2\n世界之源 = 0%\n</state>\n' +
    '<upstore>\ncreateItem(name="检疫密封宝箱", category="重要物品", gradeDesc="蓝色", count=1, status="未开启", desc="装有材料, 开启可见")\n' +
    'createItem(name="灵魂结晶（小）", category="材料", count=1)\n</upstore>';
  send(result);
  expect(useItems.getState().currency).toMatchObject({乐园币:6008,技能点:2});
  expect(useItems.getState().items.map(i => [i.name,i.quantity])).toEqual([['检疫密封宝箱',1],['灵魂结晶（小）',1]]);
  expect(usePlayer.getState().profile).toMatchObject({attrPoints:5, brandLevel:'3'});
});

it.each(['name="药", count=2, count=3', 'name="药", count=0', 'name="药", quantity=1, count=2',
  'name="药", owner="C1"', 'name="药", desc=getText()', 'name="药", count=1.2'])('拒绝不明确的实物参数 %s，保留原钱包和世界', args => {
  const { send } = atDeparture();
  expect(() => send(card.replace(/createItem\([^\n]+?\)/,'createItem(category="材料", '+args+')'))).toThrow('物品');
  expect(useItems.getState().currency.乐园币).toBe(8);
  expect(useMisc.getState().worldName).toBe('雾港');
});

const pass = (extra: Partial<InventoryItem> = {}): InventoryItem => ({
  id:'I_B1_03', name:'警卫证', category:'重要物品', quantity:1, gradeDesc:'白色', effect:'岗哨通行，禁止带回乐园。',
  tags:[], equipped:false, addedAt:Date.now(), ...extra,
});
const recall = '回收物品：警卫证×1，禁止带回乐园';
const recalled = card.replace('</世界结算>', '\n' + recall + '\n</世界结算>');

it.each(['同号', '重复', '锁定', '缺号', '保留', '另一件'] as const)('结算清单按唯一身份凭证号核销：%s', kind => {
  const { send } = atDeparture();
  const tag = '身份凭证，刻有临检正-09';
  const item = pass({ effect: kind === '缺号' ? '身份凭证' : kind === '另一件' ? tag + '8' : tag,
    locked: kind === '锁定', notes: kind === '保留' ? '持有人可保留' : '' });
  useItems.setState({ items: [item, ...(kind === '重复' ? [pass({ id:'I_B1_04', name:'另一张', effect:tag })] : [])] });
  send(card.replace('</世界结算>', '\n【禁带物品回收清单】\n· 总会联署正牌（临检正-09）×1：行会身份凭牌，已在传送时自动剥离回收。\n</世界结算>'));
  expect(useItems.getState().items.some(t => t.id === item.id)).toBe(kind !== '同号');
});
it('结算接受货币和技能点英文别名，主线、支线只补足总表与实际先付的差额', () => {
  const { send } = atDeparture();
  const main = useMisc.getState().archivedTasks[0];
  useMisc.setState({ archivedTasks: [
    { ...main, kind: '主线', received: { 乐园币:2000, 普通属性点:2 } },
    { ...main, id:'T_2', kind:'支线', received:{ 乐园币:600 } },
  ] });
  const before = usePlayer.getState().profile.attrPoints ?? 0;
  const skills = useItems.getState().currency.技能点 ?? 0;
  send('<世界结算>【最终清算】\n获得货币：乐园币 +4,600 点（主线 T_1 核发 +2,000 点｜支线 T_2 核发 +800 点｜综合评价折算 +1,800 点）\n' +
    '获得点数：普通属性点 +4 点（主线核发 +2 点｜综合结算 +2 点）、技能点 +2 点（支线核发 +1 点｜综合结算 +1 点）\n</世界结算>\n' +
    '<state>\ncharacter.B1.paradiseCoins += 4600\ncharacter.B1.attrPoints += 4\ncharacter.B1.skillPoints += 2\n</state>');
  expect(useItems.getState().currency).toMatchObject({ 乐园币: 2008, 技能点: skills + 2 });
  expect(usePlayer.getState().profile.attrPoints).toBe(before + 2);
});

it.each(['character.B1.skillPoints += -3','character.B1.paradiseCoins = 100','character.B1.soulCoins -= 100'])(
  '拒绝用清算别名覆盖余额或支出 %s', line => {
    const { send } = atDeparture();
    expect(() => send(card.replace('乐园币 += 7000',line))).toThrow('非负');
    expect(useItems.getState().currency.乐园币).toBe(8);
  });

it.each(['mvu','standard'] as const)('世界结算 %s 补扣明确回收的禁带物，保留原文与可恢复的删除记录', mode => {
  useVariableMode.getState().setMode(mode);
  const { send, state, itemNotice } = atDeparture();
  useItems.setState({ items:[pass()] });
  send(recalled);
  expect(useItems.getState().items.map(i => i.name)).toEqual(['雾港宝箱']);
  expect(useItems.getState().recentlyDeleted).toMatchObject([{ id:'I_B1_03', deleteReason:'世界结算回收禁带物品' }]);
  expect(state.lastRawNarrativeRef.current).toBe(recalled);
  expect(itemNotice).toHaveBeenCalledWith(expect.stringContaining('已按世界结算卡回收警卫证×1'));
  expect(useItems.getState().currency.乐园币).toBe(7008);
});

it('世界结算只提示本次入场后可核实的主角禁带物，部分回收仅减指定数量', () => {
  const { send } = atDeparture();
  useItems.setState({ items:[pass({ quantity:3 }), pass({ id:'I_B1_04', name:'旧证', addedAt:1 }),
    pass({ id:'I_B1_05', name:'徽章', locked:true })] });
  const prompt = buildNarrativePreset({ userInput:'【结算任务】', worldInfo:'', seedContent:'', questKillTierRule:'' });
  const facts = prompt.sysSegments.find(seg => seg.content.startsWith('<本世界结算快照>'))!.content;
  expect(facts).toContain('"编号":"I_B1_03","原名":"警卫证","数量":3,"禁带依据":"禁止带回乐园"');
  expect(facts).not.toMatch(/旧证|徽章/);
  send(recalled.replace(recall, '* **回收物品**：警卫证 × 1，禁止带回乐园。'));
  expect(useItems.getState().items.find(i => i.name === '警卫证')?.quantity).toBe(2);
});

it.each([
  ['锁定', { locked:true }], ['佩戴', { equipped:true }], ['有装备槽', { equipSlot:'腰部' }],
  ['入场前', { addedAt:1 }], ['借用', { id:'I_B1_03__mp_loan_1' }], ['无禁带依据', { effect:'仅本世界有效' }],
  ['可豁免', { notes:'公证后可带回乐园' }], ['非本人', { id:'I_C1_01' }],
] as const)('世界结算跳过%s的回收，不影响正常发奖', (_, extra) => {
  const { send, itemNotice } = atDeparture();
  useItems.setState({ items:[pass(extra)] });
  send(recalled);
  expect(useItems.getState().items.map(i => i.name)).toEqual(['警卫证','雾港宝箱']);
  expect(itemNotice).toHaveBeenCalledWith(expect.stringContaining('未自动补扣'));
  expect(useMisc.getState().worldName).toBe('轮回乐园');
});

it.each([recall.replace('1','0'), recall.replace('1','2'), recall.replace('1','-1'), recall.replace('1','0.5'),
  recall.replace('警卫证','卫证'), recall.replace('×1',''), '拟' + recall, '未' + recall,
  recall + '，但现已解除', recall + '\n' + recall, recall + '\n获得物品：警卫证×1',
  recall + '\n回收物品：无', recall + '\n本轮回收已取消', '回收预告\n' + recall, '回收物品：无', ''])('世界结算不依据不明确的回收行或卡外正文扣包 #%#', line => {
  const { send } = atDeparture();
  useItems.setState({ items:[pass()] });
  send(recall + '\n' + recalled.replace(recall, line));
  expect(useItems.getState().items.find(i => i.name === '警卫证')?.quantity).toBe(1);
});

it('世界结算同名多件时不自动选择可扣的一件', () => {
  const { send } = atDeparture();
  useItems.setState({ items:[pass(), pass({ id:'I_B1_04', locked:true, gradeDesc:'红色' })] });
  send(recalled);
  expect(useItems.getState().items.filter(i => i.name === '警卫证')).toHaveLength(2);
});

it.each(['mvu','standard'] as const)('世界结算 %s 已有消耗动作时只执行一次，其他回收正常补扣', mode => {
  useVariableMode.getState().setMode(mode);
  const { send } = atDeparture();
  useItems.setState({ items:[pass({ quantity:3 }), pass({ id:'I_B1_04', name:'警卫帽' })] });
  send(recalled.replace(recall, recall + '\n已回收物品：警卫帽×1，禁止带回乐园')
    .replace('</upstore>', '\nconsumeItem({"owner":"B1","itemId":"I_B1_03","quantity":1})\n</upstore>'));
  expect(useItems.getState().items.map(i => [i.name,i.quantity])).toEqual([['警卫证',2],['雾港宝箱',1]]);
});

it('世界结算同名物品奖励不能触发额外扣包', () => {
  const { send, itemNotice } = atDeparture();
  useItems.setState({ items:[pass({ category:'材料', quantity:3 })] });
  send(recalled.replace('</upstore>', '\ncreateItem({"name":"警卫证","category":"材料","quantity":1,"gradeDesc":"白色"})\n</upstore>'));
  expect(useItems.getState().items.find(i => i.id === 'I_B1_03')!.quantity).toBeGreaterThanOrEqual(3);
  expect(itemNotice).toHaveBeenCalledWith(expect.stringContaining('未自动补扣'));
  expect(useItems.getState().recentlyDeleted).toHaveLength(0);
});

it('只有回收且无发奖指令的结算仍通过普通消耗流程扣除，不动余额', () => {
  const { send } = atDeparture();
  useItems.setState({ items:[pass({ effect:'检疫通行', notes:'仅本世界有效；不可带回。' })] });
  send('<世界结算>【最终清算】\n综合评价：E，无奖励\n' + recall + '</世界结算>');
  expect(useItems.getState().items).toHaveLength(0);
  expect(useItems.getState().currency.乐园币).toBe(8);
});

it('离场事务中断时不显示成功提示，撤销回收后重试恰好扣一件', () => {
  const { send, itemNotice } = atDeparture();
  useItems.setState({ items:[pass({ quantity:3 })] });
  const stop = useMisc.subscribe(s => {
    if (s.worldName !== '轮回乐园') return;
    stop();
    throw Error('模拟离场中断');
  });
  try { expect(() => send(recalled)).toThrow('模拟离场中断'); } finally { stop(); }
  expect(itemNotice).not.toHaveBeenCalled();
  expect(useItems.getState().items).toMatchObject([{ id:'I_B1_03', quantity:3 }]);
  send(recalled);
  expect(itemNotice).toHaveBeenCalledOnce();
  expect(useItems.getState().items.find(i => i.id === 'I_B1_03')!.quantity).toBe(2);
});

it('离场落库失败时同事务撤销清算，重试只发一次', () => {
  useVariableMode.getState().setMode('mvu');
  const { send, recordId, saves } = atDeparture();
  const stop = useMisc.subscribe(s => {
    if (s.worldName !== '轮回乐园') return;
    stop();
    throw Error('模拟回归失败');
  });
  try { expect(() => send(card)).toThrow('模拟回归失败'); } finally { stop(); }
  expect(saves.arm).not.toHaveBeenCalled();
  expect(useMisc.getState()).toMatchObject({worldName:'雾港',lastWorldSettleAt:1,localCurrency:17});
  expect(useWorldRecord.getState().activeId).toBe(recordId);
  expect(useItems.getState().currency.乐园币).toBe(8);
  expect(useNpc.getState().npcs.C1.onScene).toBe(true);
  send(card);
  expect(useItems.getState().currency.乐园币).toBe(7008);
  expect(useWorldRecord.getState().activeId).toBeNull();
});

function mvuSession() {
  const session = setup();
  const maxHp = playerMaxHp();
  useItems.setState({
    settings: { ...useItems.getState().settings, enabled: true },
    items: [{ id: 'I_B1_7', name: '止血药', category: '消耗品', quantity: 3,
      gradeDesc: '白色', effect: '止血', tags: [], equipped: false, addedAt: 0 }],
  });
  useVariables.setState({ variables: [{ key: '线索', label: '线索', value: 0, type: 'number', showInStatusBar: true }] });
  seedItemsIfEmpty(useItems.getState().items);
  usePlayer.getState().setProfile({ location: '旧路' });
  useGame.setState({ player: { ...useGame.getState().player, maxHp, hp: maxHp - 20 } });
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '喝药' }])[1].content;
  const send = (text: string) => session.publish.publishNarrative(parseNarrativeReply(text, { prompt }), undefined, { id: 2 });
  return { ...session, send, maxHp };
}

const update = (ops: object[]) => '<UpdateVariable>\n<Analysis>Used medicine.</Analysis>\n<JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch>\n</UpdateVariable>';

it.each([true, false])('MVU 任务独立核对，保留已验证的背包、装备、技能、NPC 和宠物，任务字段完整=%s', valid => {
  useMisc.setState({ worldName: '雪山', worldTier: '一阶', worldTime: '第1天 10:00', tasks: [] });
  useNpcEvo.getState().setSettings({ enabled: true });
  useNpc.getState().upsertNpc('C1', { name: '向导', onScene: true, favor: 3 });
  const { send, start, state, maxHp, messagesRef } = mvuSession();
  const evidence = '公会委托你取回铜质徽章。';
  const story = '你喝下止血药，拿到青剑，学会了疾风步。向导对你心生好感。巡逻守卫林川将白狐小白交给你。' +
    (valid ? evidence : '公会大门关闭。');
  const raw = story + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'delta', path: '/主角/生命值', value: 20 },
    { op: 'insert', path: '/新增装备/-', value: { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利', 耐久: '20/20' } },
    { op: 'insert', path: '/新增技能/-', value: { 名称: '疾风步', 类型: '主动', 等级: 'Lv.1', 效果: '快速移动' } },
    { op: 'delta', path: '/在场NPC/C1/好感度', value: 5 },
    { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻守卫' } },
    { op: 'insert', path: '/新增宠物/-', value: { 姓名: '小白', 种类: '白狐', 主人: 'B1' } },
    { op: 'insert', path: '/新增任务/-', value: { 名称: '取回徽章', ...(valid ? { 描述: '取回铜质徽章' } : { 证据: evidence }) } },
  ]);
  expect(send(raw)).toBe(story);
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0][0].narrative).toBe(story);
  expect(state.eventBook().mvu).toEqual({});
  const record = messagesRef.current.at(-1)?.mvu;
  if (valid) expect(record?.issues).toBeUndefined();
  else expect(record?.issues).toMatchObject([{ code: 'MVU-500', indices: [7], reason: expect.stringContaining('字段缺失') }]);
  expect(useGame.getState().player.hp).toBe(maxHp);
  expect(useItems.getState().items.find(i => i.name === '止血药')?.quantity).toBe(2);
  expect(useItems.getState().items.filter(i => i.name === '青剑')).toHaveLength(1);
  expect(reconcileItems(useItems.getState().items)).toEqual([]);
  expect(useCharacters.getState().characters.B1?.skills.some(s => s.name === '疾风步') ?? false).toBe(true);
  expect(useNpc.getState().npcs.C1.favor).toBe(8);
  for (const name of ['林川', '小白']) expect(Object.values(useNpc.getState().npcs).some(n => n.name === name)).toBe(true);
  expect(useMisc.getState().tasks.some(t => t.name === '取回徽章')).toBe(valid);
  expect(useNpc.getState().npcs.C1.items ?? []).toHaveLength(3);
  if (!valid) return;
  const newcomer = Object.values(useNpc.getState().npcs).find(n => n.name === '林川')!;
  expect(newcomer.mvuLoadoutReady).toEqual({ gear: true, traits: true, skills: true });
  expect(useCharacters.getState().characters[newcomer.id].skills).toHaveLength(3);
  expect(useCharacters.getState().characters[newcomer.id].traits).toHaveLength(2);
  expect(Object.values(useNpc.getState().npcs).find(n => n.name === '小白')?.mvuLoadoutReady).toBeUndefined();

  // 次轮只更新第二阶段字段，原生状态指令为空。以实际分配的 ID 访问同一批记录。
  const next = setup();
  next.state.turnCountRef.current = 2;
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '推门' }], '推门')[1].content;
  const sword = useItems.getState().items.find(i => i.name === '青剑')!.id;
  const skill = useCharacters.getState().characters.B1.skills.find(s => s.name === '疾风步')!.id;
  const pet = Object.values(useNpc.getState().npcs).find(n => n.name === '小白')!.id;
  const quest = useMisc.getState().tasks[0].id;
  const win = '你已成功取回铜质徽章。';
  const second = '向导离开了。小白变得亲近，青剑耐久下降，疾风步升到二级。' + win;
  const patch = update([
    { op: 'replace', path: '/装备/' + sword + '/耐久', value: '19/20' },
    { op: 'replace', path: '/技能/' + skill + '/等级', value: 'Lv.2' },
    { op: 'replace', path: '/在场NPC/C1/在场', value: false },
    { op: 'replace', path: '/宠物/' + pet + '/好感度', value: 8 },
    { op: 'replace', path: '/任务/' + quest + '/证据', value: win },
    { op: 'replace', path: '/任务/' + quest + '/评级', value: 'B' },
    { op: 'replace', path: '/任务/' + quest + '/状态', value: '已完成' },
  ]);
  expect(next.publish.publishNarrative(parseNarrativeReply(second + patch, { prompt }), undefined, { id: 2 })).toBe(second);
  expect(next.state.eventBook().mvu).toEqual({});
  expect(useItems.getState().items.find(i => i.id === sword)?.durability).toBe('19/20');
  expect(useCharacters.getState().characters.B1.skills.find(s => s.id === skill)?.level).toBe('Lv.2');
  expect(useNpc.getState().npcs.C1.onScene).toBe(false);
  expect(useNpc.getState().npcs[pet].favor).toBe(8);
  expect(useMisc.getState().tasks).toEqual([]);
  expect(useMisc.getState().archivedTasks).toMatchObject([{ id: quest, status: '已完成' }]);
});

it('MVU 写入中途遇到规则冲突会撤回扣药和装备，正文仍只发表一次', () => {
  const { send, state, start, messagesRef, error } = mvuSession();
  const insert = useItems.getState().addItem;
  vi.spyOn(useItems.getState(), 'addItem').mockImplementationOnce(item => {
    insert(item);
    throw new MvuValidationError('装备写入时冲突');
  });
  const story = '你喝下止血药，拿到了青剑。';
  expect(send(story + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'insert', path: '/新增装备/-', value: { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '锋利' } },
  ]))).toBe(story);
  expect(error).toHaveBeenCalledWith(expect.stringContaining('装备写入时冲突'));
  expect(useItems.getState().items).toMatchObject([{ name: '止血药', quantity: 3 }]);
  expect(reconcileItems(useItems.getState().items)).toEqual([]);
  expect(state.eventBook().mvu?.pending).toContain('冲突');
  expect(start).toHaveBeenCalledOnce();
  expect(messagesRef.current).toHaveLength(2);
});

it('MVU 正文喝药只扣一瓶，忽略旧格式指令，不把变量发回模型，重算保留原始补丁', () => {
  const { send, state, messagesRef, start, maxHp, error } = mvuSession();
  const raw = '一口喝下药剂。<state>hp.B1 = 1\n线索 += 40</state><状态结算>主角 当前HP：1/100</状态结算>' + update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'delta', path: '/主角/生命值', value: 20 },
    { op: 'delta', path: '/自定义变量/线索', value: 1 },
    { op: 'replace', path: '/世界/地点', value: '小径' },
  ]);
  expect(send(raw)).toBe('一口喝下药剂。');
  expect(error).not.toHaveBeenCalled();
  expect(messagesRef.current.at(-1)?.raw).toBeUndefined();
  expect(messagesRef.current.at(-1)?.mvu?.code).toBe(raw.slice(raw.indexOf('<UpdateVariable>')));
  expect(start.mock.calls[0][0].narrative).toBe('一口喝下药剂。');
  expect(state.replayAnchor.current?.mvu).toBeDefined();
  expect(state.lastRawNarrativeRef.current).toBe(raw);
  expect(state.eventBook().mvu).toEqual({});
  expect(useGame.getState().player.hp).toBe(maxHp);
  expect(useVariables.getState().variables[0].value).toBe(1);
  expect(usePlayer.getState().profile.location).toBe('小径');
  expect(() => send(raw)).toThrow();
  expect(useItems.getState().items[0].quantity).toBe(2);
});

it.each(['', '<UpdateVariable><Analysis>partial', update([
  { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
  { op: 'delta', path: '/主角/生命值', value: '无法判定' },
])])('人工核对模式下缺失、截断或非法数值整批待核对，旧协议和额外演化不能代写 #%#', tail => {
  useSettings.setState({ mvuGuardMode: 'manual' });
  const { send, state, error, stop, maxHp, messagesRef } = mvuSession();
  expect(send('喝下药剂。<state>hp.B1 = 1</state>' + tail)).toBe('喝下药剂。');
  expect(messagesRef.current.at(-1)?.mvu).toMatchObject({ code: tail, pending: expect.any(String) });
  expect(error).toHaveBeenCalledWith(expect.stringContaining('MVU 未更新'));
  expect(stop).toHaveBeenCalled();
  expect(state.eventBook().mvu?.pending).toBeTruthy();
  expect(useTurnChanges.getState().records.some(r => r.status === 'pending' && r.reason?.includes('MVU'))).toBe(true);
  expect(useGame.getState().player.hp).toBe(maxHp - 20);
  expect(useItems.getState().items[0].quantity).toBe(3);
});

it.each(['manual', 'lenient'] as const)('生命超限仍按上限结算并保留修正记录，药品只扣一次 · %s', mvuGuardMode => {
  useSettings.setState({ mvuGuardMode });
  const { send, messagesRef, maxHp } = mvuSession();
  const code = update([
    { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 },
    { op: 'delta', path: '/主角/生命值', value: 1000000 },
  ]);
  send('喝下药剂。' + code);
  const row = messagesRef.current.at(-1)?.mvu;
  expect(row?.pending).toBeUndefined();
  expect(row?.code).toBe(code);
  expect(row?.receipt?.repairs?.join()).toMatch(/生命值.*上限/);
  expect(useGame.getState().player.hp).toBe(maxHp);
  expect(useItems.getState().items[0].quantity).toBe(2);
});

it('晚于正文完成的冒险团演化在自动存档前写入重算点，不进入聊天消息', () => {
  useMisc.setState({ turnCount: 0 });
  const opening = captureMvuOpening('推门');
  useMisc.setState({ turnCount: 1 });
  const { state, start, send, saves, messagesRef } = mvuSession();
  state.opening.current = opening;
  const teamReply = '<upstore>establishTeam({"name":"灰鹰"})</upstore>';
  start.mockImplementationOnce(async ctx => {
    expect(ctx.book.replayTeam).toBeFalsy();
    ctx.book.teamReply = teamReply;
    ctx.complete(ctx.book.turn, ctx.assistantMsgId);
  });
  const loaded = createNarrativeState();
  loaded.turnCountRef.current = 1;
  saves.arm.mockImplementationOnce(() => resumeMvuReplay(loaded, messagesRef.current));
  send('门外是石桥。' + update([]));
  expect(state.replayAnchor.current?.mvu?.teamReply).toBe(teamReply);
  expect(loaded.replayAnchor.current?.mvu?.teamReply).toBe(teamReply);
  expect(JSON.stringify(messagesRef.current)).not.toContain('establishTeam');
});

it.each(['旧档', '原文', '重 Roll', '候选无效'])('MVU 重算只沿用原楼的团队指令 · %s', mode => {
  const { state, publish } = mvuSession();
  const content = '门外是石桥。';
  const teamReply = mode === '旧档' ? undefined : '<state>team.activity += 3</state>';
  const reroll = mode === '旧档' || mode === '原文' ? undefined : { content, code: mode === '重 Roll' ? update([]) : '无效' };
  publish.publishNarrative(parseNarrativeReply(content + update([]), { teamReply, reroll }), undefined, { id: 2 }, undefined, []);
  expect(state.eventBook().replayTeam).toBe(true);
  expect(state.eventBook().teamReply).toBe(teamReply);
  expect(state.replayAnchor.current?.mvu?.teamReply).toBe(teamReply);
  if (mode === '候选无效') expect(useMvuRollFailure.getState().failure?.code).toBe('无效');
});

it.each([true, false])('带备份的重 Roll 不单独写玩家楼，变量通过时才一起发表两楼，通过=%s', valid => {
  const { state, turns, publish, messagesRef, saves, maxHp } = mvuSession();
  messagesRef.current = [];
  state.turnCountRef.current = 0;
  useMisc.setState({ turnCount: 0 });
  const user = { content: '用药', raw: '喝药', inputImages: ['药瓶'], diceBlock: '检定成功' };
  const content = '伤势好转。';
  const code = update([{ op: 'delta', path: '/主角/生命值', value: valid ? 10 : '未知' }]);
  const reroll = { content, code, checkpoint: 'autosnap_123_mvu_test', images: [] };
  // 模拟 React 尚未提交的独立玩家楼。若排入队列，它就可能晚于恢复读头才写入。
  const append = vi.fn();
  const replay = () => replayNarrative({
    state, turns, saves: { resumeReplay: vi.fn() }, msgId: { current: 0 },
    preset: undefined, prepareTurnState: vi.fn(), applyRegex: vi.fn(), append, publish: publish.publishNarrative,
  }, { input: '喝药', user, narrative: content + update([]), drops: [], mvu: { reroll } }, vi.fn());
  if (valid) {
    replay();
    expect(messagesRef.current).toMatchObject([
      { ...user, id: 1, role: 'user' },
      { id: 2, role: 'assistant', content, images: [], mvu: { code } },
    ]);
    expect(saves.arm).toHaveBeenCalledOnce();
  } else {
    expect(replay).toThrow();
    expect(messagesRef.current).toEqual([]);
    expect(saves.arm).not.toHaveBeenCalled();
  }
  expect(append).not.toHaveBeenCalled();
  expect(useGame.getState().player.hp).toBe(maxHp - (valid ? 10 : 20));
});

it.each([
  ['初3 18:00', '初4 18:00', true],
  ['正月初三 18:00', '正月初四 08:00', true],
  ['正月初四 08:00', '正月初三 18:00', false],
] as const)('带备份的重 Roll 按日期校验任务与首环时限 %s → %s', (startTime, endTime, valid) => {
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  const { state, turns, publish, messagesRef, saves } = mvuSession();
  messagesRef.current = [];
  state.turnCountRef.current = 0;
  useMisc.setState({ turnCount: 0, worldName: '雾港', worldTime: startTime, tasks: [] });
  const input = '接下送信任务', content = '你接下了送信任务，要在约定时间前把信交给守卫。';
  const times = { 开始时间: startTime, 截止时间: endTime };
  const code = update([{ op: 'insert', path: '/任务/送信', value: {
    名称: '送信', 描述: '把信交给守卫', ...times, 分环: [{ 目标: '抵达城门', ...times }],
  } }]);
  const reroll = { content, code, checkpoint: 'autosnap_123_mvu_deadline' };
  const replay = () => replayNarrative({
    state, turns, saves: { resumeReplay: vi.fn() }, msgId: { current: 0 },
    preset: undefined, prepareTurnState: vi.fn(), applyRegex: vi.fn(), append: vi.fn(), publish: publish.publishNarrative,
  }, { input, user: { content: input }, narrative: content + update([]), drops: [], mvu: { reroll } }, vi.fn());
  if (!valid) {
    expect(replay).toThrow(/T_1.*截止时间必须晚于开始时间/);
    expect(useMisc.getState().tasks).toEqual([]);
    expect(messagesRef.current).toEqual([]);
    expect(saves.arm).not.toHaveBeenCalled();
    return;
  }
  replay();
  expect(messagesRef.current).toMatchObject([{ role: 'user', content: input }, { role: 'assistant', content, mvu: { code } }]);
  expect(useMisc.getState().tasks).toMatchObject([{ id: 'T_1', name: '送信', startTime, endTime, currentRing: 1,
    rings: [{ idx: 1, status: 'active', startTime, endTime }] }]);
  expect(saves.arm).toHaveBeenCalledOnce();
});

it.each(['new', 'invalid', 'prior-failed'] as const)('重 Roll 从行动前状态结算一次，保留展示内容和失败时的原补丁 %s', scenario => {
  const { state, publish, messagesRef, maxHp } = mvuSession();
  const first = update([{ op: 'delta', path: '/主角/生命值', value: 5 }]);
  const code = update([{ op: 'delta', path: '/主角/生命值', value: scenario === 'invalid' ? '未知' : 10 }]);
  const content = '伤势好转。';
  const reroll = { code, content, raw: '血量恢复。', think: '旧楼', images: [] };
  publish.publishNarrative(parseNarrativeReply('血量恢复。' + first, {
    reroll, pending: scenario === 'prior-failed' ? '旧错误' : undefined,
  }), undefined, { id: 2 });
  const row = messagesRef.current.at(-1)!;
  const invalid = scenario === 'invalid';
  expect(row.mvu).toMatchObject({ code: invalid ? first : code, separate: !invalid });
  expect(row).toMatchObject({ content, raw: reroll.raw, images: [], think: '旧楼' });
  expect(state.eventBook().mvu).toEqual({ reroll: true });
  expect(state.replayAnchor.current?.mvuBefore?.data.主角).toMatchObject({ 生命值: maxHp - 20 });
  expect(state.replayAnchor.current?.mvu?.update).toBe(invalid ? undefined : code);
  expect(useMvuRollFailure.getState().failure?.code).toBe(invalid ? code : undefined);
  expect(useGame.getState().player.hp).toBe(maxHp - (invalid ? 15 : 10));
});

it.each(['省略', '近况', '正文'])('重算仅能改写该次变量请求实际唤醒的势力 · %s', scene => {
  useMisc.setState({ worldName: '雪山', turnCount: 1, weather: '晴天' });
  useFaction.getState().upsertFaction('F1', { name: '琉璃卫队', worldName: '雪山', inCurrentWorld: true, goal: '守城' });
  const { publish, state, messagesRef } = mvuSession();
  const first = update([{ op: 'replace', path: '/世界/天气', value: '小雨' }]);
  const code = update([{ op: 'replace', path: '/势力/F1/目标', value: '守桥' }]);
  const content = scene === '正文' ? '琉璃卫队改为守桥。' : '你推开房门。';
  const recent = scene === '近况' ? '琉璃卫队在门口。' : '';
  publish.publishNarrative(parseNarrativeReply(content + first, {
    reroll: { code, content }, replayRecent: recent,
  }), undefined, { id: 2 });
  const rejected = scene === '省略';
  expect(messagesRef.current.at(-1)?.mvu?.code).toBe(rejected ? first : code);
  expect(useFaction.getState().factions.F1.goal).toBe(rejected ? '守城' : '守桥');
  expect(useMisc.getState().weather).toBe(rejected ? '小雨' : '晴天');
  expect(state.replayAnchor.current?.mvuBefore?.context?.recent).toBe(recent);
});

it('联合楼单组重试不会顺带放行原来未发送的势力更新', () => {
  useMisc.setState({ worldName: '雪山', turnCount: 1, weather: '晴天' });
  useFaction.getState().upsertFaction('F1', { name: '琉璃卫队', worldName: '雪山', inCurrentWorld: true, goal: '守城' });
  const { publish, messagesRef } = mvuSession();
  const content = '琉璃卫队改为守桥，下起小雨。';
  const bad = { op: 'replace', path: '/世界/天气', value: 7 };
  const first = update([bad, { op: 'replace', path: '/势力/F1/目标', value: '守桥' }]);
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '推门' }], '推门')[1].content;
  const initial = prepareMvuSettlement(content + first, { prompt }, '推门');
  expect(initial.issues).toHaveLength(2);
  const selected = retrySelection({ code: first, issues: initial.issues }, 0);
  const response = update([{ ...bad, value: '小雨' }]);
  const reroll = { content, ...selected.combine(response, initial.before!.data) };
  publish.publishNarrative(parseNarrativeReply(content + first, {
    pending: initial.plan.pending, reroll, replayRecent: '',
  }), undefined, { id: 2 });
  expect(messagesRef.current.at(-1)?.mvu?.issues).toMatchObject([{ code: 'MVU-520', indices: [1] }]);
  expect(useFaction.getState().factions.F1.goal).toBe('守城');
  expect(useMisc.getState().weather).toBe('小雨');
});

it('独立更新只执行变量接口的补丁，正文误出的块不能重复结算或污染下一轮', () => {
  const { state, publish, messagesRef, maxHp } = mvuSession();
  const code = update([{ op: 'delta', path: '/主角/生命值', value: 10 }]);
  const prompt = insertMvuPrompt([{ role: 'system', content: '旅行' }, { role: 'user', content: '推门' }], '推门', true)[1].content;
  publish.publishNarrative(parseNarrativeReply('喝药。' + update([]), { prompt, update: code }), undefined, { id: 2 });
  expect(useGame.getState().player.hp).toBe(maxHp - 10);
  expect(messagesRef.current.at(-1)).toMatchObject({ content: '喝药。', mvu: { code, separate: true } });
  expect(state.replayAnchor.current?.mvu).toEqual({ update: code });
});

it('MVU 在生成中遇到手动编辑时留下玩家新值，拒绝基于旧快照写入', () => {
  const { send, state } = mvuSession();
  usePlayer.getState().setProfile({ location: '新路' });
  send('走到门口。' + update([{ op: 'replace', path: '/世界/地点', value: '门口' }]));
  expect(state.eventBook().mvu?.pending).toContain('改变');
  expect(usePlayer.getState().profile.location).toBe('新路');
});

it('MVU 明确的空数组表示无变化，允许正文发布且不触发补算', () => {
  const { send, error, state } = mvuSession();
  expect(send('站着。' + update([]))).toBe('站着。');
  expect(error).not.toHaveBeenCalled();
  expect(state.eventBook().mvu).toEqual({});
});

it('同号重放、下一回合或切换进度后旧请求永远失效', () => {
  const state = createNarrativeState();
  const old = state.capturePublication();
  expect(old()).toBe(true);
  state.invalidateReplay();
  const renewed = state.capturePublication();
  expect(old()).toBe(false);
  expect(renewed()).toBe(true);
  state.turnCountRef.current += 1;
  expect(renewed()).toBe(false);
  const live = state.capturePublication();
  cancelBackground();
  expect(live()).toBe(false);
});

it('过期阶段不能替换正在使用的回合账本', () => {
  const state = createNarrativeState();
  state.turnCountRef.current = 8;
  const current = state.eventBook();
  expect(() => state.eventBook(7)).toThrow('回合已经变化');
  expect(state.eventBook()).toBe(current);
});

it('同回合换楼号重入仍只发表正文和创建存档一次', () => {
  const { submit, messagesRef, saves, start } = setup();
  expect(submit()).toBe('门外是石桥。');
  expect(() => submit(3)).toThrow('重复发表');
  expect(messagesRef.current).toHaveLength(2);
  expect(start).toHaveBeenCalledOnce();
  expect(saves.arm).toHaveBeenCalledExactlyOnceWith(1, 2, '门外是石桥。');
});

it('已取消请求和占用中的楼号必须在结算前拒绝', () => {
  const { submit, messagesRef, saves, start, turns } = setup();
  expect(() => submit(2, undefined, AbortSignal.abort())).toThrow('停止');
  expect(() => submit(1)).toThrow('预留楼层');
  expect(turns.snapshot().unfinished?.phase).toBe('generation');
  expect(messagesRef.current).toHaveLength(1);
  expect(start).not.toHaveBeenCalled();
  expect(saves.arm).not.toHaveBeenCalled();
});

it('开局写入异常还原正文和账本后可以重新提交', () => {
  const { submit, messagesRef, state, turns, start } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(state.eventBook(), 'apply').mockImplementationOnce(() => { throw Error('写入失败'); });
  expect(() => submit()).toThrow();
  expect(state.eventBook().narrativeCommitted).toBe(false);
  expect(state.lastRawNarrativeRef.current).toBe('');
  expect(messagesRef.current).toHaveLength(1);
  expect(turns.snapshot().unfinished?.phase).toBe('generation');
  expect(start).not.toHaveBeenCalled();
  expect(submit()).toBe('门外是石桥。');
});

it('诊断回调异常不会打断已提交的正文结算和存档', () => {
  const { submit, saves, start, state } = setup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  submit(2, () => { throw Error('显示异常'); });
  expect(start).toHaveBeenCalledOnce();
  expect(saves.arm).toHaveBeenCalledOnce();
  expect(state.replayAnchor.current).toMatchObject({ id: 2, input: '推门', turn: 1 });
});

it.each(['推门', '另一局'])('开局只发布与本次创角匹配的专用重算入口 · %s', input => {
  useMisc.setState({ turnCount: 0 });
  const opening = { ...captureMvuOpening(input), restore: vi.fn(async () => true) };
  useMisc.setState({ turnCount: 1 });
  const { state, saves, send } = mvuSession();
  saves.undoTurn.current = 0;
  state.opening.current = opening;
  send('门外是石桥。' + update([]));
  if (input === '推门') {
    expect(state.replayAnchor.current?.opening).toBe(opening);
    expect(state.replayAnchor.current?.mvuBefore).toBeDefined();
    expect(state.replayAnchor.current?.point).toBeUndefined();
  } else expect(state.replayAnchor.current).toBeNull();
  expect(opening.restore).not.toHaveBeenCalled();
});

it.each([true, false])('单组重算重放原行动，原扣药不重复，候选不能改写另一个失败模块 · %s', fixed => {
  const { publish, messagesRef, maxHp } = mvuSession();
  const spend = { op: 'delta', path: '/背包/I_B1_7/数量', value: -1 };
  const hp = { op: 'delta', path: '/主角/生命值', value: 10 };
  const invalid = { op: 'delta', path: '/NPC/无人/好感度', value: 5 };
  const prior = useMisc.getState().weather;
  const weather = { op: 'replace', path: '/世界/天气', value: 7 };
  const original = update([spend, hp, invalid, weather]);
  const content = '喝下药剂。雨中没有找到向导。';
  const response = update([{ ...weather, value: fixed ? '小雨' : 100 }]);
  const snapshot = buildMvuSnapshot('喝药');
  const initial = prepareMvuSettlement(content, { update: original }, '喝药');
  expect(initial.issues).toHaveLength(2);
  const issues = initial.issues;
  const selected = retrySelection({ code: original, separate: true, issues }, 1);
  const reroll = { content, ...selected.combine(response, snapshot.data) };
  publish.publishNarrative(parseNarrativeReply(content, { update: original, reroll }), undefined, { id: 2 });
  const floor = messagesRef.current.at(-1)!.mvu!;
  expect(floor.code).toBe(fixed ? reroll.code : original);
  expect(floor.retry?.response).toBe(fixed ? response : undefined);
  expect(floor.issues?.[0].indices).toEqual([2]);
  expect(useMisc.getState().weather).toBe(fixed ? '小雨' : prior);
  expect(useItems.getState().items[0].quantity).toBe(2);
  expect(useGame.getState().player.hp).toBe(maxHp - 10);
});
