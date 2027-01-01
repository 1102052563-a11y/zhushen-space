import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canSelectChest, useChest } from '../store/chestStore';
import { useEnhance } from '../store/enhanceStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc, type ArchivedTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useVariableMode } from '../store/variableMode';
import { useWorldRecord } from '../store/worldRecordStore';
import * as api from './apiChat';
import { createChestSession } from './chestSession';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from './ledger/itemCore';
import { useLedger } from './ledger/ledgerStore';
import { seedWalletIfEmpty, walletReset } from './ledger/walletCore';
import { prepareSettlementAccount } from './settlementAccounting';
import { buildSettlementPlan } from './settlementPlan';
import { seedExchangeInput, worldKeysInput } from './settlementIntent';
import { applyItemCommands, parseAllItemCommands } from './stateParser';
import { runStateTransaction } from './stateTransaction';
import { captureTurnValues } from './turnChanges';
import { TurnSettlement } from './turnSettlement';
import { returnFromWorld } from './worldEntry';

const worldName = '烽火渡口';
const task: ArchivedTask = { id:'T_1', name:'护航', kind:'主线', worldName, desc:'守住营地', status:'已完成',
  startTime:'', endTime:'', reward:'', penalty:'', addedAt:10, settledAt:100, rating:'S' };
const input = '【结算任务】';
const card = '<世界结算>【最终清算】\n获得货币：500 乐园币\n综合评价：A</世界结算>';
const bag = () => useItems.getState().items;
const restore = [useMisc, useItems, usePlayer, useSkillTree, useVariableMode, useWorldRecord, useEnhance].map(st => {
  const s = st.getState(); return () => st.setState(s as never,true);
});
beforeEach(() => {
  useMisc.setState({ worldName, worldTier:'一阶', lastWorldSettleAt:1, tasks:[], archivedTasks:[task], turnCount:77 });
  usePlayer.getState().setProfile({name:'行者',tier:'一阶',level:3,worldSource:108,brandLevel:'2',attrPoints:4,realAttrPoints:0});
  useItems.setState({ items:[], personalVault:[], currency:{乐园币:100,灵魂钱币:0,技能点:5,黄金技能点:1} });
  seedWalletIfEmpty({...useItems.getState().currency});
});
afterEach(() => {
  useChest.getState().endSession();
  vi.restoreAllMocks();
  useLedger.getState().clear(); walletReset(); itemCoreReset(); restore.forEach(fn => fn()); localStorage.clear();
});

function prepare(vault = false) {
  const name = buildSettlementPlan().chest + '·' + worldName + '专属宝箱';
  const old: InventoryItem = { name, id:'I_B1_45', category:'重要物品', gradeDesc:'', quantity:1,
    effect:'旧箱', addedAt:123, tags:['宝箱'], equipped:false };
  useItems.setState(vault ? { personalVault:[old] } : { items:[old] });
  seedItemsIfEmpty(bag());
  const account = prepareSettlementAccount(card, [], captureTurnValues(), input);
  const run = (fail = false) => runStateTransaction('结算', () => {
    const book = new TurnSettlement(78);
    useMisc.getState().markWorldSettled();
    book.apply(account.commands,'narrative',{returning:true, playerAction:input, settlementChests:account.settlementChests});
    if (fail) useItems.getState().adjustCurrency('技能点',-1);
    account.verify(captureTurnValues,book.turn);
    returnFromWorld(78,80);
    return book;
  });
  return { old, name, run, boxes: () => bag().filter(it => it.name === name) };
}

it.each(['standard','mvu'] as const)('%s 继承通关旧箱保留，核账失败回滚可重试，复用同一交易不再发奖', mode => {
  useVariableMode.setState({ mode });
  const { old, run, boxes } = prepare();
  expect(() => run(true)).toThrow('核账未通过');
  expect(bag()).toEqual([old]);
  expect(useWorldRecord.getState().exchanges).toEqual([]);
  const book = run();
  const [sheet]=useWorldRecord.getState().exchanges;
  expect(sheet).toMatchObject({world:worldName,turn:78});
  expect(useMisc.getState().worldName).toBe('轮回乐园');
  if (mode === 'standard') book.apply('<upstore>createItem({"name":"烽火渡口专属宝箱","category":"重要物品","quantity":1})</upstore>', 'item-phase');
  expect(bag().filter(item => item.name.endsWith('专属宝箱'))).toHaveLength(2);
  const issued = boxes().find(it => it.id !== old.id)!;
  expect(issued).toMatchObject({category:'重要物品',tags:['宝箱'],quantity:1,acquisition:'世界结算'});
  expect(issued.settlementChestId).toBe('settlement:chest:clear:'+sheet.id);
  expect(useItems.getState().dedupeByName()).toBe(0);
  const paid = useItems.getState().currency;
  expect(() => run()).toThrow();
  expect(useItems.getState().currency).toEqual(paid);
  expect(boxes()).toEqual([old,issued]);
  expect(useWorldRecord.getState().exchanges).toEqual([sheet]);
  expect(reconcileItems(bag())).toEqual([]);
});

