/** 纯离线模拟，不代表模型实际生成质量或客户端实测楼数。所有正文和独立 MVU 回包均为本测试手写。 */
import { afterEach, expect, it, vi } from 'vitest';
import type { WorldOption } from '../../components/WorldSelector';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useNpcEvo } from '../../store/npcEvoStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { useWorldRecord } from '../../store/worldRecordStore';
import { cancelBackground } from '../backgroundTasks';
import type { ChatMessage } from '../chatMessage';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { useLedger } from '../ledger/ledgerStore';
import { seedWalletIfEmpty, walletLedger, walletReset } from '../ledger/walletCore';
import { parseNarrativeReply } from '../narrativeOutput';
import { buildNarrativePreset } from '../narrativePreset';
import { createNarrativePublication } from '../narrativePublication';
import { createNarrativeState } from '../narrativeState';
import { confirmPlayerAllocation } from '../playerAllocation';
import { buildSettlementPlan } from '../settlementPlan';
import { buyShopItems, sellShopItems, shopScope } from '../shopSettlement';
import { clearTurnChanges } from '../turnChanges';
import { TurnManager } from '../turnManager';
import { activateWorldCard } from '../worldEntry';
import { buildMvuSnapshot } from './snapshot';

const world = '锈潮港';
const slip = '夜役画押回执联';
const badge = '第三检疫区·临时检疫铜牌';
const material = '净化鲸油结晶';
const replace = (path: string, value: unknown) => ({ op:'replace', path, value });
const delta = (path: string, value: number) => ({ op:'delta', path, value });
const insert = (path: string, value: object) => ({ op:'insert', path, value });
const trade = (value: object) => insert('/交易事件/-', value);
const evidence = (text: string) => replace('/任务/T_1/证据', text);
const bag = useItems.getState, misc = useMisc.getState;
const names = () => bag().items.map(i => i.name);

