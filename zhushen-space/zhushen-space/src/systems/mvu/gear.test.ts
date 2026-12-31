import { beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useCharacters, type Skill } from '../../store/characterStore';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useSettings } from '../../store/settingsStore';
import { lkCharSkill, lkItemField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction } from '../stateTransaction';
import { isBrokenDurability } from './itemLifecycle';
import { buildGear, planGear } from './gear';
import { withRelaxedMvu } from './relaxed';
import { withMvuBounds } from './limits';
import { parseMvuReply } from './protocol';

type Row = Record<string, unknown>;
type View = {
  装备: Record<string, Row>; 新增装备: Row[];
  技能: Record<string, Row>; 新增技能: Row[];
};
const current = (input = '') => buildGear(input).data as View;
const sword: InventoryItem = {
  id: 'I_B1_01', name: '旧剑', category: '武器', gradeDesc: '白色', effect: '锋利', quantity: 1, equipped: true,
  equipSlot: 'weapon:main', tags: [], addedAt: 10, durability: '10/10', enhanceLevel: 2, gems: [], image: '私人图片',
};
const skill: Skill = {
  id: 'S_B1_01', name: '格挡', level: '入门·Lv.2', rarity: '精良', effect: '挡刀', desc: '防御',
  skillType: '主动', addedAt: 10, numeric: { kind: 'skill', resCost: { id: 'rage', amount: 5 } },
};
const weapon = { 名称: '青剑', 类型: '武器', 品级: '白色', 效果: '穿刺', 槽位: 'weapon:main' };
const step = { 名称: '疾风步', 类型: '主动', 等级: 'Lv.1', 效果: '快速移动' };
const bag = () => useItems.getState().items;
const learned = () => useCharacters.getState().characters.B1.skills;
const reply = (ops: unknown[]) => '<UpdateVariable><Analysis>Gained items.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

beforeEach(() => {
  useLocks.getState().clearLocks();
  useSettings.setState({ allowAutoEquip: true });
  useMisc.setState({ localCurrencyName: '铜币' });
  usePlayer.getState().setProfile({ name: '主角', tier: '一阶', level: 1 });
  useItems.setState({
    recentlyDeleted: [],
    items: [
      { ...sword },
      { ...sword, id: 'I_B1_02', name: '副剑', equipped: false, equipSlot: undefined },
      { ...sword, id: 'I_B1_03', name: '项链', category: '饰品', locked: true, equipSlot: 'accessory:#1' },
      { ...sword, id: 'I_B1_04', name: '神行卷轴', category: '消耗品', effect: '捏碎后学会【神行】', equipped: false },
    ],
  });
  useCharacters.setState({ characters: { B1: { id: 'B1', skills: [{ ...skill }], traits: [] } } });
});

