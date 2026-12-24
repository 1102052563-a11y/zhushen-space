import { useNpc, type NpcRecord } from '../store/npcStore';
import { usePlayer, type PlayerProfile } from '../store/playerStore';

// DNA 是角色档案上的可选小补丁。缺字段沿用档案，空串表示主动留空。
// 不复制头像、装备或剧情字段，也不改回游戏中的人物设定。
export const dnaForms = ['默认', '人形', '兽形', '非人形'] as const;
export type DnaForm = typeof dnaForms[number];
export type DnaLocks = { appearance?: string; imageTags?: string };
export interface ImageDna {
  aliases?: string[];
  active?: DnaForm;
  forms?: Partial<Record<DnaForm, DnaLocks>>;
}
export type DnaRole = PlayerProfile | NpcRecord;

export function dnaRole(id: string) {
  return id === 'B1' ? usePlayer.getState().profile : useNpc.getState().npcs[id];
}

export function dnaForm(role: DnaRole): DnaForm {
  return role.imageDna?.active && dnaForms.includes(role.imageDna.active) ? role.imageDna.active : '默认';
}

export function dnaAliases(role: DnaRole): string[] {
  const aliases = role.imageDna?.aliases;
  return Array.isArray(aliases) ? aliases.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [];
}

export function dnaLocks(role: DnaRole, form = dnaForm(role)): DnaLocks {
  const lock = role.imageDna?.forms?.[form];
  return {
    appearance: typeof lock?.appearance === 'string' ? lock.appearance : undefined,
    imageTags: typeof lock?.imageTags === 'string' ? lock.imageTags : undefined,
  };
}

function differentShape(role: DnaRole) {
  const form = dnaForm(role);
  return form !== '默认' && form !== (role.bodyType || '人形');
}

export function dnaSource(role: DnaRole) {
  if (differentShape(role)) return { appearance: '', imageTags: '' };
  const face = 'id' in role
    ? role.appearanceDetail || role.appearance5?.split('|')[4]
    : role.appearance;
  return { appearance: (role.baseAppearance || face || '').trim(), imageTags: (role.imageTags || '').trim() };
}

// 只写当前可编辑的字段。即使别名和形态在同一次点击中先后提交，也不会用旧对象互相覆盖。
export function editImageDna(id: string, patch: Partial<DnaLocks & { aliases: string; active: DnaForm }>) {
  const role = dnaRole(id);
  if (!role) return;
  const next: ImageDna = { ...role.imageDna };
  if (patch.aliases !== undefined) {
    const names = patch.aliases.split(/[,，、;；\n]/).map(s => s.trim()).filter(s => !!s && s !== role.name && s !== id);
    const aliases = [...new Set(names)];
    if (aliases.length) next.aliases = aliases;
    else delete next.aliases;
  }
  if (patch.active) {
    if (patch.active === '默认') delete next.active;
    else next.active = patch.active;
  }
  if ('appearance' in patch || 'imageTags' in patch) {
    const form = patch.active ?? dnaForm(role);
    const locks = dnaLocks(role, form);
    for (const key of ['appearance', 'imageTags'] as const) {
      if (key in patch) locks[key] = patch[key]?.trim();
      if (locks[key] === undefined) delete locks[key];
    }
    const forms = { ...next.forms };
    if (Object.keys(locks).length) forms[form] = locks;
    else delete forms[form];
    if (Object.keys(forms).length) next.forms = forms;
    else delete next.forms;
  }
  const imageDna = Object.keys(next).length ? next : undefined;
  if (id === 'B1') usePlayer.getState().setProfile({ imageDna });
  else useNpc.getState().upsertNpc(id, { imageDna }, { manual: true });
}

export function portraitDnaLocks(id?: string): DnaLocks & { bodyType?: string } {
  const role = id ? dnaRole(id) : undefined;
  if (!role?.imageDna) return {};
  const form = dnaForm(role);
  const locks = dnaLocks(role);
  // 跨物种换形态时，旧形态的脸和人物计数标签不能污染当前形态。
  if (differentShape(role)) {
    locks.appearance ??= '';
    locks.imageTags ??= '';
  }
  return { ...locks, bodyType: form === '默认' ? undefined : form };
}

type PortraitFields = {
  charId?: string; bodyType?: string; baseAppearance?: string; appearance?: string;
  appearanceDetails?: string; imageTags?: string; figure?: string; race?: string; npcTag?: string;
};

export function applyPortraitDna<T extends PortraitFields>(fields: T): T {
  const lock = portraitDnaLocks(fields.charId);
  if (lock.appearance === undefined && lock.imageTags === undefined && !lock.bodyType) return fields;
  const next = { ...fields };
  if (lock.bodyType) next.bodyType = lock.bodyType;
  if (lock.appearance !== undefined) {
    next.baseAppearance = lock.appearance;
    next.appearance = '';
    next.appearanceDetails = '';
    next.figure = '';
  }
  if (lock.bodyType && lock.bodyType !== (fields.bodyType || '人形')) {
    next.race = '';
    next.npcTag = '';
  }
  if (lock.imageTags !== undefined) next.imageTags = lock.imageTags;
  return next;
}
