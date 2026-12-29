import { isLockedKey, lkNpcField } from '../../store/lockStore';
import type { NpcRecord } from '../../store/npcStore';
import { archiveField, canUsePrivateArchive, isArchiveUnknown, isPrivateArchiveKey, mergePrivateArchive, PRIVATE_ARCHIVE_CONTAINERS, staleArchiveFill } from '../privateArchive';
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
  check(canUsePrivateArchive(n), '仅女性人形 NPC 可更新私密档案');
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

const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);

// 只处理已解析到现有人物编号的固定栏。行动前在场的人可以先离场再补档，
// 但不能覆盖本轮更早的写入。新增人物、主角、宠物与自定义字段沿用各自的协议。
export function npcProfileInsert(before: Data, after: Data, path: string, value: unknown): 'replace' | 'blocked' | undefined {
  const match = /^\/在场NPC\/(C\d{1,12})\/(生物强度|私密档案)(?:\/([^/]+))?$/.exec(path);
  if (!match || !object(before.在场NPC) || !object(after.在场NPC)) return;
  const [, id, field, leaf] = match;
  const actor = before.在场NPC[id], row = after.在场NPC[id];
  if (!object(actor) || !object(row) || !Object.hasOwn(actor, field) || !Object.hasOwn(row, field)) return;
  if (actor.在场 !== true || !Array.isArray(actor._锁定) || actor._锁定.includes(field)) return 'blocked';
  if (field === '生物强度') {
    if (leaf || typeof value !== 'string' || !/^T\s*\d+(?:$|[·\s])/i.test(value.trim())) return 'blocked';
    return [actor[field], row[field]].every(v => typeof v === 'string' && (!v.trim() || v === value))
      ? 'replace' : 'blocked';
  }
  const base = actor[field], current = row[field];
  if (!object(base) || !object(current)) return 'blocked';
  if (leaf && !Object.hasOwn(current, leaf)) return; // 真正新增的单个子项仍用 insert。
  const patch = leaf ? { [leaf]: value } : value;
  if (!object(patch)) return 'blocked';
  // 已知的零值、旧卡别名和同一回合刚补的内容均受保护。冲突不整档覆盖。
  for (const [raw, next] of Object.entries(patch)) {
    const key = archiveField(raw);
    if (!key || [base[key], current[key]].some(old => !isArchiveUnknown(old) && old !== next)) return 'blocked';
  }
  return 'replace';
}

export function recoverStaleArchive(after: Data, path: string, value: unknown) {
  const id = /^\/在场NPC\/(C\d{1,12})\/私密档案$/.exec(path)?.[1];
  if (!id || !object(after.在场NPC) || !object(value)) return;
  const row = after.在场NPC[id];
  if (!object(row) || !object(row.私密档案) || !Array.isArray(row._锁定) || row._锁定.includes('私密档案')) return;
  return staleArchiveFill(row.私密档案, value);
}

// 同一批里可能先写心绪，随后写经历。只在私密对象这一层合并，保留其余 JSONPatch 语义。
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
