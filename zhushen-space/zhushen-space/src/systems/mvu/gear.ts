import { quantifyEquipment, quantifySkill, refreshEquipment, refreshSkill } from './abilityNumbers';
import { abilityBasis, withNpcLoadoutNumbers } from './loadoutNumbers';
import { usePlayer } from '../../store/playerStore';
import { loadoutDetailRules, turnNumberRule } from './loadoutDetails';
import * as z from 'zod/mini';
import { ITEM_GRADES, isResourcePseudoItem, useItems, type InventoryItem, type ItemCategory } from '../../store/itemStore';
import { isQuestName, normSkillTier, SKILL_TIER_ORDER, useCharacters, type Skill } from '../../store/characterStore';
import { useSettings } from '../../store/settingsStore';
import { isLockedKey, lkCharSkill, lkItemField, useLocks } from '../../store/lockStore';
import {
  additions, changes, checkItemRemovalLock, count, defined, detail, freshId, itemFields, itemKey, itemPatch, itemView,
  line, numericView, optional, pins, record, reserveName, select, show, skillNumeric, slotOf, tags, uniqueRows, writeItem,
} from './inventory';
import { isEquippableCategory, SLOT_DEFS } from '../equipSlots';
import { itemGrantTexts, narrativeShowsAcquisition, skillNameIsItemGranted } from '../itemGrantedSkill';
import { playerUnmetRequirements } from '../playerAttrs';
import { syncPlayerVitalsMax } from '../playerVitals';
import { normalizeSkillLevel } from '../skillLevelNorm';
import { parseLevelNum } from '../skillUpgrade';
import { MvuValidationError } from './validation';
import { castFieldLabel, fieldIssues } from './castFields';
import { isBrokenDurability, itemRemoval, type Removal } from './itemLifecycle';

type Data = Record<string, unknown>;
const roots = ['装备', '新增装备', '技能', '新增技能'];
const gearTypes = ['武器', '防具', '饰品', '特殊物品', '工具', '其他物品', '载具', '法宝'] as const;
const addLimit = 6;
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 主角装备或技能更新失败：' + reason);
}

const skillKeys = {
  id: '_编号', name: '名称', skillType: '类型', level: '等级', rarity: '品级', effect: '效果', cooldown: '冷却',
  cost: '消耗', target: '目标', damage: '伤害', attrBonus: '属性加成', desc: '描述', layerProgress: '层级进度',
  layers: '总层数', layerEffects: '各层效果', tags: '标签', note: '备注', numeric: '_数值', addedAt: '_加入时间',
} satisfies Record<Exclude<keyof Skill, 'effectDetail' | 'duelRules'>, string>; // 仅供展示的详情和本地确认的规则均不向模型开放。

export function skillView(sk: Skill, owner = 'B1') {
  return {
    ...Object.fromEntries(Object.entries(skillKeys).map(([key, field]) => [field, detail(sk[key as keyof Skill]) ?? ''])),
    标签: Array.isArray(sk.tags) ? sk.tags.map(show) : [],
    ...(owner === 'B1' ? { 遗忘: false } : {}),
    数值: numericView(sk.numeric, 'skill'), ...pins({ ...skillKeys, grade: '品级', numeric: '数值' }, f => lkCharSkill(owner, sk.name, f)),
  };
}
function availableGear() {
  return uniqueRows(useItems.getState().items).filter(it => isEquippableCategory(it.category) && !isResourcePseudoItem(it));
}
const skills = () => useCharacters.getState().characters.B1?.skills ?? [];
const groups = new Map<string, string[]>();
for (const { allowedCats, key } of SLOT_DEFS) {
  const cats = allowedCats.join('/');
  groups.set(cats, [...(groups.get(cats) ?? []), key]);
}
const slots = [...groups].map(([types, keys]) => types + '可用 ' + keys.join('、')).join('；');

