import { isLockedKey, lkNpcAttr, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { type NpcRecord } from '../../store/npcStore';
import { BIO_TIER_NAMES, clampToTierWindow, nominalTierNum, peakCapForTier, tierWindow } from '../bioStrength';
import { attrCapForTier, lvFromRealm, TIERS, TIER_LEVEL_RANGE } from '../derivedStats';
import { DISP_AXES, DISP_DEFAULT, DISP_ZH, nearName } from '../dispositionGuard';
import { planRelationship, relationshipName, type RelationAxis } from '../npcRelationship';
import { currentWorldPeakTier } from '../evolutionWorldLore';
import { ATTR_STEP_BASE, ATTR_STEP_PCT, ATTR_STEP_STRONG_BASE, ATTR_STEP_STRONG_PCT, BREAKTHROUGH_KW,
  EVIDENCE_WIN, LV_STEP_MAX, parseRealmParts, TIER_STEP_MAX, tierIdxOf } from '../npcGrowthGuard';
import { npcLuckBase } from '../narrativeVitals';
import { isCompanionTag, isPetLike } from '../petEvolution';
import { canUsePrivateArchive, PRIVATE_ARCHIVE_CONTAINERS, readPrivateArchive } from '../privateArchive';
import { privateColumn, privatePatch } from './privateCast';
import { isRelaxedMvu } from './relaxed';
import { type Data, bool, check, dimensions, dimKeys, fields, line, numeric, plain, record, snapshot, strings, textPatch } from './castFields';

const text = {
  性格: 'personality', 对主角称呼: 'callPlayer', 背景: 'background', 内心想法: 'innerThought',
  外观: 'appearance5', 常驻外貌: 'baseAppearance', 当前动机: 'motiveNow', 短期目标: 'shortGoal', 长期目标: 'longGoal',
  外貌详情: 'appearanceDetail', 头衔: 'title', 职业: 'profession', 竞技场排名: 'arenaRank', 烙印等级: 'brandLevel',
  契约者编号: 'contractorId', 所属冒险团: 'affiliatedTeam', 单位类型: 'unitType', 年龄: 'age', 评价: 'review',
  自述: 'selfNarration', 范例台词: 'sampleLines', 原则底线: 'principles', 生图标签: 'imageTags',
  新增小传: 'lifeStory', 新增心声: 'innerVoice',
} as const;
// 小传只向模型公开是否已有内容。改写已有小传由玩家在详情页单独发起。
const frozen = ['contractorId', 'lifeStory'];
const extraNames = ['化名', '伪装境界', '驻颜理由', '外貌年龄', '额外寿元', '位置', '种族', '所属势力', '立场'];
const axes = Object.fromEntries(DISP_AXES.map(k => [DISP_ZH[k], k]));
// 自动恢复可选字段时，必须把首建资格与完整档案视作不可拆分的一组。
export const initialArchiveFields = new Set(['性别', '年龄', '形态', '类别', '人物类型', ...PRIVATE_ARCHIVE_CONTAINERS]);
export const profileFields = new Map<string, string>(Object.entries({
  ...text, ...axes, 性别: 'gender', 形态: 'bodyType', 战斗中: 'inCombat', 附加信息: 'extra', 私密档案: 'privateArchive',
  阶位: 'realm', 生物强度: 'bioStrength', 基础属性: 'attrs', 幸运增量: 'luckDelta', 退出队伍: 'partyMember',
}));

// 画面资源、幕后心声和只在详情页读取的小传不回灌正文。保留独立的写入口，避免把旧文本意外清空。
export function profileView(n: NpcRecord): Data & { _锁定: string[] } {
  const { 新增小传: _life, 新增心声: _voice, ...publicText } = text;
  const extras = Object.fromEntries(Object.entries(n.extra ?? {}).filter(([k]) =>
    !privateColumn(k) && !k.startsWith('_') && !Object.hasOwn(Object.prototype, k) && k !== 'prototype'));
  for (const key of extraNames) extras[key] ??= '';
  return {
    ...strings(n, publicText), 性别: n.gender, 形态: n.bodyType ?? '', 战斗中: n.inCombat,
    阶位: plain(n.realm), 生物强度: plain(n.bioStrength), 附加信息: snapshot(extras),
    ...(canUsePrivateArchive(n) ? { 私密档案: readPrivateArchive(n) } : {}),
    ...Object.fromEntries(DISP_AXES.map(k => [DISP_ZH[k], n[k] ?? DISP_DEFAULT[k]])),
    基础属性: Object.fromEntries(dimKeys.map(k => [dimensions[k], n.attrs?.[k] ?? 5])),
    幸运增量: n.luckDelta ?? 0, _已建档属性: !!n.attrsEstablished, _属性锁定: !!n.attrsLocked,
    _真实属性: snapshot(n.realAttrs ?? {}), _属性点: n.attrPoints ?? 0, _真实属性点: n.realAttrPoints ?? 0, _技能点: n.skillPoints ?? 0,
    _HP系数: snapshot(n.hpRatio ?? {}), _EP系数: snapshot(n.epRatio ?? {}),
    _已有小传: !!n.lifeStory, 新增小传: '', _心声回合: n.innerVoiceAt ?? null, 新增心声: '',
    _归属世界: plain(n.worldName), _队伍职责: plain(n.partyRole),
    退出队伍: false, _好友: !!n.isFriend, _羁绊: !!n.isBond, _长期保留: !!n.keepForever,
    _有头像: !!n.avatar, _头像标签: plain(n.avatarTags), _头像提示词: snapshot(n.avatarPrompt ?? ''),
    _形象特征: snapshot(n.imageDna ?? null), _助战: !!n.assistCardId,
    _自主行动: snapshot(n.auto ?? null), _已发初始装备: !!n.kitDone, _最近在场回合: n.lastSeenTurn ?? null,
    _锁定: [...Array.from(profileFields).filter(([_label, field]) =>
      isLockedKey(lkNpcField(n.id, field)) || (frozen.includes(field) && n[field as keyof NpcRecord]))
      .map(([label]) => label), ...dimKeys.filter(k => isLockedKey(lkNpcAttr(n.id, k))).map(k => dimensions[k]),
      ...extraNames.filter(key => isLockedKey(lkNpcField(n.id, key))).map(key => '附加信息/' + key)],
  };
}

export function profilePatch(n: NpcRecord, diff: Data, narrative: string, fresh = false, eventId?: string) {
  // 年龄、烙印、排名和编号在档案内都是字符串。模型可能返回整数，带前导零的字符串按原样保留。
  const values = { ...diff };
  for (const key of ['年龄', '烙印等级', '竞技场排名', '契约者编号']) {
    const value = values[key];
    if (typeof value !== 'number') continue;
    if (key === '契约者编号') {
      check(Number.isSafeInteger(value) && value >= 0, '契约者编号格式不正确');
      values[key] = String(value);
    } else values[key] = String(numeric(value, key));
  }
  const patch = textPatch<NpcRecord>(values, text);
  if (isPetLike(n) && n.profession && patch.profession !== undefined) check(patch.profession === n.profession, '宠物种类只读');
  const id = n.id, name = n.name.split('|')[0].trim();
  for (const [label, key] of profileFields) {
    if (!(label in diff)) continue;
    check(!isLockedKey(lkNpcField(id, key)), name + ' 的' + label + '已锁定');
    if (frozen.includes(key)) check(!n[key as keyof NpcRecord], label + '已建档，只能首次补全');
  }
  if ('性别' in diff) {
    check(diff.性别 === '男' || diff.性别 === '女', '性别格式不正确');
    patch.gender = diff.性别;
  }
  if ('形态' in diff) {
    const body = diff.形态;
    check(body === '人形' || body === '兽形' || body === '非人形' || body === '', '形态格式不正确');
    patch.bodyType = body;
  }
  if ('私密档案' in diff) {
    check(fresh || canUsePrivateArchive(n), '本轮人物不可更新私密档案');
    patch.privateArchive = privatePatch({ ...n, ...patch }, diff.私密档案);
  }
  if ('战斗中' in diff) patch.inCombat = bool(diff.战斗中, '战斗中');
  if ('退出队伍' in diff) bool(diff.退出队伍, '退出队伍');
  if ('新增心声' in diff) patch.innerVoiceAt = useMisc.getState().turnCount;
  if ('附加信息' in diff) {
    const extra = record(diff.附加信息, '附加信息');
    const change = Object.entries(extra).filter(([k, v]) => v !== plain(n.extra?.[k]));
    const patchExtra = { ...n.extra };
    for (const [key, val] of change) {
      check(!privateColumn(key) && !key.startsWith('_') && !Object.hasOwn(Object.prototype, key) &&
        !isLockedKey(lkNpcField(id, key)) && line(key, '附加信息键', 64) === key, '附加字段不可用');
      patchExtra[key] = line(val, key, 2048, true);
    }
    patch.extra = patchExtra;
  }
  // 正式 JSONPatch 先按协议求出目标值，再与常规演化共用本轮基准。
  // 兼容没有行动批次的旧版宽松档案校正。新建档仍按明确的初始设定处理。
  const relaxed = isRelaxedMvu();
  const valuesByAxis: Partial<Record<RelationAxis, number>> = {};
  for (const key of [...DISP_AXES, 'favor'] as const) {
    const label = key === 'favor' ? '好感度' : DISP_ZH[key];
    if (!(label in diff)) continue;
    if (fresh) {
      if (key !== 'favor') patch[key] = numeric(diff[label], label, 0, 100);
    } else valuesByAxis[key] = numeric(diff[label], label, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, false);
  }
  if (Object.keys(valuesByAxis).length) {
    const { turnCount: turn, worldName: world } = useMisc.getState();
    const result = planRelationship(n, valuesByAxis, {
      turn, world, narrative, name: relationshipName(n, narrative),
      eventId, legacyRelaxed: !eventId && relaxed,
    });
    for (const key of Object.keys(valuesByAxis) as RelationAxis[]) {
      const actual = result[key] ?? n[key];
      if (actual != null && actual !== valuesByAxis[key]) {
        numeric(valuesByAxis[key], key === 'favor' ? '好感度' : DISP_ZH[key], actual, actual);
      }
    }
    Object.assign(patch, result);
  }
  const strong = !fresh && '基础属性' in diff && (relaxed || nearName(name, narrative, BREAKTHROUGH_KW, EVIDENCE_WIN));
  if ('阶位' in diff) {
    const input = line(diff.阶位, '阶位', 120);
    const target = parseRealmParts(input);
    check(target.tierIdx >= 0 && !target.id.includes('|'), '阶位格式不正确');
    const old = parseRealmParts(n.realm);
    const role = old.id.trim() || target.id.trim();
    const prevIdx = fresh ? -1 : old.tierIdx;
    const peak = isCompanionTag(n) ? -1 : tierIdxOf(currentWorldPeakTier());
    const tierCap = Math.min(prevIdx < 0 ? TIERS.length - 1 : prevIdx + TIER_STEP_MAX,
      peak < 0 ? TIERS.length - 1 : Math.max(prevIdx, peak));
    const idx = numeric(target.tierIdx + 1, '阶位', 1, tierCap + 1) - 1;
    const tier = TIERS[idx];
    const [lo, hi] = TIER_LEVEL_RANGE[tier];
    const rawLv = /Lv\.?\s*([+-]?\d+(?:\.\d+)?)/i.exec(input.split('|')[0])?.[1];
    const maxLv = prevIdx < 0 || idx < prevIdx ? hi : Math.min(hi,
      (idx > prevIdx ? lo : old.lv ?? lo) + LV_STEP_MAX);
    const requested = rawLv ?? (idx === prevIdx ? old.lv : prevIdx >= 0 && idx > prevIdx ? lo : null);
    const level = requested === null ? '' : '·Lv.' + numeric(requested, '等级', lo, maxLv);
    patch.realm = tier + level + (role ? '|' + role : '');
  }
  const realm = patch.realm ?? n.realm;
  const tn = nominalTierNum(realm, lvFromRealm(realm));
  if ('生物强度' in diff) {
    const match = /^T\s*([+-]?\d+(?:\.\d+)?)(?:$|[·\s])/i.exec(line(diff.生物强度, '生物强度', 80));
    check(match, '生物强度格式不正确');
    const [lo, hi] = tierWindow(tn);
    const prev = !fresh && /T\s*(\d+)/i.exec(n.bioStrength ?? '');
    const rank = numeric(match[1], '生物强度', lo, prev ? Math.min(hi, clampToTierWindow(+prev[1], tn) + 1) : hi);
    patch.bioStrength = 'T' + rank + '·' + BIO_TIER_NAMES[rank];
  }
  const oldLuck = n.luckDelta ?? 0;
  if ('幸运增量' in diff) {
    check(!n.attrsLocked && !isLockedKey(lkNpcAttr(id, 'luck')), '幸运已锁定');
    patch.luckDelta = numeric(diff.幸运增量, '幸运增量', oldLuck - 8, oldLuck + 8);
  }
  if ('基础属性' in diff) {
    check(!n.attrsLocked, '基础属性已锁定');
    const desired = fields(diff.基础属性, Object.values(dimensions), '基础属性', []);
    const attrs = { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5, ...n.attrs };
    const bio = /T\s*(\d+)/i.exec(patch.bioStrength ?? n.bioStrength ?? '');
    const cap = Math.min(attrCapForTier(realm), bio ? peakCapForTier(clampToTierWindow(+bio[1], tn), tn) : Infinity);
    for (const k of dimKeys) {
      const label = dimensions[k];
      if (!(label in desired) || (!fresh && attrs[k] === desired[label])) continue;
      check(!isLockedKey(lkNpcAttr(id, k)), label + '已锁定');
      const max = k === 'luck' ? Math.max(20, attrCapForTier(realm)) : cap;
      const prev = Math.min(max, Math.max(0, attrs[k]));
      const step = fresh || !n.attrs ? max : strong
        ? Math.max(ATTR_STEP_STRONG_BASE, Math.round(prev * ATTR_STEP_STRONG_PCT))
        : Math.max(ATTR_STEP_BASE, Math.round(prev * ATTR_STEP_PCT));
      attrs[k] = numeric(desired[label], label, Math.max(0, prev - step), Math.min(max, prev + step));
    }
    // 幸运沿用现有 base + delta 存储约定，显式增量优先，避免两次叠加。
    if ('幸运' in desired && (fresh || attrs.luck !== (n.attrs?.luck ?? 5)) && patch.luckDelta === undefined) {
      check(!isLockedKey(lkNpcField(id, 'luckDelta')), '幸运增量已锁定');
      const delta = attrs.luck - npcLuckBase({ ...n, ...patch, attrs });
      patch.luckDelta = fresh ? delta : numeric(delta, '幸运增量', oldLuck - 8, oldLuck + 8);
    }
    patch.attrs = attrs;
    patch.attrsEstablished = true;
  }
  return patch;
}
