import { useCharacters, isQuestName, type Talent, type Title, type Skill, type CharacterData } from '../../store/characterStore';
import { normalizeNpcItem, npcItemTypes } from './npcItemTypes';
import { verifyMvuPowerStatus } from './resources';
import { isResourcePseudoItem } from '../../store/itemStore';
import { isLockedKey, lkItemField, lkNpcField, lkPlayerField, lkCharSkill, lkCharTrait, useLocks } from '../../store/lockStore';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { useNpc, type NpcOwnedItem, type NpcRecord } from '../../store/npcStore';
import { usePlayer, type StatusEffect, type PlayerAttrs } from '../../store/playerStore';
import { normalizeEquipSlot, slotAcceptsCategory } from '../equipSlots';
import { parseDurationMinutes, parseDurationTurns, statusClockMinutes } from '../gameClock';
import { loadoutRanks } from './castLoadout';
import { checkCastLoss } from './castScene';
import { mvuNumericInput } from './limits';
import { isRelaxedMvu } from './relaxed';
import { itemEffectWithBonus } from '../loadoutItemDetails';
import { quantifyEquipment, quantifySkill, quantifyTalent, refreshEquipment, refreshSkill, refreshTalent } from './abilityNumbers';
import { abilityBasis, withNpcLoadoutNumbers } from './loadoutNumbers';
import { talentNumeric } from './honors';
import { deedKey, importantDeeds, isImportantDeed } from './heroDeeds';
import { itemKey, itemNumericPatch, numericView, pins } from './inventory';
import { skillAdd, skillPatch, skillUpdate, skillView } from './gear';
import { type Data, type Write, bool, castFieldLabel, fieldIssues, check, differences, dimensions, dimKeys, equal, fields, keyOf, line, numeric,
  plain, record, rows, snapshot, strings, tags, textPatch } from './castFields';

const itemText = {
  类型: 'category', 品级: 'gradeDesc', 效果: 'effect', 外观: 'appearance', 获得途径: 'acquisition', 备注: 'notes',
  产地: 'origin', 细分类型: 'subType', 攻防: 'combatStat', 耐久: 'durability', 需求: 'requirement', 词缀: 'affix',
  主动效果: 'activeEffect', 持续时长: 'activeDuration', 评分: 'score', 简介: 'intro', 杀敌数: 'killCount',
  宝石属性: 'gemAttr', 宝石套装: 'gemSet',
} as const;
const itemLabels = {
  id: '_编号', name: '名称', category: '类型', gradeDesc: '品级', effect: '效果', quantity: '数量', equipped: '已装备', equipSlot: '槽位',
  locked: '已锁定', appearance: '外观', acquisition: '获得途径', notes: '备注', tags: '标签', origin: '产地', subType: '细分类型',
  combatStat: '攻防', durability: '耐久', requirement: '需求', affix: '词缀', activeEffect: '主动效果', activeDuration: '持续时长', condBonus: '条件加成',
  score: '评分', intro: '简介', killCount: '杀敌数', enhanceLevel: '_强化等级', equipSet: '_锻造套装', sockets: '_镶嵌孔',
  gems: '_嵌入宝石', gemSlot: '宝石部位', gemAttr: '宝石属性', gemSet: '宝石套装', image: '_有图片', numeric: '数值', addedAt: '_加入时间',
} satisfies Record<Exclude<keyof NpcOwnedItem, 'effectDetail'>, string>;
function itemView(it: NpcOwnedItem) {
  return {
    ...Object.fromEntries(Object.entries(itemLabels).map(([field, key]) =>
      [key, field === 'image' ? !!it.image : snapshot(it[field as keyof NpcOwnedItem]) ?? ''])),
    已锁定: !!it.locked, 已装备: !!it.equipped, 条件加成: !!it.condBonus, 槽位: it.equipped ? plain(it.equipSlot) : '', 标签: snapshot(it.tags ?? []),
    ...(it.effectDetail ? { _补充说明: plain(it.effectDetail) } : {}),
    _强化等级: it.enhanceLevel ?? 0, _镶嵌孔: it.sockets ?? null, _嵌入宝石: snapshot(it.gems ?? []),
    数值: numericView(it.numeric, 'item'), _数值: snapshot(it.numeric ?? {}), ...pins(itemLabels, field => lkItemField(it.id, field)),
  };
}
const talentText = {
  描述: 'desc', 来源: 'source', 效果: 'effect', 品级: 'rarity', 类型: 'category', 等级: 'level', 属性加成: 'attrBonus', 备注: 'note',
} as const;
const titleText = { 获得时间: 'obtainedTime', 额外效果: 'bonusEffect', 品级: 'rarity', 来源: 'source', 效果: 'effect', 描述: 'desc' } as const;
const statusText = { 类型: 'type', 表情: 'emoji', 效果: 'effect', 描述: 'desc', 来源: 'source', 时长: 'durationDesc' } as const;
function statusView(s: StatusEffect) {
  return {
    _编号: s.id, 名称: plain(s.name), ...strings(s, statusText), 倾向: s.tone ?? 'neutral', 标签: snapshot(s.tags ?? []),
    属性加成: Object.fromEntries(dimKeys.map(k => [dimensions[k], s.attrs?.[k] ?? 0])), 解除: false,
    _开始回合: s.startTurn, _持续回合: s.durationTurns ?? null, _起始分钟: s.startGameMin ?? null,
    _到期分钟: s.expireAtMin ?? null, _战斗修正: snapshot(s.combat ?? {}), _添加时间: s.addedAt,
  };
}

