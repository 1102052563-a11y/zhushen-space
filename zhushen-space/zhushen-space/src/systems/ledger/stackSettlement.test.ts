import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { applyItemCommands, type ItemCommand } from '../stateParser';
import { runStateTransaction } from '../stateTransaction';
import { itemCoreQ, itemCoreSnapshot, itemSeed, itemSig, reconcileItems, resetItemMemory } from './itemCore';
import { useLedger } from './ledgerStore';
import { preloadEventCores, reseedEventCores } from './preloadCores';
import { runWatchdogs } from './watchdog';

vi.mock('./coreKv', () => ({
  coreKvGet: async () => null, coreKvPut: async () => {}, coreKvDel: async () => {},
  commitCoreValue: async () => {}, resetEventCoresIdb: async () => {},
}));

const name = '灵魂结晶（小）';
const signature = itemSig(name, '');
const crystal: InventoryItem = { id: 'I_B1_44', name, category: '材料', gradeDesc: '', effect: '原物说明',
  quantity: 1, equipped: false, addedAt: 1, tags: [] };
const create = (label = name, quantity = 1, gradeDesc = ''): ItemCommand => ({
  type: 'createItem', raw: '', data: { name: label, category: '材料', quantity, gradeDesc },
});
const items = () => useItems.getState().items;
const alerts = () => runWatchdogs().find(row => row.domain === '物品')?.violations;

beforeEach(() => {
  resetItemMemory();
  useItems.setState({ items: [{ ...crystal }], personalVault: [], itemTurn: 77 });
});
afterEach(() => {
  resetItemMemory();
  useItems.setState(useItems.getInitialState());
  useLedger.getState().clear();
  localStorage.clear();
});

it('结算堆叠只登记一次增量，同一批重复命令不再发放、记账', () => {
  itemSeed({ [signature]: 1 });
  const results = applyItemCommands([create(), create()], { source: 'narrative', turn: 77 });
  expect(results[1].skipped).toBe(true);
  expect(items()).toMatchObject([{ id: crystal.id, quantity: 2, effect: crystal.effect }]);
  expect(itemCoreQ()).toEqual({ [signature]: 2 });
  expect(itemCoreSnapshot().log.map(row => row.op)).toEqual(['seed', 'create']);
  expect(alerts()).toEqual([]);
});

it('实际沿用旧堆的品级，新物按 addItem 一次入账，二者不混算', () => {
  const prior = { ...crystal, gradeDesc: '蓝色' };
  useItems.setState({ items: [prior] });
  itemSeed({ [itemSig(name, prior.gradeDesc)]: 1 });
  applyItemCommands([create(name, 3), create('桦木', 2)]);
  expect(items()).toMatchObject([{ id: crystal.id, quantity: 4, gradeDesc: '蓝色' }, { name: '桦木', quantity: 2 }]);
  expect(itemCoreQ()).toEqual({ [itemSig(name, '蓝色')]: 4, [itemSig('桦木', '')]: 2 });
});

it('入库后事务撤销时流水和背包一起回退，重试实发一次', () => {
  itemSeed({ [signature]: 1 });
  const before = itemCoreSnapshot();
  expect(() => runStateTransaction('结算', () => {
    applyItemCommands([create()]);
    expect(itemCoreQ()[signature]).toBe(2);
    throw Error('核账失败');
  })).toThrow('核账失败');
  expect(items()[0].quantity).toBe(1);
  expect(itemCoreSnapshot()).toEqual(before);
  runStateTransaction('重试', () => applyItemCommands([create()]));
  expect(items()[0].quantity).toBe(2);
  expect(alerts()).toEqual([]);
});

it.each(['读档', '空账本启动'])('%s 先建立库存基线，首批新建与堆叠均可核对', async mode => {
  useItems.setState({ items: [crystal, { ...crystal, id: 'I_B1_48', name: '留存矿石', quantity: 5 }] });
  if (mode === '读档') {
    itemSeed({ [itemSig('上一存档', '')]: 9 });
    await reseedEventCores();
  } else await preloadEventCores();
  expect(itemCoreQ()).toEqual({ [signature]: 1, [itemSig('留存矿石', '')]: 5 });
  applyItemCommands([create('新材料', 2), create()]);
  expect(itemCoreQ()[signature]).toBe(2);
  expect(alerts()).toEqual([]);
});

it('有账本续玩和正常堆叠都不会抹平已有差额', async () => {
  itemSeed({ [signature]: 3 });
  await preloadEventCores();
  applyItemCommands([create()]);
  expect(reconcileItems(items())).toEqual([{ sig: signature, core: 4, live: 2 }]);
  expect(alerts()).toContain('数量漂移 ' + signature + '：核心 4 / 背包 2');
});