export function buildGear(input: string): { data: Data; rules: string } {
  const data = {
    装备: select(availableGear(), input, itemView), 新增装备: [],
    技能: select(uniqueRows(skills()), input, skillView), 新增技能: [],
  };
  const rules = [
    '  装备:',
    '    type: object',
    '    check:',
    '      - 同名字段遵循背包规则。使用武器、磨损只改耐久，不扣数量。耐久 0/上限表示破损，自动卸回背包，修好前不可穿戴。锁定装备和锁定槽位不可动。',
    '      - 仅已成交交付、明确分解消耗或损毁报废时减数量，用尽写 0。已穿戴时同轮将槽位置为空串，不改已装备字段。仅破损或待售保留物品，不重复扣除交易数量。',
    '      - ' + (useSettings.getState().allowAutoEquip
      ? '槽位空串表示卸下，换装会卸下同槽旧装。不得抢占锁定槽位或同时穿戴两件到一个槽，必须满足需求。' + slots + '。'
      : '自动装备关闭，只可把槽位改为空串卸下，新增装备留空槽位。'),
    '  新增装备:',
    '    type: array',
    '    check:',
    '      - 仅在实际获得新装备时向 /新增装备/- 插入，每轮最多 6 件。必填名称、类型、品级、效果，不填 ID 或数量。长刀归武器、胸铠归防具、戒指归饰品，原称写细分类型。只有正文明确穿戴才写具体槽位，副武器和饰品须指定编号。按物品模板补全详情。',
    '      - 类型限' + gearTypes.join('、') + '。品级限' + ITEM_GRADES.join('、') + '。设施已发放和已有同名装备不重复创建，货币、点数不得作为装备。',
    '      - ' + loadoutDetailRules('gear').replaceAll('\n', '\n      - '),
    '  技能:',
    '    type: object',
    '    check:',
    '      - 仅更新主角永久技能，按已有 ID 修改详情，名称只读，不能降级。仅本轮明确遗忘或失去某项技能时，将对应遗忘设为 true 并保留其他字段。升级只记已发生的成长，不能重复结算设施升级。',
    '      - 等级写 Lv.1 至 Lv.9999，可保留入门·等前缀，满级可用 Lv.EX。品级按' + SKILL_TIER_ORDER.join('、') + '递增。',
    '      - ' + turnNumberRule,
    '  新增技能:',
    '    type: array',
    '    check:',
    '      - 仅向 /新增技能/- 插入实际习得的技能，每轮最多 6 项。必填名称、等级、品级、类型（如主动、被动）、效果与上述适用的数值字段。按实际情况补齐描述、总层数、层级进度、各层效果、标签（字符串数组）、备注。',
    '      - 不添加任务、配方、装备附带能力和未使用的技能卷轴。文本写单行字符串，名称限 64 字，效果、词缀、各层效果限 4096 字，描述、备注限 2048 字。战斗配置和资源绑定由前端维护。',
  ].join('\n');
  return { data, rules };
}

// 所有写入都由具名 store 方法接收结构化参数，不将模型文本拼成游戏指令。
const gearUpdate = z.strictObject({
  ...itemFields, 槽位: z.optional(z.string().check(z.maxLength(32))), 名称: optional(64),
  类型: z.optional(z.enum(gearTypes)), 数量: z.optional(count),
});
const gearAdd = z.strictObject({
  ...itemFields, 槽位: z.optional(z.string().check(z.maxLength(32))), 名称: line(64), 类型: z.enum(gearTypes),
  品级: z.enum(ITEM_GRADES), 效果: line(4096), 属性加成: optional(512),
});
const skillFields = {
  品级: z.optional(z.enum(SKILL_TIER_ORDER)), 冷却: optional(128), 消耗: optional(256), 目标: optional(256),
  伤害: optional(512), 属性加成: optional(512), 描述: optional(2048), 层级进度: optional(256),
  总层数: optional(128), 各层效果: optional(4096), 标签: z.optional(tags), 备注: optional(2048), 数值: z.optional(skillNumeric),
};
export const skillAdd = z.strictObject({ ...skillFields, 名称: line(64), 等级: line(64), 类型: line(64), 效果: line(4096) });
export const skillUpdate = z.strictObject({ ...skillFields, 等级: optional(64), 类型: optional(64), 效果: optional(4096) });