// 历史脏档有同名或空编号，提供稳定的显示键，编辑时拒绝歧义定位。
function indexed<T>(list: T[], keyOfRow: (row: T) => string): [string, T][] {
  const keys = list.map(v => plain(keyOfRow(v)));
  const used = new Set(keys);
  return list.map((row, i) => {
    let key = keys[i];
    if (!key || key.startsWith('_') || Object.hasOwn(Object.prototype, key) || key === 'prototype' || keys.indexOf(key) !== i) {
      key = '条目' + i;
      while (used.has(key)) key += '-';
      used.add(key);
    }
    return [key, row];
  });
}

function table<T>(list: T[], key: (row: T) => string, render: (row: T) => Data) {
  return Object.fromEntries(indexed(list, key).map(([id, row]) => [id, render(row)]));
}

export const addRows = ['新增物品', '新增技能', '新增天赋', '新增称号', '新增经历', '新增限时状态', '新增记忆'];
export function castRows(n: NpcRecord, ch?: CharacterData): Data {
  // 旧字符串是时间线末六条的副本。仅在没有结构化记录时回退，不把日常动作重复发出。
  const deeds = n.deedLog?.length ? importantDeeds(n.deedLog) :
    importantDeeds((n.deeds ?? '').split(/\r?\n/).map(text => text.replace(/^\[[^\]]*@[^\]]*\]\s*/, '')));
  return {
    背包: table(n.items ?? [], it => it.id, itemView),
    技能: table(ch?.skills ?? [], s => s.id, s => ({ ...skillView(s, n.id), 遗忘: false })),
    天赋: table(ch?.traits ?? [], t => t.name, t => ({
      名称: plain(t.name), ...strings(t, talentText), _数值: snapshot(t.numeric ?? {}), _获得时间: t.addedAt, 移除: false,
      ...(t.effectDetail ? { _补充说明: plain(t.effectDetail) } : {}),
      数值: { kind: 'talent', rarity: plain(t.numeric?.rarity), profile: plain(t.numeric?.profile), intensity: plain(t.numeric?.intensity) },
      _锁定: Object.entries(talentText).filter(([, field]) => isLockedKey(lkCharTrait(n.id, t.name, field))).map(([k]) => k),
    })),
    称号: table(ch?.titles ?? [], t => t.name, t => ({
      名称: plain(t.name), ...strings(t, titleText), 已佩戴: !!t.equipped, _获得时间: t.addedAt, 移除: false,
    })),
    限时状态: table(n.statusEffects ?? [], s => s.id, statusView),
    // 副职业与配方由独立配方树维护，保留全部条目及进度供剧情引用。
    _副职业: snapshot(ch?.subProfessions ?? []),
    _经历: snapshot(deeds),
    _记忆: snapshot(ch?.memory ?? { shortTerm: [], longTerm: [], core: [] }),
    ...Object.fromEntries(addRows.map(key => [key, []])),
  };
}
export const editableRows = new Map([
  ['背包', 'items'], ['新增物品', 'items'], ['技能', 'skills'], ['新增技能', 'skills'],
  ['天赋', 'traits'], ['新增天赋', 'traits'], ['称号', 'titles'], ['新增称号', 'titles'],
  ['限时状态', 'statusEffects'], ['新增限时状态', 'statusEffects'], ['新增经历', 'deedLog'], ['新增记忆', 'memory'],
]);

