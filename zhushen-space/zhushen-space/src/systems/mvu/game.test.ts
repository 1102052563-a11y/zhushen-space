import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useGame } from '../../store/gameStore';
import { usePlayer } from '../../store/playerStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { DEFAULT_VARIABLES, useVariables } from '../../store/variableStore';
import { useLedger } from '../ledger/ledgerStore';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { TurnSettlement } from '../turnSettlement';
import { clearTurnChanges } from '../turnChanges';
import { runStateTransaction } from '../stateTransaction';
import { playerMaxHp, playerMaxEp } from '../playerVitals';
import { buildMvuGameData, planMvuGameChanges } from './game';
import { withMvuBounds } from './limits';

const potion: InventoryItem = {
  id: 'I_B1_1', name: '止血药', category: '消耗品', quantity: 5,
  gradeDesc: '白色', effect: '止血', tags: [], equipped: false, addedAt: 0,
};
const award = { 名称: '雪莲', 类型: '材料', 数量: 2, 效果: '炼药' };
const status = '轻伤:🩸(失血|活动|包扎|战斗)';
function current() {
  return buildMvuGameData().data as {
    主角: Record<string, unknown>; 世界: Record<string, unknown>; 自定义变量: Record<string, unknown>;
    背包: Record<string, Record<string, unknown>>;
    新增物品: Record<string, unknown>[];
  };
}
type View = ReturnType<typeof current>;
function settle(mvu: ReturnType<typeof planMvuGameChanges>) {
  seedItemsIfEmpty(useItems.getState().items);
  seedWalletIfEmpty({ ...useItems.getState().currency });
  runStateTransaction('MVU', () => {
    new TurnSettlement(7).apply('停下休息。<state>乐园币 += 999</state>', 'narrative', {
      mvu: { ...mvu, plan: {} }, deferItemCreate: false,
    });
    // 与 narrative.ts 一致，在同轮装备、限时加成和属性落盘后单独结算血蓝。
    mvu.applyVitals();
  });
}

beforeEach(() => {
  useLedger.getState().clear();
  useItems.setState({
    items: [potion, { ...potion, id: 'I_B1_2', name: '灵石', category: '材料', quantity: 1 },
      { ...potion, id: 'I_B1_3', name: '信物', locked: true }],
    itemTurn: 7, recentlyDeleted: [],
    currency: { 乐园币: 50, 灵魂钱币: 10, 技能点: 0, 黄金技能点: 0 },
  });
  useVariables.setState({ variables: [
    ...DEFAULT_VARIABLES,
    { key: '饥饿', label: '饥饿度', desc: '用餐: 减少\n #测试', type: 'number', min: 0, max: 100, value: 50, showInStatusBar: true },
    { key: '传闻', label: '传闻', type: 'string', value: '山谷', showInStatusBar: false },
    { key: '结盟', label: '结盟', type: 'boolean', value: false, showInStatusBar: false },
    { key: 'hp', label: '同名', type: 'number', value: 0, showInStatusBar: false },
  ] });
  usePlayer.getState().setProfile({ name: '旅者', location: '营地', worldSource: 0, status: '', appearance: '休息' });
  useGame.setState({ player: { ...useGame.getState().player, hp: playerMaxHp(), maxHp: playerMaxHp(),
    mp: playerMaxEp(), maxMp: playerMaxEp(), san: 80, maxSan: 100 } });
  useMisc.setState({ worldName: '雪山', worldTime: '第1天 09:00', localCurrencyName: '铜币', localCurrency: 20 });
  useMisc.getState().setSettings({ enabled: false });
});
afterEach(() => {
  itemCoreReset();
  walletReset();
  clearTurnChanges();
});

