import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { usePlayer } from '../../store/playerStore';
import { useGame } from '../../store/gameStore';
import { syncPlayerVitalsMax } from '../playerVitals';
import { useMisc } from '../../store/miscStore';
import { useItems } from '../../store/itemStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useLocks, lkPlayerAttr, lkPlayerField } from '../../store/lockStore';
import { useResource } from '../../store/resourceStore';
import { useVariables } from '../../store/variableStore';
import { useVariableMode } from '../../store/variableMode';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { seedItemsIfEmpty, itemCoreReset } from '../ledger/itemCore';
import { mvuGuardOptions } from './guardMode';
import { prepareMvuSettlement, type MvuSource } from './narrative';
import { buildMvuSnapshot } from './snapshot';
import { previewLocalRepair } from './localRepair';
import { repairMvuTurn } from './automaticRepair';
import { row } from './nativePatch';

function restore<T>(store: { getState(): T; setState(value: T, replace: true): void }) {
  const before = store.getState();
  return () => store.setState(before, true);
}
const reset = [restore(useSettings), restore(usePlayer), restore(useMisc), restore(useItems), restore(useCharacters),
  restore(useNpc), restore(useLocks), restore(useResource), restore(useVariables), restore(useGame), restore(useVariableMode)];
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useSettings.setState({ mvuGuardMode: 'native', variableAutoRepair: true });
  useMisc.setState({ worldName: '灰岩', worldTime: '第十日 12:00', localCurrency: 2, localCurrencyName: '铜币', turnCount: 5 });
  usePlayer.getState().setProfile({ level: 9, name: '林远', appearance: '旧衣' });
  useLocks.getState().lock(lkPlayerField('appearance'), '旧衣');
  useLocks.getState().lock(lkPlayerAttr('str'), 5);
  seedItemsIfEmpty(useItems.getState().items);
  seedWalletIfEmpty({ ...useItems.getState().currency });
});
afterEach(() => { reset.forEach(fn => fn()); itemCoreReset(); walletReset(); });
const op = (path: string, value: unknown, op = 'replace') => ({ path, op, value });
const block = (ops: unknown[]) => '<UpdateVariable><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
function run(ops: unknown[], extra: MvuSource = {}, separate = true) {
  const update = block(ops);
  const book = new TurnSettlement(5);
  const text = '你只是询价，没花钱。' + (separate ? '' : update);
  const mvu = prepareMvuSettlement(text, { ...extra, ...(separate ? { update } : {}) }, '', [], mvuGuardOptions(true));
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues).toBeUndefined();
  expect(mvu.native).toBe(true);
  runStateTransaction('原生', () => book.apply(text, 'narrative', { mvu, storyAction: true }));
  return mvu.receipt;
}