function edits<T>(list: T[], key: (row: T) => string, before: Data, after: Data, label: string,
  edit: (row: T, changes: Data) => void) {
  if (!(label in after)) return;
  const old = record(before[label], label);
  const now = fields(after[label], Object.keys(old), label);
  for (const [id, src] of indexed(list, key)) {
    if (equal(old[id], now[id])) continue;
    check(list.filter(v => key(v) === key(src)).length === 1, label + '编号重复，无法写入');
    const was = record(old[id], label);
    const row = fields(now[id], Object.keys(was), label);
    const diff = differences(was, row);
    if (Object.keys(diff).length) edit(src, diff);
  }
}
function additions(list: { name: string }[], change: Data, label: string, add: (row: Data, name: string) => void) {
  if (!(label in change)) return;
  const normalize = label === '新增物品' ? itemKey : keyOf;
  const names = new Set(list.map(t => normalize(t.name)));
  for (const row of rows(change[label], label)) {
    const name = line(row.名称, label + '名称', 80);
    const normalized = normalize(name);
    check(normalized && !names.has(normalized), label + '已有同名条目');
    names.add(normalized);
    add(row, name);
  }
}

function nextId(prefix: string, list: { id: string }[]) {
  const taken = new Set(list.map(v => v.id));
  let seq = 0;
  return () => {
    let id: string;
    do { id = prefix + String(++seq).padStart(2, '0'); } while (taken.has(id));
    taken.add(id);
    return id;
  };
}

