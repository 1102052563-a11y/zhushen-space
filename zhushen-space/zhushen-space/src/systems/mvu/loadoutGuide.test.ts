import { load } from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSettings } from '../../store/settingsStore';
import { buildGear } from './gear';
import { buildHonors } from './honors';
import { buildInventory } from './inventory';
import { detailSamples, loadoutDetailRules, turnNumberRule } from './loadoutDetails';
import { loadoutGuide, loadoutNeeds, loadoutNumberCue, type LoadoutNeeds } from './loadoutGuide';

const original = useSettings.getState();
beforeEach(() => useSettings.setState({ allowAutoEquip: true, allowAutoEquipNpc: true }));
afterEach(() => useSettings.setState(original, true));

const idle: LoadoutNeeds = { item: false, gear: false, skill: false, honors: false };
function originalRules() {
  return [buildInventory().rules, buildGear('').rules, buildHonors().rules].join('\n').split(/\n(?=  [^\s:]+:)/);
}
function guide(need: LoadoutNeeds, sections = originalRules()) {
  return sections.map(s => loadoutGuide(s, need)).join('\n');
}

describe('本轮物品与能力示例选择', () => {
  it('完整和精简提示都明确宝箱分类和装备备注的写法', () => {
    for (const rules of [guide(idle), guide({ ...idle, item: true, gear: true })]) {
      expect(rules).toContain('特殊物品（仅宝箱）');
      expect(rules).toContain('细分类型和标签写宝箱');
      expect(rules).toContain('replace /装备/原编号/备注');
    }
  });

  it('问路时临时借物也保留品级、来源与归还提示', () => {
    for (const rules of [guide(idle), guide({ ...idle, item: true })])
      expect(rules).toContain('已知品级写品级，获得途径写实际来源');
  });

  it.each(['走进酒馆问路', '看一眼装备和背包，喝掉两瓶药剂。', '挥舞长剑，耐久下降。', '使用技能火球术，消耗5 EP。', '佩戴旧称号，使用天赋。', '锻造师从桥头走来。', '学习副职业炼金术。', '收到经验和乐园币。'])(
    '%s 不因历史和普通使用重发示例', input => {
      expect(loadoutNeeds(input, '', '刚买下铠甲和草药，学会技能风斩，获得天赋夜视。')).toEqual(idle);
    },
  );
  it.each([
    ['捡到两瓶恢复药剂', 'item'], ['合成新材料', 'item'], ['打开宝箱', 'item'], ['获得技能卷轴', 'item'], ['捡到火枪图纸', 'item'],
    ['锻造精铁长剑', 'gear'], ['重铸武器', 'gear'], ['买下雾港短刀', 'gear'], ['升级装备', 'gear'],
    ['习得剑术', 'skill'], ['学会拔刀斩', 'skill'], ['学习折影突刺', 'skill'], ['将火球术升到三级', 'skill'], ['研读技能书', 'skill'],
    ['天赋觉醒', 'honors'], ['获封称号守灯人', 'honors'],
  ])('%s 只给对应类别的详细规则', (text, key) => {
    expect(loadoutNeeds(text, '', '')).toEqual({ ...idle, [key]: true });
    expect(loadoutNeeds('', text, '')).toEqual({ ...idle, [key]: true });
  });
  it('本轮可以同时涉及多组，也能用最近的指代消解省略的物品', () => {
    expect(loadoutNeeds('买下这一把', '', '昨天获得新称号。商人拿出一把短刀。')).toEqual({ ...idle, gear: true });
    expect(loadoutNeeds('喝掉药剂', '你获得了新的长剑和药剂，领悟技能横扫，觉醒天赋夜视。', ''))
      .toEqual({ item: true, gear: true, skill: true, honors: true });
  });
});