it.each([false, true])('原生忽略锁、时间倒退、旧快照、数量和钱包范围，按顺序写入，独立=%s', separate => {
  const saved = buildMvuSnapshot().data;
  useMisc.setState({ localCurrency: 5 });
  const detail = '旧衣\n<state>hp = 7</state>' + '长'.repeat(600);
  const receipt = run([op('/主角/等级', 1), op('/主角/外观', detail), op('/基础属性/力量', 9500),
    op('/世界/时间', '第三日 07:00'), op('/世界/当地货币', -11, 'delta'),
    op('/主角/生命值', 8300), op('/主角/生命值', 900, 'delta'), op('/主角/乐园币', -5)],
  { actionData: saved, prompt: '旧规则', pending: '接口达到输出上限' }, separate);
  expect(receipt).toMatchObject({ checks: [], gaps: [] });
  expect(usePlayer.getState().profile).toMatchObject({ level: 1, appearance: detail, attrs: { str: 9500 } });
  expect(useMisc.getState()).toMatchObject({ localCurrency: -6, worldTime: '第三日 07:00' });
  expect(useGame.getState().player.hp).toBe(9200);
  expect(useItems.getState().currency.乐园币).toBe(-5);
  run([op('/主角/生命值', -100, 'delta'), op('/世界/当地货币', 1, 'delta')]);
  expect(useGame.getState().player.hp).toBe(9100);
  expect(useMisc.getState().localCurrency).toBe(-5);
});
it('原生模式在烟呛生效和到期时立即同步上限，不借到期回蓝，直接指定上限仍可用', () => {
  syncPlayerVitalsMax();
  const max = useGame.getState().player.maxMp;
  useGame.getState().setPlayerField('mp', max);
  run([op('/限时状态/-', { 名称:'烟呛', 时长:'10分钟', 属性加成:{ 智力:-1 } }, 'insert')]);
  const reduced = useGame.getState().player.maxMp;
  expect(reduced).toBeLessThan(max);
  expect(useGame.getState().player.mp).toBe(reduced);
  run([op('/世界/时间', '第十日 12:10')]);
  expect(useGame.getState().player).toMatchObject({ maxMp:max, mp:reduced });
  run([op('/主角/法力上限', 511)]);
  expect(useGame.getState().player.maxMp).toBe(511);
});
it('原生支持任意顶层数据、下划线字段和自定义变量，切换后不污染其他策略', () => {
  run([op('/stat_data/队伍账本', { _计数: 1 }, 'insert'), op('/队伍账本/_计数', 1, 'delta'),
    op('/自定义变量/饥饿', 1, 'insert'), op('/主角档案/_属性点', -19)]);
  run([op('/队伍账本/_计数', 4, 'delta'), op('/自定义变量/饥饿', 3, 'delta')]);
  expect(buildMvuSnapshot().data.队伍账本).toEqual({ _计数: 6 });
  expect(row(buildMvuSnapshot().data.自定义变量).饥饿).toBe(4);
  expect(usePlayer.getState().profile.attrPoints).toBe(-19);
  useSettings.setState({ mvuGuardMode: 'relaxed' });
  expect(buildMvuSnapshot().data.队伍账本).toBeUndefined();
  expect(mvuGuardOptions()).not.toHaveProperty('native', true);
  useSettings.setState({ mvuGuardMode: 'native' });
  run([{ op: 'remove', path: '/队伍账本' }]);
  expect(buildMvuSnapshot().data.队伍账本).toBeUndefined();
});
it('原生不请求自动纠错，格式不可读取时不冒充已写入', async () => {
  const source = { update: '<JSONPatch>[', prompt: '测试' };
  const phase = vi.fn();
  const result = await repairMvuTurn('正文', source, '', [], undefined, new AbortController().signal, () => true, phase);
  expect(phase).not.toHaveBeenCalled();
  expect(result.source).toBe(source);
  const plan = prepareMvuSettlement('正文', source, '', [], mvuGuardOptions());
  expect(plan.plan.pending).toBeTruthy();
  expect(plan.apply).toBeUndefined();
});
it('原生可在最新旧楼无快照时重放收支，先预览，再写入一次', () => {
  const message = { id: 10, role: 'assistant' as const, content: '账本一页。',
    mvu: { pending: '生成期间变量或更新规则已改变', code: block([op('/世界/当地货币', -4, 'delta')]) } };
  const action = previewLocalRepair({ row: message, input: '坐下', turn: 5, ...mvuGuardOptions() });
  expect(useMisc.getState().localCurrency).toBe(2);
  action.commit(message);
  expect(useMisc.getState().localCurrency).toBe(-2);
  expect(() => action.commit(message)).toThrow();
});
it('原生只解释数据，多个块连续处理，无法寻址的条目不妨碍其余变更', () => {
  const update = block([op('/__proto__/坏键', true), op('/主角/攻击', 500)]) + block([op('/主角/攻击', 5, 'delta')]);
  const mvu = prepareMvuSettlement('正文', { update }, '', [], mvuGuardOptions());
  mvu.apply!();
  expect(useGame.getState().player.atk).toBe(505);
  expect(Object.hasOwn(Object.prototype, '坏键')).toBe(false);
  expect(mvu.receipt?.checks).toHaveLength(1);
});
it('连续楼层保留短期记忆和最近用尽的物品编号', () => {
  useItems.setState({ items: [], recentlyDeleted: [] });
  run([op('/NPC/店员', { 姓名: '店员' }, 'insert'), op('/物品/-', { 名称: '纸', 数量: 1 }, 'insert')]);
  const first = useItems.getState().items[0].id;
  run([op('/物品/' + first + '/数量', 0), op('/NPC/C1/记忆/shortTerm/-', { content: '取纸' }, 'insert')]);
  run([op('/物品/-', { 名称: '饼', 数量: 2 }, 'insert'), op('/NPC/C1/_记忆/shortTerm/-', { content: '买饼' }, 'insert')]);
  expect(useItems.getState().items[0].id).not.toBe(first);
  expect(useCharacters.getState().characters.C1.memory?.shortTerm.map(m => m.content)).toEqual(['取纸', '买饼']);
});
it('原生资源、天赋、称号、副职业配方和限时状态均能直接落盘', () => {
  run([op('/能量条/heat', { 名称: '热量', 上限: 2, 当前值: 99 }, 'insert'), op('/天赋/-', { 名称: '洞察' }, 'insert'),
    op('/称号/-', { 名称: '临时' }, 'insert'), op('/限时状态/-', { 名称: '饱腹', 时长: '30分钟' }, 'insert'),
    op('/副职业/厨师', { 档位: '专家' }, 'insert')]);
  run([op('/能量条/heat/当前值', 1, 'delta'), op('/副职业/厨师/配方/-', { 名称: '汤', 基础增量: 123 }, 'insert')]);
  expect(useResource.getState().resources.find(r => r.id === 'heat')?.cur).toBe(100);
  expect(usePlayer.getState().profile.statusEffects[0].name).toBe('饱腹');
  expect(useCharacters.getState().characters.B1).toMatchObject({ traits: [{ name: '洞察' }], titles: [{ name: '临时' }],
    subProfessions: [{ name: '厨师', recipes: [{ name: '汤', progress: 123 }] }] });
});
