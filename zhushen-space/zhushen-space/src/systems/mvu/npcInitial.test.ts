import { load } from 'js-yaml';
import { expect, it } from 'vitest';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useCharacters } from '../../store/characterStore';
import { useNpc } from '../../store/npcStore';
import { buildCast, planCast } from './cast';
import { detailSamples } from './loadoutDetails';
import { applyNativeCast } from './nativeCast';
import { nativePatch, readNativePatch } from './nativePatch';
import { initialNpcRule, validateInitialNpcs } from './npcInitial';
import { applyMvuPatch, buildMvuPrompt, parseMvuReply } from './protocol';

const before = { 在场NPC: {}, 新增NPC: [] };
const novice = {
  姓名: '陆衡', 身份: '商人', 职业: '旅商', 性别: '男', 年龄: '29', 类别: '土著', 在场: true,
  阶位: '一阶·Lv.1|商人', 单位类型: '个体', 生物强度: 'T1·普通', 形态: '人形', 状态: '健康',
  常驻外貌: '黑发', 外观: '站立|灰衣|店内|高瘦|黑发', 外貌详情: '右眉有痣', 性格: '认真', 背景: '走遍各处的旅商',
  对主角称呼: '客人', 当前动机: '介绍货物', 短期目标: '完成交易', 长期目标: '买下一家铺子', 好感度: 0, 关系: 'B1:初识',
  自述: '我是旅商陆衡。', 范例台词: '想买些什么？', 原则底线: '童叟无欺', 生图标签: '黑发，灰衣',
  附加信息: { 位置: '街口', 种族: '人类', 所属势力: '无' }, 基础属性: { 力量: 5, 敏捷: 5, 体质: 5, 智力: 5, 魅力: 5 },
  物品: ['短刀', '砍刀', '匕首'].map(名称 => ({ ...detailSamples.装备, 名称 })),
  技能: ['突刺', '砍击', '横扫'].map(名称 => ({ ...detailSamples.技能, 名称 })),
  天赋: ['听潮', '听风'].map(名称 => ({ ...detailSamples.天赋, 名称 })),
};

it('首轮提示明确同轮建档，公开示例在原生和审核模式都能通过', () => {
  for (const key of ['随行者', '附加信息/种族', '类型', '效果', '等级', '3件装备', '3个技能', '2个天赋', '/NPC/C1/天赋/-']) {
    expect(initialNpcRule).toContain(key);
  }
  const data = { 主角: {}, 世界: {}, 杂项: {}, ...buildCast('').data };
  const text = buildMvuPrompt(data, '');
  const yaml = load(text.split(/^---\n/m)[3]) as { 变量输出格式: { format: string } };
  const example = yaml.变量输出格式.format;
  const native = nativePatch(data, readNativePatch(example, false)).after;
  const standard = parseMvuReply(example, data);
  for (const after of [native, standard]) {
    expect(after.新增NPC).toHaveLength(1);
    expect(() => validateInitialNpcs(data, after)).not.toThrow();
  }
});

it('开局新人物不分级，检查人物基本字段、嵌套字段和子表明细，拒绝空值与占位', () => {
  expect(() => validateInitialNpcs(before, { 新增NPC: [novice] })).not.toThrow();
  const invalid = {
    ...novice, 当前动机: '待定', 生图标签: ' ', 附加信息: { ...novice.附加信息, 位置: '未知' },
    基础属性: { ...novice.基础属性, 智力: undefined }, 技能: novice.技能.map(s => ({ ...s, 冷却: '' })),
    天赋: novice.天赋.map(t => ({ ...t, 等级: '', 效果: '略' })),
  };
  expect(() => validateInitialNpcs(before, { 新增NPC: [invalid] }))
    .toThrow(/陆衡.*当前动机.*生图标签.*附加信息\/位置.*基础属性\/智力.*技能.*冷却.*天赋.*等级.*效果/);
  expect(() => validateInitialNpcs(before, { 在场NPC: { C1: { ...novice, 类别: '随从' } } })).toThrow(/C1.*主人/);
});

it.each([false, true])('首轮新人仅省略职业时，按实际建档规则沿用身份，原生 %s', native => {
  const saved = useNpc.getState(), characters = useCharacters.getState();
  try {
    const { 职业: _job, 在场: _present, ...rest } = novice;
    const card = { ...rest, 姓名: '吴凯', 身份: '契约者', 类别: '契约者', 阶位: '一阶·Lv.2|契约者' };
    const base = buildCast('').data;
    const ops = [{ op: 'insert', path: '/NPC/吴凯', value: card }];
    const after = native ? nativePatch(base, ops).after : applyMvuPatch(ops, base);
    validateInitialNpcs(base, after);
    if (native) applyNativeCast(base, after);
    else planCast(base, after)();
    expect(Object.values(useNpc.getState().npcs).find(n => n.name === card.姓名)?.profession).toBe(card.身份);
    expect(card).not.toHaveProperty('职业');
  } finally {
    useNpc.setState(saved, true);
    useCharacters.setState(characters, true);
  }
});