afterEach(() => {
  cancelBackground();
  vi.unstubAllGlobals();
  itemCoreReset();
  walletReset();
  clearTurnChanges();
  useLedger.getState().clear();
  useMisc.setState(useMisc.getInitialState());
  useItems.setState(useItems.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useNpcEvo.setState(useNpcEvo.getInitialState());
  useWorldRecord.setState(useWorldRecord.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useSettings.setState(useSettings.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  localStorage.clear();
});

function simulate() {
  const session = createNarrativeState();
  const turns = new TurnManager();
  const rows = { current: [] as ChatMessage[] };
  const arm = vi.fn();
  const errors: string[] = [];
  const noop = () => {};
  // 仅替换联网演化和界面、磁盘回调。每一楼使用同一套发布器、历史、状态和回合屏障。
  const publication = createNarrativePublication({
    state: session, turns, messagesRef: rows, combatSettledRef: { current:null }, facilityGrantedRef:{ current:[] },
    saves:{ arm, waitForReply:vi.fn(), turnPoint:{ current:undefined }, undoTurn:{ current:0 } },
    itemPhaseWillRunThisTurn: () => false, narrativeFilter: () => text => text,
    setMessages: update => { rows.current = update(rows.current); },
    setGenError: text => { if (text) errors.push(text); }, setPhaseFail:noop, setCanonSettleNotice:noop,
    setItemRecoverNotice:noop, setTerritoryPhaseLog:noop, stopAutoAdvance:noop,
    runners: () => ({
      npc:noop, pet:noop, faction:noop, territory:noop, team:noop, cosmos:noop, memory:noop, subprof:noop,
      inlineComm:noop, portrait:noop, equipImg:noop, misc:noop, choices:noop, storyImg:noop,
      item:async () => true, player:async () => true,
    }),
  });
  return async (input: string, story: string, ops?: object[]) => {
    const turn = session.advanceTurnCount();
    const id = turn * 2;
    turns.beginTurn(turn, id - 1);
    rows.current.push({ id:id - 1, role:'user', content:input });
    session.lastUserInputRef.current = input;
    session.eventBook().stagePanelHistory(input);
    const snapshot = ops && buildMvuSnapshot(input);
    const update = ops && '<UpdateVariable>\n<Analysis>Simulated turn ' + turn + '.</Analysis>\n<JSONPatch>' +
      JSON.stringify(ops) + '</JSONPatch>\n</UpdateVariable>';
    const reply = parseNarrativeReply(story, snapshot ? {
      actionData:snapshot.data, actionRules:snapshot.rules, update,
    } : undefined);
    publication.publishNarrative(reply, undefined, { id });
    const done = await turns.waitForSettlement();
    expect(errors, '离线模拟第' + turn + '楼').toEqual([]);
    expect(done).toBe(true);
    expect(arm).toHaveBeenCalledTimes(turn);
    expect(rows.current).toHaveLength(id);
    const result = rows.current.at(-1)?.mvu;
    if (ops) {
      expect(result).toMatchObject({ code:update, separate:true });
      expect(result?.pending).toBeUndefined();
      expect(result?.issues).toBeUndefined();
    } else expect(result).toBeUndefined();
    return result;
  };
}

it.each([['relaxed',0,false],['manual',0,false],['relaxed',300,false],['manual',300,false],['relaxed',0,true],['manual',300,true]] as const)(
  '离线模拟 · 锈潮港后半程 · 受审 MVU %s 同一局连续回合和旧账复核（首环另约 %i 币，旧档 %s）', async (mode, bonus, legacy) => {
  const fetch = vi.fn(() => { throw Error('离线模拟不允许联网'); });
  vi.stubGlobal('fetch', fetch);
  useVariableMode.getState().setMode('mvu');
  useSettings.setState({ mvuGuardMode:mode, mvuSeparate:true });
  useNpcEvo.getState().setSettings({ enabled:true });
  const id = activateWorldCard({ name:world, tier:'一阶', identity:'夜役短工' } as WorldOption, 0);
  if (legacy) useMisc.setState({sourceRulesAt:undefined});
  usePlayer.getState().setProfile({ name:'林远', tier:'一阶', level:1, worldSource:12, attrPoints:0,
    attrs:{ ...usePlayer.getState().profile.attrs, str:5 }, location:'锈潮港·鲸油巷' });
  const start = '锈潮港·第一日 05:00';
  useMisc.setState({ worldTime:start, paradiseTime:'第一日 10:00', localCurrencyName:'黑水先令', localCurrency:0,
    tasks:[{ id:'T_1', name:'疫区存身', kind:'主线', worldName:world, status:'进行中', locked:true, currentRing:1,
      desc:'在第三检疫区登记并活过宵禁', reward:'回归结算', penalty:'失去通行权', addedAt:Date.now(),
      startTime:start, endTime:'锈潮港·第二日 12:00', progress:'夜役已抵3先令，还差2先令',
      rings:[{ idx:1, status:'active', goal:'补足登记费，取得临时检疫铜牌', ...(bonus ? { reward:'乐园币 +' + bonus } : {}) },
        { idx:2, status:'planned', goal:'验牌离开封锁区' }] }] });
  useItems.setState({ items:[{ id:'I_B1_02', name:slip, gradeDesc:'白色', quantity:1, effect:'夜役已抵3先令，不是现金',
    category:'重要物品', equipped:false, tags:[], addedAt:Date.now() }],
    currency:{ 乐园币:0, 灵魂钱币:0, 技能点:0, 黄金技能点:0 }, panelEvents:[] });
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({ ...bag().currency });
  for (const [key, name] of [['C1','艾琳·索恩'],['C2','奥利弗·克劳'],['C3','汉克·莫里森']]) {
    useNpc.getState().upsertNpc(key, { name, npcTag:'土著', worldName:world, onScene:true });
  }
  const next = simulate();
  expect(names()).toEqual([slip]);
  expect(misc().localCurrency).toBe(0);

  const earned = '汉克·莫里森验收搬运完毕的木箱，把2黑水先令现钱递到你手里，随后离开。';
  await next('替汉克搬货，收取差额。', earned + '夜役画押回执联仍抵3先令。', [
    trade({ 类型:'非实物收入', 金额:2, 货币:'黑水先令', 用途:'搬运工钱' }),
    delta('/世界/当地货币', 2), replace('/NPC/C3/在场', false),
    replace('/任务/T_1/进度', '已备齐2先令，回执抵3先令'), evidence(earned),
  ]);
  expect(misc().localCurrency).toBe(2);
  expect(names()).toEqual([slip]);
  expect(useNpc.getState().npcs.C3.onScene).toBe(false);

  const exchanged = '奥利弗·克劳收走夜役画押回执联，抵扣3先令。你支付剩余2黑水先令登记费，换得第三检疫区·临时检疫铜牌。';
  await next('递出回执，补两先令，领取临时检疫铜牌。', exchanged + '奥利弗·克劳离开了柜台。', [
    insert('/物品/-', { 名称:badge, 类型:'重要物品', 品级:'白色', 数量:1, 效果:'检疫通行，禁止带回乐园。', 获得途径:'交回执并补足登记费' }),
    trade({ 类型:'服务支出', 金额:2, 货币:'黑水先令', 用途:'登记费' }),
    trade({ 类型:'交换', 交出:[{ 编号:'I_B1_02', 数量:1 }], 收到:[{ 编号:'/物品/0', 数量:1 }] }),
    delta('/世界/当地货币', -2), replace('/NPC/C2/在场', false),
    replace('/任务/T_1/进度', '已补齐登记费并领牌'), replace('/任务/T_1/完成本环', true),
    replace('/任务/T_1/本环评级', 'B'), evidence(exchanged),
  ]);
  expect(misc().localCurrency).toBe(0);
  expect(names()).toEqual([badge]);
  expect(bag().items[0].quantity).toBe(1);
  expect(useNpc.getState().npcs.C2.onScene).toBe(false);
  expect(misc().tasks[0]).toMatchObject({ currentRing:2, rings:[{status:'done'},{status:'active'}] });

  const cleared = '艾琳·索恩验过铜牌后放行，转身离场。你已离开封锁区，主线任务「疫区存身」已完成。';
  await next('向艾琳出示铜牌，走出封锁区。', cleared, [
    replace('/世界/地点','锈潮港·封锁区外'), replace('/NPC/C1/在场',false),
    replace('/任务/T_1/完成本环',true), replace('/任务/T_1/本环评级','B'),
    replace('/任务/T_1/进度','已验牌离开封锁区'), replace('/任务/T_1/评级','B'),
    replace('/任务/T_1/状态','已完成'), evidence(cleared),
  ]);
  expect(misc().tasks).toHaveLength(0);
  expect(misc().archivedTasks).toMatchObject([{ id:'T_1', status:'已完成', rings:[{status:'done'},{status:'done'}] }]);
  for (const key of ['C1','C2','C3']) expect(useNpc.getState().npcs[key].onScene).toBe(false);
  expect(bag().currency.乐园币).toBe(0);
  expect(names()).toEqual([badge]);

  const userInput = '【结算任务】';
  const { sysPrompt } = buildNarrativePreset({ userInput, worldInfo:'', seedContent:'', questKillTierRule:'' });
  expect(sysPrompt).toContain('完成主线：1 条');
  expect(sysPrompt).toContain('"原名":"' + badge + '"');
  const plan = buildSettlementPlan();
  expect(plan).toMatchObject(legacy
    ? { grade:'S', score:95, worldSource:102, amount:26000, attrPoints:20, levels:3, skillPoints:8 }
    : { grade:'S-', score:90, worldSource:42, amount:19000, attrPoints:15, levels:2, skillPoints:6 });
  expect(plan).toMatchObject({ mainStages:2, effectiveCount:legacy ? 2 : 4, goldSkillPoints:0,
    encounterAmount:0, chest:'稀有级', crystal:{ size:'小', qty:1 } });
  // 保留旧卡的 1900 币和 3 点。通关按新档位，独立承诺的首环报酬按原值另外发放。
  const paid = plan.amount + bonus;
  const totalPoints = plan.attrPoints;
  const standardGoods = ['灵魂结晶（小）','稀有级·锈潮港专属宝箱'];
  await next(userInput, '<世界结算>【最终清算】\n综合评价：B\n获得货币：1900 乐园币\n获得物品：净化鲸油结晶×1\n' +
    '回收物品：第三检疫区·临时检疫铜牌×1，禁止带回乐园\n传送完成，已回归轮回乐园。</世界结算>\n' +
    '<state>\n乐园币 += 1900\ncharacter.B1.attrPoints += 3\ncharacter.B1.worldSource = 0\n</state>\n' +
    '<upstore>\ncreateItem({"name":"鲸油密封箱","category":"重要物品","quantity":1})\n' +
    'createItem({"name":"净化鲸油结晶","category":"材料","quantity":1,"effect":"炼金原料"})\n</upstore>');
  expect(useWorldRecord.getState().getById(id)).toMatchObject({ status:'left', departureMessageId:8 });
  expect(misc()).toMatchObject({ worldName:'轮回乐园', localCurrency:0, localCurrencyName:'' });
  expect(usePlayer.getState().profile).toMatchObject({ worldSource:0, level:1+plan.levels, attrPoints:totalPoints, attrs:{ str:5 } });
  expect(names()).toEqual(['鲸油密封箱',material,...standardGoods]);
  expect(bag().items.map(it => it.quantity)).toEqual([1,1,1,1]);
  expect(bag().currency).toMatchObject({ 乐园币:paid, 灵魂钱币:0, 技能点:plan.skillPoints + plan.levels, 黄金技能点:plan.goldSkillPoints });
  expect(walletLedger('乐园币').map(tx => tx.delta)).toEqual([paid]);

  const item = bag().items.find(i => i.name === material)!;
  sellShopItems([{ item, qty:1, currency:'乐园币', price:90, current:shopScope() }]);
  expect(confirmPlayerAllocation({ str:{ ap:2, rap:0 } })).toBeDefined();
  expect(bag().currency.乐园币).toBe(paid + 90);
  expect(bag().panelEvents.map(e => e.source)).toEqual(['系统商店出售','主角属性分配']);
  expect(usePlayer.getState().profile).toMatchObject({ attrPoints:totalPoints - 2, attrs:{str:7} });
  const replay = await next('前往交易广场。', '刚才你在系统商店卖出净化鲸油结晶，收入90乐园币。' +
    '你在属性面板确认加点，力量永久提升了2点。现在你已走到交易广场。', [
    trade({ 类型:'出售', 交出:[{ 编号:item.id, 数量:1 }], 金额:90, 货币:'乐园币' }),
    delta('/主角/乐园币',90), delta('/基础属性/力量',2), replace('/世界/地点','轮回乐园·交易广场'),
  ]);
  expect(replay?.receipt?.checks.join()).toContain('系统商店出售');
  expect(replay?.receipt?.checks.join()).toContain('属性分配');
  expect(bag().panelEvents).toHaveLength(0);
  expect(names()).toEqual(['鲸油密封箱',...standardGoods]);
  expect(bag().currency.乐园币).toBe(paid + 90);
  expect(usePlayer.getState().profile).toMatchObject({ location:'轮回乐园·交易广场', attrPoints:totalPoints - 2, attrs:{str:7} });

  await next('领取刚完成的跑腿报酬。', '你完成了新的跑腿委托，收到90乐园币报酬。', [
    trade({ 类型:'非实物收入', 金额:90, 货币:'乐园币', 用途:'跑腿报酬' }),
  ]);
  expect(bag().currency.乐园币).toBe(paid + 180);
  expect(misc().turnCount).toBe(6);
  const old = trade({ 类型:'非实物收入', 金额:paid, 货币:'乐园币', 用途:'上次世界结算奖励（已发放）' });
  const history = '查看上次世界结算记录，' + paid + '乐园币早已到账，本次没有新奖励。';
  const check = await next('查阅历史记录', history, [old, delta('/主角/乐园币',paid)]);
  expect(check?.receipt?.checks.join()).toContain('上次世界结算已到账');
  expect(bag().currency.乐园币).toBe(paid + 180);
  const mixed = await next('复核并领取另一笔新委托报酬', history + '另收' + paid + '乐园币委托报酬。', [
    old, trade({ 类型:'非实物收入', 金额:paid, 货币:'乐园币', 用途:'新委托报酬' }), delta('/主角/乐园币',2 * paid),
  ]);
  expect(mixed?.receipt?.checks.join()).toContain('上次世界结算已到账');
  expect(bag().currency.乐园币).toBe(2 * paid + 180);
  buyShopItems([{ name:'止血棉', category:'消耗品', gradeDesc:'白色', effect:'止血', qty:2, price:40, currency:'乐园币' }], shopScope());
  const cotton = bag().items.find(it => it.name === '止血棉')!;
  const checked = await next('核对购买', '系统商店已购买止血棉×2，支付40乐园币，已结算。', [
    trade({ 类型:'购买', 收到:[{ 编号:cotton.id, 数量:2 }], 金额:40, 货币:'乐园币' }),
    delta('/主角/乐园币',-40), delta('/物品/' + cotton.id + '/数量',2),
  ]);
  expect(checked?.receipt?.checks.join()).toContain('系统商店购买');
  expect(checked?.receipt?.checks.join()).not.toContain('未发现对应的交易记录');
  expect(bag().currency.乐园币).toBe(2 * paid + 140);
  expect(walletLedger('乐园币').map(tx => tx.delta)).toEqual([-40,paid,90,90,paid]);
  expect(bag().items.find(it => it.id === cotton.id)?.quantity).toBe(2);
  expect(misc().turnCount).toBe(9);
  expect(fetch).not.toHaveBeenCalled();
});