function skillKey(s: string) {
  return s.replace(/[\s·•・\-—_,，.。、|｜()（）【】\[\]:：]/g, '').toLowerCase();
}
export function skillPatch(p: z.infer<typeof skillUpdate>, old?: Skill): Partial<Skill> {
  const { level, rarity } = normalizeSkillLevel(p.等级, p.品级);
  if (p.等级) {
    check(/^(?:[^·\d]{1,16}·)?Lv\.(?:[1-9]\d{0,3}|EX)$/i.test(level), '技能等级格式无效');
    check(!old || parseLevelNum(level) >= parseLevelNum(old.level) || /EX$/i.test(level), '技能不得降级');
    check(!old || !/Lv\.?\s*EX/i.test(old.level) || /EX$/i.test(level), '满级技能不得降级');
  }
  if (rarity) {
    const order: readonly string[] = SKILL_TIER_ORDER;
    check(!old || order.indexOf(rarity) >= order.indexOf(normSkillTier(old.rarity)), '技能品级不得降低');
  }
  const numeric = p.数值;
  if (numeric) {
    const previous = numericView(old?.numeric, 'skill');
    check(Object.keys(previous).every(k => Object.hasOwn(numeric, k)), '不能删除技能数值');
    check(typeof previous.grade !== 'number' || (numeric.grade ?? 0) >= previous.grade, '技能数值品级不得降低');
  }
  const summon = old?.numeric?.summonProfile;
  const config: Skill['numeric'] = numeric && {
    ...old?.numeric, ...numeric, kind: 'skill',
    ...(numeric.summonProfile ? { summonProfile: { ...(summon && typeof summon === 'object' ? summon : {}), ...numeric.summonProfile } } : {}),
  };
  return defined({ level: level || undefined, rarity, numeric: config, effect: p.效果, cooldown: p.冷却, cost: p.消耗, target: p.目标,
    damage: p.伤害, attrBonus: p.属性加成, desc: p.描述, layerProgress: p.层级进度, skillType: p.类型,
    layers: p.总层数, layerEffects: p.各层效果, tags: p.标签, note: p.备注 });
}

type NewItem = Omit<InventoryItem, 'id' | 'addedAt'>;
type NewSkill = Omit<Skill, 'id' | 'addedAt'>;