describe('MVU 游戏变量', () => {
  it('大背包所有有效物品可读，优先列出点名物品，结算与提示词共用同一批编号', () => {
    const items = Array.from({ length: 105 }, (_, i) => ({ ...potion, id: 'I_' + i, name: '草药' + i }));
    useItems.setState({ items });
    const action = '用掉一份草药101';
    const before = buildMvuGameData(action).data;
    expect(Object.keys(before.背包 as object)).toHaveLength(105);
    const after = structuredClone(before);
    const row = (after.背包 as Record<string, { 数量: number }>).I_101;
    row.数量--;
    const planned = planMvuGameChanges(before, after, action);
    settle(planned);
    expect(useItems.getState().items.find(i => i.id === 'I_101')?.quantity).toBe(potion.quantity - 1);
    expect(useItems.getState().items[0].id).toBe('I_0');
  });

  it('生成可解析规则，仅展示可用变量，快照无变动时不写任何指令', () => {
    const { data, rules } = buildMvuGameData();
    expect(data.自定义变量).toEqual({ 饥饿: 50, 传闻: '山谷', 结盟: false, hp: 0 });
    expect(load(rules)).toMatchObject({ 变量更新规则: { 自定义变量: { 饥饿: {
      type: 'number', check: [expect.stringMatching(/饥饿度.*用餐: 减少.*0 至 100/)],
    } } } });
    expect(planMvuGameChanges(data, structuredClone(data)).commands).toBe('');
    useVariables.setState({ variables: [...DEFAULT_VARIABLES] });
    expect(load(buildMvuGameData().rules)).toMatchObject({ 变量更新规则: { 自定义变量: {} } });
  });

  it('映射不动存档，执行原游戏结算后各项数据正确落地', () => {
    const before = current(), after = structuredClone(before);
    Object.assign(after.主角, { 生命值: playerMaxHp() - 5, 法力值: playerMaxEp() - 2, 理智值: 79,
      乐园币: 70, 灵魂钱币: 9, 世界之源: 2.5, 外观: '蹲下包扎', 状态: status });
    Object.assign(after.世界, { 时间: '第1天 10:30', 地点: '山洞', 当地货币: 17 });
    Object.assign(after.自定义变量, { 饥饿: 47.5, 结盟: true, 传闻: '山洞里有宝藏' });
    after.背包.I_B1_1.数量 = 2;
    after.背包.I_B1_2.数量 = 4;
    after.新增物品.push(award);
    const commands = planMvuGameChanges(before, after);
    expect(current()).toEqual(before);
    settle(commands);
    const now = current();
    expect(now.主角).toEqual(after.主角);
    expect(now.世界).toEqual(after.世界);
    expect(now.自定义变量).toEqual(after.自定义变量);
    expect(now.背包).toMatchObject(after.背包);
    expect(useItems.getState().items).toContainEqual(expect.objectContaining({ name: '雪莲', quantity: 2, category: '材料', effect: '炼药' }));
  });

  it('可耗尽物品、清除状态', () => {
    usePlayer.getState().setProfile({ status });
    const before = current(), after = structuredClone(before);
    after.主角.状态 = '一切正常';
    after.背包.I_B1_1.数量 = 0;
    settle(planMvuGameChanges(before, after));
    expect(current().主角.状态).toBe('一切正常');
    expect(current().背包.I_B1_1).toBeUndefined();
  });

  it('原杂项开关开启也由单个 MVU 更新天气、时间及新世界币种', () => {
    useMisc.setState({ localCurrencyName: '', localCurrency: 0 });
    useMisc.getState().setSettings({ enabled: true });
    const before = current(), world = structuredClone(before);
    Object.assign(world.世界, { 天气: '晴', 时间: '第1天 10:30', 当地货币名: '银币', 当地货币: 20 });
    settle(planMvuGameChanges(before, world));
    expect(current().世界).toEqual(world.世界);
  });

  it('旧视图不能覆盖已发生的变化', () => {
    const before = current();
    useMisc.setState({ localCurrency: 30 });
    expect(() => planMvuGameChanges(before, before)).toThrow('已发生变化');
  });

  it('同一轮可结算多个状态和天气，保留带前导零的文本', () => {
    const before = current(), after = structuredClone(before);
    after.主角.状态 = status + '；冻伤:❄️(失温|||暴雪)';
    after.自定义变量.传闻 = '001';
    after.自定义变量.饥饿 = 0;
    after.世界.时间 = '第2天 01:30';
    after.世界.天气 = '暴雪';
    settle(planMvuGameChanges(before, after));
    expect(current()).toEqual(after);
  });

  it('清除文本、不写入错误类型的变量或重复定义', () => {
    const vars = useVariables.getState().variables;
    useVariables.setState({ variables: [...vars, vars.find(v => v.key === '饥饿')!,
      { key: '坏定义', label: '错误', type: 'string', value: false, showInStatusBar: false },
    ] });
    const before = current(), after = structuredClone(before);
    expect(before.自定义变量).toEqual({ 传闻: '山谷', 结盟: false, hp: 0 });
    after.自定义变量.传闻 = '';
    settle(planMvuGameChanges(before, after));
    expect(current()).toEqual(after);
  });

  it('仅有时刻时也不能倒退，不能用错误日期掩盖有效钟点', () => {
    useMisc.setState({ worldTime: '10:00' });
    const before = current(), after = structuredClone(before);
    after.世界.时间 = '09:30';
    expect(() => planMvuGameChanges(before, after)).toThrow('倒退');
    after.世界.时间 = '2026-13-35 11:10';
    expect(() => planMvuGameChanges(before, after)).toThrow('时间格式');
  });

  it('世界时间在提交前发生变化时，事务连同已写入的其他变化一起回退', () => {
    const before = current(), after = structuredClone(before);
    after.世界.时间 = '第1天 11:00';
    after.主角.理智值 = 50;
    after.主角.乐园币 = 25;
    after.背包.I_B1_2.数量 = 0;
    const commands = planMvuGameChanges(before, after);
    useMisc.setState({ worldTime: '第1天 11:30' });
    expect(() => settle(commands)).toThrow();
    before.世界.时间 = '第1天 11:30';
    expect(current()).toEqual(before);
  });

  it('自动校正生命、法力、货币和自定义数值，保留未格式化的单行状态与按编号改名的物品', () => {
    const before = current(), after = structuredClone(before), notes: string[] = [];
    Object.assign(after.主角, { 生命值: -1, 法力值: playerMaxEp() + 1, 灵魂钱币: 0.5, 世界之源: 1.23, 状态: '轻伤' });
    after.自定义变量.饥饿 = 101;
    after.背包.I_B1_1.名称 = '红药';
    withMvuBounds(notes, () => settle(planMvuGameChanges(before, after)));
    expect(current()).toEqual({ ...after, 主角: { ...after.主角, 生命值: 0, 法力值: playerMaxEp(), 灵魂钱币: 1, 世界之源: 1.2 },
      自定义变量: { ...after.自定义变量, 饥饿: 100 } });
    expect(notes).toEqual(expect.arrayContaining([
      '主角 · 生命值 -1 → 0（下限）', '主角 · 法力值 ' + (playerMaxEp() + 1) + ' → ' + playerMaxEp() + '（上限）',
      '主角 · 灵魂钱币 0.5 → 1（取整）', '主角 · 世界之源 1.23 → 1.2（精度）', '自定义变量 · 饥饿 101 → 100（上限）',
    ]));
  });

  const invalid: [string, (v: View) => unknown][] = [
    ['只读字段', v => v.主角.姓名 = '其他人'],
    ['删除字段', v => delete v.世界.名称],
    ['指令注入', v => v.主角.外观 = '无"></state><state>乐园币 += 50'],
    ['状态含指令', v => v.主角.状态 = '<state>攻击 += 5</state>'],
    ['错误生命值', v => v.主角.生命值 = '负一'],
    ['非有限数', v => v.主角.理智值 = NaN],
    ['法力含单位', v => v.主角.法力值 = '3点'],
    ['货币含公式', v => v.主角.灵魂钱币 = '1/2'],
    ['百分号混入', v => v.主角.世界之源 = '1.23%'],
    ['时间倒退', v => v.世界.时间 = '第1天 08:45'],
    ['错误时间', v => v.世界.时间 = '第2日 25:00'],
    ['丢失原日期', v => v.世界.时间 = '11:30'],
    ['缺少表情', v => v.主角.状态 = '重伤:X(失血|||战斗)'],
    ['作者偏好', v => v.自定义变量.世界观偏好 = '未知'],
    ['非数值变量', v => v.自定义变量.饥饿 = '饱腹'],
    ['变量类型不符', v => v.自定义变量.结盟 = 'false'],
    ['物品锁定', v => v.背包.I_B1_3.数量 = 0],
    ['物品改成已有名称', v => v.背包.I_B1_1.名称 = '灵石'],
    ['重复创建', v => v.新增物品.push(award, award)],
    ['伪装货币', v => v.新增物品.push({ ...award, 名称: '乐园币' })],
    ['伪造装备', v => v.新增物品.push({ ...award, 类型: '装备' })],
    ['多余属性', v => v.新增物品.push({ ...award, 非法字段: 5 })],
    ['注入指令', v => v.新增物品.push({ ...award, 效果: 'consumeItem(1)' })],
  ];
  it.each(invalid)('拒绝整批写入：%s', (_, mutate) => {
    const before = current(), after = structuredClone(before);
    after.主角.乐园币 = 5;
    mutate(after);
    expect(() => planMvuGameChanges(before, after)).toThrow();
    expect(current()).toEqual(before);
  });
});
