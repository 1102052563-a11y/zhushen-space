import { beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { buildCast, planCast } from './cast';
import type { Data, Write } from './castFields';
import { normalizeNpcLoadout } from './castLoadout';
import { planCastRows } from './castRows';

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useSettings.setState({ allowAutoEquipNpc: true });
  useNpc.getState().upsertNpc('C1', { name: '行者' });
});

function apply(row: Data) {
  const writes: Write[] = [];
  planCastRows(useNpc.getState().npcs.C1, {}, normalizeNpcLoadout(row), writes, '');
  writes.forEach(write => write());
}
const items = () => useNpc.getState().npcs.C1.items ?? [];

it('只在真正的新增 NPC 入口兼容原卡，补档不能借别名插入装备、技能或天赋', () => {
  const before = buildCast('').data;
  const prose = '林川推门走进酒馆，向你展示自己的短剑。';
  const after = { ...before, 新增NPC: [{
    姓名: '林川', 身份: '剑士', 装备: ['短剑', '战甲', '吊坠', { 名称: '余烬', 类型: '匕首', 部位: '副武器3' }],
    技能: { 轻击: '快速挥剑' }, 天赋: { 剑心: { 品级: 'A', 效果: '不易动摇' } },
  }] };
  expect(() => planCast(before, after, prose, true)).toThrow('MVU');
  expect(useNpc.getState().npcs.C2).toBeUndefined();
  planCast(before, after, prose)();
  const fresh = useNpc.getState().npcs.C2;
  expect(fresh.items?.map(it => it.equipSlot)).toEqual(['weapon:main', 'armor:upper', 'accessory:#1', 'weapon:off3']);
  expect(fresh.items?.[3].subType).toBe('匕首');
  expect(useCharacters.getState().characters.C2).toMatchObject({ skills: [{ name: '轻击' }], traits: [{ name: '剑心' }] });
  expect(items()).toEqual([]);
});

it('改版六槽、物品栏和能力字典进原角色子表，保留结构化效果与词缀，不改输入和无关字段', () => {
  const row = {
    姓名: '行者', 身份: '斥候', 新增经历: [{ 描述: '走过荒原' }],
    装备: {
      武器: { 名称: '霜刃', 品质: 3, 评分: 55, 攻击力: 7, 特效: '发光', 效果: '寒冷', 描述: '北地短刀',
        词缀: [{ 名称: '霜冻', 效果: '减速' }, '锋锐'] },
      头部: '紫色头冠', 防具: { 名称: '战甲', 防御: 12, 词缀: { 守护: '格挡' } },
      鞋子: '轻靴', 饰品1: '护符', 饰品2: '金戒',
    },
    物品栏: { item_02: { 名称: '伤药', 类型: '消耗品', 数量: 3, 词缀: [], 描述: '止血' } },
    技能: { 影步: { 等级: 3, 类型: '主动', 品级: 'B', 来源: '导师', 效果: { 位移: '三步', 附加: { 隐蔽: 2 } },
      描述: '穿过暗处', 消耗: '5 EP', 持续时间: '两秒' }, 藏身: '减弱气息' },
    天赋: { 夜视: { 等级: 2, 品质: 4, 属性加成: '感知+1', 来源: '觉醒', 效果: {}, 描述: '能看清暗处' } },
    称号: { 名称: '向导', 品质: '绿色', 已佩戴: true, 效果: { 识路: '不会迷路' } },
  };
  const original = structuredClone(row);
  const result = normalizeNpcLoadout(row);
  expect(result).toMatchObject({ 姓名: row.姓名, 身份: row.身份, 新增经历: row.新增经历 });
  expect(result).not.toHaveProperty('装备');
  expect(normalizeNpcLoadout(result)).toEqual(result);
  expect(row).toEqual(original);
  apply(row);
  expect(items().map(i => i.equipSlot)).toEqual(['weapon:main', 'armor:head', 'armor:upper', 'armor:feet',
    'accessory:#1', 'accessory:#2', undefined]);
  expect(items()[0]).toMatchObject({ category: '武器', gradeDesc: '蓝色', score: '55', combatStat: '攻击力+7',
    effect: '寒冷；发光', intro: '北地短刀', affix: expect.stringContaining('霜冻') });
  expect(items()[2]).toMatchObject({ category: '防具', combatStat: '防御力+12', affix: '【守护】格挡' });
  expect(items()[6]).toMatchObject({ name: '伤药', quantity: 3, equipped: false, effect: '止血' });
  expect(useCharacters.getState().characters.C1).toMatchObject({
    skills: [{ name: '影步', level: 'Lv.3', skillType: '主动', rarity: '稀有', effect: '【位移】三步；【附加】【隐蔽】2',
      note: '来源：导师；持续时间：两秒' }, { name: '藏身', effect: '减弱气息' }],
    traits: [{ name: '夜视', rarity: 'A', level: 'Lv.2', source: '觉醒', attrBonus: '感知+1', effect: '能看清暗处' }],
    titles: [{ name: '向导', rarity: '绿色', equipped: true, effect: '【识路】不会迷路' }],
  });
});