function planBag(n: NpcRecord, before: Data, change: Data, write: Write[]) {
  const id = n.id;
  const bag = n.items ?? [];
  const next = nextId('I_' + id + '_', bag);
  const slots = new Set<string>();
  const equip: Write[] = [];
  const keys = [...Object.keys(itemText), '条件加成', '数量', '槽位', '标签', '宝石部位', '数值'];
  const api = useNpc.getState();
  function itemPatch(diff: Data, label: string, item?: NpcOwnedItem) {
    const normalized = loadoutRanks(normalizeNpcItem(diff), '物品');
    for (const key of ['杀敌数', '评分']) {
      if (mvuNumericInput(normalized[key]) !== undefined) normalized[key] = String(numeric(normalized[key], label + key));
    }
    const patch = textPatch<NpcOwnedItem>(normalized, itemText, ['类型', '品级']);
    const durability = patch.durability?.split(/[/／]/);
    if (durability?.length === 2 && durability.every(v => mvuNumericInput(v) !== undefined)) {
      const limit = Number(item?.durability?.match(/^\d+\s*[/／]\s*(\d+)$/)?.[1]);
      const max = limit > 0 ? numeric(durability[1], label + '耐久上限', limit, limit)
        : numeric(durability[1], label + '耐久上限', 1, 9999999);
      patch.durability = numeric(durability[0], label + '耐久', 0, max) + '/' + max;
    }
    if (patch.category && !npcItemTypes.some(c => c === patch.category)) {
      patch.subType ||= patch.category;
      patch.category = '凡物';
    }
    if ('数量' in diff) patch.quantity = numeric(diff.数量, label + '数量', item ? 0 : 1, 999999);
    if ('条件加成' in diff) patch.condBonus = bool(diff.条件加成, '条件加成');
    if ('标签' in diff) patch.tags = tags(diff.标签);
    if ('数值' in diff) patch.numeric = itemNumericPatch(diff.数值, item?.numeric);
    if ('宝石部位' in diff) {
      const slot = diff.宝石部位;
      check(slot === '武器' || slot === '防具' || slot === '饰品' || slot === '通用' || slot === '', '宝石部位无效');
      patch.gemSlot = slot || undefined;
    }
    return patch;
  }
  function slot(itemId: string, category: string, value: unknown) {
    const target = line(value, '槽位', 64, true);
    if (!target) {
      write.push(() => api.unequipNpcItem(id, itemId));
      return;
    }
    // 沿用原物品指令的 NPC 专用开关。关闭时仍接收物品，留在角色的储存空间。
    if (!useSettings.getState().allowAutoEquipNpc) return;
    if (!slotAcceptsCategory(target, category) || slots.has(target)) return;
    const locked = bag.some(it => it.equipped && normalizeEquipSlot(it.equipSlot, it.category) === target &&
      (it.locked || isLockedKey(lkItemField(it.id, 'equipped')) || isLockedKey(lkItemField(it.id, 'equipSlot'))));
    if (locked) return;
    slots.add(target);
    equip.push(() => {
      if (useSettings.getState().allowAutoEquipNpc) api.equipNpcItem(id, itemId, target);
    });
  }
  edits(bag, it => it.id, before, change, '背包', (it, diff) => {
    check(!it.locked, '物品已锁定');
    fields(diff, keys, '背包', []);
    const patch = itemPatch(diff, '背包「' + castFieldLabel(it.name) + '」', it);
    if (it.quantity && patch.quantity !== 0 && ['武器', '防具', '饰品', '法宝'].includes(patch.category ?? it.category)) refreshEquipment(it, patch);
    const changed = Object.keys(patch);
    if ('槽位' in diff) changed.push('equipped', 'equipSlot');
    check(changed.every(key => !isLockedKey(lkItemField(it.id, key))), '物品字段已锁定');
    if (patch.quantity === 0) {
      check(!useLocks.getState().locksWithPrefix(lkItemField(it.id, '')).length, '物品字段已锁定');
      write.push(() => api.consumeNpcItem(id, it.id, it.quantity));
      return;
    }
    if (it.equipped && patch.category && !slotAcceptsCategory(it.equipSlot ?? '', patch.category)) {
      check(!isLockedKey(lkItemField(it.id, 'equipped')) && !isLockedKey(lkItemField(it.id, 'equipSlot')), '物品槽位已锁定');
      write.push(() => api.unequipNpcItem(id, it.id));
    }
    if ('槽位' in diff) slot(it.id, patch.category ?? it.category, diff.槽位);
    if (Object.keys(patch).length) write.push(() => api.updateNpcItem(id, it.id, patch));
  });
  let position = 0;
  additions(bag, change, '新增物品', (entry, name) => {
    const raw = normalizeNpcItem(entry);
    const row = withNpcLoadoutNumbers('新增物品', raw, n);
    fields(row, ['名称', '属性加成', ...keys], '新增物品', ['名称', '类型', '品级', '效果']);
    const patch = itemPatch(row, '物品第' + (++position) + '件「' + castFieldLabel(name) + '」');
    if ('属性加成' in row) patch.effect = itemEffectWithBonus(patch.effect ?? '',
      line(row.属性加成, '物品属性加成', 512), patch.affix, patch.combatStat);
    check(!isResourcePseudoItem({ name }), '点数与货币不是物品');
    const newId = next();
    check(!useLocks.getState().locksWithPrefix(lkItemField(newId, '')).length, '物品编号对应的字段已锁定');
    const item: NpcOwnedItem = { id: newId, name, category: patch.category!, gradeDesc: patch.gradeDesc!, effect: patch.effect!,
      quantity: 1, equipped: false, addedAt: Date.now(), ...patch };
    const equippedItem = ['武器', '防具', '饰品', '法宝'].includes(item.category) ? quantifyEquipment(item) : item;
    write.push(() => api.addNpcItem(id, equippedItem));
    if (row.槽位 !== undefined && row.槽位 !== '') slot(newId, item.category, row.槽位);
  });
  write.push(...equip);
}