it('封存同名箱不影响本次发放，普通模型传入伪造的旅程属性不能绕过判重', () => {
  const { old, name, run, boxes } = prepare(true);
  run();
  const raw = JSON.stringify({ name, category:'重要物品', tags:['宝箱'], quantity:1, acquisition:'奖励', settlementChestId:'另一旅程' });
  const result = applyItemCommands(parseAllItemCommands('<upstore>createItem(' + raw + ')</upstore>'));
  expect(result[0].skipped).toBe(true);
  expect(boxes()).toHaveLength(1);
  expect(useItems.getState().personalVault).toEqual([old]);
});

it.each([
  { action:seedExchangeInput, source:100, increments:[1,0,0,0] },
  { action:worldKeysInput, source:150, increments:[0,3,1,0] },
  { action:input, source:150, increments:[0,0,1,1] },
])('高阶同名库存不拦截本次 $action，重复发奖和模型自填流水仍被拦截', ({action,source,increments}) => {
  usePlayer.getState().setProfile({ tier:'巅峰至强', level:131, brandLevel:'131', worldSource:source });
  useMisc.setState({ worldTier:'巅峰至强' });
  const names = ['世界之种','世界钥匙','通关勋章','世界级宝箱'];
  const old: InventoryItem[] = names.map((name,index) => ({ name, id:'I_B1_' + (40+index),
    category:'重要物品', gradeDesc:'', quantity:2, equipped:false, effect:'旧档说明', tags:[], addedAt:1 }));
  useItems.setState({ items:old });
  seedItemsIfEmpty(bag());
  const account = prepareSettlementAccount(card,[],captureTurnValues(),action);
  const settle = (fail = false) => runStateTransaction('高阶结算', () => {
    useMisc.getState().markWorldSettled();
    new TurnSettlement(78).apply(account.commands,'narrative',{returning:true,playerAction:action,settlementChests:account.settlementChests});
    if (fail) useItems.getState().adjustCurrency('技能点',-1);
    account.verify(captureTurnValues);
    returnFromWorld(78,80);
  });
  expect(() => settle(true)).toThrow('核账未通过');
  expect(bag()).toEqual(old);
  settle();
  const amounts = () => names.map(name=>bag().reduce((n,it)=>n+(it.name===name?it.quantity:0),0));
  expect(amounts()).toEqual(increments.map(n=>n+2));
  const shelves=useWorldRecord.getState().exchanges;
  expect(shelves).toHaveLength(action===seedExchangeInput?0:1);
  if (shelves.length) expect(shelves[0].slots.find(t=>t.id==='medal')?.currency).toBe('通关勋章');
  expect(bag().slice(0,3).map(it=>it.id)).toEqual(old.slice(0,3).map(it=>it.id));
  expect(bag().slice(0,3).every(it=>it.effect==='旧档说明')).toBe(true);
  const after = bag();
  expect(() => settle()).toThrow();
  const spoof = JSON.stringify({name:'世界钥匙',category:'重要物品',quantity:3,settlementStackId:'伪造编号'});
  expect(applyItemCommands(parseAllItemCommands('<upstore>createItem(' + spoof + ')</upstore>'))[0].skipped).toBe(true);
  expect(bag()).toEqual(after);
  expect(reconcileItems(bag())).toEqual([]);
});

it('同名两箱均可选，预览和开箱确认只消耗选中的新编号，重复确认无效', async () => {
  const { old, run, boxes } = prepare();
  run();
  const issued = boxes().find(it => it.id !== old.id)!;
  expect(boxes().every(it => canSelectChest(it,false))).toBe(true);
  const service = useEnhance.getState();
  service.setEnhanceUseSharedApi(false);
  service.setEnhanceApi({baseUrl:'https://example.invalid',apiKey:'test'});
  vi.spyOn(api,'apiChatFallback').mockImplementation(async (_,messages) => {
    const count = Number(messages.at(-1)?.content.match(/输出长度为 (\d+)/)?.[1]);
    return { content: JSON.stringify(Array.from({length:count},(_,i)=>({slot:i+1,name:'战利品'+i,category:'武器'}))),
      api:useEnhance.getState().enhanceApi };
  });
  const picker = useChest.getState();
  picker.setSelectQty(issued.id,1,1);
  expect(picker.startBatch(bag()).ok).toBe(true);
  const batch = createChestSession();
  await batch.runChestOpenPhase();
  expect(boxes()).toEqual([old,issued]);
  expect(batch.confirmChestOpen().ok).toBe(true);
  expect(batch.confirmChestOpen().ok).toBe(false);
  expect(boxes()).toEqual([old]);
  expect(reconcileItems(bag())).toEqual([]);
});
