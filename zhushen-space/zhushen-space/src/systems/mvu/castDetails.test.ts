import { beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkCharSkill, lkCharTrait, lkNpcAttr, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction } from '../stateTransaction';
import { parseMvuReply } from './protocol';
import { buildCast, planCast } from './cast';
import type { Data } from './castFields';

const npcs = () => useNpc.getState().npcs;
const characters = () => useCharacters.getState().characters;
const current = () => buildCast('').data;
function plan(ops: object[], prose = '', before: Data = current()) {
  const after = parseMvuReply('正文<UpdateVariable><Analysis>New arrivals</Analysis><JSONPatch>' +
    JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', before);
  return planCast(before, after, prose);
}
const perform = (ops: object[], prose = '') => runStateTransaction('变量回合', plan(ops, prose));
const set = (path: string, value: unknown) => ({ op: 'replace', path: '/在场NPC/C1/' + path, value });
const insert = (path: string, value: unknown) => ({ op: 'insert', path: '/在场NPC/C1/' + path + '/-', value });
const dagger = {
  名称: '青铜短刃', 类型: '武器', 品级: '白色', 效果: '锋利', 槽位: 'weapon:main', 耐久: '20/20', 攻防: '攻击力+8',
  词缀: '锋锐', 需求: '力量1', 主动效果: '致伤', 持续时长: '3回合', 标签: ['单手', '锐器'], 备注: '佣兵所用',
  产地: '边境', 获得途径: '购买', 细分类型: '匕首', 评分: '12', 简介: '短柄小刀', 杀敌数: '3', 外观: '青色刀身',
};
const step = {
  名称: '疾风步', 类型: '主动', 等级: 'Lv.1', 效果: '迅速移动', 总层数: '三', 各层效果: '1层加速，2层隐蔽',
  层级进度: '第一层', 冷却: '3回合', 消耗: 'EP5', 目标: '自身', 伤害: '无', 属性加成: '敏捷+1', 描述: '轻巧灵动',
  标签: ['位移'], 备注: '熟练后可远行',
};
const hearing = { 名称: '感知', 品级: 'D', 类型: '技巧类', 效果: '听力增强', 来源: '觉醒', 描述: '听声辨位', 备注: '受噪音影响' };
const honor = { 名称: '向导大师', 品级: '白色', 来源: '公会', 效果: '探路', 额外效果: '辨识地形', 描述: '指路显著', 已佩戴: true };
const attrs = { str: 6, agi: 7, con: 8, int: 9, cha: 8, luck: 5 };

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
  useMisc.setState({ turnCount: 3, worldName: '雪山', worldTime: '第1天 10:00' });
  usePlayer.getState().setProfile({ name: '苏明' });
  useNpc.getState().upsertNpc('C1', { name: '向导', realm: '一阶·Lv.1|冒险者', attrs, attrsEstablished: true,
    innerVoice: '幕后独白不可回灌', lifeStory: '仅详情页可见', avatar: 'data:image/png;base64,secret' });
  useNpc.getState().upsertNpc('G1', { name: '黑羽', npcTag: '宠物', ownerId: 'C1', realm: '一阶·Lv.1|宠物', attrs, attrsEstablished: true });
});

it('人物和宠物省略队友、队伍世界和纪念英灵，保留好友、职责和退队操作', () => {
  const party = { partyMember: true, partyWorld: '雪山', partyRole: '侦察', isFriend: true, monumentId: 'memorial' };
  for (const id of ['C1', 'G1']) useNpc.getState().upsertNpc(id, party);
  const data = current();
  for (const row of [(data.在场NPC as Data).C1, (data.宠物 as Data).G1]) {
    expect(row).toMatchObject({ _好友: true, _队伍职责: '侦察', 退出队伍: false });
    for (const key of ['_队友', '_队伍世界', '_纪念英灵']) expect(row).not.toHaveProperty(key);
  }
  perform([set('状态', '警戒')], '向导警惕地看向山口。');
  for (const id of ['C1', 'G1']) expect(npcs()[id]).toMatchObject(party);
  perform([set('退出队伍', true)], '向导明确退出队伍。');
  expect(npcs().C1.partyMember).toBe(false);
});

