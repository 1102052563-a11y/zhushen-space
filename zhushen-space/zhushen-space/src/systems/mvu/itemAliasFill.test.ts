import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkItemField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import { fillMvuLoadout } from './loadoutFill';
import { fillMvuProfiles } from './profileFill';

const settings = useSettings.getState();
const ep = { ...settings.api, apiKey: 'test-key', baseUrl: 'variable', modelId: 'test-model' };
const story = '向导沈姝收紧身上的雪岭巡装，沿山路辨认足迹。';
const armor = {
  名称: '雪岭巡装', 类型: '护甲', 品级: '白色', 数量: 1,
  效果: '穿越雪林时，扎紧身侧的皮带能让夹层贴住胸背，挡住低垂树枝的刮擦。遇到尖锐的岩角仍会被划破。',
};
const items = () => useNpc.getState().npcs.C1.items;
const single = () => fillMvuLoadout('带路', story, 7, new AbortController().signal, () => true, 'C1');
const batch = () => fillMvuProfiles('带路', story, 7, new AbortController().signal, () => true);
function reply(value: object) {
  const patch = [{ op: 'insert', path: '/NPC/C1/新增物品/-', value }];
  const content = '<UpdateVariable><Analysis>补录穿戴</Analysis><JSONPatch>' +
    JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content, api: ep });
}

beforeEach(() => {
  useSettings.setState({ mvuUseSharedApi: false, mvuApi: ep, mvuBreak: { ...settings.mvuBreak, strategy: 'off' }, allowAutoEquipNpc: true });
  useMisc.setState({ turnCount: 2, worldName: '雪山' });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C1', { name: '沈姝', profession: '向导', onScene: true, realm: '一阶·Lv.2|向导' });
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(settings, true);
  useMisc.setState(useMisc.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  useMvuRollFailure.setState({ failure: undefined });
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('单人补录先把护甲归为防具再检查槽位，原分类保存在细分类型', async () => {
  reply({ ...armor, 槽位: 'armor:upper' });
  await expect(single()).resolves.toMatchObject({ count: 1 });
  expect(items()).toMatchObject([{ name: armor.名称, category: '防具', subType: '护甲',
    quantity: 1, equipped: true, equipSlot: 'armor:upper' }]);
});

it('批量补档把护甲计入三件装备，优先保留模型明确给出的细分类型', async () => {
  reply({ ...armor, 细分类型: '夹棉背心' });
  await expect(batch()).resolves.toMatchObject({ loadout: { generated: 1, completed: 1, missing: [] } });
  expect(items()).toHaveLength(3);
  expect(items().find(it => it.name === armor.名称)).toMatchObject({ category: '防具', subType: '夹棉背心', quantity: 1 });
});

it('类型别名不能绕过批量补档的单件限制或单人补录的物品字段锁', async () => {
  reply({ ...armor, 数量: 2 });
  await expect(batch()).rejects.toThrow(/只能添加一件装备/);
  expect(items()).toHaveLength(0);
  useLocks.getState().lock(lkItemField('I_C1_01', 'category'));
  reply(armor);
  await expect(single()).rejects.toThrow(/锁定/);
  expect(items()).toHaveLength(0);
});