it('原版装备槽与多副武器、多饰品不相互覆盖，空位不产生假物品', () => {
  apply({ 装备: {
    主武器: '长剑', 副武器: ['短剑', '匕首', '飞刀'], 头部: '雪帽', 上装: '皮衣', 下装: '皮裤',
    手部: '护手', 肩部: '护肩', 鞋子: '皮靴', 戒指1: '玉戒', 戒指2: '木戒', 项链: '吊坠',
    腰带: '束带', 额外饰品: ['印章', '腰佩', '耳环'], 内衬: '未装备', 手臂: {}, 载具: '',
  } });
  expect(items().map(i => i.equipSlot)).toEqual(['weapon:main', 'weapon:off1', 'weapon:off2', 'weapon:off3',
    'armor:head', 'armor:upper', 'armor:lower', 'armor:hands', 'armor:shoulder', 'armor:feet', 'accessory:#1',
    'accessory:#2', 'accessory:#3', 'armor:belt', 'accessory:#4', 'accessory:#5', 'accessory:#6']);
});

it('新增装备及技能、天赋、称号数组与原生新增合并，自动装备关时只入本人背包', () => {
  useSettings.setState({ allowAutoEquipNpc: false });
  apply({
    新增物品: [{ 名称: '铁矿', 品级: '白色', 类型: '材料', 效果: '冶炼' }],
    新增装备: [{ 名称: '银弓', 部位: '副武器２', 品级: 3 }, { 名称: '风铃', 类型: '饰品', 槽位: '饰品 6' }],
    背包: ['绿果'], 技能: [{ 名称: '弓术', 等级: 'Lv.MAX', 品质: 4, 描述: '精准射击' }],
    天赋: [{ 名称: '鹰眼', 品质: 'S', 效果: '远视' }], 称号库: ['猎人'],
  });
  expect(items().map(i => i.name)).toEqual(['铁矿', '银弓', '风铃', '绿果']);
  expect(items().every(i => !i.equipped)).toBe(true);
  expect(useCharacters.getState().characters.C1).toMatchObject({
    skills: [{ name: '弓术', level: 'Lv.EX', rarity: '史诗' }], traits: [{ name: '鹰眼' }], titles: [{ name: '猎人' }],
  });
});

it('槽位冲突仅入库，数量和等级按上下限修正，数字等级统一为 Lv.', () => {
  apply({ 装备: { 主武器: { 名称: '战盔', 类型: '防具' } }, 物品栏: [{ 名称: '雨衣', 数量: 0 }],
    技能: { 击退: { 等级: -1, 描述: '震退' } }, 新增技能: [{ 名称: '疾步', 等级: 2, 类型: '主动', 效果: '加速' }] });
  expect(items()).toMatchObject([{ name: '战盔', equipped: false, category: '防具' }, { name: '雨衣', quantity: 1 }]);
  expect(useCharacters.getState().characters.C1.skills).toMatchObject([
    { name: '疾步', level: 'Lv.2' }, { name: '击退', level: 'Lv.1' },
  ]);
});

it('同槽装备与相互矛盾的部位保留在背包，不能顶替已选择装备', () => {
  apply({ 装备: { 武器: '刀', 主武器: '剑' } });
  expect(items()).toMatchObject([{ name: '刀', equipSlot: 'weapon:main' }, { name: '剑', equipped: false }]);
  apply({ 装备: { 主武器: { 名称: '铁剑', 部位: '副手' } } });
  expect(items()[2]).toMatchObject({ name: '铁剑', equipped: false });
  expect(items()[0]).toMatchObject({ name: '刀', equipSlot: 'weapon:main' });
});

it('错误字段和歧义不静默吞掉，原生新增数组继续按原规则校验', () => {
  for (const row of [
    { 装备: { 头部: { 名称: '空', 评分: 8 } } }, { 装备: { 副武器4: '弯刀' } },
    { 装备: { 饰品7: { 名称: '玉佩', 类型: '饰品' } } },
    { 装备: { 武器: '银刀' }, 背包: ['银刀'] }, { 背包: ['乐园币'] }, { 物品栏: [{ 名称: '雨衣', 数量: '2件' }] },
    { 技能: { 斩击: {} } }, { 技能: { 击退: { 等级: '未知', 描述: '震退' } } },
    { 天赋: { 感知: { 效果: '洞察', 隐藏属性: 99 } } }, { 技能: [{ 名称: '飞跃', 效果: { 一: '<bad>' } }] },
    { 技能: [{ 名称: '夜·行', 描述: '隐匿' }], 新增技能: [{ 名称: '夜行', 等级: 'Lv.1', 类型: '被动', 效果: '隐匿' }] },
    { 新增物品: [{ 名称: '弓', 品质: 1, 类型: '武器', 效果: '射击' }], 背包: ['箭'] },
    { 新增技能: [{ 名称: '疾步', 等级: {}, 类型: '主动', 效果: '加速' }] }, { 新增天赋: [{ 名称: '鹰眼', 效果: '远视' }] },
  ]) expect(() => apply(row), JSON.stringify(row)).toThrow('MVU');
  expect(items()).toEqual([]);
  expect(useCharacters.getState().characters).toEqual({});
});