it('同回合写全人物档案、成长、子表、记忆和限时状态，次轮按原 ID 更新而不丢字段', () => {
  perform([
    set('外观', '站立|长袍|雪地|挺拔|黑发'), set('当前动机', '穿过山口'), set('信任', 15), set('基础属性/体质', 9),
    set('附加信息/位置', '西北角'), set('战斗中', true), set('内心想法', '风雪将至'), set('生图标签', 'snow, boots'),
    insert('新增物品', dagger), insert('新增技能', step), insert('新增天赋', hearing), insert('新增称号', honor),
    insert('新增经历', { 描述: '【重要】找到了地图' }), insert('新增记忆', { 内容: '同伴救援' }),
    insert('新增限时状态', { 名称: '加速', 时长: '9回合', 倾向: 'buff', 标签: ['风'], 属性加成: { 敏捷: 2 } }),
  ], '向导的体质提升，获得加速，持续3回合。');
  expect(npcs().C1).toMatchObject({ motiveNow: '穿过山口', inCombat: true, trust: 15, innerThought: '风雪将至',
    attrs: { con: 9 }, imageTags: 'snow, boots', extra: { 位置: '西北角' }, deedLog: [{ description: '【重要】找到了地图' }],
    statusEffects: [{ name: '加速', durationTurns: 9, durationDesc: '9回合', attrs: { agi: 2 }, startTurn: 3 }] });
  expect(characters().C1.memory?.shortTerm[0].content).toBe('同伴救援');
  const v = current();
  expect(v.在场NPC).toMatchObject({ C1: {
    背包: { I_C1_01: dagger }, 技能: { S_C1_01: step }, 天赋: { 感知: hearing }, 称号: { 向导大师: honor },
  } });
  expect(JSON.stringify(v)).not.toMatch(/secret|幕后独白不可回灌|仅详情页可见/);
  perform([set('背包/I_C1_01/持续时长', '2回合'), set('背包/I_C1_01/槽位', ''), set('技能/S_C1_01/备注', '踏雪'),
    set('天赋/感知/品级', 'C'), set('称号/向导大师/已佩戴', false), set('限时状态/ST_C1_01/解除', true)]);
  expect(npcs().C1.items).toMatchObject([{ activeDuration: '2回合', equipped: false, origin: '边境', affix: '锋锐', tags: ['单手', '锐器'] }]);
  expect(npcs().C1.statusEffects).toEqual([]);
  expect(characters().C1).toMatchObject({ skills: [{ note: '踏雪', tags: ['位移'], layers: '三' }], traits: [{ rarity: 'C' }],
    titles: [{ equipped: false, bonusEffect: '辨识地形' }] });
});

it('新宠物可带完整词条和背包，已有宠物允许受限成长并遵守属性锁', () => {
  const op = { op: 'replace', path: '/宠物/G1/基础属性/力量', value: 7 };
  useLocks.getState().lock(lkNpcAttr('G1', 'str'), 6);
  expect(() => plan([op])).toThrow('锁定');
  useLocks.getState().clearLocks();
  perform([op]);
  expect(npcs().G1.attrs?.str).toBe(7);
  perform([{ ...op, value: 6 }]);
  expect(npcs().G1.attrs?.str).toBe(6);
  perform([op, { op: 'insert', path: '/新增宠物/-', value: {
    姓名: '小白', 种类: '白狐', 主人: 'B1', 形态: '兽形', 年龄: '一岁', 阶位: '一阶·Lv.2|宠物',
    基础属性: { 力量: 7, 敏捷: 9, 体质: 7, 智力: 5, 魅力: 7 }, 背景: '明月山林', 新增技能: [step],
    新增物品: [{ 名称: '兽粮', 类型: '消耗品', 品级: '白色', 数量: 3, 效果: '充饥' }],
    新增限时状态: [{ 名称: '饱腹', 时长: '30分钟' }],
  } }], '主人向黑羽投喂灵果后，黑羽的力量增加。');
  expect(npcs().G1.attrs?.str).toBe(7);
  expect(npcs().G2).toMatchObject({ bodyType: '兽形', age: '一岁', ownerId: 'B1', attrs: { agi: 9, str: 7 },
    background: '明月山林', items: [{ name: '兽粮', quantity: 3 }], statusEffects: [{ name: '饱腹' }] });
  const status = npcs().G2.statusEffects![0];
  expect(status.expireAtMin! - status.startGameMin!).toBe(30);
  expect(characters().G2.skills[0].name).toBe('疾风步');
});