function planAbilities(n: NpcRecord, ch: CharacterData | undefined, before: Data, change: Data, write: Write[], narrative: string) {
  const id = n.id;
  function lost(diff: Data, name: string, field: '遗忘' | '移除', lockPrefix?: string) {
    if (!(field in diff)) return false;
    check(diff[field] === true, field + '必须为 true');
    check(Object.keys(diff).length === 1, field + '与同轮改写冲突');
    if (lockPrefix) check(!useLocks.getState().locksWithPrefix(lockPrefix).length, name + '字段已锁定');
    checkCastLoss(n, name, narrative);
    return true;
  }
  const api = useCharacters.getState();
  const skills = ch?.skills ?? [], talents = ch?.traits ?? [], titles = ch?.titles ?? [];
  const next = nextId('S_' + id + '_', skills);
  edits(skills, s => s.id, before, change, '技能', (s, diff) => {
    if (lost(diff, s.name, '遗忘', lkCharSkill(id, s.name, ''))) {
      check(skills.filter(x => x.id === s.id || keyOf(x.name) === keyOf(s.id)).length === 1, '技能编号有歧义');
      write.push(() => api.removeSkill(id, s.id));
      return;
    }
    const parsed = skillUpdate.safeParse(loadoutRanks(diff, '技能'));
    if (!parsed.success) check(false, '技能字段无效（' + castFieldLabel(s.name) + '），' + fieldIssues(diff, parsed.error.issues));
    const patch = refreshSkill(s, skillPatch(parsed.data, s), abilityBasis(n));
    check(Object.keys(patch).every(key => !isLockedKey(lkCharSkill(id, s.name, key))) &&
      (!patch.rarity || !isLockedKey(lkCharSkill(id, s.name, 'grade'))), '技能字段已锁定');
    write.push(() => api.updateSkill(id, s.id, patch));
  });
  additions(skills, change, '新增技能', (row, name) => {
    check(!useLocks.getState().locksWithPrefix(lkCharSkill(id, name, '')).length, castFieldLabel(name) + '技能字段已锁定');
    const parsed = skillAdd.safeParse(loadoutRanks(row, '技能'));
    if (!parsed.success) check(false, '技能字段无效（' + castFieldLabel(name) + '），' + fieldIssues(row, parsed.error.issues));
    check(!isQuestName(name) && !/^配方\s*[:：]/.test(name), '技能字段无效，名称不能是任务或配方');
    const p = parsed.data;
    const skill: Omit<Skill, 'addedAt'> = { id: next(), name, skillType: p.类型, level: p.等级, desc: p.描述 ?? '',
      effect: p.效果, rarity: '普通', ...skillPatch(p) };
    const quantified = quantifySkill(skill, abilityBasis(n));
    write.push(() => api.addSkill(id, quantified));
  });

  const grades = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
  function traitPatch(row: Data, src?: Talent) {
    const patch = textPatch<Talent>(loadoutRanks(row, '天赋'), talentText, ['品级', '效果']);
    if ('数值' in row) patch.numeric = talentNumeric(row.数值, src?.numeric);
    if (patch.rarity) {
      const rank = grades.indexOf(patch.rarity);
      check(rank >= 0 || patch.rarity === '负面', '天赋品级无效');
    }
    return patch;
  }
  edits(talents, t => t.name, before, change, '天赋', (t, diff) => {
    if (lost(diff, t.name, '移除', lkCharTrait(id, t.name, ''))) {
      write.push(() => api.removeTrait(id, t.name));
      return;
    }
    fields(diff, [...Object.keys(talentText), '数值'], '天赋', []);
    const patch = refreshTalent(t, traitPatch(diff, t), abilityBasis(n));
    check(Object.keys(patch).every(key => !isLockedKey(lkCharTrait(id, t.name, key))), '天赋字段已锁定');
    write.push(() => api.updateTrait(id, t.name, patch));
  });
  additions(talents, change, '新增天赋', (row, name) => {
    fields(row, ['名称', ...Object.keys(talentText), '数值'], '新增天赋', ['名称', '品级', '效果']);
    check(!useLocks.getState().locksWithPrefix(lkCharTrait(id, name, '')).length, castFieldLabel(name) + '天赋字段已锁定');
    const patch = traitPatch(row);
    const trait = quantifyTalent({ name, effect: patch.effect!, rarity: patch.rarity!, desc: '', ...patch }, abilityBasis(n));
    write.push(() => api.addTrait(id, trait));
  });

  const pending: Omit<Title, 'addedAt'>[] = [];
  let removed = 0;
  edits(titles, t => t.name, before, change, '称号', (t, diff) => {
    if (lost(diff, t.name, '移除')) {
      removed++;
      write.push(() => api.removeTitle(id, t.name));
      return;
    }
    fields(diff, [...Object.keys(titleText), '已佩戴'], '称号', []);
    pending.push({ ...t, ...textPatch<Title>(loadoutRanks(diff, '称号'), titleText, ['品级']),
      equipped: '已佩戴' in diff ? bool(diff.已佩戴, '已佩戴') : t.equipped });
  });
  let count = titles.length - removed;
  additions(titles, change, '新增称号', (row, name) => {
    fields(row, ['名称', ...Object.keys(titleText), '已佩戴'], '新增称号', ['名称', '品级']);
    const patch = textPatch<Title>(loadoutRanks(row, '称号'), titleText, ['品级']);
    check(++count <= 50, '称号库已满');
    pending.push({ name, ...patch, rarity: patch.rarity!, equipped: '已佩戴' in row && bool(row.已佩戴, '已佩戴') });
  });
  // 多条同时佩戴时按最后一次明确选择，其他称号全部入库。
  const target = [...pending].reverse().find(t => t.equipped && !titles.some(old => old.name === t.name && old.equipped));
  for (const t of pending) if (t !== target) write.push(() => api.addTitle(id, t));
  if (target) write.push(() => api.addTitle(id, target));
}