describe('发送副本内的规则分段', () => {
  it('普通回合保留结算底线和意外新建格式，去掉长示例、槽位清单和重复数值说明', () => {
    const parts = originalRules(), joined = parts.join('\n');
    const text = guide(idle, parts);
    expect(text.length).toBeLessThan(joined.length / 2);
    expect(text).not.toMatch(/示例|weapon:main|armor:head|accessory:#6/);
    for (const path of ['物品', '装备', '技能', '天赋', '称号']) expect(text).toContain('insert /' + path + '/-');
    for (const rule of ['delta -1', 'remove /物品/原编号', '不超库存', '成交', '不重复扣', '锁定', '耐久 0/上限', '允许自动装备',
      '遗忘为 true', '移除', '装备附带能力', '主动技写目标、消耗、冷却', '攻击技加伤害', 'D级至多一项+1']) expect(text).toContain(rule);
    expect(text.split(loadoutNumberCue)).toHaveLength(2);
    expect(text).not.toContain(turnNumberRule);
    expect(parts.join('\n')).toBe(joined);
  });
  it('普通穿戴只恢复槽位清单，生成装备才展示装备示例', () => {
    const wear = loadoutNeeds('穿上护甲，换装后卸下武器。', '', '');
    expect(wear).toEqual({ ...idle, wear: true });
    expect(loadoutNeeds('装备青锋剑', '', '')).toEqual(wear);
    expect(loadoutNeeds('更换护甲', '', '')).toEqual(wear);
    const text = guide(wear);
    expect(text).toContain('weapon:main');
    expect(text).toContain('accessory:#6');
    expect(text).not.toMatch(/示例/);
    const created = guide({ ...idle, gear: true });
    expect(created).toContain('weapon:main');
    expect(created).toContain(detailSamples.装备.名称);
    expect(created).not.toContain(detailSamples.技能.名称);
  });
  it('主角和人物穿戴开关以原快照为准，不让当前设置改变旧回合', () => {
    useSettings.setState({ allowAutoEquip: false, allowAutoEquipNpc: true });
    const npcOnly = originalRules();
    useSettings.setState({ allowAutoEquip: true, allowAutoEquipNpc: false });
    const heroOnly = originalRules();
    const compact = guide(idle, npcOnly);
    expect(compact).toContain('自动装备关闭，只可把槽位改为空串卸下');
    expect(compact).not.toContain('weapon:main');
    const npc = guide({ ...idle, npc: true }, npcOnly);
    expect(npc).toContain('NPC 和宠物可穿戴，槽位编号限weapon:main');
    expect(npc).toContain(turnNumberRule);
    expect(npc).not.toMatch(/示例/);
    expect(guide(idle, heroOnly)).toContain('NPC 和宠物自动装备关闭');
    expect(guide({ ...idle, gear: true }, heroOnly)).toContain('NPC 和宠物自动装备关闭');
  });
  it('技能、天赋示范移回各自分组。任意组合保持合法 YAML，各类只发一次', () => {
    const parts = originalRules();
    for (let i = 0; i < 32; i++) {
      const need = { item: !!(i & 1), gear: !!(i & 2), skill: !!(i & 4), honors: !!(i & 8), npc: !!(i & 16) };
      const text = guide(need, parts);
      const loaded = load('变量更新规则:\n' + text) as { 变量更新规则: Record<string, { check: string[] }> };
      const flags = { 物品: need.item, 装备: need.gear, 技能: need.skill, 天赋: need.honors, 称号: need.honors };
      for (const [key, required] of Object.entries(flags)) {
        const name = detailSamples[key as keyof typeof detailSamples].名称;
        expect(text.split(name)).toHaveLength(required ? 2 : 1);
        expect(loaded.变量更新规则[key].check.some(line => line.includes(name))).toBe(required);
      }
      expect(text.split(turnNumberRule)).toHaveLength(need.npc || need.gear || need.skill || need.honors ? 2 : 1);
      expect(text.split('等级、消耗、冷却不算效果')).toHaveLength(2);
    }
  });
  it('不改变未知旧协议、额外限制和独立补录模板', () => {
    const legacy = '  背包:\n    type: object\n    check:\n      - 本轮仅允许读取原背包。';
    expect(loadoutGuide(legacy, idle)).toBe(legacy);
    const custom = '      - 这次禁止将主武器换到副手。';
    const extra = originalRules().find(s => s.startsWith('  装备:')) + '\n' + custom;
    expect(loadoutGuide(extra, idle)).toContain(custom);
    const npc = loadoutDetailRules('npc');
    expect(loadoutGuide(npc, idle)).toBe(npc);
    expect(npc).toContain(detailSamples.技能.名称);
  });
});
