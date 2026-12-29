import { isLockedKey, lkNpcField } from '../../store/lockStore';
import { looksDead, useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { isPetLike } from '../petEvolution';
import { isTransientSummon } from '../summonIdentity';
import { check, fields, keyOf, line, type Data, type Write } from './castFields';
import { castIdentities, castName, castNames } from './castScene';
import { entries, object } from './contextRows';

function keysOf(row: Data, fallback = '') {
  const name = row.姓名 ?? row.名称 ?? fallback;
  return castNames({ name: typeof name === 'string' ? name : '', extra: object(row.附加信息) as Record<string, string> })
    .map(keyOf).filter(Boolean);
}

// 仅按正文中明确完成、同时指向本人和主人的收服操作转档。姓名按字面比较。
function captured(story: string, name: string, owner: string, kind: string) {
  const subjects = owner === 'B1' ? ['你', '我', usePlayer.getState().profile.name] : [owner];
  return story.split(/(?<=[。！？；\n])/).some(sentence => {
    if (/没有|未能|并未|失败|拒绝|不肯|如果|假如|准备|试图|打算|想要|尝试|计划|临时|短暂|暂时|能否|是否|回忆|曾经|听说|并非|不会|不曾|尚未|要是|假设|以为|梦见|想象|提议|建议|吗|？/.test(sentence)) return false;
    const text = sentence.replace(/[\s“”「」『』]/g, '').replace(/[①②]/g, '').replaceAll(name, '②');
    return subjects.some(who => {
      if (!who) return false;
      const action = text.replaceAll(who, '①');
      const result = /(?:①(?:成功|终于|已)?[将把]②(?:正式)?收服?为(?:了)?(?:自己的)?|②(?:正式)?成为了?①的)(?:长期|永久|契约|专属)?(宠物|召唤物)/.exec(action);
      return result?.[1] === kind || (kind === '宠物' && /①(?:成功|终于|已)?(?:收服|驯服)了②(?:$|[，,。！])/.test(action));
    });
  });
}

function planCapture(row: Data, before: Data, after: Data, story: string, seen: Set<string>): Write {
  fields(row, ['原编号', '姓名', '类别', '种类', '主人'], '收服已有角色');
  const id = line(row.原编号, '原编号', 16), owner = line(row.主人, '主人', 16);
  const kind = row.类别, species = line(row.种类, '种类', 48);
  check(/^[CG]\d+$/.test(id) && !seen.has(id) && !species.includes('|') &&
    (kind === '宠物' || kind === '召唤物'), '收服需要唯一原编号、种类及宠物或召唤物类别');
  const original = useNpc.getState().npcs[id];
  const present = (key: string) => {
    const now = object(object(after.在场NPC)[key]);
    return object(object(before.在场NPC)[key]).在场 === true && now.在场 === true && !looksDead(String(now.状态));
  };
  check(original && present(id) && !original.ownerId && !isPetLike(original) && original.npcTag !== '随从' &&
    row.姓名 === castName(original), '只可收服在场、无主、姓名和原编号一致的角色');
  check(owner === 'B1' || (owner !== id && /^[CG]\d+$/.test(owner) && present(owner) && !seen.has(owner)),
    '收服须指定主角或已在场的其他人物');
  const ownerName = owner === 'B1' ? owner : castName(useNpc.getState().npcs[owner]);
  check(captured(story, castName(original), ownerName, kind), '正文未明确写出主人成功收服该角色，保留原档');
  const patch = { npcTag: kind, ownerId: owner, profession: species };
  const unlocked = () => Object.keys(patch).every(key => !isLockedKey(lkNpcField(id, key)));
  check(unlocked(), '收服涉及的类别、主人或种类已锁定');
  seen.add(id);
  return () => {
    const current = useNpc.getState().npcs[id];
    check(current?.onScene && !current.isDead && current.name === original.name &&
      current.ownerId === original.ownerId && current.npcTag === original.npcTag && unlocked(), '收服前原档或锁已改变');
    useNpc.getState().upsertNpc(id, patch);
  };
}

/** 只整理本轮候选新档。先处理有归属的伙伴，避免同名 NPC 先占位、生成装备。绝不合并两个存量档案。 */
export function prepareCompanions(before: Data, after: Data, story: string, notes: string[], native = false): Write {
  if (!native && ![after.新增NPC, after.新增宠物].some(list => Array.isArray(list) && list.length)) return () => {};
  const live = useNpc.getState().npcs;
  const claims = new Map<string, boolean>();
  const captures = new Set<string>();
  const writes: Write[] = [];
  const known = castIdentities(Object.values(live), usePlayer.getState().profile.name);
  // 同轮为旧人补录的化名也参与防重，不据此认领或更新原档。
  for (const group of ['在场NPC', '宠物']) for (const [id, row] of entries(after[group])) {
    if (live[id]) for (const key of keysOf(row)) if (!known.has(key)) known.set(key, id);
  }
  function keep(row: Data, pet: boolean, fallback = '') {
    if (isTransientSummon(row, story)) {
      notes.push('临时召唤物不单独建档，保留施术者的消耗与限时状态');
      return false;
    }
    const keys = keysOf(row, fallback);
    if (native && !fallback && (row.编号 || row._编号)) {
      const id = String(row.编号 ?? row._编号);
      check(!Object.hasOwn(live, id), '新建不能覆盖已有编号，请按原档更新');
    }
    const existing = keys.filter(k => known.has(k));
    if (pet && '原编号' in row) {
      check(known.get(keys[0]) === row.原编号, '收服对象重名或原编号不匹配');
      writes.push(planCapture(row, before, after, story, captures));
      notes.push('收服已在场角色，沿用原编号、记忆与装备');
      return false;
    }
    // 同组的离场 NPC 仍交给原返场校验，不把重复建档内容写回旧档。
    const duplicate = existing.some(k => {
      const id = known.get(k);
      return native || !id || pet || (live[id] && isPetLike(live[id]));
    }) || keys.some(k => claims.has(k) && (native || claims.get(k) !== pet));
    if (duplicate) {
      notes.push('姓名或别名已有档案，忽略重复新建并保留原档');
      return false;
    }
    for (const key of keys) claims.set(key, pet);
    return true;
  }
  for (const pet of [true, false]) {
    const group = pet ? '宠物' : '在场NPC', queue = pet ? '新增宠物' : '新增NPC';
    const list = after[queue];
    if (Array.isArray(list) && list.length) after[queue] = list.filter(row => keep(object(row), pet));
    if (native) for (const [id, row] of entries(after[group])) {
      if (!Object.hasOwn(object(before[group]), id) && (live[id] || !keep(row, pet, id))) delete object(after[group])[id];
    }
  }
  return () => { for (const write of writes) write(); };
}