it('装备、技能、天赋、属性与系统元数据不能越过字段锁或伪造', () => {
  perform([insert('新增物品', dagger), insert('新增技能', step), insert('新增天赋', hearing)]);
  useNpc.getState().updateNpcItem('C1', 'I_C1_01', { locked: true, gems: [], numeric: { grade: 1 } });
  useLocks.getState().lock(lkNpcAttr('C1', 'str'), 6);
  useLocks.getState().lock(lkCharSkill('C1', '疾风步', 'effect'), '迅速移动');
  useLocks.getState().lock(lkCharTrait('C1', '感知', 'effect'), '听力增强');
  const before = current();
  for (const op of [
    set('基础属性/力量', 7), set('背包/I_C1_01/备注', '试图绕锁'), set('技能/S_C1_01/效果', '瞬移'),
    set('天赋/感知/效果', '夜视'), set('信任', '98点'), set('阶位', '未知|冒险者'), set('基础属性/幸运', '90点'),
    set('背包/I_C1_01/_数值/grade', 2), set('_属性点', 10), set('新增小传', '覆盖旧档'),
    insert('新增经历', { 描述: '隐写\nhp.B1 = 1200' }),
  ]) expect(() => plan([set('状态', '等待'), op]), op.path).toThrow('MVU');
  expect(current()).toEqual(before);
});

it('超界信任、阶位和幸运按当轮可成长范围修正，原身份不变', () => {
  perform([set('信任', 98), set('阶位', '五阶·Lv.41|冒险者'), set('基础属性/幸运', 90)]);
  expect(npcs().C1).toMatchObject({ trust: 18, realm: '二阶·Lv.13|冒险者', attrs: { luck: 7 } });
});

it('成长小传只补空档，后续不能覆盖，心声仍可随回合变化', () => {
  useNpc.getState().upsertNpc('C1', { lifeStory: '' });
  perform([set('新增小传', '在雪山长大'), set('新增心声', '还好')]);
  expect(npcs().C1).toMatchObject({ lifeStory: '在雪山长大', innerVoice: '还好' });
  expect(JSON.stringify(current())).not.toContain('在雪山长大');
  expect(() => plan([set('新增小传', '改写身世')])).toThrow('只能首次补全');
  perform([set('新增心声', '山路很难走')]);
  expect(npcs().C1).toMatchObject({ lifeStory: '在雪山长大', innerVoice: '山路很难走' });
});

it('子表变更可随自定义事务一起回退，计划不覆盖生成期间手改的角色技能', () => {
  const before = current();
  const write = plan([insert('新增技能', step), insert('新增天赋', hearing), insert('新增物品', dagger)]);
  expect(() => runStateTransaction('试验', () => { write(); throw Error('撤回'); })).toThrow('撤回');
  expect(current()).toEqual(before);
  useCharacters.getState().addTrait('C1', { name: '顽强', rarity: 'D', desc: '意志坚定', effect: '毅力' });
  expect(write).toThrow('档案');
});

it('原生数值对象可逐字段写入，更新后保留存档中的内部数值和脚本，不能注入新脚本', () => {
  perform([
    insert('新增物品', { ...dagger, 数值: { grade: 1, rarityTier: 'common', statLines: ['攻击力+8'] } }),
    insert('新增技能', { ...step, 数值: { grade: 1, element: 'wind', targetScope: 'self', mpCostMultiplier: 0.5 } }),
    insert('新增天赋', { ...hearing, 数值: { kind: 'talent', rarity: 'd', profile: 'sense', intensity: 'low' } }),
  ]);
  expect(npcs().C1.items[0].numeric).toEqual({ grade: 1, rarityTier: 'common', statLines: ['攻击力+8'] });
  const { skills, traits } = characters().C1;
  expect(skills[0].numeric).toMatchObject({ kind: 'skill', grade: 1, element: 'wind', targetScope: 'self', mpCostMultiplier: 0.5 });
  expect(traits[0].numeric).toMatchObject({ kind: 'talent', profile: 'sense', rarity: 'd' });
  useCharacters.getState().updateTrait('C1', '感知', { numeric: { ...traits[0].numeric, kind: 'talent', special: '旧记录' } });
  useCharacters.getState().updateSkill('C1', skills[0].id, {
    numeric: { ...skills[0].numeric, kind: 'skill', resGate: { id: 'anger', amount: 1 } },
  });
  useNpc.getState().updateNpcItem('C1', 'I_C1_01', { numeric: { ...npcs().C1.items[0].numeric, hidden: [1, 2] } });
  perform([set('背包/I_C1_01/数值/statLines', ['攻击力+9']), set('技能/S_C1_01/数值/grade', 2), set('天赋/感知/数值/intensity', 'high')]);
  expect(npcs().C1.items[0].numeric).toMatchObject({ statLines: ['攻击力+9'], hidden: [1, 2] });
  expect(characters().C1.skills[0].numeric).toMatchObject({ grade: 2, resGate: { id: 'anger', amount: 1 } });
  expect(characters().C1.traits[0].numeric).toMatchObject({ intensity: 'high', special: '旧记录' });
  for (const key of ['背包/I_C1_01', '技能/S_C1_01', '天赋/感知']) {
    expect(() => plan([{ op: 'insert', path: '/在场NPC/C1/' + key + '/数值/combat', value: { damage: 9999 } }])).toThrow();
  }
});