describe('MVU 主角装备与技能', () => {
  it('成交时先卸下再转出，旧物不可回收，同槽可在本次结算内换新', () => {
    const before = current(), next = structuredClone(before);
    Object.assign(next.装备[sword.id], { 槽位: '', 数量: 0 });
    next.装备.I_B1_02.槽位 = 'weapon:main';
    const text = '你卖掉旧剑，换上副剑。';
    expect(() => planGear(before, next, text)).toThrow('需要');
    const apply = planGear(before, next, text, [], new Set([sword.id]));
    expect(current()).toEqual(before);
    runStateTransaction('成交', apply);
    expect(bag().some(it => it.id === sword.id)).toBe(false);
    expect(useItems.getState().recentlyDeleted).toEqual([]);
    expect(bag().find(it => it.id === 'I_B1_02')).toMatchObject({ equipped: true, equipSlot: 'weapon:main' });
  });

  it('消耗装备自动卸下，仅使用、消耗耐久和消耗其他物品不移除装备', () => {
    const before = current(), next = structuredClone(before);
    next.装备[sword.id].数量 = 0;
    const consume = planGear(before, next, '你分解了旧剑。');
    for (const text of ['', '使用旧剑攻击。', '旧剑消耗耐久。', '分解了副剑，旧剑仍在。', '旧剑尚未报废。',
      '差点损毁旧剑。', '想要分解旧剑。', '旧剑破损，无法使用。', '你握紧旧剑，消耗了铁矿。']) {
      expect(() => planGear(before, next, text)).toThrow();
    }
    useSettings.setState({ allowAutoEquip: false });
    consume();
    expect(bag().some(item => item.id === sword.id)).toBe(false);
    expect(useItems.getState().recentlyDeleted[0]).toMatchObject({ id: sword.id, equipped: false, deleteKind: 'used' });
  });

  it('破损自动卸回背包，修好前拒绝穿戴，也不能借换装增加耐久上限', () => {
    const before = current(), damaged = structuredClone(before);
    damaged.装备[sword.id].耐久 = '0/10';
    planGear(before, damaged, '旧剑耐久归零。')();
    expect(bag()[0]).toMatchObject({ ...sword, durability: '0/10', equipped: false, equipSlot: undefined });
    expect(useItems.getState().recentlyDeleted).toEqual([]);
    const broken = current(), repaired = structuredClone(broken);
    expect(broken.装备[sword.id]._破损).toBe(true);
    repaired.装备[sword.id].槽位 = 'weapon:main';
    expect(() => planGear(broken, repaired)).toThrow('修复');
    repaired.装备[sword.id].耐久 = '20/20';
    const repairs: string[] = [];
    const capped = withMvuBounds(repairs, () => planGear(broken, repaired, '修复了旧剑。'));
    expect(repairs).toContain('既有物品耐久上限 20 → 10（上限）');
    expect(() => runStateTransaction('检查耐久', () => {
      capped();
      expect(bag()[0]).toMatchObject({ durability: '10/10', equipped: true });
      throw Error('复原');
    })).toThrow('复原');
    repaired.装备[sword.id].耐久 = '8/10';
    for (const text of ['旧剑仍然破损。', '旧剑未修复。', '修理副剑，旧剑留在包里。']) {
      expect(() => planGear(broken, repaired, text)).toThrow('修复');
    }
    planGear(broken, repaired, '工匠修复了旧剑，你重新佩上。')();
    expect(bag()[0]).toMatchObject({ ...sword, durability: '8/10' });
    expect(current().装备[sword.id]._破损).toBeUndefined();
  });

  it('已损毁或报废且明确归零才转入最近删除，保留本体与词条', () => {
    const before = current(), next = structuredClone(before);
    Object.assign(next.装备[sword.id], { 数量: 0, 耐久: '0/10' });
    expect(() => planGear(before, next, '旧剑耐久归零。')).toThrow();
    planGear(before, next, '旧剑在爆炸中彻底损毁。')();
    expect(bag().some(it => it.id === sword.id)).toBe(false);
    expect(useItems.getState().recentlyDeleted[0]).toMatchObject({
      id: sword.id, deleteKind: 'broken', durability: '0/10', equipped: false, effect: sword.effect,
    });
  });

  it('正文仅用简称时按明确编号核销，不要求照抄装备完整名称', () => {
    useItems.getState().updateItem(sword.id, { name: '赤铜制式旧剑·残损版' });
    const before = current(), next = structuredClone(before);
    next.装备[sword.id].数量 = 0;
    planGear(before, next, '铁匠分解了那把旧剑，交还剑柄。')();
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: sword.id, equipped: false, deleteKind: 'used' }]);
    expect(bag().some(it => it.id === sword.id)).toBe(false);
  });

  it.each(['equipSlot', 'equipped', 'effect', 'quantity'])('成交凭据不能绕过 %s 字段锁或整件锁', field => {
    const before = current(), next = structuredClone(before);
    const sale = new Set([sword.id]);
    Object.assign(next.装备[sword.id], { 数量: 0, 槽位: '' });
    const apply = planGear(before, next, '', [], sale);
    useLocks.getState().lock(lkItemField(sword.id, field));
    expect(() => apply()).toThrow('锁定');
    expect(bag()[0]).toEqual(sword);
    const locked = current(), after = structuredClone(locked);
    Object.assign(after.装备.I_B1_03, { 数量: 0, 槽位: '' });
    expect(() => planGear(locked, after, '', [], new Set(['I_B1_03']))).toThrow('锁定');
  });

  it('不能用归零卸下锁定槽位、换上破损装备或同时把损毁装备改穿其他槽位', () => {
    useLocks.getState().lock(lkItemField(sword.id, 'equipSlot'));
    const before = current(), next = structuredClone(before);
    next.装备[sword.id].耐久 = '0/10';
    expect(() => planGear(before, next, '旧剑破损。')).toThrow('槽位已锁定');
    useLocks.getState().clearLocks();
    const unlocked = current(), changed = structuredClone(unlocked);
    changed.新增装备.push({ ...weapon, 耐久: '0/10' });
    expect(() => planGear(unlocked, changed)).toThrow('破损');
    changed.新增装备.length = 0;
    Object.assign(changed.装备[sword.id], { 数量: 0, 槽位: 'weapon:off2' });
    expect(() => planGear(unlocked, changed, '旧剑已损毁。')).toThrow('换装');
    expect(bag()[0]).toEqual(sword);
  });

  it('识别数字型和旧档破损耐久，未记录耐久不限制使用', () => {
    for (const value of ['0/10', '0 ／ 10', '0', '已报废', '损毁', '破损']) expect(isBrokenDurability(value)).toBe(true);
    for (const value of [undefined, '', '10/10', '30/100', '无限']) expect(isBrokenDurability(value)).toBe(false);
  });

  it('解析 YAML 子段，按 ID 结算且保留未开放的装备和技能字段', () => {
    const before = current();
    expect(load('变量更新规则:\n' + buildGear('').rules)).toMatchObject({
      变量更新规则: { 装备: { type: 'object', check: expect.arrayContaining([expect.stringContaining('/装备/-')]) },
        技能: { type: 'object', check: expect.arrayContaining([expect.stringContaining('/技能/-')]) } },
    });
    expect(Object.keys(before.装备)).toEqual(['I_B1_01', 'I_B1_02', 'I_B1_03']);
    expect(JSON.stringify(before)).not.toContain('私人图片');
    expect(before.技能.S_B1_01._数值).toMatchObject({ resCost: { id: 'rage', amount: 5 } });
    expect(before.装备.I_B1_01).toMatchObject({ _有图片: true, _强化等级: 2, _嵌入宝石: [] });
    const after = parseMvuReply(reply([
      { op: 'replace', path: '/装备/I_B1_01/耐久', value: '6/10' },
      { op: 'replace', path: '/装备/I_B1_01/词缀', value: '轻盈' },
      { op: 'replace', path: '/技能/S_B1_01/等级', value: '入门·Lv.3' },
      { op: 'replace', path: '/技能/S_B1_01/品级', value: '稀有' },
      { op: 'replace', path: '/技能/S_B1_01/消耗', value: '3点' },
      { op: 'insert', path: '/新增装备/-', value: { ...weapon, 耐久: '20/20', 攻防: '攻击10-12', 产地: '山谷', 需求: '力量1' } },
      { op: 'insert', path: '/新增技能/-', value: { ...step, 冷却: '1回合', 目标: '自身' } },
    ]), before);
    const apply = planGear(before, after);
    expect(current()).toEqual(before);
    (after.新增技能 as Row[])[0].名称 = '篡改';
    runStateTransaction('MVU', apply);
    expect(bag()[0]).toMatchObject({ ...sword, equipped: false, equipSlot: undefined, durability: '6/10', affix: '轻盈' });
    expect(bag()[4]).toMatchObject({ id: 'I_B1_05', name: '青剑', quantity: 1, equipped: true, equipSlot: 'weapon:main',
      combatStat: '攻击10-12', durability: '20/20', origin: '山谷', requirement: '力量1' });
    expect(learned()[0]).toMatchObject({ ...skill, level: '入门·Lv.3', rarity: '稀有', cost: '3点' });
    expect(learned()[1]).toMatchObject({ id: 'S_B1_02', name: '疾风步', cooldown: '1回合', target: '自身', level: 'Lv.1' });
    expect(() => apply()).toThrow();
  });

  it('穿戴、换槽和卸下按规范槽生效，同名已有物品按编号区分', () => {
    useItems.getState().updateItem('I_B1_02', { name: '旧剑' });
    const before = current(), next = structuredClone(before);
    next.装备.I_B1_01.槽位 = 'weapon:off2';
    next.装备.I_B1_02.槽位 = 'weapon:main';
    planGear(before, next)();
    next.装备.I_B1_02.已装备 = true;
    expect(current()).toEqual(next);
    const last = structuredClone(next);
    last.装备.I_B1_01.槽位 = '';
    planGear(next, last)();
    expect(bag()[0].equipped).toBe(false);
    expect(bag()[1].equipSlot).toBe('weapon:main');
  });

  it('新增和修改装备、分层技能时保留全部生成词条', () => {
    const before = current(), next = structuredClone(before);
    const swordDetail = { ...weapon, 备注: '需要磨砺', 细分类型: '短剑', 标签: ['攻击', '利器'], 获得途径: '赠予',
      词缀: '锋利'.repeat(150), 主动效果: '斩击', 持续时长: '5回合', 条件加成: true,
      杀敌数: '3', 简介: '初学者', 外观: '锋利的剑刃', 需求: '力量1', 产地: '山谷' };
    const skillDetail = { ...step, 标签: ['位移'], 备注: '激活后可移动', 总层数: '5', 各层效果: '加速'.repeat(150), 层级进度: '1/5' };
    next.新增装备.push(swordDetail);
    next.新增技能.push(skillDetail);
    planGear(before, next)();
    const gained = current(), later = structuredClone(gained);
    expect(gained.装备.I_B1_05).toMatchObject(swordDetail);
    expect(gained.技能.S_B1_02).toMatchObject(skillDetail);
    Object.assign(later.装备.I_B1_05, { 杀敌数: '4', 主动效果: '击破', 条件加成: false, 标签: ['进阶'] });
    Object.assign(later.技能.S_B1_02, { 总层数: '6', 各层效果: '迅捷', 层级进度: '2/6', 备注: '进阶形态', 标签: ['急速'] });
    planGear(gained, later)();
    expect(current()).toEqual(later);
  });

  it('遗忘须有同句证据且玩家未锁定，不能误删其他技能', () => {
    const before = current(), next = structuredClone(before);
    next.技能.S_B1_01.遗忘 = true;
    expect(() => planGear(before, next, '你没有遗忘格挡。')).toThrow();
    expect(() => planGear(before, next, '你遗忘了别的能力。你擅长格挡。')).toThrow();
    const apply = planGear(before, next, '你遗忘了格挡。');
    useLocks.getState().lock(lkCharSkill('B1', skill.name, 'effect'));
    expect(() => apply()).toThrow('锁定');
    useLocks.setState({ locks: {} });
    apply();
    expect(learned()).toEqual([]);
  });

  it('角色库按名称和编号移除技能，归一化同名时不能连带删除另一条', () => {
    useCharacters.getState().addSkill('B1', { ...skill, id: 'S_B1_02', name: 'S·B1·01' });
    const before = current(), next = structuredClone(before);
    next.技能.S_B1_01.遗忘 = true;
    expect(() => planGear(before, next, '你遗忘了格挡。')).toThrow('编号不唯一');
    expect(learned()).toHaveLength(2);
  });

  it('明确的等级损失保留原技能编号、品级、资源绑定，负数不默认为降级', () => {
    const before = current(), next = structuredClone(before);
    next.技能.S_B1_01.等级 = 'Lv.-2';
    expect(() => planGear(before, next, '格挡升级了。')).toThrow('原等级');
    next.技能.S_B1_01.等级 = 'Lv.1';
    planGear(before, next, '格挡降至一级。')();
    expect(learned()).toEqual([{ ...skill, level: 'Lv.1' }]);
  });

  it('技能数值允许更新原生词条，保留资源绑定与自定义扩展，禁止脚本', () => {
    const numeric = { kind: 'skill' as const, grade: 2, rarityTier: 'xuan', element: 'fire',
      activeProfile: '直接伤害', cooldownProfile: '短', targetMode: '单体', targetScope: '敌方',
      maxTargets: 1, mpCostMultiplier: 1, summonProfile: { count: 2, extra: 3 }, ...{ resCost: { id: 'rage', amount: 5 } } };
    useCharacters.getState().updateSkill('B1', skill.id, { numeric });
    const before = current();
    const next = parseMvuReply(reply([
      { op: 'replace', path: '/技能/S_B1_01/数值/maxTargets', value: 2 },
      { op: 'replace', path: '/技能/S_B1_01/数值/summonProfile/count', value: 3 },
      { op: 'insert', path: '/新增技能/-', value: { ...step, 数值: { grade: 2, element: 'wind' } } },
    ]), before);
    planGear(before, next)();
    expect(learned()[0].numeric).toEqual({ ...numeric, maxTargets: 2, summonProfile: { count: 3, extra: 3 } });
    expect(learned()[1].numeric).toMatchObject({ kind: 'skill', grade: 2, element: 'wind',
      mvu: { profile: '位移', scope: 'field' }, combat: { effects: [] } });
    const previous = current(), corrected = structuredClone(previous), repairs: string[] = [];
    Object.assign(corrected.技能.S_B1_01.数值 as Row, { grade: 5, mpCostMultiplier: -1, maxTargets: 0 });
    withMvuBounds(repairs, () => planGear(previous, corrected)());
    expect(learned()[0].numeric).toEqual({ ...numeric, grade: 4, mpCostMultiplier: 0, maxTargets: 1, summonProfile: { count: 3, extra: 3 } });
    expect(repairs).toEqual(expect.arrayContaining(['技能数值品级 5 → 4（上限）', '技能消耗倍率 -1 → 0（下限）', '技能目标数 0 → 1（下限）']));
    for (const invalid of [{ grade: 1 }, { grade: '稀有' }, { mpCostMultiplier: '0.5倍' }, { resCost: {} }, { combat: {} }, { maxTargets: '多人' }]) {
      const currentState = current(), after = structuredClone(currentState);
      Object.assign(after.技能.S_B1_01.数值 as Row, invalid);
      expect(() => planGear(currentState, after)).toThrow();
    }
  });

  it('技能品级同时遵守面板和原字段锁定键', () => {
    for (const field of ['grade', 'rarity']) {
      useLocks.setState({ locks: {} });
      useLocks.getState().lock(lkCharSkill('B1', skill.name, field));
      const currentState = current(), after = structuredClone(currentState);
      expect(currentState.技能.S_B1_01.锁定字段).toBe('品级');
      after.技能.S_B1_01.品级 = '稀有';
      expect(() => planGear(currentState, after)).toThrow('锁定');
    }
  });

  it('关闭自动装备时可新建入包，不可自动穿戴', () => {
    useSettings.setState({ allowAutoEquip: false });
    const before = current(), next = structuredClone(before);
    expect(buildGear('').rules).toContain('自动装备关闭');
    next.新增装备.push(weapon);
    expect(() => planGear(before, next)).toThrow('自动装备已关闭');
    next.新增装备[0] = { ...weapon, 槽位: '' };
    planGear(before, next)();
    expect(bag()[4]).toMatchObject({ name: '青剑', equipped: false });
  });

  it('玩家钉住的装备和技能字段对模型可见，保护只作用于被钉住的字段', () => {
    useLocks.getState().lock(lkItemField(sword.id, 'effect'), sword.effect);
    useLocks.getState().lock(lkCharSkill('B1', skill.name, 'level'), skill.level);
    const before = current(), item = structuredClone(before), ability = structuredClone(before);
    expect(before.装备.I_B1_01.锁定字段).toBe('效果');
    expect(before.技能.S_B1_01.锁定字段).toBe('等级');
    item.装备.I_B1_01.效果 = '锋锐';
    ability.技能.S_B1_01.等级 = 'Lv.3';
    expect(() => planGear(before, item)).toThrow('装备字段已锁定');
    expect(() => planGear(before, ability)).toThrow('技能字段已锁定');
    const next = structuredClone(before);
    next.装备.I_B1_01.耐久 = '5/10';
    next.技能.S_B1_01.效果 = '反击';
    planGear(before, next)();
    expect(current()).toEqual(next);
  });

  it('结算前关闭自动穿戴或新增锁定，原有装备不会被意外卸下', () => {
    const before = current(), next = structuredClone(before);
    next.新增装备.push(weapon);
    const apply = planGear(before, next);
    useSettings.setState({ allowAutoEquip: false });
    expect(() => apply()).toThrow('自动装备已关闭');
    useSettings.setState({ allowAutoEquip: true });
    useLocks.getState().lock(lkItemField(sword.id, 'equipSlot'));
    expect(() => apply()).toThrow('槽位已锁定');
    expect(bag()[0].equipped).toBe(true);
    expect(bag()).toHaveLength(4);
  });

  it('原有和本轮新增物品的待学技能，只有实际使用后才能写入', () => {
    const before = current(), next = structuredClone(before);
    next.新增装备.push({ ...weapon, 效果: '附带【步法】' });
    for (const name of ['神行', '步法', '轻功']) {
      next.新增技能.push({ ...step, 名称: name });
      expect(() => planGear(before, next, '取得道具', ['使用后习得【轻功】'])).toThrow('卷轴');
      next.新增技能.pop();
    }
    next.新增技能.push({ ...step, 名称: '神行' });
    planGear(before, next, '捏碎卷轴，习得神行。')();
    expect(learned()[1].name).toBe('神行');
  });

  it('未使用卷轴的预告不会登记技能，同轮后续真实掌握只登记一次', () => {
    const before = current(), next = structuredClone(before);
    next.新增技能.push({ ...step, 名称: '神行' });
    const preview = '你没有捏碎卷轴。使用后将习得神行。';
    expect(() => planGear(before, next, preview)).toThrow('卷轴');
    planGear(before, next, preview + '回到客栈后你使用了卷轴，终于掌握神行。')();
    expect(learned().map(s => s.name)).toEqual(['格挡', '神行']);
  });

  it('大存档优先保留输入中提及的装备和技能，完整背包参与防重', () => {
    const more = Array.from({ length: 50 }, (_, i) => ({ ...sword, id: 'I' + i, name: '装备' + i, equipped: false }));
    const moreSkills = Array.from({ length: 50 }, (_, i) => ({ ...skill, id: 'S' + i, name: '技能' + i }));
    useItems.setState({ items: [...bag(), ...more] });
    useCharacters.setState({ characters: { B1: { id: 'B1', skills: moreSkills, traits: [] } } });
    const before = current('装备49，技能49');
    expect(Object.keys(before.装备)).toHaveLength(53);
    expect(Object.keys(before.技能)).toHaveLength(50);
    expect(before.装备.I49).toBeDefined();
    expect(before.技能.S49).toBeDefined();
    const after = structuredClone(before);
    after.技能.S49.等级 = 'Lv.3';
    planGear(before, after)();
    expect(learned()[49].level).toBe('Lv.3');
    const now = current(), next = structuredClone(now);
    next.新增装备.push({ ...weapon, 名称: '装备48' });
    expect(() => planGear(now, next)).toThrow('同名');
  });

  it('结算异常时回退技能、新增装备和槽位', () => {
    const before = current(), next = structuredClone(before);
    next.新增装备.push(weapon);
    next.新增技能.push(step);
    const apply = planGear(before, next);
    expect(() => runStateTransaction('MVU', () => { apply(); throw Error('结算失败'); })).toThrow();
    expect(current()).toEqual(before);
  });

  it('按编号修改允许的装备详情，跨槽类别变更后自动卸装，耐久保留原上限', () => {
    const before = current(), next = structuredClone(before), notes: string[] = [];
    Object.assign(next.装备.I_B1_01, { 品级: '金色', 类型: '饰品', 需求: '无', 耐久: '11/10' });
    withMvuBounds(notes, () => planGear(before, next)());
    expect(notes).toContain('耐久 11 → 10（上限）');
    expect(bag()[0]).toMatchObject({ ...sword, gradeDesc: '金色', category: '饰品', requirement: '无', durability: '10/10',
      equipped: false, equipSlot: undefined });
  });

  it('新增七项技能均有独立编号，等级超界按边界修正，非数值等级仍拒绝', () => {
    const before = current(), next = structuredClone(before), notes: string[] = [];
    next.新增技能.push(...Array.from({ length: 7 }, (_, i) => ({ ...step, 等级: i ? step.等级 : 'Lv.-2', 名称: '步法' + i })));
    withMvuBounds(notes, () => planGear(before, next)());
    expect(learned().slice(1).map(sk => [sk.name, sk.level])).toEqual(next.新增技能.map(row => [row.名称, 'Lv.1']));
    expect(new Set(learned().map(sk => sk.id)).size).toBe(8);
    expect(notes).toContain('技能等级 -2 → 1（下限）');
  });

  it('自动放行时需求不符则装备留在背包，不影响旧装备与原槽位', () => {
    const before = current(), next = structuredClone(before), notes: string[] = [];
    next.新增装备.push({ ...weapon, 需求: '力量999' });
    planGear(before, next, '', [], undefined, notes)();
    expect(notes.join('')).toContain('未满足装备需求');
    expect(bag()[0]).toEqual(sword);
    expect(bag()[4]).toMatchObject({ name: '青剑', equipped: false, requirement: '力量999' });
  });

  const invalid: [string, (v: View) => unknown][] = [
    ['未知根', v => Object.assign(v, { 财富: 99 })],
    ['移除装备', v => delete v.装备.I_B1_01],
    ['伪造编号', v => v.装备.I_B1_99 = {}],
    ['非法装备品质', v => v.装备.I_B1_01.品级 = '未知级别'],
    ['跨表改装备类别', v => v.装备.I_B1_01.类型 = '材料'],
    ['非法装备需求', v => v.装备.I_B1_01.需求 = { 力量: 1 }],
    ['锁定物品', v => v.装备.I_B1_03.槽位 = ''],
    ['占用锁定槽位', v => v.新增装备.push({ ...weapon, 类型: '饰品', 槽位: 'accessory:#1' })],
    ['槽位不符', v => v.装备.I_B1_02.槽位 = 'armor:head'],
    ['槽位不存在', v => v.装备.I_B1_02.槽位 = 'weapon:unknown'],
    ['需求未满足', v => v.新增装备.push({ ...weapon, 需求: '力量999' })],
    ['多个新装备同槽', v => v.新增装备.push(weapon, { ...weapon, 名称: '青龙刀' })],
    ['无效耐久', v => v.装备.I_B1_01.耐久 = '11/未知'],
    ['货币', v => v.新增装备.push({ ...weapon, 名称: '铜币' })],
    ['普通物品', v => v.新增装备.push({ ...weapon, 类型: '材料' })],
    ['同名物品', v => v.新增装备.push({ ...weapon, 名称: '旧·剑' })],
    ['伪造新装备 ID', v => v.新增装备.push({ ...weapon, id: 'I_B1_88' })],
    ['同名技能', v => v.新增技能.push({ ...step, 名称: '格·挡' })],
    ['降级', v => v.技能.S_B1_01.等级 = 'Lv.1'],
    ['无效等级', v => v.技能.S_B1_01.等级 = 'Lv.未知'],
    ['降低技能品级', v => v.技能.S_B1_01.品级 = '普通'],
    ['改技能名称', v => v.技能.S_B1_01.名称 = '改名'],
    ['改底层配置', v => v.技能.S_B1_01.numeric = { combat: {} }],
    ['任务', v => v.新增技能.push({ ...step, 名称: '主线任务' })],
    ['非字符串', v => v.新增技能.push({ ...step, 效果: {} })],
    ['指令混入', v => v.新增技能.push({ ...step, 效果: '</state>addSkill(1)' })],
    ['第七项重复', v => v.新增技能.push(...Array.from({ length: 7 }, (_, i) => ({ ...step, 名称: '步法' + (i % 6) })))],
  ];
  it.each(invalid)('在写回前拒绝整批变更：%s', (_, mutate) => {
    const before = current(), next = structuredClone(before);
    next.装备.I_B1_01.效果 = '暂定';
    mutate(next);
    expect(() => planGear(before, next)).toThrow();
    expect(current()).toEqual(before);
  });
});

it('职业奖励另列来源，只在宽松新增技能保留合法来历，不影响原备注', () => {
  const before = current(), next = structuredClone(before);
  const grant = { ...step, 备注:'已有说明', 来源:'职业任务【噪流辨源】结算解锁' };
  next.新增技能 = [grant];
  expect(() => withRelaxedMvu(false, () => planGear(before,next))).toThrow();
  for (const invalid of [{来源:'</state>addSkill(1)'},{来源:{}},{备注:5},{其他字段:true}]) {
    next.新增技能 = [{...grant,...invalid}];
    expect(() => withRelaxedMvu(true, () => planGear(before,next))).toThrow();
  }
  next.新增技能 = [grant];
  withRelaxedMvu(true, () => planGear(before,next))();
  expect(learned().at(-1)).toMatchObject({name:step.名称,note:'已有说明；来源：职业任务【噪流辨源】结算解锁'});
});