it('首轮职业回退不替换显式空白、占位、无效身份或已有随行者档案', () => {
  const { 职业: _job, ...card } = novice;
  for (const change of [{ 职业: ' ' }, { 职业: '待定' }, { 身份: '未知' }]) {
    expect(() => validateInitialNpcs(before, { 新增NPC: [{ ...card, ...change }] })).toThrow(/职业/);
  }
  const base = { 在场NPC: { C1: { ...card, _羁绊: true } } };
  expect(() => validateInitialNpcs(base, base)).toThrow(/职业/);
});

it('天赋完整保留九项，只有属性加成和备注允许填无', () => {
  const traits = novice.天赋.map(t => ({ ...t, 备注: '无', 属性加成: '无' }));
  const check = (patch: Record<string, string>) => validateInitialNpcs(before, {
    新增NPC: [{ ...novice, 天赋: [{ ...traits[0], ...patch }, traits[1]] }],
  });
  expect(() => check({})).not.toThrow();
  for (const field of ['描述', '来源', '属性加成', '备注']) expect(() => check({ [field]: '' })).toThrow(field);
  expect(() => check({ 来源: '无' })).toThrow('来源');
  expect(() => check({ 描述: traits[0].效果 })).toThrow('描述');
});

it('新人物少给的装备可在同轮补齐，仍检查装备字段、技能与天赋，不能自报锁定绕过首建', () => {
  const invalid = {
    ...novice, _锁定: ['天赋'], 物品: [{ ...novice.物品[0], 数量: 3 }, detailSamples.物品],
    技能: novice.技能.map(s => ({ ...s, 遗忘: true })), 天赋: [novice.天赋[0], novice.天赋[0]],
  };
  expect(() => validateInitialNpcs(before, { 新增NPC: [invalid] })).toThrow(/技能 0\/3.*天赋 1\/2/);
  expect(() => validateInitialNpcs(before, { 新增NPC: [{ ...novice, 物品: invalid.物品 }] })).not.toThrow();
  expect(() => validateInitialNpcs(before, { 新增NPC: [{ ...novice, 物品: [{ ...novice.物品[0], 耐久: '' }] }] })).toThrow(/装备.*耐久/);
});

it('创角随行者按原编号核对，已有与本轮新增合并计算，尊重锁定及已初始化空栏', () => {
  const old = {
    ...novice, 类别: '契约者', _羁绊: true, _锁定: ['状态', '附加信息/种族'], _已初始化空栏: ['技能'],
    状态: '', 附加信息: { ...novice.附加信息, 种族: '' }, 技能: {}, 物品: undefined, _已发初始装备: true,
    天赋: { 听潮: { ...novice.天赋[0], 等级: '', _锁定: ['等级'] } }, 新增天赋: [],
  };
  const base = { 在场NPC: { C8: old } };
  expect(() => validateInitialNpcs(base, base)).toThrow(/C8.*天赋 1\/2/);
  const next = { 在场NPC: { C8: { ...old, 新增天赋: [novice.天赋[1]] } } };
  expect(() => validateInitialNpcs(base, next)).not.toThrow();
});

it('原生工作副本中的隐藏人物、离场随从、普通旧档及宠物不触发开局随行者要求', () => {
  const base = { 在场NPC: { C1: { 类别: '随从', 在场: false }, C2: { 类别: '土著', 在场: true } } };
  const expanded = { 在场NPC: { ...base.在场NPC, C3: { 类别: '随从', 在场: true } }, 宠物: { G1: { 在场: true } } };
  expect(() => validateInitialNpcs(expanded, expanded, base)).not.toThrow();
});

it('创角随行者可在同一批公开操作中使用原编号写齐档案，沿用原有字段锁', () => {
  const saved = useNpc.getState(), pins = useLocks.getState();
  try {
    const id = saved.createCompanion({ name: novice.姓名, tag: '契约者', profession: novice.职业, gender: novice.性别 });
    pins.lock(lkNpcField(id, 'relations'));
    const base = buildCast('').data;
    expect(() => validateInitialNpcs(base, base)).toThrow(/天赋 0\/2/);
    const ops = Object.entries(novice).filter(([key]) =>
      !['姓名', '身份', '类别', '在场', '关系', '好感度', '基础属性', '附加信息', '物品', '技能', '天赋'].includes(key))
      .map(([key, value]) => ({ op: 'replace', path: '/NPC/' + id + '/' + key, value }));
    const updates = [
      ...ops,
      ...Object.entries(novice.附加信息).map(([key, value]) => ({ op: 'replace', path: '/NPC/' + id + '/附加信息/' + key, value })),
      ...(['物品', '技能', '天赋'] as const).flatMap(key =>
        novice[key].map(value => ({ op: 'insert', path: '/NPC/' + id + '/' + key + '/-', value }))),
    ];
    const result = applyMvuPatch(updates, base);
    expect(() => validateInitialNpcs(base, result)).not.toThrow();
    expect(() => planCast(base, result)).not.toThrow();
    const native = nativePatch(base, updates);
    expect(native.errors).toEqual([]);
    expect(() => validateInitialNpcs(base, native.after)).not.toThrow();
  } finally {
    useNpc.setState(saved, true);
    useLocks.setState(pins, true);
  }
});