function planStatuses(id: string, list: StatusEffect[], before: Data, change: Data, write: Write[]) {
  const next = nextId('ST_' + id + '_', list);
  const api = useNpc.getState();
  const store = usePlayer.getState();
  const allowed = [...Object.keys(statusText), '标签', '属性加成', '倾向'];
  function statusPatch(row: Data, old?: StatusEffect) {
    const patch = textPatch<StatusEffect>(row, statusText, ['时长']);
    if ('标签' in row) patch.tags = tags(row.标签);
    if ('倾向' in row) {
      const tone = row.倾向;
      check(tone === 'buff' || tone === 'debuff' || tone === 'neutral', '状态倾向无效');
      patch.tone = tone;
    }
    if ('属性加成' in row) {
      const attrs: Partial<PlayerAttrs> = {};
      const input = fields(row.属性加成, Object.values(dimensions), '状态属性加成', []);
      for (const key of dimKeys) if (dimensions[key] in input) {
        attrs[key] = numeric(input[dimensions[key]], dimensions[key], -9999, 9999);
      }
      patch.attrs = attrs;
    }
    let minutes = parseDurationMinutes(patch.durationDesc);
    if (patch.durationDesc) {
      const raw = patch.durationDesc;
      const match = /([+-]?\d+(?:\.\d+)?)\s*回合/.exec(raw);
      const turns = match ? Number(match[1]) : parseDurationTurns(raw);
      if (minutes !== null && /[-−]\s*\d/.test(raw)) minutes = -minutes;
      const span = numeric(turns ?? minutes, '时长', 1, 1000000);
      if (turns !== null) {
        if (span !== turns) patch.durationDesc = span + '回合';
        patch.durationTurns = span;
      } else {
        if (span !== minutes) patch.durationDesc = span + '分钟';
        minutes = span;
        patch.durationTurns = undefined;
      }
    }
    const item = { id: next(), name: '', startTurn: 0, addedAt: Date.now(), ...old, ...patch };
    if (!old) item.name = line(row.名称, '状态名', 80);
    write.push(() => {
      if (patch.durationDesc) {
        const { turnCount, worldTime, paradiseTime } = useMisc.getState();
        // 开局可能只有轮回历，或两种时钟均未初始化。原时长保留，首个有效时间再开始倒计时。
        const start = statusClockMinutes(worldTime, paradiseTime);
        item.startTurn = turnCount;
        item.startGameMin = start;
        item.expireAtMin = start !== null && minutes !== null ? start + minutes : null;
      }
      if (id === 'B1') store.addStatusEffect(item);
      else api.addNpcStatus(id, item);
    });
  }
  edits(list, s => s.id, before, change, '限时状态', (s, diff) => {
    fields(diff, [...allowed, '解除'], '限时状态', []);
    if ('解除' in diff) {
      check(diff.解除 === true, '解除必须为 true');
      write.push(() => id === 'B1' ? store.removeStatusEffect(s.id) : api.removeNpcStatus(id, s.id));
    } else statusPatch(diff, s);
  });
  additions(list, change, '新增限时状态', row => {
    // 新状态有时照抄现有表里的默认值。解除=true 仍只能用于一个已存在的编号。
    const echo = isRelaxedMvu() && row.解除 === false;
    fields(row, ['名称', ...allowed, ...(echo ? ['解除'] : [])], '新增限时状态', ['名称', '时长']);
    statusPatch(row);
  });
}