function checkSlot(category: ItemCategory, requirement: string | undefined, target: string) {
  check(useSettings.getState().allowAutoEquip, '自动装备已关闭');
  check(SLOT_DEFS.some(d => d.key === target && d.allowedCats.includes(category)), '装备槽位无效或与类型不符');
  check(!playerUnmetRequirements(requirement).length, '未满足装备需求');
}
/** 纯规划。已验证的值与输入补丁分离，应用时由正文事务统一回滚。 */
export function planGear(before: Data, after: Data, narrative = '', addedEffects: string[] = [],
  soldIds: ReadonlySet<string> = new Set(), repairs?: string[]): () => void {
  record(before, roots);
  record(after, roots);
  additions(before.新增装备, 0);
  additions(before.新增技能, 0);
  const items = useItems.getState().items;
  const itemEdits: { source: InventoryItem; patch: Partial<InventoryItem>; removal?: Removal }[] = [];
  const skillEdits: { source: Skill; patch: Partial<Skill> }[] = [];
  const newItems: NewItem[] = [], newSkills: NewSkill[] = [], forgotten: Skill[] = [];
  const equipment = availableGear();
  const equip = new Map<InventoryItem | NewItem, string>();
  const takeOff = new Set<InventoryItem>();
  const slotTargets = new Set<string>();
  const schedule = (it: InventoryItem | NewItem, target: string, durability = it.durability) => {
    if ('id' in it && it.equipped) takeOff.add(it);
    if (!target) return;
    check(!isBrokenDurability(durability), '破损装备须修复后才能穿戴');
    checkSlot(it.category, it.requirement, target);
    check(!slotTargets.has(target), '多件装备占用同一槽位');
    const occupants = items.filter(old => slotOf(old) === target);
    for (const old of occupants) {
      check(!old.locked && equipment.includes(old) && Object.hasOwn(before.装备 as Data, old.id),
        '不能替换锁定或未列出的装备');
      check(!isLockedKey(lkItemField(old.id, 'equipSlot')) && !isLockedKey(lkItemField(old.id, 'equipped')), '装备槽位已锁定');
    }
    slotTargets.add(target);
    for (const old of occupants) takeOff.add(old);
    equip.set(it, target);
  };

  const itemNames = new Set(items.map(it => itemKey(it.name)));
  for (const { source, patch } of changes(equipment, itemView, before.装备, after.装备)) {
    check(!source.locked, '已锁定装备只读');
    const p = gearUpdate.safeParse(patch);
    if (!p.success) check(false, '装备「' + castFieldLabel(source.name) + '」' + fieldIssues(patch, p.error.issues, '装备'));
    const { 槽位: target, ...fields } = p.data;
    const quantity = fields.数量;
    const removal = quantity != null && quantity < source.quantity
      ? itemRemoval(source, quantity, narrative, soldIds.has(source.id), true) : undefined;
    if (removal && source.equipped && removal === 'used') check(target === '', '消耗已穿戴装备须同轮卸下');
    if (target !== undefined) {
      check(!fields.名称 && !fields.类型 && !fields.需求 && (quantity == null || (!target && removal)),
        '换装不能同时改名、改类型、改需求或消耗');
      schedule(source, target, fields.耐久);
    } else if (source.equipped && (removal || isBrokenDurability(fields.耐久 ?? source.durability))) {
      takeOff.add(source);
    }
    if (fields.名称) reserveName(fields.名称, itemNames);
    const update = itemPatch(fields, source, narrative, removal);
    if (!removal) refreshEquipment(source, update);
    if (Object.keys(update).length) itemEdits.push({ source, patch: update, removal });
  }
  for (const row of additions(after.新增装备, addLimit)) {
    const parsed = gearAdd.safeParse(withNpcLoadoutNumbers('新增物品', row));
    if (!parsed.success) check(false, '新增装备第' + (newItems.length + 1) + '件，' + fieldIssues(row, parsed.error.issues, '装备'));
    const p = parsed.data;
    reserveName(p.名称, itemNames);
    const item: NewItem = quantifyEquipment({
      name: p.名称, category: p.类型, gradeDesc: p.品级, effect: p.效果, equipped: false, quantity: 1, tags: [],
      ...itemPatch(p),
    });
    if (p.槽位) {
      // 入库与自动穿戴可分开。穿戴未获准时保留实物，不改动已占槽位、交易或交付数量。
      try { schedule(item, p.槽位); }
      catch (error) {
        if (!repairs || !(error instanceof MvuValidationError)) throw error;
        repairs.push('新装备「' + castFieldLabel(item.name) + '」已入背包，未穿戴。' +
          error.message.replace(/^MVU 主角装备或技能更新失败：/, ''));
      }
    }
    newItems.push(item);
  }
  for (const { source, patch } of changes(uniqueRows(skills()), skillView, before.技能, after.技能)) {
    if (patch.遗忘 === true) {
      check(Object.keys(patch).length === 1 && narrative.split(/[。！？\n]/).some(line =>
        line.includes(source.name) && /遗忘|忘却|失去|剥夺|移除|废除/.test(line) && !/没有|不会|未曾|并未|假如|如果|将会|可能/.test(line)), '遗忘技能需要本轮正文明确证据');
      forgotten.push(source);
      continue;
    }
    const p = skillUpdate.safeParse(patch);
    if (!p.success) check(false, '技能「' + castFieldLabel(source.name) + '」' + fieldIssues(patch, p.error.issues));
    skillEdits.push({ source, patch: refreshSkill(source, skillPatch(p.data, source), abilityBasis(usePlayer.getState().profile)) });
  }
  const skillNames = new Set(skills().map(sk => skillKey(sk.name)));
  const additionsList = additions(after.新增技能, addLimit);
  const grants = additionsList.length ? [...itemGrantTexts(), ...addedEffects,
    ...[...newItems, ...itemEdits.map(e => e.patch)].flatMap(it =>
      [it.effect, it.affix, it.activeEffect, it.intro, it.appearance].filter((s): s is string => !!s))] : [];
  for (const row of additionsList) {
    const parsed = skillAdd.safeParse(row);
    if (!parsed.success) check(false, '新增技能第' + (newSkills.length + 1) + '项，' + fieldIssues(row, parsed.error.issues));
    const p = parsed.data, key = skillKey(p.名称);
    check(key && !skillNames.has(key) && !isQuestName(p.名称) && !/^配方\s*[:：]/.test(p.名称), '技能重复或名称属于任务、配方');
    check(!skillNameIsItemGranted(p.名称, grants) || narrativeShowsAcquisition(p.名称, narrative),
      '装备附带或尚未使用的卷轴技能不能直接习得');
    skillNames.add(key);
    newSkills.push(quantifySkill({ name: p.名称, skillType: p.类型, level: p.等级, desc: p.描述 ?? '', effect: p.效果,
      rarity: '普通', ...skillPatch(p) }, abilityBasis(usePlayer.getState().profile)));
  }

  const checkLocks = () => {
    for (const { source, patch } of itemEdits) {
      checkItemRemovalLock(source, patch);
      check(Object.keys(patch).every(field => !isLockedKey(lkItemField(source.id, field))), '装备字段已锁定');
    }
    for (const it of [...takeOff, ...equip.keys()]) {
      if ('id' in it && typeof it.id === 'string') {
        check(!isLockedKey(lkItemField(it.id, 'equipSlot')) && !isLockedKey(lkItemField(it.id, 'equipped')), '装备槽位已锁定');
      }
    }
    for (const source of forgotten) {
      check(!useLocks.getState().locksWithPrefix(lkCharSkill('B1', source.name, '')).length, '技能字段已锁定');
      check(skills().filter(s => s.id === source.id || s.name === source.id).length === 1, '要遗忘的技能编号不唯一');
    }
    for (const { source, patch } of skillEdits) {
      check(Object.keys(patch).every(field => !isLockedKey(lkCharSkill('B1', source.name, field))), '技能字段已锁定');
      if (patch.rarity || patch.numeric?.grade !== undefined && patch.numeric.grade !== source.numeric?.grade) {
        check(!isLockedKey(lkCharSkill('B1', source.name, 'grade')) && !isLockedKey(lkCharSkill('B1', source.name, 'rarity')), '技能品级已锁定');
      }
    }
  };
  checkLocks();
  return () => {
    checkLocks();
    check(!equip.size || useSettings.getState().allowAutoEquip, '自动装备已关闭');
    // 常规背包结算可能已消耗、增加其他物品。只确认要操作的条目、当前槽位及同名冲突。
    const bag = useItems.getState(), characters = useCharacters.getState();
    const changed = [...takeOff, ...itemEdits.map(e => e.source), ...[...equip.keys()].filter((it): it is InventoryItem => 'id' in it)];
    check(changed.every(it => bag.items.includes(it)) && skillEdits.every(e => skills().includes(e.source)) &&
      forgotten.every(s => skills().includes(s)) &&
      bag.items.every(it => !slotTargets.has(slotOf(it)) || takeOff.has(it)), '装备或技能在结算前已变化');
    check(newItems.every(it => !bag.items.some(old => itemKey(old.name) === itemKey(it.name))) &&
      newSkills.every(sk => !skills().some(old => skillKey(old.name) === skillKey(sk.name))), '同名装备或技能已存在');
    for (const it of takeOff) bag.unequipItem(it.id);
    // 卸下旧装备后，其属性加成可能已经消失，不能靠失效的加成越过门槛。
    for (const [it, target] of equip) checkSlot(it.category, it.requirement, target);
    for (const { source, patch, removal } of itemEdits) writeItem(source, patch, removal);
    const ids = new Map<NewItem, string>();
    for (const it of newItems) {
      const id = freshId('I_B1_', [...items, ...useItems.getState().items, ...bag.recentlyDeleted]);
      bag.addItem({ ...it, id });
      ids.set(it, id);
    }
    for (const [it, target] of equip) bag.equipItem('id' in it ? it.id : ids.get(it)!, target);
    for (const { source, patch } of skillEdits) characters.updateSkill('B1', source.id, patch);
    for (const sk of newSkills) characters.addSkill('B1', { ...sk, id: freshId('S_B1_', skills()) });
    for (const sk of forgotten) characters.removeSkill('B1', sk.id);
    if (changed.length || skillEdits.length || equip.size || newSkills.length || forgotten.length) syncPlayerVitalsMax();
  };
}
