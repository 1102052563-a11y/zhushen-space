import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { slotAcceptsCategory } from '../equipSlots';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { seedWalletIfEmpty, walletReset } from '../ledger/walletCore';
import { runStateTransaction } from '../stateTransaction';
import { clearTurnChanges } from '../turnChanges';
import { TurnSettlement } from '../turnSettlement';
import { mvuGuardOptions } from './guardMode';
import { isGearPiece } from './loadoutMinimum';
import { prepareMvuSettlement } from './narrative';

const modes = ['relaxed', 'manual', 'native'] as const;
const insert = (path: string, value: object) => ({ op: 'insert', path, value });
const blade = { 名称: '铁匕首', 类型: '武器', 品级: '白色', 效果: '切割药材' };
const pill = { 名称: '止血药', 类型: '消耗品', 品级: '白色', 效果: '止血', 数量: 6 };
const clerk = (物品: object[]) => insert('/NPC/周桐', { 姓名: '周桐', 身份: '药店店员', 物品 });
const npc = (name = '周桐') => Object.values(useNpc.getState().npcs).find(n => n.name === name)!;
const gear = () => npc().items.filter(isGearPiece);

function settle(ops: object[], story = '药店店员周桐在柜台后与你交谈。') {
  const turn = useMisc.getState().turnCount + 1;
  useMisc.setState({ turnCount: turn });
  const update = '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(story, { update }, '', [], mvuGuardOptions());
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues).toBeUndefined();
  runStateTransaction('新人物装备', () => new TurnSettlement(turn).apply(story, 'narrative', { mvu, storyAction: true }));
}

beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useSettings.getState().setMvuContext({ tieredNpcs: true });
  useSettings.setState({ allowAutoEquipNpc: true });
  useMisc.setState({ turnCount: 6, worldName: '灰岩' });
  seedItemsIfEmpty(useItems.getState().items);
  seedWalletIfEmpty({ ...useItems.getState().currency });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useItems.setState(useItems.getInitialState(), true);
  useSettings.setState(useSettings.getInitialState(), true);
  useVariableMode.setState(useVariableMode.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  clearTurnChanges();
  itemCoreReset();
  walletReset();
});

it.each(modes)('%s 新人仅有一组堆叠武器和药品，保留原槽并补到两种装备，旧人及宠物不补', mode => {
  useSettings.setState({ mvuGuardMode: mode });
  useNpc.getState().upsertNpc('C8', { name: '吴明', profession: '村民', onScene: true });
  settle([clerk([{ ...blade, 数量: 3, 槽位: 'weapon:off1' }, pill]),
    insert('/新增宠物/-', { 姓名: '雪团', 主人: 'B1', 种类: '猎犬' })], '猎犬雪团跟着你走进药店，店员周桐招呼你和吴明。');
  expect(npc('吴明').items).toEqual([]);
  expect(npc('雪团').items).toEqual([]);
  expect(npc().items.find(i => i.name === '止血药')).toMatchObject({ quantity: 6, equipped: false });
  expect(gear().find(i => i.name === '铁匕首')).toMatchObject({ quantity: 3, equipSlot: 'weapon:off1' });
  expect(gear()).toHaveLength(2);
  expect(new Set(gear().map(i => i.name)).size).toBe(2);
  expect(new Set(gear().map(i => i.equipSlot)).size).toBe(2);
  expect(gear().every(i => i.equipped && i.equipSlot && slotAcceptsCategory(i.equipSlot, i.category))).toBe(true);
});

it.each(modes)('%s 关闭自动穿戴后，模型与本地补充的装备都只入背包', mode => {
  useSettings.setState({ mvuGuardMode: mode, allowAutoEquipNpc: false });
  settle([clerk([{ ...blade, 槽位: 'weapon:off1' }])]);
  expect(gear()).toHaveLength(2);
  expect(gear().some(i => i.name === '铁匕首')).toBe(true);
  expect(gear().every(i => !i.equipped && !i.equipSlot)).toBe(true);
});

it('原生主要人物同名武器保留两条，另补到三种不同装备，不补技能天赋', () => {
  useSettings.setState({ mvuGuardMode: 'native' });
  settle([insert('/NPC/周桐', { 姓名: '周桐', 身份: '守卫', 物品: [blade, blade] })], '守卫周桐向你走来。');
  expect(gear().filter(i => i.name === '铁匕首')).toHaveLength(2);
  expect(new Set(gear().map(i => i.name)).size).toBe(3);
  const ch = useCharacters.getState().characters[npc().id];
  expect(ch?.skills ?? []).toEqual([]);
  expect(ch?.traits ?? []).toEqual([]);
});

it.each(['交易转移', '消耗'])('%s 一件后转为主要人物，剩余装备保持原样且不重发', method => {
  useSettings.setState({ mvuGuardMode: 'manual', allowAutoEquipNpc: false });
  settle([clerk([blade])]);
  const { id } = npc();
  const kept = gear().find(i => i.name !== blade.名称)!;
  if (method === '交易转移') {
    settle([insert('/新增装备/-', blade), insert('/交易事件/-', { 类型: '转移', 对方: id,
      收到: [{ 编号: '/新增装备/0', 数量: 1 }] })], '周桐把铁匕首交给了你。');
    expect(useItems.getState().items.filter(i => i.name === blade.名称)).toHaveLength(1);
  } else {
    useNpc.getState().consumeNpcItem(id, gear().find(i => i.name === blade.名称)!.id, 1);
  }
  useNpc.getState().upsertNpc(id, { inCombat: true });
  settle([{ op: 'replace', path: '/NPC/' + id + '/状态', value: '正在战斗' }], '周桐加入战斗。');
  expect(gear()).toEqual([kept]);
  expect(useCharacters.getState().characters[id].skills.length).toBeGreaterThan(0);
});