export function playerStatusView(): { 限时状态: Data; 新增限时状态: unknown[] } {
  const list = usePlayer.getState().profile.statusEffects ?? [];
  return { 限时状态: table(list, s => s.id, statusView), 新增限时状态: [] };
}

export function planPlayerStatuses(before: Data, after: Data, _narrative = ''): Write {
  const live = playerStatusView();
  const keys = Object.keys(live);
  fields(before, keys, '主角原有限时状态');
  fields(after, keys, '主角限时状态');
  check(keys.every(k => equal(before[k], live[k as keyof typeof live])), '主角限时状态已变化');
  const change = differences(before, after);
  const write: Write[] = [];
  const list = usePlayer.getState().profile.statusEffects;
  const unlock = () => check(!write.length || !isLockedKey(lkPlayerField('statusEffects')), '主角限时状态已锁定');
  verifyMvuPowerStatus(change);
  planStatuses('B1', list ?? [], before, change, write);
  unlock();
  return () => {
    if (!write.length) return;
    unlock();
    check(usePlayer.getState().profile.statusEffects === list, '主角限时状态在写入前已变化');
    for (const apply of write) apply();
  };
}

export function planCastRows(n: NpcRecord, before: Data, change: Data, write: Write[], narrative: string) {
  const id = n.id, ch = useCharacters.getState().characters[id];
  for (const [key, field] of editableRows) {
    if (key in change) check(!isLockedKey(lkNpcField(id, field)), id + ' 的' + key + '已锁定');
  }
  planBag(n, before, change, write);
  planAbilities(n, ch, before, change, write, narrative);
  planStatuses(id, n.statusEffects ?? [], before, change, write);
  let recorded = false;
  for (const key of ['新增经历', '新增记忆']) {
    if (!(key in change)) continue;
    const label = key === '新增经历' ? '描述' : '内容';
    for (const row of rows(change[key], key)) {
      fields(row, ['时间', '地点', label], key, [label]);
      const time = '时间' in row ? line(row.时间, '时间', 80, true) : useMisc.getState().worldTime;
      const location = '地点' in row ? line(row.地点, '地点', 160, true) : '';
      const content = line(row[label], label);
      if (key === '新增经历') {
        if (recorded || !isImportantDeed(content) || n.deedLog?.some(d => deedKey(d.description) === deedKey(content))) continue;
        recorded = true;
        write.push(() => useNpc.getState().appendDeed(id, { time, location, description: content }));
      } else write.push(() => useCharacters.getState().appendMemory(id, { time, location, content }));
    }
  }
}
