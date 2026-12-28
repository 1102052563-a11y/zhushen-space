import { isLockedKey, lkNpcField } from '../../store/lockStore';
import type { NpcRecord } from '../../store/npcStore';
import { archiveField, canUsePrivateArchive, isPrivateArchiveKey, mergePrivateArchive, PRIVATE_ARCHIVE_CONTAINERS } from '../privateArchive';
import { PRIVATE_KEYS } from '../privateCols';
import { check, record, type Data } from './castFields';

export const privateColumn = (key: string) =>
  PRIVATE_KEYS.has(key) || isPrivateArchiveKey(key) || PRIVATE_ARCHIVE_CONTAINERS.includes(key);

// 仅在明确的档案容器内解释同义词，不能把普通「关系」改成私密关系。
export function privateCard(row: Data): Data {
  const keys = PRIVATE_ARCHIVE_CONTAINERS.filter(k => Object.hasOwn(row, k));
  if (!keys.length) return row;
  check(keys.length === 1, '私密档案不能重复提供');
  const { [keys[0]]: value, ...rest } = row;
  const archive = record(value, '私密档案');
  return { ...rest, 私密档案: archive };
}

export function privatePatch(n: NpcRecord, value: unknown) {
  check(canUsePrivateArchive(n), '仅可更新已确认成年的女性 NPC 私密档案');
  check(!isLockedKey(lkNpcField(n.id, 'privateArchive')), '私密档案已锁定');
  try { return mergePrivateArchive(n, value); }
  catch (e) { check(false, e instanceof Error ? e.message : '私密档案格式不正确'); }
}

export function privatePath(field: string) {
  const [container, key, ...rest] = field.split('/');
  if (!PRIVATE_ARCHIVE_CONTAINERS.includes(container)) return field;
  if (!key && !rest.length) return '私密档案';
  const canonical = archiveField(key);
  check(canonical && !rest.length, '私密档案子字段无效');
  return '私密档案/' + canonical;
}

export function hiddenArchivePath(parts: string[]) {
  if (!['在场NPC', 'NPC', '新增NPC', '宠物', '新增宠物', '人物档案库'].includes(parts[0])) return false;
  if (parts.length < 3) return false;
  return privateColumn(parts[2]) || (parts[2] === '附加信息' && !!parts[3] && privateColumn(parts[3]));
}

// 同一批里可能先写心绪，随后写补录或经历。只在私密对象这一层合并，保留其余 JSONPatch 语义。
export function archiveReplacement(parts: string[], old: unknown, value: unknown) {
  if (parts.length !== 3 || parts[2] !== '私密档案' || !['在场NPC', '新增NPC'].includes(parts[0])) return value;
  const base = record(old, '已有私密档案');
  const patch = record(value, '私密档案');
  const next: Data = {};
  for (const [raw, v] of Object.entries(patch)) {
    const canonical = archiveField(raw);
    check(canonical, '私密档案包含未定义字段');
    check(!Object.hasOwn(next, canonical) || next[canonical] === v, '私密档案同一字段重复且不一致');
    next[canonical] = v;
  }
  return { ...base, ...next };
}