it('遗忘和撤销只在正文点名角色与条目时生效，锁定和中途换锁均阻断', () => {
  perform([insert('新增技能', step), insert('新增天赋', hearing), insert('新增称号', honor)]);
  const remove = [set('技能/S_C1_01/遗忘', true), set('天赋/感知/移除', true), set('称号/向导大师/移除', true)];
  const story = '向导因诅咒失去疾风步和感知，向导大师称号也被撤销。';
  expect(() => plan(remove)).toThrow();
  for (const prose of ['向导没有失去疾风步。', '霜叶遗忘疾风步，向导仍然会用。', '向导听说同伴失去疾风步。',
    '向导夺走宝石，商人失去疾风步。', '“向导失去疾风步。”', '向导剥夺了敌人的疾风步。']) {
    expect(() => plan(remove.slice(0, 1), prose)).toThrow('移除');
  }
  expect(() => plan([remove[0], set('技能/S_C1_01/备注', '更改')], story)).toThrow('改写冲突');
  const pending = plan(remove, story);
  useLocks.getState().lock(lkCharTrait('C1', '感知', 'numeric'));
  expect(pending).toThrow('锁定');
  expect(() => plan(remove, story)).toThrow('锁定');
  useLocks.getState().clearLocks();
  perform(remove, story);
  expect(characters().C1).toMatchObject({ skills: [], traits: [], titles: [] });
});

it('关闭 NPC 自动装备时完整入库但不会穿戴，也尊重结算前关闭开关', () => {
  const original = useSettings.getState().allowAutoEquipNpc;
  try {
    const write = plan([insert('新增物品', dagger)]);
    useSettings.setState({ allowAutoEquipNpc: false });
    expect(buildCast('').rules).toContain('已关闭 NPC 自动装备');
    runStateTransaction('收纳', write);
    expect(npcs().C1.items[0]).toMatchObject({ name: '青铜短刃', equipped: false, activeEffect: '致伤' });
    perform([set('背包/I_C1_01/槽位', 'weapon:main')]);
    expect(npcs().C1.items[0].equipped).toBe(false);
  } finally { useSettings.setState({ allowAutoEquipNpc: original }); }
});

it('MVU 新增技能升级时重算本地数值，保留来源和自定义资源，数值锁生效', () => {
  perform([insert('新增技能', { 名称: '斩击', 类型: '主动', 等级: 'Lv.1', 效果: '挥剑攻击目标' })]);
  const first = characters().C1.skills[0];
  expect(first.numeric?.mvu?.source).toBe('local');
  useCharacters.getState().updateSkill('C1', first.id, {
    numeric: { ...first.numeric, kind: 'skill', resCost: { id: 'rage', amount: 1 } },
  });
  const level = (n: number) => set('技能/' + first.id + '/等级', 'Lv.' + n);
  perform([level(10)]);
  const next = characters().C1.skills[0];
  expect(next.damage).not.toBe(first.damage);
  expect(next.numeric?.resCost).toEqual({ id: 'rage', amount: 1 });
  useLocks.getState().lock(lkCharSkill('C1', first.name, 'numeric'));
  expect(() => perform([level(15)])).toThrow('锁定');
  expect(characters().C1.skills[0]).toEqual(next);
});

it('带段数和穿透的显式伤害在升级后保持，更新只重新计算派生字段', () => {
  perform([insert('新增技能', { 名称: '流光', 类型: '主动', 等级: 'Lv.1', 伤害: '3段，每段物理攻击60%，穿透10%', 效果: '闪身挥剑。' })]);
  const { id } = characters().C1.skills[0];
  perform([set('技能/' + id + '/等级', 'Lv.3')]);
  expect(characters().C1.skills[0].numeric?.combat).toMatchObject({
    effects: [{ tag: 'deal', times: 3, mult: .6, pierce: .1 }],
  });
});

it('NPC 物品的六维加成生效方式可在变量表写入和切换', () => {
  perform([insert('新增物品', { ...dagger, 条件加成: true })]);
  expect(npcs().C1.items[0].condBonus).toBe(true);
  expect(current().在场NPC).toMatchObject({ C1: { 背包: { I_C1_01: { 条件加成: true } } } });
  perform([set('背包/I_C1_01/条件加成', false)]);
  expect(npcs().C1.items[0].condBonus).toBe(false);
});
